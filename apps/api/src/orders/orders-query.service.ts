import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RoundPackageLabelRow } from '@greenhub/shared';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import {
  CUSTOMER_FAULT_CLOSURE_ENABLED_ENV,
  isLegalGatedFeatureEnabled,
} from '../config/runtime-config';
import { FirestoreService } from '../firestore/firestore.service';
import { StorageService } from '../firestore/storage.service';
import {
  STORE_ORDER_ACTIVE_STATUSES,
  STORE_ORDER_ARCHIVED_STATUSES,
  STORE_ORDER_ID_PATTERN,
} from './dto/query-orders.dto';
import { legacyDeliveryPhotoPathForOrder } from './delivery-photo-url';
import { projectDriverOrder } from './driver-order-read-model';
import { DriverOrderScopeService } from './driver-order-scope.service';
import { isOrderCancelledOrCancelling } from './order-cancellation-state';
import {
  isDeliveryInfoChangeableOrder,
  isRoundOpenForDeliveryInfoChange,
} from './round-order-delivery-info.service';
import { isPaymentHeld } from '../payments/_lib/payment-context-hold';
import {
  isCurrentRedeliveryPaymentRequired,
  resolveRedeliveryPaymentActionability,
} from './redelivery-resume-gate';
import {
  matchesSellerPhoneSearch,
  normalizeSellerPhoneSearch,
  projectSellerOrder,
  SELLER_PHONE_SEARCH_MIN_DIGITS,
} from './seller-order-read-model';
import { textField } from '../common/text-field';

type OrderRequester = Pick<JwtPayload, 'sub' | 'role'>;
type OrderRequesterInput = OrderRequester | string;

export interface StoreOrdersQuery {
  userId?: string;
  status?: string;
  saleType?: string;
  phone?: string;
  scope?: string;
  roundId?: string;
  limit?: unknown;
  cursor?: string;
}

export const STORE_ORDER_PAGE_DEFAULT_LIMIT = 50;
export const STORE_ORDER_PAGE_MAX_LIMIT = 100;

export function resolveStoreOrderPageLimit(raw: unknown): number {
  const value = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof value !== 'number' || !Number.isFinite(value)) return STORE_ORDER_PAGE_DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(value), 1), STORE_ORDER_PAGE_MAX_LIMIT);
}

export type ArchivedOrderStatus = (typeof STORE_ORDER_ARCHIVED_STATUSES)[number];

// 포장 라벨을 출력하지 않는 상태: 결제 전, 취소, 미배송 종결.
const PACKAGE_LABEL_EXCLUDED_STATUSES = new Set(['PENDING', 'CANCELLED', 'CLOSED_UNDELIVERED']);

@Injectable()
export class OrdersQueryService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly storage?: StorageService,
    private readonly driverScope: DriverOrderScopeService = new DriverOrderScopeService(firestore),
    // 설정이 없으면(테스트에서 직접 만든 서비스 등) 고객 사유 종결 기능이 꺼진 것으로 본다.
    @Optional() private readonly config?: ConfigService,
  ) {}

  async getOrder(storeId: string, orderId: string, requesterInput: OrderRequesterInput) {
    const requester = this.normalizeRequester(requesterInput);
    await this.assertStoreOrderReadAccess(storeId, requester);
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists || snap.data()!['storeId'] !== storeId) {
      throw new NotFoundException('주문을 찾을 수 없습니다.');
    }
    const order = snap.data()!;
    if (requester.role === 'seller') {
      const withPayment = await this.withRedeliveryPayment({ id: orderId, ...order });
      return projectSellerOrder(withPayment, 'detail');
    }
    return this.withReadModel(orderId, order, requester);
  }

  /**
   * 회차 포장 라벨 일괄 출력용 목록(판매자·관리자). 포장 라벨 문구가 있고 결제가 끝난 유효 주문만,
   * 라벨 인쇄에 필요한 칸만 돌려준다(주소·전화 없음). 주문번호 순.
   */
  async getRoundPackageLabels(
    storeId: string,
    roundId: unknown,
    requesterInput: OrderRequesterInput,
  ): Promise<RoundPackageLabelRow[]> {
    const requester = this.normalizeRequester(requesterInput);
    await this.assertStoreOrderReadAccess(storeId, requester);
    if (typeof roundId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(roundId)) {
      throw new BadRequestException('roundId가 올바르지 않습니다.');
    }
    // 회차 주문 목록과 같은 storeId·roundId 같음 조건(기존 색인)만 쓴다.
    const snap = await this.firestore
      .collection('orders')
      .where('storeId', '==', storeId)
      .where('roundId', '==', roundId)
      .get();
    const rows: RoundPackageLabelRow[] = [];
    for (const doc of snap.docs as Array<{ id: string; data(): Record<string, any> }>) {
      const order = doc.data();
      if (PACKAGE_LABEL_EXCLUDED_STATUSES.has(order['status'])) continue;
      if (isOrderCancelledOrCancelling(order)) continue;
      const packageLabel =
        typeof order['packageLabel'] === 'string' ? order['packageLabel'].trim() : '';
      if (!packageLabel) continue;
      const gift = order['gift'] as Record<string, unknown> | null | undefined;
      const items = Array.isArray(order['orderItems']) ? order['orderItems'] : [];
      rows.push({
        orderId: doc.id,
        orderNumber: typeof order['orderNumber'] === 'string' ? order['orderNumber'] : null,
        buyerName: typeof order['buyerName'] === 'string' ? order['buyerName'] : null,
        recipientName:
          gift && typeof gift['recipientName'] === 'string' ? gift['recipientName'] : null,
        packageLabel,
        items: items.map((item: Record<string, any>) => ({
          productName: String(item['productName'] ?? ''),
          quantity: Number(item['quantity'] ?? 0),
          options: Array.isArray(item['selectedOptions'])
            ? item['selectedOptions']
                .filter((option: Record<string, unknown>) => option && option['choiceLabel'])
                .map((option: Record<string, unknown>) =>
                  option['groupName']
                    ? `${textField(option['groupName'])}: ${textField(option['choiceLabel'])}`
                    : textField(option['choiceLabel']),
                )
            : [],
        })),
      });
    }
    return rows.sort((a, b) =>
      (a.orderNumber ?? a.orderId).localeCompare(b.orderNumber ?? b.orderId),
    );
  }

  async getOrders(storeId: string, requesterInput: OrderRequesterInput, query: StoreOrdersQuery) {
    const requester = this.normalizeRequester(requesterInput);
    await this.assertStoreOrderReadAccess(storeId, requester);
    this.assertOrderListQuery(query);
    if (query.scope === 'archive') {
      throw new BadRequestException('scope=archive는 끝난 주문 페이지 조회로 받습니다.');
    }

    const VALID_STATUSES = [
      'PENDING',
      'RECRUITING',
      'CONFIRMED',
      'ACCEPTED',
      'PREPARING',
      'DELIVERING',
      'HUB_ARRIVED',
      'PICKED_UP',
      'DELIVERED',
      'DELIVERY_HELD',
      'CANCELLED',
      'REVIEWED',
      'CLOSED_UNDELIVERED',
    ];
    const VALID_SALE_TYPES = ['normal', 'group'];

    if (query.status && !VALID_STATUSES.includes(query.status)) {
      throw new BadRequestException(`유효하지 않은 status: ${query.status}`);
    }
    if (query.saleType && !VALID_SALE_TYPES.includes(query.saleType)) {
      throw new BadRequestException(`유효하지 않은 saleType: ${query.saleType}`);
    }
    // 전화 검색: 목록 응답에 전화를 싣지 않고 서버에서 숫자만 비교해 맞는 주문만 돌려준다.
    const phoneDigits = query.phone === undefined ? null : normalizeSellerPhoneSearch(query.phone);
    if (query.phone !== undefined && phoneDigits === null) {
      throw new BadRequestException(
        `전화번호 검색은 숫자 ${SELLER_PHONE_SEARCH_MIN_DIGITS}자리 이상이어야 합니다.`,
      );
    }

    let ref = this.firestore.collection('orders').where('storeId', '==', storeId) as any;

    if (query.userId) {
      ref = ref.where('userId', '==', query.userId);
    }
    if (query.status) ref = ref.where('status', '==', query.status);
    if (query.saleType) ref = ref.where('saleType', '==', query.saleType);
    // 회차 주문: storeId·roundId 같음 조건만 쓴다(정렬 없음 — 화면이 정렬한다).
    if (query.roundId) ref = ref.where('roundId', '==', query.roundId);
    if (query.scope === 'active') {
      // 진행 중 주문만: 기존 (storeId, status, createdAt DESC) 색인을 쓴다.
      ref = ref.where('status', 'in', STORE_ORDER_ACTIVE_STATUSES).orderBy('createdAt', 'desc');
    } else if (
      requester.role === 'seller' &&
      !query.userId &&
      !query.status &&
      !query.saleType &&
      !query.roundId
    ) {
      ref = ref.orderBy('createdAt', 'desc');
    }

    const snap = await ref.get();
    const docs = phoneDigits
      ? snap.docs.filter((d: any) => matchesSellerPhoneSearch(d.data(), phoneDigits))
      : snap.docs;
    return this.projectOrderList(docs, requester);
  }

  /**
   * 끝난 주문(완료·취소)을 최신순으로 limit건씩 준다. 정산 목록과 같은 방식으로 앞 응답의 마지막 주문
   * 문서 다음부터 이어 받아 createdAt이 같은 주문도 빠지거나 겹치지 않는다.
   * 기존 (storeId, status, createdAt DESC) 색인을 쓴다.
   */
  async getArchivedOrders(
    storeId: string,
    requesterInput: OrderRequesterInput,
    query: StoreOrdersQuery,
  ) {
    const requester = this.normalizeRequester(requesterInput);
    await this.assertStoreOrderReadAccess(storeId, requester);
    this.assertOrderListQuery(query);
    if (query.scope !== 'archive') {
      throw new BadRequestException('끝난 주문 페이지 조회는 scope=archive만 받습니다.');
    }
    let ref = this.firestore
      .collection('orders')
      .where('storeId', '==', storeId)
      .where('status', 'in', STORE_ORDER_ARCHIVED_STATUSES)
      .orderBy('createdAt', 'desc') as any;
    if (query.cursor !== undefined) {
      ref = ref.startAfter(await this.readOrderCursor(storeId, query.cursor));
    }
    const limit = resolveStoreOrderPageLimit(query.limit);
    const snap = await ref.limit(limit + 1).get();
    const docs = snap.docs.slice(0, limit);
    const hasMore = snap.docs.length > limit;
    return {
      orders: await this.projectOrderList(docs, requester),
      hasMore,
      nextCursor: hasMore ? (docs[docs.length - 1].id as string) : null,
    };
  }

  /**
   * 끝난 주문(완료·취소) 상태별 건수. 목록을 내려받지 않고 Firestore 집계(count)로 센다.
   * 상태마다 기존 (storeId, status) 색인을 쓴다. 진행 중 주문 건수는 scope=active 목록에서 센다.
   */
  async getArchivedOrderCounts(storeId: string, requesterInput: OrderRequesterInput) {
    const requester = this.normalizeRequester(requesterInput);
    await this.assertStoreOrderReadAccess(storeId, requester);
    const entries = await Promise.all(
      STORE_ORDER_ARCHIVED_STATUSES.map(async (status) => {
        const snap = await this.firestore
          .collection('orders')
          .where('storeId', '==', storeId)
          .where('status', '==', status)
          .count()
          .get();
        const count = snap.data().count;
        return [status, typeof count === 'number' ? count : 0] as const;
      }),
    );
    return {
      archivedStatusCounts: Object.fromEntries(entries) as Record<ArchivedOrderStatus, number>,
    };
  }

  private assertOrderListQuery(query: StoreOrdersQuery) {
    const narrowed = query.scope !== undefined || query.roundId !== undefined;
    if (narrowed && (query.userId || query.status || query.saleType || query.phone !== undefined)) {
      throw new BadRequestException('scope·roundId는 다른 조회 조건과 함께 쓸 수 없습니다.');
    }
    if (query.scope !== undefined && query.roundId !== undefined) {
      throw new BadRequestException('scope와 roundId는 함께 쓸 수 없습니다.');
    }
    if ((query.limit !== undefined || query.cursor !== undefined) && query.scope !== 'archive') {
      throw new BadRequestException('limit·cursor는 scope=archive에서만 쓸 수 있습니다.');
    }
  }

  private async readOrderCursor(storeId: string, cursor: unknown) {
    if (typeof cursor !== 'string' || !STORE_ORDER_ID_PATTERN.test(cursor)) {
      throw new BadRequestException('cursor 값이 올바르지 않습니다.');
    }
    const cursorSnap = await this.firestore.doc(`orders/${cursor}`).get();
    // 다른 매장 주문을 기준점으로 쓰지 못하게 같은 매장 주문만 받는다.
    if (!cursorSnap.exists || cursorSnap.data()?.['storeId'] !== storeId) {
      throw new BadRequestException('cursor 값이 올바르지 않습니다.');
    }
    return cursorSnap;
  }

  private async projectOrderList(docs: any, requester: OrderRequester) {
    if (requester.role === 'seller') {
      return docs.map((d: any) => projectSellerOrder({ id: d.id, ...d.data() }, 'list'));
    }
    return Promise.all(docs.map((d: any) => this.withRedeliveryPayment({ id: d.id, ...d.data() })));
  }

  // ── Public (storeId-free) ─────────────────────────────────────────────────

  async getOrderById(orderId: string, requesterInput: OrderRequesterInput) {
    const requester = this.normalizeRequester(requesterInput);
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists) throw new NotFoundException('주문을 찾을 수 없습니다.');
    const order = snap.data()!;

    await this.assertOrderReadAccess(order['storeId'], order, requester);
    if (requester.role === 'seller') {
      const withPayment = await this.withRedeliveryPayment({ id: orderId, ...order });
      return projectSellerOrder(withPayment, 'detail');
    }
    if (requester.role === 'driver') {
      // Same stage-based contact masking as the driver endpoints.
      const withPayment = await this.withRedeliveryPayment({ id: orderId, ...order });
      return projectDriverOrder(withPayment, requester.sub, 'detail');
    }
    const detail = await this.withReadModel(orderId, order, requester);
    // 고객 사유 종결 기능 스위치. 손님 화면은 이 값이 true일 때만 종결 전 경고를 보인다(없으면 꺼짐).
    const customerFaultClosureEnabled = isLegalGatedFeatureEnabled(
      this.config,
      CUSTOMER_FAULT_CLOSURE_ENABLED_ENV,
    );
    if (requester.role === 'admin') return { ...detail, customerFaultClosureEnabled };
    // 주문 뒤 배송지 변경(빠진 기능 6순위). 손님 화면은 이 값이 true일 때만 "배송지 변경"을 보인다.
    const canChangeDeliveryInfo = await this.canChangeDeliveryInfo(order, requester);
    return {
      ...withoutInternalClosureFields(detail),
      customerFaultClosureEnabled,
      canChangeDeliveryInfo,
    };
  }

  /**
   * 주문자 본인의 회차 주문을 지금 배송지 변경할 수 있는지(표시용). 변경 요청은 서비스가 트랜잭션에서 다시 판정한다.
   * 회차를 읽지 못하면 버튼을 숨긴다(주문 상세 조회는 실패시키지 않는다).
   */
  private async canChangeDeliveryInfo(
    order: Record<string, any>,
    requester: OrderRequester,
  ): Promise<boolean> {
    if (order['userId'] !== requester.sub || !isDeliveryInfoChangeableOrder(order)) return false;
    try {
      const roundSnap = await this.firestore.doc(`saleRounds/${order['roundId']}`).get();
      return isRoundOpenForDeliveryInfoChange(
        roundSnap.exists ? roundSnap.data() : null,
        order['storeId'],
        Date.now(),
      );
    } catch {
      return false;
    }
  }

  async getMyOrders(requesterId: string) {
    const snap = await this.firestore.collection('orders').where('userId', '==', requesterId).get();
    return Promise.all(
      snap.docs.map(async (d: any) =>
        withoutInternalClosureFields(await this.withRedeliveryPayment({ id: d.id, ...d.data() })),
      ),
    );
  }

  private async withReadModel(
    orderId: string,
    order: Record<string, any>,
    requester: OrderRequester,
  ) {
    const withPayment = await this.withRedeliveryPayment({ id: orderId, ...order });
    return this.withDeliveryPhotoUrl(orderId, withPayment, requester, order['deliveryPhotoUrl']);
  }

  async withRedeliveryPayment(order: Record<string, any>) {
    // 결제 확정이 멈췄는지만 참·거짓으로 알린다. 불일치 항목·상점 값·사유는 normalizeOrder가 뺀다.
    const normalized = { ...this.normalizeOrder(order), paymentOnHold: isPaymentHeld(order) };
    if (!isCurrentRedeliveryPaymentRequired(order)) {
      return {
        ...normalized,
        redeliveryPayment: resolveRedeliveryPaymentActionability({
          order,
          chargeExists: false,
        }),
      };
    }

    const chargeId = order['redeliveryChargeId'];
    if (typeof chargeId !== 'string' || chargeId.length === 0) {
      return {
        ...normalized,
        redeliveryPayment: resolveRedeliveryPaymentActionability({
          order,
          chargeExists: false,
        }),
      };
    }

    const chargeSnap = await this.firestore.doc(`orderCharges/${chargeId}`).get();
    return {
      ...normalized,
      redeliveryPayment: resolveRedeliveryPaymentActionability({
        order,
        chargeExists: chargeSnap.exists,
        charge: chargeSnap.exists ? chargeSnap.data() : undefined,
      }),
    };
  }

  private async assertStoreOrderReadAccess(storeId: string, requester: OrderRequester) {
    if (requester.role === 'admin') return;
    if (requester.role !== 'seller') {
      throw new ForbiddenException('판매자 주문 조회 권한이 없습니다.');
    }
    const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
    if (!storeSnap.exists || storeSnap.data()?.['ownerId'] !== requester.sub) {
      throw new ForbiddenException('해당 스토어 주문을 조회할 권한이 없습니다.');
    }
  }

  private normalizeRequester(requester: OrderRequesterInput): OrderRequester {
    return typeof requester === 'string' ? { sub: requester, role: 'consumer' } : requester;
  }

  private async assertOrderReadAccess(
    storeId: string,
    order: Record<string, any>,
    requester: OrderRequester,
  ) {
    if (requester.role === 'admin') return;
    if (requester.role === 'consumer' && order['userId'] === requester.sub) return;
    if (requester.role === 'driver') {
      await this.driverScope.assertAssignedReadAccess(order, requester.sub, storeId);
      return;
    }
    if (requester.role === 'seller') {
      const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
      if (storeSnap.exists && storeSnap.data()?.['ownerId'] === requester.sub) return;
    }
    throw new ForbiddenException('해당 주문을 조회할 권한이 없습니다.');
  }

  /**
   * 응답용 주문 모양. 저장된 배송 사진 주소(`deliveryPhotoUrl`)는 어떤 응답에도 그대로 싣지 않는다.
   * 거점 주문은 기사 앱이 만든 만료 없는 다운로드 토큰 URL이 저장돼 있어(2026-11-28 야간 감사 RULES-2),
   * 사진은 상세 조회에서만 {@link withDeliveryPhotoUrl}이 서명 URL로 새로 만든다.
   * 결제 멈춤·결제사 취소·확정 환불 표시는 불일치 항목과 환불 키를 담은 내부 기록이라 싣지 않는다.
   */
  private normalizeOrder(rawOrder: Record<string, any>): Record<string, any> {
    const {
      deliveryPhotoUrl: _storedPhotoUrl,
      paymentContextHold: _paymentContextHold,
      providerCancelledAt: _providerCancelledAt,
      finalizationRefund: _finalizationRefund,
      ...order
    } = rawOrder;
    if (Array.isArray(order['orderItems']) && order['orderItems'].length > 0) {
      return {
        ...order,
        orderItems: order['orderItems'].map((item: Record<string, any>) => {
          const { lineAmount, ...normalized } = item;
          return {
            ...normalized,
            subtotalAmount:
              item['subtotalAmount'] ??
              lineAmount ??
              (typeof item['unitPrice'] === 'number' && typeof item['quantity'] === 'number'
                ? item['unitPrice'] * item['quantity']
                : null),
          };
        }),
      };
    }
    return {
      ...order,
      orderItems: [
        {
          productId: order['productId'],
          productName: order['productName'],
          productImageUrl: order['productImageUrl'] ?? null,
          unitPrice:
            typeof order['totalAmount'] === 'number' && typeof order['quantity'] === 'number'
              ? Math.max(0, order['totalAmount'] - (order['deliveryFee'] ?? 0)) / order['quantity']
              : null,
          quantity: order['quantity'] ?? 1,
          subtotalAmount:
            typeof order['totalAmount'] === 'number'
              ? order['totalAmount'] - (order['deliveryFee'] ?? 0)
              : null,
        },
      ],
    };
  }

  private async withDeliveryPhotoUrl(
    orderId: string,
    order: Record<string, any>,
    requester: OrderRequester,
    storedPhotoUrl: unknown,
  ) {
    const normalized = this.normalizeOrder(order);
    const isRoundDirect =
      order['schemaVersion'] === 2 &&
      typeof order['roundId'] === 'string' &&
      order['deliveryMethod'] === 'direct';
    if (!isRoundDirect) return this.withLegacyDeliveryPhotoUrl(orderId, normalized, storedPhotoUrl);

    const privatePhotoOrder = normalized;
    if (!['DELIVERED', 'REVIEWED'].includes(order['status'])) {
      return privatePhotoOrder;
    }
    const photoId = Array.isArray(order['deliveryPhotoIds'])
      ? order['deliveryPhotoIds'].find(
          (value: unknown): value is string => typeof value === 'string' && value.length > 0,
        )
      : null;
    if (!photoId || !this.storage) return privatePhotoOrder;

    const signed = await this.storage.createDeliveryPhotoReadUrl({
      storeId: order['storeId'],
      orderId,
      photoId,
      requesterId: requester.sub,
      requesterRole: requester.role,
    });
    return { ...privatePhotoOrder, deliveryPhotoUrl: signed.url };
  }

  /**
   * 거점(legacy) 주문의 배송 사진. 손님 화면처럼 배송 완료·후기 작성 상태에서만, 저장된 URL이 이 주문의
   * 거점 사진 경로일 때 그 경로의 서명 URL(15분)을 싣는다. 저장된 다운로드 토큰 URL은 내보내지 않고,
   * 경로가 맞지 않거나 Storage가 없으면 사진 없이 돌려준다. 서명 실패는 우회하지 않고 그대로 실패한다.
   */
  private async withLegacyDeliveryPhotoUrl(
    orderId: string,
    normalized: Record<string, any>,
    storedPhotoUrl: unknown,
  ) {
    if (!['DELIVERED', 'REVIEWED'].includes(normalized['status'])) return normalized;
    const path = legacyDeliveryPhotoPathForOrder(storedPhotoUrl, orderId);
    if (!path || !this.storage) return normalized;
    const url = await this.storage.createLegacyDeliveryPhotoReadUrl(path);
    return { ...normalized, deliveryPhotoUrl: url };
  }
}

/**
 * 손님 응답에서 고객 사유 종결의 내부 기록(판매자 연락 메모·처리자)을 뺀다.
 * 종결 사유·보류 시각·재배송비·종결 시각만 남긴다.
 */
function withoutInternalClosureFields<T extends Record<string, any>>(order: T): T {
  const closure = order['customerFaultClosure'];
  if (!closure || typeof closure !== 'object') return order;
  const { memo: _memo, actorId: _actorId, actorRole: _actorRole, ...visible } = closure;
  return { ...order, customerFaultClosure: visible };
}
