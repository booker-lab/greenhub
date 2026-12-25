import type {
  AdminHeldOrderRow,
  AdminOpenIssueRow,
  AdminStalledCancellationRow,
  AdminStalledRoundRow,
  AdminWorkQueue,
  AdminWorkQueueCount,
  AdminWorkQueueListSection,
  AdminWorkQueuePayouts,
  AdminWorkQueueUnavailable,
  DeliveryHoldReasonCode,
  OrderStatus,
} from '@greenhub/shared';
import { Injectable, Logger } from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import { OperationsService } from '../operations/operations.service';
import { DELIVERY_HOLD_REASONS } from '../orders/dto/update-status.dto';
import { CANCELLATION_IN_PROGRESS_STATUSES } from '../orders/order-cancellation-state';
import { isCurrentRedeliveryPaymentRequired } from '../orders/redelivery-resume-gate';
import {
  isStalledRefundingCancellation,
  STALLED_CANCELLATION_CLAIM_GRACE_MS,
  STALLED_CANCELLATION_UPDATED_AT_GRACE_MS,
  stalledCancellationPath,
} from '../payments/_lib/stalled-cancellation';
import {
  cancellationLeaseExpiryMillis,
  type SaleRoundRecord,
  timestampMillis,
} from '../sale-rounds/sale-round-state.contract';
import { summarizeAdminPayouts } from './_lib/admin-settlements-query';
import { isoOrNull } from './_lib/iso-or-null';
import { isPendingDriver, readStoreNames } from './admin-lists';

type DocRecord = Record<string, any>;
type QueryDoc = { id: string; data(): DocRecord };
/** 가게 이름은 묶음을 모두 읽은 뒤 한 번에 붙인다. */
type Unnamed<Row> = Omit<Row, 'storeName'>;

export const ADMIN_WORK_QUEUE_ITEM_LIMIT = 20;
/** 묶음 하나가 한 번에 읽는 문서 상한. 닿으면 capped로 알린다. */
export const ADMIN_WORK_QUEUE_SCAN_LIMIT = 500;

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);

/**
 * 사람이 봐야 하는 취소인지.
 * - REFUND_FAILED·LOCAL_FAILED: 실패로 멈췄다.
 * - REFUNDING: 10분 작업의 멈춘 취소 알림과 같은 판정(환불 소유 기한 + 10분, 없으면 마지막 기록 + 30분).
 * - LOCAL_PENDING: 환불 뒤 같은 요청 안에서 끝나는 단계라 소유 기한이 없다. 위와 같이 마지막 기록 + 30분으로 본다.
 */
export function isStoppedCancellation(order: DocRecord, nowMs: number): boolean {
  const cancellation = order['cancellation'] as DocRecord | null | undefined;
  switch (cancellation?.['status']) {
    case 'REFUND_FAILED':
    case 'LOCAL_FAILED':
      return true;
    case 'REFUNDING':
      return isStalledRefundingCancellation(order, nowMs);
    case 'LOCAL_PENDING': {
      const updatedAt = timestampMillis(cancellation['updatedAt']);
      return !(nowMs < updatedAt + STALLED_CANCELLATION_UPDATED_AT_GRACE_MS);
    }
    default:
      return false;
  }
}

/**
 * 재배송비 환불이 멈췄는지. 10분 작업은 기한(refundClaim.expiresAt)이 지난 환불을 이어받고, 더 이어받지 않을 때는
 * 기한을 비운다. 그래서 기한이 없거나, 기한 뒤 작업 한 주기(10분)가 지나도 그대로면 멈춘 것으로 본다.
 */
export function isStoppedChargeRefund(charge: DocRecord, nowMs: number): boolean {
  const claim = charge['refundClaim'] as DocRecord | null | undefined;
  if (charge['status'] !== 'PAID' || !claim) return false;
  const expiresAt = claim['expiresAt'];
  if (typeof expiresAt !== 'number') return true;
  return nowMs >= expiresAt + STALLED_CANCELLATION_CLAIM_GRACE_MS;
}

/** 어드민 첫 화면 "처리할 일". 읽기만 하고, 한 묶음을 읽지 못해도 나머지는 준다. */
@Injectable()
export class AdminWorkQueueService {
  private readonly logger = new Logger(AdminWorkQueueService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly operations: OperationsService,
  ) {}

  async getWorkQueue(nowMs = Date.now()): Promise<AdminWorkQueue> {
    const [cancellations, rounds, issues, payouts, held, drivers] = await Promise.all([
      this.section('stalledCancellations', () => this.readStalledCancellations(nowMs)),
      this.section('stalledRounds', () => this.readStalledRounds(nowMs)),
      this.section('openIssues', () => this.readOpenIssues()),
      this.section('payouts', () => this.readPayouts()),
      this.section('heldOrders', () => this.readHeldOrders()),
      this.section('pendingDrivers', () => this.readPendingDrivers()),
    ]);
    const storeNames = await this.readNames(
      [cancellations, rounds, issues, held].flatMap((section) =>
        section.status === 'ok' ? section.items.map((item) => item.storeId) : [],
      ),
    );
    const named = <Row extends { storeId: string }>(
      section: AdminWorkQueueListSection<Row> | AdminWorkQueueUnavailable,
    ) =>
      section.status === 'ok'
        ? {
            ...section,
            items: section.items.map((item) => ({
              ...item,
              storeName: storeNames.get(item.storeId) ?? null,
            })),
          }
        : section;
    return {
      generatedAt: new Date(nowMs).toISOString(),
      stalledCancellations: named(cancellations),
      stalledRounds: named(rounds),
      openIssues: named(issues),
      payouts,
      heldOrders: named(held),
      pendingDrivers: drivers,
    };
  }

  private async section<T>(
    name: string,
    read: () => Promise<T>,
  ): Promise<T | AdminWorkQueueUnavailable> {
    try {
      return await read();
    } catch (error) {
      this.logReadFailure(name, error);
      return { status: 'unavailable' };
    }
  }

  private async readStalledCancellations(
    nowMs: number,
  ): Promise<AdminWorkQueueListSection<Unnamed<AdminStalledCancellationRow>>> {
    const [orders, charges] = await Promise.all([
      this.scan(
        this.firestore
          .collection('orders')
          .where('cancellation.status', 'in', [...CANCELLATION_IN_PROGRESS_STATUSES]),
      ),
      // 정상 재배송비에는 refundClaim이 없고, 환불이 끝나면 null이 되어 조회되지 않는다.
      this.scan(this.firestore.collection('orderCharges').where('refundClaim.token', '>', '')),
    ]);
    const stoppedOrders = orders.docs
      .map((doc) => ({ id: doc.id, order: doc.data() }))
      .filter(({ order }) => isStoppedCancellation(order, nowMs));
    // 주문 취소를 다시 누르면 재배송비도 함께 환불하므로, 이미 있는 주문은 한 줄로 둔다.
    const listed = new Set(stoppedOrders.map(({ id }) => id));
    const rows: Array<Unnamed<AdminStalledCancellationRow>> = stoppedOrders.map(
      ({ id, order }) => ({
        kind: stalledCancellationPath(order),
        orderId: id,
        orderNumber: text(order['orderNumber']),
        storeId: text(order['storeId']) ?? '',
        orderStatus: order['status'] as OrderStatus,
        cancellationStatus: text(order['cancellation']?.['status']),
        stalledSince: isoOrNull(order['cancellation']?.['updatedAt']),
      }),
    );
    for (const doc of charges.docs) {
      const charge = doc.data();
      const orderId = text(charge['orderId']);
      if (!orderId || listed.has(orderId) || !isStoppedChargeRefund(charge, nowMs)) continue;
      listed.add(orderId);
      rows.push({
        kind: 'redelivery_charge_refund',
        orderId,
        orderNumber: null,
        storeId: text(charge['storeId']) ?? '',
        orderStatus: null,
        cancellationStatus: null,
        stalledSince: isoOrNull(charge['refundClaim']?.['updatedAt']),
      });
    }
    const section = this.toSection(
      rows,
      (row) => row.stalledSince,
      orders.capped || charges.capped,
    );
    const chargeOrders = await this.readOrders(
      section.items
        .filter((row) => row.kind === 'redelivery_charge_refund')
        .map((row) => row.orderId),
    );
    return {
      ...section,
      items: section.items.map((row) => {
        const order = chargeOrders.get(row.orderId);
        if (!order) return row;
        return {
          ...row,
          orderNumber: text(order['orderNumber']),
          orderStatus: order['status'] as OrderStatus,
          cancellationStatus: text(order['cancellation']?.['status']),
        };
      }),
    };
  }

  /** 취소 작업의 소유 기한(5분, 진행 중이면 계속 연장)이 지나 다른 요청이 이어받을 수 있는 회차만 멈춘 것으로 본다. */
  private async readStalledRounds(
    nowMs: number,
  ): Promise<AdminWorkQueueListSection<Unnamed<AdminStalledRoundRow>>> {
    const { docs, capped } = await this.scan(
      this.firestore
        .collection('saleRounds')
        .where('cancellation.status', 'in', ['CANCELLING', 'LOCAL_FAILED']),
    );
    const rows = docs.flatMap((doc) => {
      const round = doc.data() as SaleRoundRecord;
      const cancellation = round.cancellation;
      if (!cancellation) return [];
      const inProgress =
        cancellation.status === 'CANCELLING' && cancellationLeaseExpiryMillis(cancellation) > nowMs;
      if (inProgress) return [];
      return [
        {
          roundId: doc.id,
          roundName: text(round.name),
          storeId: text(round.storeId) ?? '',
          roundStatus: round.status,
          cancellationStatus: cancellation.status,
          failedOrderId: text(cancellation.failedOrderId),
          failedOrderNumber: null as string | null,
          stalledSince: isoOrNull(cancellation.updatedAt),
        },
      ];
    });
    const section = this.toSection(rows, (row) => row.stalledSince, capped);
    const failedOrders = await this.readOrders(section.items.map((row) => row.failedOrderId));
    return {
      ...section,
      items: section.items.map((row) => ({
        ...row,
        failedOrderNumber: text(failedOrders.get(row.failedOrderId ?? '')?.['orderNumber']),
      })),
    };
  }

  private async readOpenIssues(): Promise<AdminWorkQueueListSection<Unnamed<AdminOpenIssueRow>>> {
    const { items, count, capped } = await this.operations.listOpenIssuesForAdmin(
      ADMIN_WORK_QUEUE_ITEM_LIMIT,
    );
    return {
      status: 'ok',
      count,
      items: items.map((issue) => ({
        id: String(issue['id']),
        storeId: text(issue['storeId']) ?? '',
        orderId: text(issue['orderId']),
        type: issue['type'] as AdminOpenIssueRow['type'],
        severity: issue['severity'] as AdminOpenIssueRow['severity'],
        createdAt: isoOrNull(issue['createdAt']),
        updatedAt: isoOrNull(issue['updatedAt']),
      })),
      more: count > items.length,
      capped,
    };
  }

  private async readPayouts(): Promise<AdminWorkQueuePayouts> {
    const { payable, held, truncated } = await summarizeAdminPayouts(this.firestore);
    return { status: 'ok', payable, held, capped: truncated };
  }

  private async readHeldOrders(): Promise<AdminWorkQueueListSection<Unnamed<AdminHeldOrderRow>>> {
    const [held, preparing] = await Promise.all([
      this.scan(this.firestore.collection('orders').where('status', '==', 'DELIVERY_HELD')),
      this.scan(this.firestore.collection('orders').where('status', '==', 'PREPARING')),
    ]);
    // 재배송비를 기다리며 준비 중으로 돌아온 주문도 회차 완료를 막는 보류다(회차의 보류 수와 같은 기준).
    const waitingPayment = preparing.docs.filter((doc) =>
      isCurrentRedeliveryPaymentRequired(doc.data()),
    );
    const capped = held.capped || preparing.capped;
    const rows = [...held.docs, ...waitingPayment].map((doc) => {
      const order = doc.data();
      const hold = order['deliveryHold'] as DocRecord | null | undefined;
      const reasonCode = hold?.['reasonCode'];
      return {
        orderId: doc.id,
        orderNumber: text(order['orderNumber']),
        storeId: text(order['storeId']) ?? '',
        heldAt: isoOrNull(hold?.['heldAt']),
        // 정해진 코드만 싣는다. 자유 입력 사유(reasonMessage)는 고객 정보가 섞일 수 있어 뺀다.
        reasonCode: (DELIVERY_HOLD_REASONS as readonly unknown[]).includes(reasonCode)
          ? (reasonCode as DeliveryHoldReasonCode)
          : null,
        nextDeliveryAt: isoOrNull(hold?.['nextDeliveryAt']),
      };
    });
    return this.toSection(rows, (row) => row.heldAt, capped);
  }

  private async readPendingDrivers(): Promise<AdminWorkQueueCount> {
    // 승인 표시가 없는 기사 문서도 대기라서 같음 조건으로는 셀 수 없다. 기사 목록과 같은 조회·판정을 쓴다.
    const { docs, capped } = await this.scan(
      this.firestore.collection('users').where('role', '==', 'driver').orderBy('createdAt', 'desc'),
    );
    return {
      status: 'ok',
      count: docs.filter((doc) => isPendingDriver(doc.data())).length,
      capped,
    };
  }

  private async scan(query: {
    limit(value: number): { get(): Promise<{ docs: unknown[] }> };
  }): Promise<{ docs: QueryDoc[]; capped: boolean }> {
    const snap = await query.limit(ADMIN_WORK_QUEUE_SCAN_LIMIT).get();
    return {
      docs: snap.docs as QueryDoc[],
      capped: snap.docs.length >= ADMIN_WORK_QUEUE_SCAN_LIMIT,
    };
  }

  /** 오래된 것부터 최대 20줄. 시각을 읽을 수 없으면 언제부터인지 모르므로 맨 앞에 둔다. */
  private toSection<Row>(
    rows: Row[],
    since: (row: Row) => string | null,
    capped: boolean,
  ): AdminWorkQueueListSection<Row> {
    const sorted = [...rows].sort((a, b) => (since(a) ?? '').localeCompare(since(b) ?? ''));
    return {
      status: 'ok',
      count: rows.length,
      items: sorted.slice(0, ADMIN_WORK_QUEUE_ITEM_LIMIT),
      more: rows.length > ADMIN_WORK_QUEUE_ITEM_LIMIT,
      capped,
    };
  }

  /** 줄에 덧붙일 주문. 읽지 못한 주문은 빼고 줄 자체는 남긴다. */
  private async readOrders(orderIds: Array<string | null>): Promise<Map<string, DocRecord>> {
    const unique = [...new Set(orderIds.filter((id): id is string => id !== null))];
    const orders = new Map<string, DocRecord>();
    try {
      const snaps = await Promise.all(unique.map((id) => this.firestore.doc(`orders/${id}`).get()));
      snaps.forEach((snap, index) => {
        if (snap.exists) orders.set(unique[index], snap.data() as DocRecord);
      });
    } catch (error) {
      this.logReadFailure('orders', error);
    }
    return orders;
  }

  private async readNames(storeIds: string[]): Promise<Map<string, string>> {
    try {
      return await readStoreNames(this.firestore, storeIds);
    } catch (error) {
      this.logReadFailure('storeNames', error);
      return new Map();
    }
  }

  /** 오류 메시지에는 문서 값이 섞일 수 있어 이름과 숫자 코드만 남긴다. */
  private logReadFailure(name: string, error: unknown) {
    const kind = error instanceof Error ? error.name : 'unknown';
    const code = (error as { code?: unknown } | null)?.code;
    this.logger.error(
      `[AdminWorkQueue] 읽기 실패 section=${name} error=${kind}${typeof code === 'number' ? ` code=${code}` : ''}`,
    );
  }
}
