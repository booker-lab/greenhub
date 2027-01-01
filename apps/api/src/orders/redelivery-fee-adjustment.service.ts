import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  REDELIVERY_FEE_REQUEST_DAILY_LIMIT,
  type RedeliveryFeeActions,
  toDateStrKST,
} from '@greenhub/shared';
import { AuditService, type AdminAuditAction } from '../common/audit/audit.service';
import { FirestoreService } from '../firestore/firestore.service';
import { customerOrderLabel } from '../notifications/customer-order-label';
import { NotificationsService } from '../notifications/notifications.service';
import {
  type FeeChangeChargeCheckResult,
  OrderChargePaymentService,
} from '../payments/order-charge-payment.service';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';
import {
  REDELIVERY_FEE_REQUEST_FIELD,
  type RedeliveryFeeRequestRecord,
  redeliveryFeeRequestsToday,
  resolveRedeliveryFeeActions,
} from './_lib/redelivery-fee-actions';
import { CLOSURE_CHARGE_CHECK_FAILED_MESSAGE } from './customer-fault-closure.service';
import { OrderCapacityService } from './order-capacity.service';
import { isOrderCancelledOrCancelling } from './order-cancellation-state';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';
import {
  CHARGE_REVISION_FIELD,
  CHARGE_SUPERSEDED_FIELD,
  isCurrentRedeliveryPaymentRequired,
  isUnpayableCancelledCharge,
  readChargeRevision,
  resolveRedeliveryPaymentActionability,
} from './redelivery-resume-gate';

type OrderRecord = Record<string, any>;

export interface RedeliveryFeeCommand {
  storeId: string;
  orderId: string;
  actorId: string;
  /** 판매자가 보고 있던 보류의 식별자(deliveryHold.heldAt). */
  heldAt: string;
}

/** 손님이 이미 결제해 거절할 때 붙이는 코드. */
export const REDELIVERY_FEE_ALREADY_PAID = 'REDELIVERY_FEE_ALREADY_PAID';

export const FEE_ALREADY_PAID_MESSAGE = '고객이 이미 결제했어요. 재배송비를 바꿀 수 없어요.';
export const FEE_PAYMENT_IN_PROGRESS_MESSAGE =
  '고객이 결제하고 있어요. 잠시 뒤 다시 시도해 주세요.';
export const FEE_ORDER_CHANGED_MESSAGE =
  '그사이 주문이 바뀌었어요. 지금 상태를 확인한 뒤 다시 시도해 주세요.';
export const FEE_NOT_ADJUSTABLE_MESSAGE = '지금은 재배송비를 바꿀 수 없어요.';
export const FEE_ORDER_CANCELLING_MESSAGE =
  '주문 취소가 진행 중이어서 재배송비를 바꿀 수 없어요.';
export const FEE_REQUEST_LIMIT_MESSAGE =
  '오늘은 결제 요청을 더 보낼 수 없어요. 내일 다시 보낼 수 있어요.';

function alreadyPaid(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    message: FEE_ALREADY_PAID_MESSAGE,
    error: 'Conflict',
    code: REDELIVERY_FEE_ALREADY_PAID,
  });
}

/** 지금 보류에 연결된 청구 ID. 예전 보류(재배송비를 낸 재배송)의 청구는 이 보류의 청구가 아니다. */
function currentHoldChargeId(order: OrderRecord): string | null {
  const chargeId = order['redeliveryChargeId'];
  return typeof chargeId === 'string' &&
    chargeId.length > 0 &&
    order['redeliveryChargeHoldAt'] === order['deliveryHold']?.['heldAt']
    ? chargeId
    : null;
}

type FeeTarget = {
  orderRef: any;
  order: OrderRecord;
  hold: OrderRecord;
  chargeId: string | null;
  actions: RedeliveryFeeActions;
  /** 연결된 청구로는 더 결제할 수 없어, 같은 금액이라도 새 청구가 필요한지. */
  needsNewCharge: boolean;
};

/**
 * 손님이 아직 결제하지 않은 재배송비를 판매자·관리자가 고치거나, 받지 않거나, 다시 요청한다.
 *
 * 돈이 어긋나지 않게 하는 규칙:
 * - 먼저 결제사에 물어 결제됐으면 확정한 뒤 거절하고, 확인하지 못하면 아무것도 바꾸지 않는다.
 * - 트랜잭션에서 주문과 청구를 다시 읽는다. 물어본 뒤 청구가 새로 생겼거나 결제가 확정됐으면 거절한다.
 * - 고치거나 받지 않으면 주문에서 옛 청구를 떼고 물러난 표시를 남긴다. 새 금액은 새 결제 ID를 쓴다. 옛 결제창에서
 *   늦게 결제하면 확정 경로가 필요 없어진 결제로 기록하고 환불하며, 결제되지 않으면 매분 작업이 24시간 뒤 닫는다.
 */
@Injectable()
export class RedeliveryFeeAdjustmentService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly chargePayments: OrderChargePaymentService,
    private readonly capacity: OrderCapacityService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly notices: OrderNoticeDispatcher,
  ) {}

  async changeAmount(input: RedeliveryFeeCommand & { amount: number }) {
    const checkedChargeId = await this.confirmUnpaid(input);
    await this.firestore.runTransaction(async (tx) => {
      const target = await this.readTarget(tx, input, checkedChargeId);
      if (!target.actions.canChangeAmount) throw new ConflictException(FEE_NOT_ADJUSTABLE_MESSAGE);
      // 같은 금액이면 손님의 결제창을 헛되게 만들지 않는다.
      if (target.hold['redeliveryFee'] === input.amount && !target.needsNewCharge) return;
      const now = this.firestore.Timestamp.now();
      this.supersedeCharge(tx, target, now);
      tx.update(target.orderRef, {
        ...this.unlinkCharge(target.order),
        deliveryHold: { ...target.hold, redeliveryFee: input.amount },
        updatedAt: now,
      });
      await this.record(tx, 'store.redelivery_fee.changed', input, target.hold, input.amount);
    });
    return { orderId: input.orderId, redeliveryFee: input.amount };
  }

  /**
   * 재배송비를 받지 않는다. 처음부터 고객 책임이 아닌 보류로 남긴 것과 같은 주문이 된다: 결제 없이 재배송할 수 있고
   * 손님 화면에서 결제 버튼이 사라진다. 결제를 기다리며 준비 중(PREPARING)으로 돌아온 주문은 고객 책임이 아니었다면
   * 그때 보류가 풀렸을 것이므로 여기서 보류를 풀고 회차 보류 수를 줄인다.
   */
  async waive(input: RedeliveryFeeCommand) {
    const checkedChargeId = await this.confirmUnpaid(input);
    await this.firestore.runTransaction(async (tx) => {
      const target = await this.readTarget(tx, input, checkedChargeId);
      if (!target.actions.canWaive) throw new ConflictException(FEE_NOT_ADJUSTABLE_MESSAGE);
      const now = this.firestore.Timestamp.now();
      const releasesHold = target.order['status'] === 'PREPARING';
      if (releasesHold) {
        // 회차를 읽고 쓰므로 다른 쓰기보다 먼저 부른다.
        await this.capacity.adjustHeldOrderCountInTransaction(tx, {
          storeId: input.storeId,
          roundId: target.order['roundId'],
          delta: -1,
          now,
        });
      }
      this.supersedeCharge(tx, target, now);
      tx.update(target.orderRef, {
        // 예전 보류에서 이미 낸 재배송비의 연결은 그대로 둔다.
        ...(target.actions.canChangeAmount ? this.unlinkCharge(target.order) : {}),
        deliveryHold: {
          ...target.hold,
          customerResponsible: false,
          redeliveryFee: null,
          ...(releasesHold ? { resolvedAt: new Date(timestampMillis(now)).toISOString() } : {}),
        },
        updatedAt: now,
      });
      await this.record(tx, 'store.redelivery_fee.waived', input, target.hold, 0);
    });
    return { orderId: input.orderId, redeliveryFee: null };
  }

  /**
   * 손님에게 결제 요청 알림을 다시 보낸다. 판매자가 직접 누른 것이라 밤에도 보낸다. 발송은 응답 뒤에 끝나므로 횟수는
   * 요청할 때 세고, 보내지 못했거나 보냈는지 모르면 알림 서비스가 CUSTOMER_NOTICE_FAILED 운영 기록을 연다.
   */
  async requestPayment(input: RedeliveryFeeCommand) {
    const checkedChargeId = await this.confirmUnpaid(input);
    const sent = await this.firestore.runTransaction(async (tx) => {
      const { orderRef, order, actions } = await this.readTarget(tx, input, checkedChargeId);
      if (!actions.canRequestPayment) {
        throw new ConflictException(
          actions.canChangeAmount && actions.requestsLeftToday === 0
            ? FEE_REQUEST_LIMIT_MESSAGE
            : FEE_NOT_ADJUSTABLE_MESSAGE,
        );
      }
      const nowMs = Date.now();
      const record: RedeliveryFeeRequestRecord = {
        holdAt: input.heldAt,
        date: toDateStrKST(new Date(nowMs)),
        count: redeliveryFeeRequestsToday(order, nowMs) + 1,
      };
      tx.update(orderRef, {
        [REDELIVERY_FEE_REQUEST_FIELD]: record,
        updatedAt: this.firestore.Timestamp.now(),
      });
      return { order, record };
    });
    const { order, record } = sent;
    await this.notices.dispatch(input.orderId, '재배송비 결제 다시 요청', () =>
      this.notifications.sendToUser(
        String(order['userId']),
        'ORDER_REDELIVERY_PAYMENT_REQUESTED',
        { orderId: customerOrderLabel(order, input.orderId) },
        input.orderId,
        `redelivery-fee-request:${input.orderId}:${record.holdAt}:${record.date}:${record.count}`,
      ),
    );
    return {
      orderId: input.orderId,
      requestsLeftToday: REDELIVERY_FEE_REQUEST_DAILY_LIMIT - record.count,
    };
  }

  /**
   * 바꾸기 직전 결제 확인. 지금 보류에 연결된 청구가 결제되지 않았음을 확인하고 그 청구 ID를 돌려준다. 청구가 없으면
   * 손님이 결제창을 연 적이 없으므로 묻지 않고 null이다.
   */
  private async confirmUnpaid(input: RedeliveryFeeCommand): Promise<string | null> {
    const snap = await this.firestore.doc(`orders/${input.orderId}`).get();
    const order = this.assertHold(snap, input);
    const chargeId = currentHoldChargeId(order);
    if (!chargeId) return null;
    const result: FeeChangeChargeCheckResult =
      await this.chargePayments.checkChargeBeforeFeeChange(chargeId);
    if (result === 'paid') throw alreadyPaid();
    if (result === 'in_progress') throw new ConflictException(FEE_PAYMENT_IN_PROGRESS_MESSAGE);
    if (result === 'unknown') throw new ConflictException(CLOSURE_CHARGE_CHECK_FAILED_MESSAGE);
    return chargeId;
  }

  private async readTarget(
    tx: any,
    input: RedeliveryFeeCommand,
    checkedChargeId: string | null,
  ): Promise<FeeTarget> {
    const orderRef = this.firestore.doc(`orders/${input.orderId}`);
    const order = this.assertHold(await tx.get(orderRef), input);
    const chargeId = currentHoldChargeId(order);
    const chargeSnap = chargeId
      ? await tx.get(this.firestore.doc(`orderCharges/${chargeId}`))
      : null;
    const charge = chargeSnap?.exists ? (chargeSnap.data() as OrderRecord) : undefined;
    if (charge?.['status'] === 'PAID') throw alreadyPaid();
    // 물어본 뒤에 손님이 결제를 시작해 청구가 생겼다. 그 청구는 결제사에 묻지 않았으므로 바꾸지 않는다.
    if (chargeId !== checkedChargeId) throw new ConflictException(FEE_ORDER_CHANGED_MESSAGE);
    const payment = resolveRedeliveryPaymentActionability({
      order,
      chargeExists: charge !== undefined,
      charge,
    });
    const actions = resolveRedeliveryFeeActions(order, payment, Date.now());
    if (!actions) throw new ConflictException(FEE_ORDER_CHANGED_MESSAGE);
    return {
      orderRef,
      order,
      hold: order['deliveryHold'] as OrderRecord,
      chargeId,
      actions,
      needsNewCharge: charge !== undefined && isUnpayableCancelledCharge(charge),
    };
  }

  /** 이 매장의 주문이고, 판매자가 보던 보류가 아직 결제를 기다리는지 확인한다. */
  private assertHold(snap: any, input: RedeliveryFeeCommand): OrderRecord {
    if (!snap.exists || snap.data()?.['storeId'] !== input.storeId) {
      throw new NotFoundException('주문을 찾을 수 없습니다.');
    }
    const order = { ...(snap.data() as OrderRecord), id: input.orderId };
    if (isOrderCancelledOrCancelling(order)) {
      throw new ConflictException(FEE_ORDER_CANCELLING_MESSAGE);
    }
    if (
      order['deliveryHold']?.['heldAt'] !== input.heldAt ||
      !isCurrentRedeliveryPaymentRequired(order)
    ) {
      throw new ConflictException(FEE_ORDER_CHANGED_MESSAGE);
    }
    return order;
  }

  private supersedeCharge(tx: any, target: FeeTarget, now: unknown) {
    if (!target.chargeId) return;
    tx.update(this.firestore.doc(`orderCharges/${target.chargeId}`), {
      [CHARGE_SUPERSEDED_FIELD]: now,
      updatedAt: now,
    });
  }

  private unlinkCharge(order: OrderRecord) {
    return {
      redeliveryChargeId: null,
      redeliveryChargeHoldAt: null,
      [CHARGE_REVISION_FIELD]: readChargeRevision(order) + 1,
    };
  }

  private record(
    tx: any,
    action: AdminAuditAction,
    input: RedeliveryFeeCommand,
    hold: OrderRecord,
    redeliveryFee: number,
  ) {
    return this.audit.logAdmin(
      {
        action,
        actorId: input.actorId,
        targetType: 'order',
        targetId: input.orderId,
        before: { redeliveryFee: hold['redeliveryFee'], heldAt: input.heldAt },
        after: { redeliveryFee, heldAt: input.heldAt },
      },
      tx,
    );
  }
}
