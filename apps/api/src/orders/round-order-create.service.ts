import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseFeatureFlags, type TagText } from '@greenhub/shared';
import { createHash } from 'crypto';
import { DocumentReads } from '../common/firestore/document-reads';
import { toFirestoreData } from '../common/firestore/firestore-data';
import { FirestoreService } from '../firestore/firestore.service';
import { isPaymentHeld } from '../payments/_lib/payment-context-hold';
import { paymentOnHoldRejection } from '../payments/_lib/payment-on-hold-rejection';
import { isProviderCancelled } from '../payments/_lib/provider-cancellation';
import {
  INVISIBLE_FORMAT_CHARACTERS,
  toSingleLineText,
} from '../notifications/notification-templates';
import { RetentionService } from '../retention/retention.service';
import type { CreateOrderDto } from './dto/create-order.dto';
import {
  CANCELLED_BEFORE_PAYMENT_FIELD,
  isOrderCancelledOrCancelling,
} from './order-cancellation-state';
import { type CustomerReservationDocs, OrderCapacityService } from './order-capacity.service';
import { OrderOpsAlertsService } from './order-ops-alerts.service';
import { RoundWriteQueueService } from './round-write-queue.service';
import { normalizeKoreanMobilePhone } from './_lib/korean-mobile-phone';
import {
  collectOptionStockLines,
  type OptionStockLine,
  normalizeGift,
  resolvePackageLabel,
  resolveSelectedOptions,
  resolveTagTexts,
} from './_lib/round-order-extras';
import {
  isFinalizationRefundUnfinished,
  readFinalizationRefund,
} from '../payments/_lib/refund-ownership';
import { assertStoreAcceptsOrders } from '../stores/store-availability';

/**
 * 같은 결제 시도 ID 재요청이 기존 주문을 더는 이어 쓸 수 없을 때의 409 코드(C-02, 2026-12-05).
 *
 * 앱은 결제창을 닫거나 취소해도 주문 내용이 같으면 같은 결제 시도 ID를 다시 보낸다(예약이 시도마다
 * 쌓이지 않게). 기존 주문이 결제 대기(PENDING)이고 예약이 HELD·만료 전일 때만 그 주문을 돌려준다.
 * 이미 취소·만료된 주문을 돌려주면 그 주문에 결제가 승인돼 자동 환불되므로, 이 코드로 거절하고 앱이 새 결제
 * 시도 ID로 한 번 다시 주문한다. 이미 결제한 주문은 `CHECKOUT_ATTEMPT_PAID`다.
 * 소비자 앱 `apps/consumer/src/lib/checkout-attempt.ts`가 같은 문자열을 쓴다.
 */
export const CHECKOUT_ATTEMPT_ENDED_CODE = 'CHECKOUT_ATTEMPT_ENDED';
export const CHECKOUT_ATTEMPT_ENDED_MESSAGE =
  '이전 결제 시도가 끝나 새로 주문해야 합니다. 다시 결제해 주세요.';

/**
 * 같은 결제 시도의 주문이 이미 결제돼 있을 때의 409 코드(2026-12-24). `CHECKOUT_ATTEMPT_ENDED`로 답하면 앱이
 * 자동으로 새 주문을 만들어, 결제한 줄 모르고 다시 누른 손님이 두 번 결제한다.
 */
export const CHECKOUT_ATTEMPT_PAID_CODE = 'CHECKOUT_ATTEMPT_PAID';
export const CHECKOUT_ATTEMPT_PAID_MESSAGE =
  '이미 결제를 마친 주문이에요. 주문 내역에서 확인해 주세요.';

/**
 * 같은 회차에 같은 상품·옵션의 다른 주문이 있을 때의 409 코드(2026-12-24). 새로고침·다른 기기처럼 결제 시도 ID가
 * 바뀐 재주문과, 다른 탭에서 결제한 뒤 예전 시도를 이어 쓰는 요청은 위 두 코드로 막지 못한다. 겹친 주문을 `orders`에 모두 실어 앱이 손님에게 확인받고,
 * 확인한 주문과 그때의 결제 상태를 `acknowledgedOrders`로 다시 보내면 주문한다.
 */
export const SAME_ITEM_ORDER_EXISTS_CODE = 'SAME_ITEM_ORDER_EXISTS';
export const SAME_ITEM_ORDER_EXISTS_MESSAGE =
  '이미 결제한 상품이에요. 주문 내역에서 확인해 주세요.';

/**
 * 결제하지 않은 예약의 반복 만료 제한(2026-12-25). 같은 고객이 같은 회차에서 결제 없이 만료된 예약이 이 수만큼
 * 쌓이면, 마지막 만료부터 정한 시간 동안 새 예약을 잡지 못한다. 카드 실패와 스스로 한 취소는 여기서 세지 않는다.
 */
export const UNPAID_EXPIRY_LIMIT = 3;
export const UNPAID_EXPIRY_BLOCK_MS = 60 * 60_000;
export const UNPAID_EXPIRY_LIMIT_MESSAGE =
  '결제하지 않은 주문이 여러 번 만료돼 잠시 주문할 수 없어요. 1시간 뒤에 다시 시도하거나 전화로 문의해 주세요.';

/**
 * 결제하지 않고 오래 잡았다가 스스로 취소한 예약의 반복 제한(2026-12-26). 같은 고객이 같은 회차에서 결제하지 않은 채
 * 정한 시간을 넘겨 잡았다가 취소한 예약이 이 수만큼 쌓이면, 마지막 취소부터 정한 시간 동안 새 예약을 잡지 못한다.
 * 만료 제한과 따로 센다.
 */
export const UNPAID_CANCEL_LIMIT = 6;
export const UNPAID_CANCEL_MIN_HELD_MS = 10 * 60_000;
export const UNPAID_CANCEL_BLOCK_MS = 60 * 60_000;
export const UNPAID_CANCEL_LIMIT_MESSAGE =
  '결제하지 않은 주문을 여러 번 취소해 잠시 주문할 수 없어요. 1시간 뒤에 다시 시도하거나 전화로 문의해 주세요.';

/** 결제 시도 키(`checkout:<결제 시도 ID>`)의 앞부분. 늦은 결제가 다시 잡은 예약은 이 모양이 아니다. */
const CHECKOUT_KEY_PREFIX = 'checkout:';

/** 결제 전이거나, 손님에게 남은 것 없이 끝난 주문 상태. */
const UNPAID_OR_ENDED_STATUSES: readonly unknown[] = ['PENDING', 'CANCELLED', 'CLOSED_UNDELIVERED'];
/** 취소가 환불 단계에 있다. 결제한 주문만 이 단계를 거친다(round-order-lifecycle.service.ts). */
const REFUND_IN_PROGRESS_STATUSES: readonly unknown[] = ['REFUNDING', 'REFUND_FAILED'];

/**
 * 결제한 돈이 주문에 남아 있는지. 주문이 살아 있거나, 상태는 결제 대기·취소여도 환불이 끝나지 않았으면 그렇다.
 */
function isPaidAndUnfinished(order: Record<string, any>): boolean {
  return (
    !UNPAID_OR_ENDED_STATUSES.includes(order['status']) ||
    REFUND_IN_PROGRESS_STATUSES.includes(order['cancellation']?.['status']) ||
    isFinalizationRefundUnfinished(order)
  );
}

/**
 * 같은 상품을 다시 주문할 때 손님에게 알릴 주문인지. 취소·환불이 시작됐거나 종결된 주문은 다시 사는 것이
 * 정상이라 null이다. 결제 대기는 예약이 만료됐어도 늦게 결제가 확인될 수 있어 `pending`이다. 결제사에서 전액 취소된
 * 주문은 돈이 남아 있지 않아 null이다.
 */
function liveOrderPaymentState(order: Record<string, any>): 'paid' | 'pending' | null {
  if (
    isOrderCancelledOrCancelling(order) ||
    readFinalizationRefund(order) ||
    isProviderCancelled(order)
  ) {
    return null;
  }
  if (order['status'] === 'PENDING') return 'pending';
  return isPaidAndUnfinished(order) ? 'paid' : null;
}

/**
 * 결제 없이 시간이 지나 닫힌 주문인지. 닫힌 뒤 결제가 확인되면 상태가 살아나거나 환불·취소 기록이 남는다.
 * 보는 기록은 늦은 결제 확인(payments.service.ts `isLatePaymentCheckDue`)과 같다. `latePaymentRefundedAt`만
 * 남은 주문은 `finalizationRefund`가 생기기 전의 환불이다.
 * 결제 문서가 있는지는 부르는 쪽(`readUnpaid`)이 함께 본다.
 * 닫힌 까닭은 처음 닫힌 때의 것으로 본다. 닫힌 뒤 요청한 취소가 결제 없이 끝났으면 그대로 시간 초과다.
 */
function isUnpaidTimeout(order: Record<string, any>): boolean {
  return (
    order['status'] === 'CANCELLED' &&
    order['cancelReason'] === 'timeout' &&
    (order['cancellation'] == null || isCancellationWithoutPayment(order)) &&
    readFinalizationRefund(order) === null &&
    !order['latePaymentRefundedAt'] &&
    // 닫힌 뒤 확인된 결제가 멈췄거나 결제사에서 취소됐다. 손님은 결제했다.
    !isPaymentHeld(order) &&
    !isProviderCancelled(order)
  );
}

/** 결제 전에 끝난 취소인지. 그 뒤 확인된 결제가 있는지는 결제 문서로 따로 본다(`readUnpaid`). */
function isCancellationWithoutPayment(order: Record<string, any>): boolean {
  return (
    order['cancellation']?.['status'] === 'COMPLETED' &&
    Boolean(order[CANCELLED_BEFORE_PAYMENT_FIELD])
  );
}

/** 회차 상품과 고른 옵션을 비교하는 값. 옵션 순서와 수량은 보지 않는다. */
function roundItemOptionKey(
  roundItemId: unknown,
  selectedOptions: ReadonlyArray<{ groupId?: unknown; choiceId?: unknown }> | null | undefined,
): string {
  const options = (selectedOptions ?? []).map((option) =>
    JSON.stringify([option.groupId, option.choiceId]),
  );
  return JSON.stringify([roundItemId, options.sort()]);
}

type DocRef = ReturnType<FirestoreService['doc']>;

type CheckoutRequest = {
  storeId: string;
  userId: string;
  orderId: string;
  orderRef: ReturnType<FirestoreService['doc']>;
  dto: CreateOrderDto;
};

type CustomerOrderDocs = Array<{ id: string; data(): any }>;

@Injectable()
export class RoundOrderCreateService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly capacity: OrderCapacityService,
    private readonly retention: RetentionService,
    // 설정이 없으면(테스트 생성 등) 비교 기능은 모두 꺼진 것으로 본다.
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly queue: RoundWriteQueueService = new RoundWriteQueueService(),
    @Optional() private readonly orderOpsAlerts?: OrderOpsAlertsService,
  ) {}

  async create(storeId: string, userId: string, dto: CreateOrderDto) {
    this.assertRequest(dto);
    const deliveryPhone = normalizeKoreanMobilePhone(dto.deliveryPhone);
    if (!deliveryPhone) {
      throw new BadRequestException(
        '받는 분 휴대폰 번호를 확인해 주세요. 휴대폰 번호만 받을 수 있어요(예: 010-1234-5678).',
      );
    }
    const requestId = dto.clientOrderRequestId!;
    const orderId = this.stableId(storeId, userId, requestId);
    const payloadHash = this.payloadHash(storeId, userId, dto);
    // 선물(받는 분 이름·휴대폰 등 개인정보)은 GREENHUB_FEATURES에 gift가 켜졌을 때만 저장한다.
    // 꺼져 있으면 옛 앱 호환을 위해 거부하지 않고 조용히 버린다.
    const gift = this.isGiftEnabled() ? normalizeGift(dto.gift) : null;
    // 포장 라벨 문구: 선물이면 보내는 분 이름, 아니면 고객이 넣은 문구(없으면 라벨 없음).
    const packageLabel = resolvePackageLabel(dto.packageLabel, gift);
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    const request: CheckoutRequest = { storeId, userId, orderId, orderRef, dto };
    let result: Record<string, unknown> | null = null;
    let created = false;

    const prechecked = await this.precheck(request);
    const write = () =>
      this.firestore.runTransaction(async (tx: any) => {
        const reads = DocumentReads.inTransaction(tx);
        const reservationRefs = this.capacity.checkoutDocumentRefs(
          this.reservationInput(request, prechecked.optionStock),
        );
        await reads.load([
          ...this.ownDocumentRefs(request),
          ...reservationRefs.own,
          ...prechecked.productRefs,
          ...prechecked.unpaidCheckRefs,
        ]);
        const existingSnap = await reads.get(orderRef);
        if (existingSnap.exists) {
          const existing = existingSnap.data() as Record<string, any>;
          if (existing['clientOrderPayloadHash'] !== payloadHash) {
            throw new ConflictException('같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.');
          }
          // 주문 ID는 고객 ID로 만들므로(stableId) 여기까지 온 주문은 이 고객의 것이다.
          await this.assertCheckoutAttemptReusable(reads, orderId, existing);
          // 처음 주문한 뒤 다른 탭에서 같은 상품을 결제했을 수 있어, 결제 정보를 주기 전에 다시 본다.
          this.assertNoUnacknowledgedSameItemOrder(
            await this.readCustomerOrders(reads, request),
            { orderId, storeId, items: existing['orderItems'] },
            dto.acknowledgedOrders,
          );
          result = this.response(existing);
          created = false;
          return;
        }

        // 여러 주문이 함께 고치는 문서(회차·회차 상품·재고·주문번호 카운터)는 마지막에 읽어 짧게 잡는다.
        const counter = this.orderCounterRef();
        const [, customerOrders, customerReservations] = await Promise.all([
          reads.load([counter.ref, ...reservationRefs.shared]),
          this.readCustomerOrders(reads, request),
          this.readCustomerReservations(reads, request),
        ]);
        // 줄을 서기 전에 본 값은 쓰지 않고, 이 트랜잭션에서 읽은 값으로 처음부터 다시 판정한다.
        const { optionPricing, optionStock } = await this.resolveCheckout(
          reads,
          request,
          customerOrders,
        );
        const storeSnap = await reads.get(this.firestore.doc(`stores/${storeId}`));
        const userSnap = await reads.get(this.firestore.doc(`users/${userId}`));
        const counterSnap = await reads.get(counter.ref);
        const orderCounter = {
          ...counter,
          seq: (counterSnap.exists ? counterSnap.data()?.['seq'] : 0) + 1,
        };
        const reservation = await this.capacity.reserveCheckoutInTransaction(
          tx,
          this.reservationInput(request, optionStock),
          {
            reads,
            customerReservations,
            // 마감·한도 안내가 먼저 보이도록 예약 판정 뒤, 쓰기 전에 본다.
            beforeWrite: () => this.assertUnpaidHoldLimits(reads, request, customerReservations),
          },
        );
        const roundItems = reservation.items.map((item) => {
          const option = optionPricing.byRoundItemId.get(item.roundItemId);
          const unitPrice = item.unitPrice + (option?.priceDelta ?? 0);
          return {
            roundItemId: item.roundItemId,
            productId: item.productId,
            productName: item.productName,
            productImageUrl: item.productImageUrl,
            unitPrice,
            quantity: item.quantity,
            subtotalAmount: unitPrice * item.quantity,
            ...(option && option.selected.length > 0 ? { selectedOptions: option.selected } : {}),
            ...(option && option.tagTexts.length > 0 ? { tagTexts: option.tagTexts } : {}),
          };
        });

        const now = this.firestore.Timestamp.now();
        const orderNumber = `${orderCounter.yyyymmdd}-${String(orderCounter.seq).padStart(6, '0')}`;
        const user = userSnap.data() as Record<string, any> | undefined;
        const store = storeSnap.data() as Record<string, any>;
        const buyerName = resolveOrderBuyerName(user, userId);
        const totalAmount = roundItems.reduce((sum, item) => sum + item.subtotalAmount, 0);
        const order = {
          id: orderId,
          orderNumber,
          clientOrderRequestId: requestId,
          clientOrderPayloadHash: payloadHash,
          storeId,
          userId,
          productId: roundItems[0].productId,
          productName: roundItems[0].productName,
          buyerName,
          buyerPhone: user?.['phone'] ?? null,
          sellerPhone: store['phone'] ?? null,
          address: [dto.deliveryAddress.address, dto.deliveryAddress.addressDetail]
            .filter(Boolean)
            .join(' '),
          quantity: reservation.itemQuantityTotal,
          saleType: 'normal',
          status: 'PENDING',
          deliveryMethod: 'direct',
          deliveryFee: 0,
          deliveryAddress: dto.deliveryAddress,
          deliveryPhone,
          requestNote: normalizeRequestNote(dto.requestNote),
          requestedDeliveryDate: dto.requestedDeliveryDate ?? null,
          schemaVersion: 2,
          roundId: dto.roundId,
          reservationId: reservation.id,
          orderItems: roundItems,
          // 보내지 않은 선택 칸(undefined)은 빼고 저장해요.
          acquisition: dto.acquisition ? toFirestoreData(dto.acquisition) : null,
          totalAmount,
          ...(gift ? { gift } : {}),
          ...(packageLabel ? { packageLabel } : {}),
          createdAt: now,
          updatedAt: now,
        };
        tx.set(orderCounter.ref, { seq: orderCounter.seq, updatedAt: now }, { merge: true });
        tx.set(orderRef, order);
        await this.retention.saveRecord({
          id: `${orderId}:contract`,
          purpose: 'LEGAL_ORDER',
          basisAt: this.toDate(now),
          metadata: {
            orderId,
            storeId,
            userId,
            recordTypes: ['CONTRACT', 'SUPPLY'],
            amount: totalAmount,
            orderStatus: 'PENDING',
          },
          transaction: tx,
        });
        result = this.response(order);
        created = true;
      });

    // 이미 만든 주문을 돌려주는 요청은 회차 문서를 고치지 않으므로 줄을 서지 않는다.
    if (prechecked.existing) await write();
    else await this.queue.run(write, { customerId: userId });
    // 저장이 끝난 뒤에 알리고 응답은 기다리지 않는다(실패해도 throw하지 않는다).
    if (created) void this.orderOpsAlerts?.roundFilledWithUnpaidHolds(dto.roundId!);

    return result!;
  }

  /**
   * 줄을 서기 전에 트랜잭션 없이 같은 판정을 해 본다. 받을 수 없는 주문(마감 등)은 여기서 끝내, 먼저 온 주문이
   * 기다리는 줄과 회차 문서를 붙잡지 않게 한다. 통과하면 트랜잭션이 한 번에 읽을 문서를 알려 준다.
   */
  private async precheck(request: CheckoutRequest) {
    const { dto } = request;
    const reads = DocumentReads.outsideTransaction();
    const refs = this.capacity.checkoutDocumentRefs(this.reservationInput(request, []));
    const [, customerOrders, customerReservations] = await Promise.all([
      reads.load([
        ...this.ownDocumentRefs(request),
        ...refs.own,
        ...refs.shared,
        // 회차 상품을 읽어야 상품을 알지만, 대개 요청에 적힌 상품이라 함께 읽어 둔다.
        ...(dto.productId ? [this.firestore.doc(`products/${dto.productId}`)] : []),
      ]),
      this.readCustomerOrders(reads, request),
      this.readCustomerReservations(reads, request),
    ]);
    const existing = { existing: true, productRefs: [], unpaidCheckRefs: [], optionStock: [] };
    if ((await reads.get(request.orderRef)).exists) return existing;
    try {
      return {
        existing: false,
        ...(await this.precheckNewOrder(reads, request, customerOrders, customerReservations)),
      };
    } catch (error) {
      // 주문을 읽은 뒤 같은 시도의 앞 요청이 마지막 자리를 잡고 끝났으면, 거절하지 않고 그 주문을 돌려준다.
      if (error instanceof HttpException && (await request.orderRef.get()).exists) return existing;
      throw error;
    }
  }

  private async precheckNewOrder(
    reads: DocumentReads,
    request: CheckoutRequest,
    customerOrders: CustomerOrderDocs,
    customerReservations: CustomerReservationDocs,
  ) {
    const { optionPricing, optionStock } = await this.resolveCheckout(
      reads,
      request,
      customerOrders,
    );
    await this.capacity.assertCheckoutReservable(
      reads,
      this.reservationInput(request, optionStock),
      customerReservations,
    );
    // 마감·한도 안내가 먼저 보이도록 예약 판정 뒤에 본다.
    await this.assertUnpaidHoldLimits(reads, request, customerReservations);
    return {
      unpaidCheckRefs: [
        ...this.unpaidExpiryCandidates(request, customerReservations),
        ...this.unpaidCancelCandidates(request, customerReservations),
      ].flatMap(({ orderRef, paymentRef }) => [orderRef, paymentRef]),
      productRefs: optionPricing.productIds.map((id) => this.firestore.doc(`products/${id}`)),
      optionStock,
    };
  }

  private async assertUnpaidHoldLimits(
    reads: DocumentReads,
    request: CheckoutRequest,
    customerReservations: CustomerReservationDocs,
  ) {
    await this.assertUnpaidExpiryLimit(reads, request, customerReservations);
    await this.assertUnpaidCancelLimit(reads, request, customerReservations);
  }

  /**
   * 결제하지 않고 오래 잡았다가 스스로 취소한 예약이 쌓인 고객의 새 예약을 잠시 막는다. 취소한 뒤 결제가 확인돼
   * 환불된 주문은 뺀다. 주문과 결제는 예약이 한도만큼 쌓였을 때만 읽는다.
   */
  private async assertUnpaidCancelLimit(
    reads: DocumentReads,
    request: CheckoutRequest,
    customerReservations: CustomerReservationDocs,
  ) {
    const cancelled = this.unpaidCancelCandidates(request, customerReservations);
    const unpaid = await this.readUnpaid(reads, cancelled, isCancellationWithoutPayment);
    const cancelledAt = unpaid.map(({ reservation }) => Date.parse(reservation['releasedAt']));
    if (cancelledAt.length < UNPAID_CANCEL_LIMIT) return;
    const now = this.toDate(this.firestore.Timestamp.now()).getTime();
    if (now < Math.max(...cancelledAt) + UNPAID_CANCEL_BLOCK_MS) {
      throw new ConflictException(UNPAID_CANCEL_LIMIT_MESSAGE);
    }
  }

  /**
   * 결제 없이 만료된 예약이 쌓인 고객의 새 예약을 잠시 막는다. 시간 초과로 닫힌 예약(`EXPIRED`)만 세고, 그 뒤 결제가
   * 확인된 주문은 뺀다. 만료 시각이 지났어도 아직 정리되지 않은 예약은 결제 여부를 몰라 세지 않는다.
   */
  private async assertUnpaidExpiryLimit(
    reads: DocumentReads,
    request: CheckoutRequest,
    customerReservations: CustomerReservationDocs,
  ) {
    const expired = this.unpaidExpiryCandidates(request, customerReservations);
    const unpaid = await this.readUnpaid(reads, expired, isUnpaidTimeout);
    const unpaidExpiredAt = unpaid.map(({ reservation }) =>
      Date.parse(String(reservation['expiresAt'])),
    );
    if (unpaidExpiredAt.length < UNPAID_EXPIRY_LIMIT) return;
    const now = this.toDate(this.firestore.Timestamp.now()).getTime();
    if (now < Math.max(...unpaidExpiredAt) + UNPAID_EXPIRY_BLOCK_MS) {
      throw new ConflictException(UNPAID_EXPIRY_LIMIT_MESSAGE);
    }
  }

  /** 스스로 취소한 횟수에 들 수 있는 예약. 한도만큼 쌓이지 않았으면 주문과 결제를 읽지 않게 비운다. */
  private unpaidCancelCandidates(
    request: CheckoutRequest,
    customerReservations: CustomerReservationDocs,
  ) {
    const cancelled = this.closedCheckouts(request, customerReservations, 'RELEASED').filter(
      ({ reservation }) =>
        reservation['cancelledUnpaidByCustomer'] === true &&
        Date.parse(reservation['releasedAt']) - Date.parse(reservation['createdAt']) >
          UNPAID_CANCEL_MIN_HELD_MS,
    );
    return cancelled.length < UNPAID_CANCEL_LIMIT ? [] : cancelled;
  }

  /** 만료된 횟수에 들 수 있는 예약. 한도만큼 쌓이지 않았으면 비운다. */
  private unpaidExpiryCandidates(
    request: CheckoutRequest,
    customerReservations: CustomerReservationDocs,
  ) {
    const expired = this.closedCheckouts(request, customerReservations, 'EXPIRED');
    return expired.length < UNPAID_EXPIRY_LIMIT ? [] : expired;
  }

  /**
   * 닫힌 결제 예약 가운데 주문이 조건에 맞고 결제된 적이 없는 것. 결제 문서는 결제가 확인됐을 때만 생기므로 있으면
   * 뺀다. 환불을 저장한 뒤 주문에 적기 전에 멈춘 주문도 이것으로 가린다.
   */
  private async readUnpaid<T extends { orderRef: DocRef; paymentRef: DocRef }>(
    reads: DocumentReads,
    checkouts: T[],
    isUnpaidOrder: (order: Record<string, any>) => boolean,
  ): Promise<T[]> {
    // 트랜잭션에서는 사전 확인 때 고른 문서를 이미 함께 읽어 두어 왕복이 늘지 않는다.
    await reads.load(checkouts.flatMap(({ orderRef, paymentRef }) => [orderRef, paymentRef]));
    const unpaid: T[] = [];
    for (const checkout of checkouts) {
      const orderSnap = await reads.get(checkout.orderRef);
      const paymentSnap = await reads.get(checkout.paymentRef);
      if (orderSnap.exists && !paymentSnap.exists && isUnpaidOrder(orderSnap.data())) {
        unpaid.push(checkout);
      }
    }
    return unpaid;
  }

  /** 이 상태로 닫힌 결제 예약과 그 주문·결제 문서. */
  private closedCheckouts(
    { storeId, userId }: CheckoutRequest,
    customerReservations: CustomerReservationDocs,
    status: 'EXPIRED' | 'RELEASED',
  ) {
    return customerReservations
      .map((doc) => doc.data() as Record<string, any>)
      .filter(
        (reservation) =>
          reservation['storeId'] === storeId &&
          reservation['status'] === status &&
          String(reservation['idempotencyKey']).startsWith(CHECKOUT_KEY_PREFIX),
      )
      .map((reservation) => {
        const requestId = String(reservation['idempotencyKey']).slice(CHECKOUT_KEY_PREFIX.length);
        const orderId = this.stableId(storeId, userId, requestId);
        return {
          reservation,
          orderRef: this.firestore.doc(`orders/${orderId}`),
          paymentRef: this.firestore.doc(`payments/${orderId}`),
        };
      });
  }

  /** 가게·옵션·같은 상품 확인을 한다. 필요한 문서는 `reads`에 미리 읽혀 있어야 왕복이 늘지 않는다. */
  private async resolveCheckout(
    reads: DocumentReads,
    request: CheckoutRequest,
    customerOrders: CustomerOrderDocs,
  ) {
    const { storeId, orderId, dto } = request;
    const storeSnap = await reads.get(this.firestore.doc(`stores/${storeId}`));
    if (!storeSnap.exists || storeSnap.data()?.['salesMode'] !== 'round_direct') {
      throw new NotFoundException('회차 주문 스토어를 찾을 수 없습니다.');
    }
    // 트랜잭션 안에서 다시 확인해, 주문 도중 가게가 치워져도 새 주문이 들어가지 않게 한다.
    assertStoreAcceptsOrders(storeSnap.data());
    const optionPricing = await this.readOptionPricing(reads, storeId, dto);
    this.assertNoUnacknowledgedSameItemOrder(
      customerOrders,
      {
        orderId,
        storeId,
        items: dto.roundItems!.map(({ roundItemId }) => ({
          roundItemId,
          selectedOptions: optionPricing.byRoundItemId.get(roundItemId)?.selected,
        })),
      },
      dto.acknowledgedOrders,
    );
    // 재고 품목에 연결된 옵션은 회차 한도와 같은 예약으로 잡는다.
    const optionStock = collectOptionStockLines(
      dto.roundItems!.map((item) => ({
        quantity: item.quantity,
        selectedOptions: optionPricing.byRoundItemId.get(item.roundItemId)?.selected,
      })),
    );
    return { optionPricing, optionStock };
  }

  private reservationInput(request: CheckoutRequest, optionStock: OptionStockLine[]) {
    const { storeId, userId, dto } = request;
    return {
      storeId,
      roundId: dto.roundId!,
      userId,
      idempotencyKey: `${CHECKOUT_KEY_PREFIX}${dto.clientOrderRequestId!}`,
      deliveryAddress: dto.deliveryAddress,
      items: dto.roundItems!,
      optionStock,
    };
  }

  private ownDocumentRefs({ storeId, userId, orderRef }: CheckoutRequest) {
    return [
      orderRef,
      this.firestore.doc(`stores/${storeId}`),
      this.firestore.doc(`users/${userId}`),
    ];
  }

  /**
   * 같은 고객의 같은 회차 주문. 결제 확인이 멈춘 주문은 `acknowledgedOrders` 칸이 없는 요청(옛 앱)에도 알려야 해서
   * 항상 조회한다. 동등 조건만 써서 복합 색인이 필요 없다.
   */
  private async readCustomerOrders(
    reads: DocumentReads,
    { userId, dto }: CheckoutRequest,
  ): Promise<CustomerOrderDocs> {
    const snap = await reads.get(
      this.firestore
        .collection('orders')
        .where('userId', '==', userId)
        .where('roundId', '==', dto.roundId),
    );
    return snap.docs;
  }

  private async readCustomerReservations(
    reads: DocumentReads,
    { userId, dto }: CheckoutRequest,
  ): Promise<CustomerReservationDocs> {
    const snap = await reads.get(
      this.capacity.customerRoundReservationsQuery({ roundId: dto.roundId!, userId }),
    );
    return snap.docs;
  }

  /**
   * 결제를 마치지 않은 회차 주문의 결제를 주문 상세에서 이어서 한다(빠진 기능 2순위, 2026-12-05).
   * 주문자만, 주문이 결제 대기이고 예약이 HELD·만료 전일 때만 주문 생성과 같은 결제 정보를 돌려준다.
   * 그 밖은 같은 결제 시도 재요청과 같은 409(`CHECKOUT_ATTEMPT_PAID`·`CHECKOUT_ATTEMPT_ENDED`)다. 읽기만 한다.
   */
  async resumePayment(storeId: string, orderId: string, userId: string) {
    let result: Record<string, unknown> | null = null;
    await this.firestore.runTransaction(async (tx: any) => {
      const orderSnap = await tx.get(this.firestore.doc(`orders/${orderId}`));
      const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
      if (!order || order['storeId'] !== storeId || typeof order['roundId'] !== 'string') {
        throw new NotFoundException('주문을 찾을 수 없습니다.');
      }
      if (order['userId'] !== userId) {
        throw new ForbiddenException('주문자만 결제를 이어서 할 수 있습니다.');
      }
      await this.assertCheckoutAttemptReusable(tx, orderId, order);
      result = this.response(order);
    });
    return result!;
  }

  /**
   * 기존 주문을 이어 쓸 수 있는지 확인한다(C-02). 결제 대기 주문이고 예약이 HELD·만료 전이어야 한다.
   * 확정이 멈춘 주문은 취소됐어도 손님 돈이 잡혀 있을 수 있어, 새로 주문하라는 답 대신 `PAYMENT_ON_HOLD`로 거절한다.
   * 멈춘 결제는 아직 끝난 결제가 아니므로 이미 결제한 주문인지보다 먼저 본다.
   * 거절 응답에 주문 ID가 실릴 수 있으므로 요청한 고객의 주문인지 먼저 확인하고 부른다.
   * 읽기만 하므로 트랜잭션의 읽기 단계에서 부른다.
   */
  private async assertCheckoutAttemptReusable(
    tx: any,
    orderId: string,
    existing: Record<string, any>,
  ) {
    if (isPaymentHeld(existing)) throw paymentOnHoldRejection();
    if (isPaidAndUnfinished(existing)) {
      throw new ConflictException({
        statusCode: 409,
        message: CHECKOUT_ATTEMPT_PAID_MESSAGE,
        error: 'Conflict',
        code: CHECKOUT_ATTEMPT_PAID_CODE,
        orderId,
      });
    }
    const reservationId = existing['reservationId'];
    let reusable =
      existing['status'] === 'PENDING' &&
      !isProviderCancelled(existing) &&
      typeof reservationId === 'string';
    if (reusable) {
      const reservationSnap = await tx.get(
        this.firestore.doc(`checkoutReservations/${reservationId}`),
      );
      const reservation = reservationSnap.exists
        ? (reservationSnap.data() as Record<string, any>)
        : null;
      const expiresAtMillis = Date.parse(String(reservation?.['expiresAt'] ?? ''));
      reusable =
        reservation?.['status'] === 'HELD' &&
        Number.isFinite(expiresAtMillis) &&
        expiresAtMillis > this.toDate(this.firestore.Timestamp.now()).getTime();
    }
    if (!reusable) {
      throw new ConflictException({
        statusCode: 409,
        message: CHECKOUT_ATTEMPT_ENDED_MESSAGE,
        error: 'Conflict',
        code: CHECKOUT_ATTEMPT_ENDED_CODE,
      });
    }
  }

  /**
   * 같은 고객·가게·회차의 다른 주문에 같은 회차 상품·옵션이 있고 손님이 아직 확인하지 않았으면 거절한다.
   * 새 주문은 요청한 상품으로, 같은 시도를 이어 쓸 때는 기존 주문의 상품으로 부른다. 예약 판정보다 먼저 부른다.
   * 동시에 들어온 다른 시도는 주문번호 카운터와 회차 문서를 함께 읽고 쓰므로 뒤엣것이 재시도에서 앞 주문을 본다.
   * 겹친 주문이 결제 확인에서 멈춰 있으면 손님 돈이 이미 잡혀 있을 수 있어, 취소됐거나 확인했거나 칸이 없는 요청(옛
   * 앱)이어도 `PAYMENT_ON_HOLD`로 거절한다.
   */
  private assertNoUnacknowledgedSameItemOrder(
    customerOrders: CustomerOrderDocs,
    target: {
      orderId: string;
      storeId: string;
      items: ReadonlyArray<{
        roundItemId: string;
        selectedOptions?: Parameters<typeof roundItemOptionKey>[1];
      }>;
    },
    acknowledgedOrders: CreateOrderDto['acknowledgedOrders'],
  ) {
    const acknowledged = new Set(acknowledgedOrders?.map(({ orderId }) => orderId));
    const acknowledgedAsPaid = new Set(
      acknowledgedOrders
        ?.filter(({ paymentState }) => paymentState === 'paid')
        .map(({ orderId }) => orderId),
    );
    const requested = target.items.map(({ roundItemId, selectedOptions }) => ({
      roundItemId,
      key: roundItemOptionKey(roundItemId, selectedOptions),
    }));
    const orders: Array<{
      orderId: string;
      paymentState: 'paid' | 'pending';
      roundItemIds: string[];
    }> = [];
    for (const doc of customerOrders) {
      const order = doc.data() as Record<string, any>;
      if (doc.id === target.orderId || order['storeId'] !== target.storeId) continue;
      const ordered = new Set(
        ((order['orderItems'] ?? []) as Array<Record<string, any>>).map((item) =>
          roundItemOptionKey(item['roundItemId'], item['selectedOptions']),
        ),
      );
      const roundItemIds = requested
        .filter(({ key }) => ordered.has(key))
        .map(({ roundItemId }) => roundItemId);
      if (roundItemIds.length === 0) continue;
      if (isPaymentHeld(order)) throw paymentOnHoldRejection();
      const paymentState = liveOrderPaymentState(order);
      if (!paymentState) continue;
      // 결제 대기로 확인한 주문이 그 뒤 결제됐으면 손님은 아직 모른다. 결제됨으로 확인한 것만 넘어간다.
      if ((paymentState === 'paid' ? acknowledgedAsPaid : acknowledged).has(doc.id)) continue;
      orders.push({ orderId: doc.id, paymentState, roundItemIds });
    }
    // 칸이 없는 요청(옛 앱)은 이 거절을 처리하지 못한다.
    if (acknowledgedOrders === undefined || orders.length === 0) return;
    throw new ConflictException({
      statusCode: 409,
      message: SAME_ITEM_ORDER_EXISTS_MESSAGE,
      error: 'Conflict',
      code: SAME_ITEM_ORDER_EXISTS_CODE,
      orders,
    });
  }

  private isGiftEnabled(): boolean {
    return parseFeatureFlags(this.config?.get<string>('GREENHUB_FEATURES')).has('gift');
  }

  private assertRequest(dto: CreateOrderDto) {
    if (!dto.clientOrderRequestId) {
      throw new BadRequestException('회차 주문 결제 시도 ID가 필요합니다.');
    }
    if (dto.deliveryMethod !== 'direct') {
      throw new BadRequestException('회차 주문은 직접배송만 가능합니다.');
    }
    if (!dto.roundId || !dto.roundItems?.length) {
      throw new BadRequestException('회차 주문 상품이 필요합니다.');
    }
    if (dto.marketingConsent) {
      throw new BadRequestException('파일럿에서는 마케팅 동의를 수집하지 않습니다.');
    }
    const itemIds = dto.roundItems.map((item) => item.roundItemId);
    if (new Set(itemIds).size !== itemIds.length) {
      throw new BadRequestException('같은 회차 상품을 중복으로 주문할 수 없습니다.');
    }
  }

  /**
   * 회차 상품마다 상품 문서를 읽어 옵션 금액과 스냅샷을 만든다. 옵션이 있는 상품은 고르지 않았어도
   * 읽어서 묶음마다 하나씩 고르지 않은 주문을 거부한다(화분 옵션 필수, 2026-10-24 결정).
   * 문구 택을 고른 상품은 화분마다 새길 글도 여기서 확인한다.
   */
  private async readOptionPricing(reads: DocumentReads, storeId: string, dto: CreateOrderDto) {
    const byRoundItemId = new Map<
      string,
      ReturnType<typeof resolveSelectedOptions> & { tagTexts: TagText[] }
    >();
    const itemSnaps = await Promise.all(
      dto.roundItems!.map((item) =>
        reads.get(this.firestore.doc(`saleRoundItems/${item.roundItemId}`)),
      ),
    );
    const roundItems = itemSnaps.map((snap: any) => {
      const data = snap.exists ? (snap.data() as Record<string, any>) : null;
      if (!data || data['storeId'] !== storeId || data['roundId'] !== dto.roundId) {
        throw new NotFoundException('회차 상품을 찾을 수 없습니다.');
      }
      return data;
    });
    const productIds = roundItems.map((item) => String(item['productId']));
    await reads.load(productIds.map((id) => this.firestore.doc(`products/${id}`)));
    const productSnaps = await Promise.all(
      productIds.map((id) => reads.get(this.firestore.doc(`products/${id}`))),
    );
    dto.roundItems!.forEach((input, index) => {
      const productSnap = productSnaps[index] as { exists: boolean; data: () => any };
      const option = resolveSelectedOptions(
        productSnap.exists ? productSnap.data()?.['options'] : undefined,
        input.optionChoiceIds,
      );
      const tagTexts = resolveTagTexts(option.asksTagText, input.quantity, input.tagTexts);
      byRoundItemId.set(input.roundItemId, { ...option, tagTexts });
    });
    return { byRoundItemId, productIds };
  }

  private response(order: Record<string, any>) {
    const items = order['orderItems'] as Array<Record<string, any>>;
    return {
      orderId: order['id'],
      orderNumber: order['orderNumber'],
      reservationId: order['reservationId'],
      portonePaymentParams: {
        name: items.length === 1 ? items[0]['productName'] : `${items[0]['productName']} 외`,
        amount: order['totalAmount'],
        buyerName: order['buyerName'],
      },
    };
  }

  private orderCounterRef() {
    const kstDate = new Date(Date.now() + 9 * 3600 * 1000);
    const yyyymmdd = kstDate.toISOString().slice(0, 10).replace(/-/g, '');
    return { ref: this.firestore.doc(`orderCounters/${yyyymmdd}`), yyyymmdd };
  }

  private stableId(storeId: string, userId: string, requestId: string) {
    return createHash('sha256')
      .update(`${storeId}:${userId}:${requestId}`)
      .digest('hex')
      .slice(0, 32);
  }

  // acknowledgedOrders는 넣지 않는다. 확인한 주문만 늘려 같은 시도로 다시 보내도 같은 주문 내용이다.
  private payloadHash(storeId: string, userId: string, dto: CreateOrderDto) {
    const requestNote = normalizeRequestNote(dto.requestNote);
    return createHash('sha256')
      .update(
        JSON.stringify({
          storeId,
          userId,
          roundId: dto.roundId,
          // 빈 택 문구는 없는 것과 같아 칸을 빼고, 문구가 없는 요청의 기존 해시를 바꾸지 않는다.
          items: dto.roundItems?.map((item) => {
            const { tagTexts, ...rest } = item;
            return tagTexts?.length ? item : rest;
          }),
          deliveryAddress: dto.deliveryAddress,
          deliveryPhone: dto.deliveryPhone,
          requestedDeliveryDate: dto.requestedDeliveryDate ?? null,
          acquisition: dto.acquisition ?? null,
          // 요청사항이 없으면 필드 자체를 빼서 기존 결제 시도의 해시를 유지한다.
          ...(requestNote !== null ? { requestNote } : {}),
          // 선물·포장 라벨도 쓸 때만 넣어 기존 해시를 바꾸지 않는다.
          ...(dto.gift ? { gift: dto.gift } : {}),
          ...(dto.packageLabel !== undefined ? { packageLabel: dto.packageLabel } : {}),
        }),
      )
      .digest('hex');
  }

  private toDate(value: { toDate?: () => Date } | Date): Date {
    return value instanceof Date ? value : value.toDate!();
  }
}

// 요청사항은 줄바꿈을 LF로 맞추고 앞뒤 공백을 지운다. 비어 있으면 null로 저장한다.
// 주문에 복사하는 구매자 표시 이름의 최대 글자 수. 프로필 이름 입력 상한과 같다.
export const ORDER_BUYER_NAME_MAX_LENGTH = 20;

/**
 * 사용자 프로필에서 주문의 buyerName을 만든다. 이름은 한 줄로 정리하고 상한으로 자르며,
 * 비어 있거나 '???'이면 이메일 앞부분, 그것도 없으면 userId를 쓴다.
 */
export function resolveOrderBuyerName(
  user: Record<string, unknown> | undefined,
  userId: string,
): string {
  const name = toSingleLineText(user?.['name'], ORDER_BUYER_NAME_MAX_LENGTH);
  if (name && name !== '???') return name;
  const email = typeof user?.['email'] === 'string' ? user['email'] : '';
  return toSingleLineText(email.split('@')[0], ORDER_BUYER_NAME_MAX_LENGTH) || userId;
}

// 요청사항은 여러 줄을 허용하되 줄바꿈 외 제어문자와 보이지 않는 서식 문자는 저장하지 않는다.
/* eslint-disable no-control-regex -- 제어문자를 제거하기 위한 패턴이다. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: 제어문자를 제거하기 위한 패턴이다.
const REQUEST_NOTE_CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2028\u2029]/g;
/* eslint-enable no-control-regex */

export function normalizeRequestNote(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(INVISIBLE_FORMAT_CHARACTERS, '')
    .replace(REQUEST_NOTE_CONTROL_CHARACTERS, '')
    .trim();
  return normalized.length > 0 ? normalized : null;
}
