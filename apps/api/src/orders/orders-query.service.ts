import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RoundPackageLabelRow, RoundPackingRow, RoundTagTextRow } from '@greenhub/shared';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import {
  CUSTOMER_FAULT_CLOSURE_ENABLED_ENV,
  isLegalGatedFeatureEnabled,
} from '../config/runtime-config';
import { FirestoreService } from '../firestore/firestore.service';
import { StorageService } from '../firestore/storage.service';
import { resolveRedeliveryFeeActions } from './_lib/redelivery-fee-actions';
import { refundedPaymentAmount } from './_lib/unrefunded-payment';
import {
  STORE_ORDER_ACTIVE_STATUSES,
  STORE_ORDER_ARCHIVED_STATUSES,
  STORE_ORDER_ID_PATTERN,
} from './dto/query-orders.dto';
import { projectConsumerOrder } from './consumer-order-read-model';
import { legacyDeliveryPhotoPathForOrder } from './delivery-photo-url';
import { projectDriverOrder } from './driver-order-read-model';
import { isDeliveryPhotoRetentionEnded } from './delivery-photo-retention';
import { DriverOrderScopeService } from './driver-order-scope.service';
import { canCustomerCancelOrder, needsRoundForCustomerCancel } from './order-cancellation-state';
import {
  isDeliveryInfoChangeableOrder,
  isRoundOpenForDeliveryInfoChange,
} from './round-order-delivery-info.service';
import {
  isCurrentRedeliveryPaymentRequired,
  resolveRedeliveryPaymentActionability,
} from './redelivery-resume-gate';
import {
  projectRoundPackageLabel,
  projectRoundPackingRow,
  projectRoundTagTexts,
  type RoundOrderDocument,
  selectPackableRoundOrders,
} from './round-packing-read-model';
import {
  matchesSellerPhoneSearch,
  normalizeSellerPhoneSearch,
  projectSellerOrder,
  SELLER_PHONE_SEARCH_MIN_DIGITS,
} from './seller-order-read-model';
import {
  SELLER_ORDER_SEARCH_MAX_LENGTH,
  SELLER_ORDER_SEARCH_MIN_LENGTH,
  sellerOrderSearchMatcher,
} from './seller-order-search';

type OrderRequester = Pick<JwtPayload, 'sub' | 'role'>;
type OrderRequesterInput = OrderRequester | string;

export interface StoreOrdersQuery {
  userId?: string;
  status?: string;
  saleType?: string;
  phone?: string;
  /** 전화번호나 배송 주소로 찾기(목록 응답에 두 값을 싣지 않고 서버에서만 견준다). */
  search?: string;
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

/** 매장 주문 목록에서 택 문구를 뺀다. 사람 이름이 들어갈 수 있어 상세와 포장 화면에서만 보인다. */
function withoutTagTexts(order: Record<string, any>): Record<string, any> {
  if (!Array.isArray(order['orderItems'])) return order;
  return {
    ...order,
    orderItems: order['orderItems'].map((item: Record<string, any>) => {
      const { tagTexts: _tagTexts, ...rest } = item;
      return rest;
    }),
  };
}

export type ArchivedOrderStatus = (typeof STORE_ORDER_ARCHIVED_STATUSES)[number];

@Injectable()
export class OrdersQueryService {
  private readonly logger = new Logger(OrdersQueryService.name);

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
    if (requester.role === 'seller') return this.readSellerOrderDetail(orderId, order, requester);
    return this.withAdminActions(
      orderId,
      order,
      await this.withReadModel(orderId, order, requester),
    );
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
    const orders = await this.readPackableRoundOrders(storeId, roundId, requesterInput);
    return orders.map(projectRoundPackageLabel).filter((row) => row !== null);
  }

  /**
   * 회차 문구 택 목록(판매자·관리자). 포장 라벨과 같은 유효 주문에서 택 문구만 화분마다 한 줄로 준다.
   * 주문번호 → 주문 안의 상품 → 화분 순.
   */
  async getRoundTagTexts(
    storeId: string,
    roundId: unknown,
    requesterInput: OrderRequesterInput,
  ): Promise<RoundTagTextRow[]> {
    const orders = await this.readPackableRoundOrders(storeId, roundId, requesterInput);
    return orders.flatMap(projectRoundTagTexts);
  }

  /**
   * 회차 포장 목록(판매자·관리자). 포장 라벨과 같은 주문을 라벨 문구가 없어도 모두 주고, 취소가 진행 중인
   * 주문은 빼지 않고 cancelling으로 알린다. 전화번호는 싣지 않는다(주문 상세에서 읽는다). 주문번호 순.
   */
  async getRoundPackingList(
    storeId: string,
    roundId: unknown,
    requesterInput: OrderRequesterInput,
  ): Promise<RoundPackingRow[]> {
    const orders = await this.readPackableRoundOrders(storeId, roundId, requesterInput);
    return orders.map(projectRoundPackingRow);
  }

  /** 포장 라벨·문구 택·포장 목록이 같이 쓰는 회차 주문 읽기: 매장 권한·roundId 확인, 제외 상태, 정렬. */
  private async readPackableRoundOrders(
    storeId: string,
    roundId: unknown,
    requesterInput: OrderRequesterInput,
  ): Promise<RoundOrderDocument[]> {
    const requester = this.normalizeRequester(requesterInput);
    await this.assertStoreOrderReadAccess(storeId, requester);
    if (typeof roundId !== 'string' || !STORE_ORDER_ID_PATTERN.test(roundId)) {
      throw new BadRequestException('roundId가 올바르지 않습니다.');
    }
    // 회차 주문 목록과 같은 storeId·roundId 같음 조건(기존 색인)만 쓴다.
    const snap = await this.firestore
      .collection('orders')
      .where('storeId', '==', storeId)
      .where('roundId', '==', roundId)
      .get();
    const docs = snap.docs as Array<{ id: string; data(): Record<string, any> }>;
    return selectPackableRoundOrders(docs.map((doc) => ({ id: doc.id, order: doc.data() })));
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

    const matchesSearch =
      query.search === undefined ? null : sellerOrderSearchMatcher(query.search);
    if (query.search !== undefined && matchesSearch === null) {
      throw new BadRequestException(
        `검색어는 ${SELLER_ORDER_SEARCH_MIN_LENGTH}~${SELLER_ORDER_SEARCH_MAX_LENGTH}자여야 합니다.`,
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
    const docs = snap.docs.filter(
      (d: any) =>
        (phoneDigits === null || matchesSellerPhoneSearch(d.data(), phoneDigits)) &&
        (matchesSearch === null || matchesSearch(d.data())),
    );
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
    const filtered = [query.userId, query.status, query.saleType].some(Boolean);
    if (narrowed && (filtered || query.phone !== undefined || query.search !== undefined)) {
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
    const orders: Array<Record<string, any>> = await Promise.all(
      docs.map((d: any) => this.withRedeliveryPayment({ id: d.id, ...d.data() })),
    );
    return orders.map(withoutTagTexts);
  }

  // ── Public (storeId-free) ─────────────────────────────────────────────────

  async getOrderById(orderId: string, requesterInput: OrderRequesterInput) {
    const requester = this.normalizeRequester(requesterInput);
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists) throw new NotFoundException('주문을 찾을 수 없습니다.');
    const order = snap.data()!;

    await this.assertOrderReadAccess(order['storeId'], order, requester);
    if (requester.role === 'seller') return this.readSellerOrderDetail(orderId, order, requester);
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
    if (requester.role === 'admin') {
      return { ...this.withAdminActions(orderId, order, detail), customerFaultClosureEnabled };
    }
    const actions = await this.readCustomerActions(order);
    const refundedAmount = await this.readRefundedAmount(orderId, order);
    return {
      ...projectConsumerOrder(detail),
      customerFaultClosureEnabled,
      ...actions,
      ...(refundedAmount === null ? {} : { refundedAmount }),
    };
  }

  /**
   * 취소된 주문의 본 결제에서 환불이 끝난 금액. 결제한 주문이었는지 손님 화면이 알 수 있게 한다. 취소되지 않은 주문은
   * 결제 기록을 읽지 않고, 읽지 못해도 주문 상세 조회는 실패시키지 않는다.
   */
  private async readRefundedAmount(
    orderId: string,
    order: Record<string, any>,
  ): Promise<number | null> {
    if (order['status'] !== 'CANCELLED') return null;
    try {
      const snap = await this.firestore.doc(`payments/${orderId}`).get();
      return refundedPaymentAmount(snap.exists ? snap.data() : null, orderId);
    } catch {
      return null;
    }
  }

  /** 관리자 상세에 재배송비로 할 수 있는 일을 싣는다(판매자 상세는 projectSellerOrder가 싣는다). */
  private withAdminActions(
    orderId: string,
    order: Record<string, any>,
    detail: Record<string, any>,
  ): Record<string, any> {
    const feeActions = resolveRedeliveryFeeActions(
      { ...order, id: orderId },
      detail['redeliveryPayment'],
      Date.now(),
    );
    return feeActions ? { ...detail, redeliveryFeeActions: feeActions } : detail;
  }

  /**
   * 주문자가 지금 직접 할 수 있는 일(표시용). 실제 요청은 각 서비스가 트랜잭션에서 다시 판정한다.
   * - canChangeDeliveryInfo: 주문 뒤 배송지 변경. 회차를 읽지 못하면 false다.
   * - canCancel: 직접 취소. 회차를 읽지 못하면 칸을 싣지 않고, 화면은 이 칸이 없던 때처럼 주문 상태로 정한다.
   * 회차를 읽지 못해도 주문 상세 조회는 실패시키지 않는다.
   */
  private async readCustomerActions(
    order: Record<string, any>,
  ): Promise<{ canChangeDeliveryInfo: boolean; canCancel?: boolean }> {
    const deliveryInfoChangeable = isDeliveryInfoChangeableOrder(order);
    let round: Record<string, any> | null = null;
    if (deliveryInfoChangeable || needsRoundForCustomerCancel(order)) {
      try {
        const roundSnap = await this.firestore.doc(`saleRounds/${order['roundId']}`).get();
        round = roundSnap.exists ? (roundSnap.data() ?? null) : null;
      } catch {
        return { canChangeDeliveryInfo: false };
      }
    }
    const now = Date.now();
    return {
      canChangeDeliveryInfo:
        deliveryInfoChangeable && isRoundOpenForDeliveryInfoChange(round, order['storeId'], now),
      canCancel: canCustomerCancelOrder(order, round, now),
    };
  }

  async getMyOrders(requesterId: string) {
    const snap = await this.firestore.collection('orders').where('userId', '==', requesterId).get();
    return Promise.all(
      snap.docs.map(async (d: any) =>
        projectConsumerOrder(await this.withRedeliveryPayment({ id: d.id, ...d.data() })),
      ),
    );
  }

  /**
   * 판매자 주문 상세. 배송이 끝난 주문은 도착 사진의 서명 URL을 함께 싣는다. 사진은 있는데 주소를 만들지 못하면
   * `deliveryPhotoUrl: null`로 알리고 주문 상세 조회는 실패시키지 않는다. 사진이 없으면 칸을 싣지 않는다.
   * 보관 기간이 지났으면 `deliveryPhotoRetentionEnded: true`를 더한다. 분쟁 등으로 남겨 둔 사진은 그 뒤에도 읽히므로
   * 주소는 그대로 만들고, 화면이 사진을 읽지 못했을 때 까닭을 말하는 데 쓴다.
   */
  private async readSellerOrderDetail(
    orderId: string,
    order: Record<string, any>,
    requester: OrderRequester,
  ): Promise<Record<string, any>> {
    const withPayment = await this.withRedeliveryPayment({ id: orderId, ...order });
    const detail = projectSellerOrder(withPayment, 'detail');
    const retention = isDeliveryPhotoRetentionEnded(order, Date.now())
      ? { deliveryPhotoRetentionEnded: true }
      : {};
    try {
      const { deliveryPhotoUrl } = await this.withDeliveryPhotoUrl(
        orderId,
        order,
        requester,
        order['deliveryPhotoUrl'],
      );
      return deliveryPhotoUrl ? { ...detail, deliveryPhotoUrl, ...retention } : detail;
    } catch {
      this.logger.warn(`판매자 주문 상세의 도착 사진 주소를 만들지 못함: ${orderId}`);
      return { ...detail, deliveryPhotoUrl: null, ...retention };
    }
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
    const normalized = this.normalizeOrder(order);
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
   */
  private normalizeOrder(rawOrder: Record<string, any>): Record<string, any> {
    const { deliveryPhotoUrl: _storedPhotoUrl, ...order } = rawOrder;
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
