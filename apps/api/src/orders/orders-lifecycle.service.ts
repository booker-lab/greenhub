import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import { sendIfUnrecorded } from '../notifications/unrecorded-notice';
import { PaymentsService } from '../payments/payments.service';
import { SettlementsService } from '../settlements/settlements.service';
import { assertDeliveryHoldOrigin, assertDeliveryHoldPolicy } from './delivery-hold-policy';
import { detachDeliveryPhotosOnHold } from './delivery-photo-cycle';
import {
  isLegacyDeliveryPhotoUrlForOrder,
  LEGACY_DELIVERY_PHOTO_URL_MESSAGE,
} from './delivery-photo-url';
import type { OrderStatus, UpdateStatusDto } from './dto/update-status.dto';
import { OrderCapacityService } from './order-capacity.service';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';
import { OrderOpsAlertsService } from './order-ops-alerts.service';
import { DriverOrderScopeService } from './driver-order-scope.service';
import {
  deliveryTransitionViolation,
  getAllowedTransitions,
  NOTIFICATION_MAP,
} from './orders.helpers';
import { isPaymentRequestedForCurrentHold } from './_lib/redelivery-fee-actions';
import {
  assertPaidRedeliveryResume,
  isCurrentRedeliveryPaymentRequired,
  resolveRedeliveryPaymentActionability,
} from './redelivery-resume-gate';
import {
  throwDriverOrderNotFound,
  throwDriverOrderStateConflict,
} from './driver-order-error';
import { randomUUID } from 'node:crypto';
import { nightNoticeDecision } from './night-notice';
import {
  isLegacyCancellationClaimed,
  isLegacyCustomerCancellableStatus,
} from './order-cancellation-state';
import {
  exceedsDeliveryHoldNoticeLimit,
  groupTransitionNoticeScope,
  MAX_NOTIFIED_DELIVERY_HOLDS,
  orderTransitionNoticeKey,
  readDeliveryHoldCount,
  transitionHoldCycle,
} from './order-transition-notice';
import { refundedCancelReason } from './refund-notice-claim';
import { isPaymentRefunded } from './_lib/unrefunded-payment';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';
import { releaseLegacyDailyCapacityInTransaction } from '../payments/_lib/legacy-daily-capacity';
import { releaseLegacyGroupQuantityInTransaction } from './_lib/legacy-group-quantity';
import { customerOrderLabel } from '../notifications/customer-order-label';
import { containsLinkLike, containsPhoneNumber } from '../notifications/notification-templates';
import { textField } from '../common/text-field';

const LEGACY_CONSUMER_CANCEL_CLAIM_MS = 5 * 60 * 1000;
const LEGACY_SELLER_CANCEL_CLAIM_MS = 5 * 60 * 1000;
// legacy 주문의 취소·환불이 끝나지 않았음을 뜻하는 cancellation 상태. 이 상태에서는 취소를
// 소유한 흐름 외의 상태 전이(기사 배송 시작 등)를 막는다.
const PENDING_LEGACY_CANCELLATION_STATUSES: readonly string[] = [
  'REFUNDING',
  'LOCAL_PENDING',
  'LOCAL_FAILED',
  'REFUND_FAILED',
];

type LegacySellerCancelClaim = { token: string; reason: string };
const ROUND_CONSUMER_CANCEL_NOTIFICATION_REASON = '고객 요청';

type LegacyConsumerCancelClaimResult =
  | { kind: 'done' }
  | { kind: 'in_progress' }
  | { kind: 'claimed'; token: string };

// 배송 보류 알림톡의 사유(고정 문구). 판매자·기사의 자유 입력(reasonMessage)은 고객 알림에 싣지 않는다.
export const DELIVERY_HOLD_CUSTOMER_REASONS: Readonly<Record<string, string>> = {
  WEATHER: '기상 상황으로 배송이 지연되었습니다.',
  ACCESS_UNAVAILABLE: '배송지 출입이 어려워 배송이 보류되었습니다.',
  ADDRESS_ISSUE: '배송지 주소를 확인할 수 없어 배송이 보류되었습니다.',
  CUSTOMER_UNREACHABLE: '수령인과 연락이 닿지 않아 배송이 보류되었습니다.',
  RECEIPT_REFUSED: '수령을 거부하셔서 배송하지 못했습니다.',
  PRODUCT_DAMAGED: '배송 중 상품이 파손되어 배송하지 못했습니다.',
  OTHER: '배송 진행이 어려워 배송이 보류되었습니다.',
};

@Injectable()
export class OrdersLifecycleService {
  private readonly logger = new Logger(OrdersLifecycleService.name);
  private readonly driverScope: DriverOrderScopeService;
  private readonly noticeDispatcher: OrderNoticeDispatcher;
  /** 밤 시간 알림 판단에 쓰는 시계. 시험이 실행 시각에 좌우되지 않게 바꿔 낄 수 있다. */
  noticeClock: () => number = () => Date.now();

  constructor(
    private readonly firestore: FirestoreService,
    private readonly notifications: NotificationsService,
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
    private readonly capacity: OrderCapacityService,
    private readonly roundLifecycle: RoundOrderLifecycleService,
    driverScope?: DriverOrderScopeService,
    noticeDispatcher?: OrderNoticeDispatcher,
    private readonly orderAlerts?: OrderOpsAlertsService,
  ) {
    this.driverScope = driverScope ?? new DriverOrderScopeService(firestore);
    this.noticeDispatcher = noticeDispatcher ?? new OrderNoticeDispatcher();
  }

  async updateStatus(
    storeId: string,
    orderId: string,
    requesterId: string,
    dto: UpdateStatusDto,
    requesterRole?: string,
  ) {
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists || snap.data()!['storeId'] !== storeId) {
      if (requesterRole === 'driver') {
        throwDriverOrderNotFound();
      }
      throw new NotFoundException();
    }
    const order = snap.data()!;
    const currentStatus = order['status'] as OrderStatus;
    const nextStatus = dto.status as string;

    // JWT role을 우선 사용, 없으면 Firestore fallback
    let role = requesterRole;
    if (!role) {
      const userSnap = await this.firestore.doc(`users/${requesterId}`).get();
      role = userSnap.data()?.['role'] ?? 'consumer';
    }
    await this.assertOrderActionAccess(storeId, requesterId, role ?? 'consumer', order, nextStatus);
    // 배송 사진 URL은 자사 Storage에 올린 이 주문의 거점 배송 사진만 저장한다.
    if (
      dto.photoUrl !== undefined &&
      dto.photoUrl !== null &&
      !isLegacyDeliveryPhotoUrlForOrder(dto.photoUrl, orderId)
    ) {
      throw new BadRequestException(LEGACY_DELIVERY_PHOTO_URL_MESSAGE);
    }

    // Generic consumer REVIEWED shares the single semantic owner with reviewOrder.
    // Sequential duplicate (entry REVIEWED) converges settlement before preserving 403.
    if (
      nextStatus === 'REVIEWED' &&
      (role ?? 'consumer') === 'consumer' &&
      (currentStatus === 'DELIVERED' ||
        currentStatus === 'PICKED_UP' ||
        currentStatus === 'REVIEWED')
    ) {
      const outcome = await this.executeConsumerReviewedConvergence({
        storeId,
        orderId,
        requesterId,
        entryStatus: currentStatus,
      });
      if (outcome === 'alreadyReviewed') {
        throw new ForbiddenException(`${currentStatus} → ${nextStatus} 전환은 허용되지 않습니다.`);
      }
      await this.notifyTransitionAfterCommit(order, currentStatus, nextStatus, orderId);
      return { orderId, status: nextStatus };
    }

    const allowed = getAllowedTransitions(role ?? 'consumer', currentStatus);
    if (!allowed.includes(dto.status)) {
      if (role === 'driver') {
        throwDriverOrderStateConflict(`${currentStatus} → ${nextStatus} 전환은 허용되지 않습니다.`);
      }
      throw new ForbiddenException(`${currentStatus} → ${nextStatus} 전환은 허용되지 않습니다.`);
    }
    // 배송 방법으로 갈 수 없는 전이는 역할과 무관하게 막는다. 셀러의 PREPARING → DELIVERED(택배 발송
    // 완료)가 택배 주문에서만 되는 BUG-16 T2 가드도 여기에 포함된다.
    const deliveryViolation = deliveryTransitionViolation(currentStatus, dto.status, order);
    if (deliveryViolation) {
      if (role === 'driver') {
        throwDriverOrderStateConflict(deliveryViolation);
      }
      throw new ForbiddenException(deliveryViolation);
    }

    const notificationVariables: Record<string, string> = {};
    let confirmedCancelReason: string | null = null;
    if (nextStatus === 'CANCELLED') {
      confirmedCancelReason = this.normalizeSellerCancelReason(dto.reason);
      notificationVariables['reason'] = confirmedCancelReason;
    }
    if (nextStatus === 'DELIVERY_HELD') {
      notificationVariables['reason'] = this.resolveDeliveryHoldCustomerReason(
        dto.deliveryHold?.reasonCode,
      );
      // 상품 파손은 배송 중인 기사만 남긴다. 쓰기 트랜잭션이 상태가 그대로인지 다시 확인한다.
      assertDeliveryHoldOrigin(dto.deliveryHold?.reasonCode, currentStatus, role ?? 'consumer');
    }

    if (order['schemaVersion'] === 2 && order['roundId']) {
      const result = await this.roundLifecycle.updateStatus({
        storeId,
        orderId,
        expectedStatus: currentStatus,
        dto: confirmedCancelReason ? { ...dto, reason: confirmedCancelReason } : dto,
        requesterId,
        requesterRole: role,
        onRefunded: (cancelled) =>
          this.notifyTransitionAfterCommit(
            cancelled,
            currentStatus,
            'CANCELLED',
            orderId,
            undefined,
            { reason: refundedCancelReason(confirmedCancelReason ?? '판매자 취소') },
          ),
      });
      this.alertDriverHold(role, dto, order, orderId);
      // 취소는 환불을 끝낸 요청이 위에서 알린다.
      if (nextStatus === 'CANCELLED') return result;
      if (nextStatus === 'DELIVERED') {
        await this.reconcileDeliveryCompletion(storeId, orderId);
      } else {
        await this.notifyTransitionAfterCommit(
          order,
          currentStatus,
          nextStatus as OrderStatus,
          orderId,
          undefined,
          notificationVariables,
        );
      }
      return result;
    }

    // 3.6 suspicious outside-tx release proof:
    // Valid round orders (schemaVersion:2 + roundId) already returned via
    // RoundOrderLifecycle above, where reservation release and held updates
    // happen in the same canonical transaction as the order flip.
    // Any remaining schemaVersion:2 here lacks roundId and is corrupt
    // (creation always sets schemaVersion:2 + roundId + reservationId
    // together). Fail closed before any refund/side effect instead of
    // releasing a reservation outside a transaction.
    if (order['schemaVersion'] === 2) {
      throw new ConflictException('회차 주문 상태가 올바르지 않아 처리할 수 없습니다.');
    }

    let sellerCancelClaim: LegacySellerCancelClaim | null = null;
    if (nextStatus === 'CANCELLED') {
      const refundableStatuses: OrderStatus[] = [
        'ACCEPTED',
        'RECRUITING',
        'CONFIRMED',
        'PREPARING',
        'DELIVERY_HELD',
      ];
      if (refundableStatuses.includes(currentStatus)) {
        const cancelReason = confirmedCancelReason ?? '판매자 취소';
        // 환불보다 먼저 취소 claim을 트랜잭션으로 잡는다. claim이 살아 있는 동안 다른 상태 전이
        // (기사 배송 시작 등)는 거절되므로, 환불이 끝난 주문이 배송·정산으로 진행되지 않는다.
        const token = await this.claimLegacySellerCancellation(
          storeId,
          orderId,
          currentStatus,
          cancelReason,
        );
        sellerCancelClaim = { token, reason: cancelReason };
        try {
          const refund = await this.payments.processRefundByOrderId(orderId, cancelReason);
          if (refund === 'claim_in_flight') {
            throw new ConflictException('주문 취소가 이미 처리 중입니다.');
          }
        } catch (error) {
          await this.recordLegacyConsumerCancellationState(
            storeId,
            orderId,
            token,
            'REFUND_FAILED',
            cancelReason,
          );
          throw error;
        }
      }
    }

    const now = this.firestore.Timestamp.now();
    const update = this.buildStatusUpdate(
      order,
      dto,
      requesterId,
      now,
      confirmedCancelReason,
    );

    const resolvesCurrentHold =
      currentStatus === 'DELIVERY_HELD' &&
      (!isCurrentRedeliveryPaymentRequired(order) || nextStatus === 'DELIVERING');
    const heldOrderDelta = nextStatus === 'DELIVERY_HELD' ? 1 : resolvesCurrentHold ? -1 : 0;
    try {
      if (role === 'driver') {
        await this.updateDriverStatusInTransaction({
          storeId,
          orderId,
          requesterId,
          requesterRole: role,
          expectedStatus: currentStatus,
          dto,
          now,
        });
      } else if (heldOrderDelta !== 0 && order['roundId']) {
        await this.firestore.runTransaction(async (t) => {
          const orderRef = this.firestore.doc(`orders/${orderId}`);
          const latestOrderSnap = await t.get(orderRef);
          if (!latestOrderSnap.exists || latestOrderSnap.data()?.['storeId'] !== storeId) {
            throw new NotFoundException();
          }
          if (latestOrderSnap.data()?.['status'] !== currentStatus) {
            throw new ConflictException('주문 상태가 변경되었습니다.');
          }
          this.assertLegacyCancellationGate(latestOrderSnap.data()!, sellerCancelClaim);
          if (nextStatus === 'DELIVERING') {
            await assertPaidRedeliveryResume({
              tx: t,
              firestore: this.firestore,
              order: { ...latestOrderSnap.data(), id: orderId },
              orderId,
            });
          }
          // Single-owner held counter: OrderCapacityService is the sole writer.
          await this.capacity.adjustHeldOrderCountInTransaction(t, {
            storeId,
            roundId: order['roundId'],
            delta: heldOrderDelta,
            now: update['updatedAt'],
          });
          if (nextStatus === 'CANCELLED') {
            await releaseLegacyDailyCapacityInTransaction(
              this.firestore,
              t,
              orderId,
              confirmedCancelReason ?? '판매자 취소',
            );
            // Legacy group restoration converges in this same transaction. Round v2 and
            // normal orders are NOT_ELIGIBLE, so round/daily-cap semantics are unchanged.
            await releaseLegacyGroupQuantityInTransaction(
              this.firestore,
              t,
              orderId,
              (latestOrderSnap.data() ?? {}) as Record<string, any>,
            );
          }
          // 갱신은 이 트랜잭션에서 읽은 최신 주문으로 다시 만든다(보류 때 떼는 연결 사진이 최신이어야 한다).
          const latestUpdate = this.buildStatusUpdate(
            latestOrderSnap.data()!,
            dto,
            requesterId,
            now,
            confirmedCancelReason,
          );
          t.update(orderRef, this.withSellerCancelCompletion(latestUpdate, sellerCancelClaim, now));
        });
      } else {
        if (nextStatus === 'DELIVERING') {
          await this.firestore.runTransaction(async (transaction) => {
            const orderRef = this.firestore.doc(`orders/${orderId}`);
            const latestSnap = await transaction.get(orderRef);
            if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== storeId) {
              throw new NotFoundException();
            }
            const latestOrder = latestSnap.data()!;
            if (latestOrder['status'] !== currentStatus) {
              throw new ConflictException('주문 상태가 변경되었습니다.');
            }
            this.assertLegacyCancellationGate(latestOrder, null);
            await assertPaidRedeliveryResume({
              tx: transaction,
              firestore: this.firestore,
              order: { ...latestOrder, id: orderId },
              orderId,
            });
            transaction.update(orderRef, update);
          });
        } else {
          if (nextStatus === 'CANCELLED') {
            await this.firestore.runTransaction(async (transaction) => {
              const orderRef = this.firestore.doc(`orders/${orderId}`);
              const latestSnap = await transaction.get(orderRef);
              if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== storeId) {
                throw new NotFoundException();
              }
              if (latestSnap.data()?.['status'] !== currentStatus) {
                throw new ConflictException('주문 상태가 변경되었습니다.');
              }
              this.assertLegacyCancellationGate(latestSnap.data()!, sellerCancelClaim);
              await releaseLegacyDailyCapacityInTransaction(
                this.firestore,
                transaction,
                orderId,
                confirmedCancelReason ?? '판매자 취소',
              );
              // CONFIRMED legacy group seller cancellation restores currentQuantity here,
              // atomically with the CANCELLED flip: aborted/failed cancellations restore
              // nothing, and the expectedStatus guard above keeps retries exactly-once.
              await releaseLegacyGroupQuantityInTransaction(
                this.firestore,
                transaction,
                orderId,
                (latestSnap.data() ?? {}) as Record<string, any>,
              );
              transaction.update(
                orderRef,
                this.withSellerCancelCompletion(update, sellerCancelClaim, now),
              );
            });
          } else {
            await this.firestore.runTransaction(async (transaction) => {
              const orderRef = this.firestore.doc(`orders/${orderId}`);
              const latestSnap = await transaction.get(orderRef);
              if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== storeId) {
                throw new NotFoundException();
              }
              if (latestSnap.data()?.['status'] !== currentStatus) {
                throw new ConflictException('주문 상태가 변경되었습니다.');
              }
              this.assertLegacyCancellationGate(latestSnap.data()!, null);
              transaction.update(
                orderRef,
                this.buildStatusUpdate(
                  latestSnap.data()!,
                  dto,
                  requesterId,
                  now,
                  confirmedCancelReason,
                ),
              );
            });
          }
        }
      }
    } catch (error) {
      if (sellerCancelClaim) {
        await this.recordLegacyConsumerCancellationState(
          storeId,
          orderId,
          sellerCancelClaim.token,
          'LOCAL_FAILED',
          sellerCancelClaim.reason,
        );
      }
      throw error;
    }

    // 판매자 강제 취소 → settlement 취소 반영
    if (nextStatus === 'CANCELLED') {
      await this.settlements.cancelSettlement(orderId);
    }

    // DELIVERED 전환 시 정산 자동 생성
    if (nextStatus === 'DELIVERED') {
      await this.settlements.createSettlement(order, 'DELIVERED');
    }

    this.alertDriverHold(role, dto, order, orderId);
    // 알림 발송(응답 뒤)
    if (sellerCancelClaim && (await this.isOrderPaymentRefunded(orderId))) {
      notificationVariables['reason'] = refundedCancelReason(sellerCancelClaim.reason);
    }
    await this.notifyTransitionAfterCommit(
      order,
      currentStatus,
      nextStatus as OrderStatus,
      orderId,
      undefined,
      notificationVariables,
    );

    return { orderId, status: nextStatus };
  }

  /** 취소한 주문의 본 결제가 환불됐는지. 손님 안내 문구에만 쓰므로 읽지 못하면 환불을 말하지 않는다. */
  private async isOrderPaymentRefunded(orderId: string): Promise<boolean> {
    try {
      return isPaymentRefunded((await this.firestore.doc(`payments/${orderId}`).get()).data());
    } catch {
      return false;
    }
  }

  async reconcileDeliveryCompletion(storeId: string, orderId: string) {
    const snapshot = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snapshot.exists || snapshot.data()?.['storeId'] !== storeId) {
      throw new NotFoundException();
    }
    const order = { ...snapshot.data()!, id: snapshot.data()?.['id'] ?? orderId };
    if (order['status'] !== 'DELIVERED') {
      throw new BadRequestException('배송 완료 주문만 후속효과를 재조정할 수 있습니다.');
    }

    await this.settlements.createSettlement(order, 'DELIVERED');
    await this.notifyTransitionAfterCommit(
      order,
      'DELIVERING',
      'DELIVERED',
      orderId,
      orderTransitionNoticeKey(orderId, 'DELIVERING', 'DELIVERED', 0),
    );
    return { orderId, status: 'DELIVERED' as const };
  }

  async cancelOrder(storeId: string, orderId: string, userId: string, reason?: string) {
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists || snap.data()!['storeId'] !== storeId) {
      throw new NotFoundException();
    }
    const order = snap.data()!;

    if (order['userId'] !== userId) throw new ForbiddenException();
    if (order['schemaVersion'] === 2 && order['roundId']) {
      // 소비자 직접 취소도 환불된 주문이면 ORDER_CANCELLED 거래성 알림을 보낸다(2026-09-28 정책 결정). 사유는 자유
      // 입력 대신 고정 문구를 쓰고, 같은 취소의 재호출은 이 키의 발송 기록이 없을 때만 발송한다.
      const noticeKey = `round-consumer-cancel:${orderId}`;
      const result = await this.roundLifecycle.cancelByConsumer({
        storeId,
        orderId,
        userId,
        reason,
        onRefunded: (cancelled) =>
          this.noticeDispatcher.dispatch(
            orderId,
            'ACCEPTED→CANCELLED',
            sendIfUnrecorded(this.firestore, noticeKey, () =>
              this.sendTransitionNotification(
                cancelled,
                'ACCEPTED',
                'CANCELLED',
                orderId,
                noticeKey,
                { reason: refundedCancelReason(ROUND_CONSUMER_CANCEL_NOTIFICATION_REASON) },
              ),
            ),
          ),
      });
      void this.orderAlerts?.customerCancelled(order, orderId);
      return result;
    }
    if (order['schemaVersion'] === 2) {
      throw new ConflictException('회차 주문 상태가 올바르지 않아 처리할 수 없습니다.');
    }

    // Fast stale guard preserves current 403 contract without side effects.
    // Durable ownership below revalidates fresh state inside transaction before any refund.
    if (!isLegacyCustomerCancellableStatus(order) && order['status'] !== 'CANCELLED') {
      throw new ForbiddenException('RECRUITING 상태에서만 취소 가능합니다.');
    }

    const cancelReason = reason ?? '소비자 취소';
    const productId = order['productId'] as string;

    const claim = await this.claimLegacyConsumerCancellation(
      storeId,
      orderId,
      userId,
      cancelReason,
    );
    if (claim.kind === 'done') {
      // Already CANCELLED+COMPLETED: converge settlement idempotently, never refund/quantity/notify again.
      await this.settlements.cancelSettlement(orderId);
      throw new ForbiddenException('RECRUITING 상태에서만 취소 가능합니다.');
    }
    if (claim.kind === 'in_progress') {
      throw new ConflictException('주문 취소가 이미 처리 중입니다.');
    }

    try {
      const refund = await this.payments.processRefundByOrderId(orderId, cancelReason);
      if (refund === 'claim_in_flight') {
        throw new ConflictException('주문 취소가 이미 처리 중입니다.');
      }
    } catch (error) {
      await this.recordLegacyConsumerCancellationState(
        storeId,
        orderId,
        claim.token,
        'REFUND_FAILED',
        cancelReason,
      );
      throw error;
    }

    try {
      await this.applyLegacyConsumerLocalCancellation(
        storeId,
        orderId,
        claim.token,
        cancelReason,
      );
      await this.settlements.cancelSettlement(orderId);
    } catch (error) {
      await this.recordLegacyConsumerCancellationState(
        storeId,
        orderId,
        claim.token,
        'LOCAL_FAILED',
        cancelReason,
      );
      throw error;
    }

    try {
      await this.notifications.sendToUser(
        userId,
        'GROUP_CANCELLED_SELF',
        { orderId: customerOrderLabel(order, orderId), productId },
        orderId,
        `consumer-cancel:${orderId}`,
      );
    } catch (error) {
      await this.recordLegacyConsumerCancellationState(
        storeId,
        orderId,
        claim.token,
        'LOCAL_FAILED',
        cancelReason,
      );
      throw error;
    }

    void this.orderAlerts?.customerCancelled(order, orderId);
    return { orderId, status: 'CANCELLED' };
  }

  /**
   * legacy 판매자 취소의 환불 전 claim. 주문이 아직 기대 상태이고 다른 취소·환불 claim이
   * 진행 중이 아니면 cancellation을 REFUNDING으로 잡는다. 실패·만료된 claim은 다시 잡을 수 있다.
   * 결정은 커밋된 시도의 반환값으로만 한다.
   */
  private async claimLegacySellerCancellation(
    storeId: string,
    orderId: string,
    expectedStatus: OrderStatus,
    reason: string,
  ): Promise<string> {
    const token = randomUUID();
    return this.firestore.runTransaction<string>(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== storeId) {
        throw new NotFoundException();
      }
      const order = orderSnap.data() as Record<string, any>;
      if (order['status'] !== expectedStatus) {
        throw new ConflictException('주문 상태가 변경되었습니다.');
      }
      const cancellation = (order['cancellation'] ?? null) as Record<string, any> | null;
      if (cancellation?.['status'] === 'REFUNDING') {
        const refundClaim = cancellation['refundClaim'] as
          | { token?: unknown; expiresAt?: unknown }
          | undefined;
        const expired =
          typeof refundClaim?.token === 'string' &&
          refundClaim.token.length > 0 &&
          typeof refundClaim.expiresAt === 'number' &&
          refundClaim.expiresAt <= Date.now();
        if (!expired) {
          throw new ConflictException('주문 취소가 이미 처리 중입니다.');
        }
      }

      const now = this.firestore.Timestamp.now();
      tx.update(orderRef, {
        cancellation: {
          status: 'REFUNDING',
          reason,
          refundClaim: {
            token,
            expiresAt: Date.now() + LEGACY_SELLER_CANCEL_CLAIM_MS,
          },
          updatedAt: this.toIso(now),
        },
        updatedAt: now,
      });
      return token;
    });
  }

  private hasPendingLegacyCancellation(order: Record<string, any>): boolean {
    const status = (order['cancellation'] as Record<string, unknown> | null | undefined)?.[
      'status'
    ];
    return typeof status === 'string' && PENDING_LEGACY_CANCELLATION_STATUSES.includes(status);
  }

  /**
   * legacy 상태 전이 트랜잭션의 취소 claim 관문. 판매자 취소 claim을 가진 호출은 그 claim이
   * 아직 유효해야 하고, 그 외 전이는 진행 중이거나 실패한 취소·환불이 있으면 거절한다.
   */
  private assertLegacyCancellationGate(
    order: Record<string, any>,
    claim: LegacySellerCancelClaim | null,
  ): void {
    if (claim) {
      const cancellation = (order['cancellation'] ?? null) as Record<string, any> | null;
      if (
        cancellation?.['status'] !== 'REFUNDING' ||
        cancellation?.['refundClaim']?.['token'] !== claim.token
      ) {
        throw new ConflictException('주문 취소 claim이 더 이상 유효하지 않습니다.');
      }
      return;
    }
    if (this.hasPendingLegacyCancellation(order)) {
      throw new ConflictException('주문 취소가 처리 중이어서 상태를 변경할 수 없습니다.');
    }
  }

  private withSellerCancelCompletion(
    update: Record<string, unknown>,
    claim: LegacySellerCancelClaim | null,
    now: unknown,
  ): Record<string, unknown> {
    if (!claim) return update;
    return {
      ...update,
      cancellation: {
        status: 'COMPLETED',
        reason: claim.reason,
        completedAt: this.toIso(now),
        updatedAt: this.toIso(now),
      },
    };
  }

  private async claimLegacyConsumerCancellation(
    storeId: string,
    orderId: string,
    userId: string,
    reason: string,
  ): Promise<LegacyConsumerCancelClaimResult> {
    const token = randomUUID();

    // Retry purity: the post-transaction decision must come from the committed
    // attempt's return value only. An outer `let result` mutated inside the
    // callback would leak an aborted attempt's done/in_progress decision into
    // a retried claim (or vice versa).
    return this.firestore.runTransaction<LegacyConsumerCancelClaimResult>(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== storeId) {
        throw new NotFoundException();
      }
      const order = orderSnap.data() as Record<string, any>;
      if (order['userId'] !== userId) throw new ForbiddenException();
      if (order['schemaVersion'] === 2 && order['roundId']) {
        throw new ForbiddenException('RECRUITING 상태에서만 취소 가능합니다.');
      }

      const cancellation = (order['cancellation'] ?? null) as Record<string, any> | null;
      const cancellationStatus = cancellation?.['status'] as string | undefined;

      if (order['status'] === 'CANCELLED' && cancellationStatus === 'COMPLETED') {
        return { kind: 'done' };
      }
      if (order['status'] === 'CANCELLED' && !cancellation) {
        return { kind: 'done' };
      }

      let expiredClaim = false;
      if (cancellationStatus === 'REFUNDING') {
        if (isLegacyCancellationClaimed(order, Date.now())) return { kind: 'in_progress' };
        expiredClaim = true;
      }

      const retryable = ['LOCAL_FAILED', 'REFUND_FAILED'].includes(cancellationStatus ?? '');
      const isRecruiting = isLegacyCustomerCancellableStatus(order);
      const isCancelledRetry =
        order['status'] === 'CANCELLED' && (retryable || expiredClaim);
      if (!isRecruiting && !isCancelledRetry) {
        throw new ForbiddenException('RECRUITING 상태에서만 취소 가능합니다.');
      }

      const now = this.firestore.Timestamp.now();
      tx.update(orderRef, {
        cancellation: {
          status: 'REFUNDING',
          reason,
          refundClaim: {
            token,
            expiresAt: Date.now() + LEGACY_CONSUMER_CANCEL_CLAIM_MS,
          },
          updatedAt: this.toIso(now),
        },
        updatedAt: now,
      });
      return { kind: 'claimed', token };
    });
  }

  private async applyLegacyConsumerLocalCancellation(
    storeId: string,
    orderId: string,
    token: string,
    reason: string,
  ) {
    await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== storeId) {
        throw new NotFoundException();
      }
      const order = orderSnap.data() as Record<string, any>;
      const cancellation = (order['cancellation'] ?? null) as Record<string, any> | null;
      if (
        cancellation?.['status'] !== 'REFUNDING' ||
        cancellation?.['refundClaim']?.['token'] !== token
      ) {
        throw new ConflictException('주문 취소 claim이 더 이상 유효하지 않습니다.');
      }

      const now = this.firestore.Timestamp.now();
      if (order['status'] === 'CANCELLED') {
        tx.update(orderRef, {
          cancellation: {
            status: 'COMPLETED',
            reason,
            completedAt: this.toIso(now),
            updatedAt: this.toIso(now),
          },
          updatedAt: now,
        });
        return;
      }
      if (order['status'] !== 'RECRUITING') {
        throw new ConflictException('주문 상태가 변경되었습니다.');
      }

      const quantity = order['quantity'] as unknown;
      if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
        throw new BadRequestException('주문 수량이 올바르지 않아 취소할 수 없습니다.');
      }
      const gcRef = this.firestore.doc(`groupProductConfig/${order['productId']}`);
      const gcSnap = await tx.get(gcRef);

      tx.update(orderRef, {
        status: 'CANCELLED',
        cancelReason: reason,
        cancellation: {
          status: 'COMPLETED',
          reason,
          completedAt: this.toIso(now),
          updatedAt: this.toIso(now),
        },
        updatedAt: now,
      });
      if (gcSnap.exists) {
        tx.update(gcRef, {
          currentQuantity: this.firestore.FieldValue.increment(-quantity),
        });
      }
    });
  }

  private async recordLegacyConsumerCancellationState(
    storeId: string,
    orderId: string,
    token: string,
    status: 'REFUND_FAILED' | 'LOCAL_FAILED',
    reason: string,
  ) {
    await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) return;
      if (orderSnap.data()?.['storeId'] !== storeId) return;

      const cancellation = (orderSnap.data()?.['cancellation'] ?? null) as Record<
        string,
        any
      > | null;
      const ownsClaim = cancellation?.['refundClaim']?.['token'] === token;
      const localCompletionFailed =
        status === 'LOCAL_FAILED' && cancellation?.['status'] === 'COMPLETED';
      if (!ownsClaim && !localCompletionFailed) return;

      const now = this.firestore.Timestamp.now();
      tx.update(orderRef, {
        cancellation: {
          status,
          reason,
          updatedAt: this.toIso(now),
        },
        updatedAt: now,
      });
    });
  }

  async reviewOrder(storeId: string, orderId: string, userId: string) {
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists || snap.data()!['storeId'] !== storeId) {
      throw new NotFoundException();
    }
    const staleOrder = snap.data()!;
    if (staleOrder['userId'] !== userId) throw new ForbiddenException();
    const entryStatus = staleOrder['status'] as string;

    const outcome = await this.executeConsumerReviewedConvergence({
      storeId,
      orderId,
      requesterId: userId,
      entryStatus,
    });
    if (outcome === 'alreadyReviewed') {
      throw new BadRequestException('DELIVERED 또는 PICKED_UP 상태에서만 리뷰 가능합니다.');
    }

    return { orderId, status: 'REVIEWED' };
  }

  // Single semantic owner for consumer REVIEWED transition + settlement convergence.
  // Both generic updateStatus(consumer REVIEWED) and specialized reviewOrder share this.
  // - Fresh transaction revalidates store ownership + consumer userId + fresh status.
  // - Only DELIVERED|PICKED_UP fresh state performs the winner REVIEWED mutation.
  // - Same-command/cross-path loser performs no order write (409 via entry/fresh mismatch).
  // - Settlement reuses orderId idempotency; alreadyReviewed also converges before wrapper error.
  private async executeConsumerReviewedConvergence(input: {
    storeId: string;
    orderId: string;
    requesterId: string;
    entryStatus: string;
  }): Promise<'transitioned' | 'alreadyReviewed'> {
    const reviewableStatuses = ['DELIVERED', 'PICKED_UP'];
    let alreadyReviewed = false;
    let freshOrderForSettlement: Record<string, any> | null = null;

    await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${input.orderId}`);
      const latestSnap = await tx.get(orderRef);
      if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== input.storeId) {
        throw new NotFoundException();
      }
      const latestOrder = latestSnap.data()!;
      if (latestOrder['userId'] !== input.requesterId) throw new ForbiddenException();
      const freshStatus = latestOrder['status'] as string;
      if (freshStatus === 'REVIEWED') {
        if (input.entryStatus !== 'REVIEWED') {
          throw new ConflictException('주문 상태가 변경되었습니다.');
        }
        alreadyReviewed = true;
        freshOrderForSettlement = { ...latestOrder, id: input.orderId };
        return;
      }
      if (!reviewableStatuses.includes(freshStatus)) {
        if (freshStatus !== input.entryStatus) {
          throw new ConflictException('주문 상태가 변경되었습니다.');
        }
        throw new BadRequestException('DELIVERED 또는 PICKED_UP 상태에서만 리뷰 가능합니다.');
      }
      tx.update(orderRef, {
        status: 'REVIEWED',
        updatedAt: this.firestore.Timestamp.now(),
      });
      freshOrderForSettlement = { ...latestOrder, id: input.orderId };
    });

    const settlementOrder = { ...(freshOrderForSettlement ?? {}), id: input.orderId };
    await this.settlements.createSettlement(settlementOrder, 'REVIEWED');
    return alreadyReviewed ? 'alreadyReviewed' : 'transitioned';
  }

  async confirmPickup(storeId: string, orderId: string, userId: string, pickupCode: string) {
    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists || snap.data()!['storeId'] !== storeId) {
      throw new NotFoundException();
    }
    const staleOrder = snap.data()!;
    if (staleOrder['userId'] !== userId) throw new ForbiddenException();
    const entryStatus = staleOrder['status'] as string;

    let alreadyPickedUp = false;
    let freshOrderForSettlement: Record<string, any> | null = null;

    await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const latestSnap = await tx.get(orderRef);
      if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== storeId) {
        throw new NotFoundException();
      }
      const latestOrder = latestSnap.data()!;
      if (latestOrder['userId'] !== userId) throw new ForbiddenException();
      const freshStatus = latestOrder['status'] as string;
      if (freshStatus === 'PICKED_UP') {
        if (latestOrder['pickupCode'] !== pickupCode) {
          throw new BadRequestException('픽업 코드가 올바르지 않습니다.');
        }
        if (entryStatus !== 'PICKED_UP') {
          throw new ConflictException('주문 상태가 변경되었습니다.');
        }
        alreadyPickedUp = true;
        freshOrderForSettlement = { ...latestOrder, id: orderId };
        return;
      }
      if (freshStatus !== 'HUB_ARRIVED') {
        if (freshStatus !== entryStatus) {
          throw new ConflictException('주문 상태가 변경되었습니다.');
        }
        throw new BadRequestException('HUB_ARRIVED 상태에서만 픽업 확인 가능');
      }
      if (latestOrder['pickupCode'] !== pickupCode) {
        throw new BadRequestException('픽업 코드가 올바르지 않습니다.');
      }
      tx.update(orderRef, {
        status: 'PICKED_UP',
        updatedAt: this.firestore.Timestamp.now(),
      });
      freshOrderForSettlement = { ...latestOrder, id: orderId };
    });

    const settlementOrder = { ...(freshOrderForSettlement ?? staleOrder), id: orderId };
    await this.settlements.createSettlement(settlementOrder, 'PICKED_UP');
    if (alreadyPickedUp) {
      throw new BadRequestException('HUB_ARRIVED 상태에서만 픽업 확인 가능');
    }

    return { orderId, status: 'PICKED_UP' };
  }

  async hubConfirmPickup(
    storeId: string,
    orderId: string,
    requesterId: string,
    pickupCode: string,
  ) {
    // seller 소유권 검증
    const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
    if (!storeSnap.exists || storeSnap.data()?.['ownerId'] !== requesterId) {
      throw new ForbiddenException('해당 스토어에 대한 권한이 없습니다');
    }

    const snap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!snap.exists || snap.data()!['storeId'] !== storeId) {
      throw new NotFoundException();
    }
    const staleOrder = snap.data()!;
    const entryStatus = staleOrder['status'] as string;

    let alreadyPickedUp = false;
    let freshOrderForSettlement: Record<string, any> | null = null;

    await this.firestore.runTransaction(async (tx) => {
      const storeRef = this.firestore.doc(`stores/${storeId}`);
      const latestStoreSnap = await tx.get(storeRef);
      if (!latestStoreSnap.exists || latestStoreSnap.data()?.['ownerId'] !== requesterId) {
        throw new ForbiddenException('해당 스토어에 대한 권한이 없습니다');
      }
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const latestSnap = await tx.get(orderRef);
      if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== storeId) {
        throw new NotFoundException();
      }
      const latestOrder = latestSnap.data()!;
      const freshStatus = latestOrder['status'] as string;
      if (freshStatus === 'PICKED_UP') {
        if (latestOrder['pickupCode'] !== pickupCode) {
          throw new BadRequestException('픽업 코드가 올바르지 않습니다.');
        }
        if (entryStatus !== 'PICKED_UP') {
          throw new ConflictException('주문 상태가 변경되었습니다.');
        }
        alreadyPickedUp = true;
        freshOrderForSettlement = { ...latestOrder, id: orderId };
        return;
      }
      if (freshStatus !== 'HUB_ARRIVED') {
        if (freshStatus !== entryStatus) {
          throw new ConflictException('주문 상태가 변경되었습니다.');
        }
        throw new BadRequestException('HUB_ARRIVED 상태에서만 픽업 확인 가능');
      }
      if (latestOrder['pickupCode'] !== pickupCode) {
        throw new BadRequestException('픽업 코드가 올바르지 않습니다.');
      }
      tx.update(orderRef, {
        status: 'PICKED_UP',
        updatedAt: this.firestore.Timestamp.now(),
      });
      freshOrderForSettlement = { ...latestOrder, id: orderId };
    });

    const settlementOrder = { ...(freshOrderForSettlement ?? staleOrder), id: orderId };
    await this.settlements.createSettlement(settlementOrder, 'PICKED_UP');
    if (alreadyPickedUp) {
      throw new BadRequestException('HUB_ARRIVED 상태에서만 픽업 확인 가능');
    }

    return { orderId, status: 'PICKED_UP' };
  }

  // ────────────────────────────────────────────────────────────
  // Private helpers
  // ────────────────────────────────────────────────────────────

  private async assertOrderActionAccess(
    storeId: string,
    requesterId: string,
    role: string,
    order: Record<string, unknown>,
    nextStatus: string,
  ) {
    if (role === 'admin') return;
    if (role === 'seller') {
      const storeSnap = await this.firestore.doc(`stores/${storeId}`).get();
      if (storeSnap.exists && storeSnap.data()?.['ownerId'] === requesterId) return;
      throw new ForbiddenException('해당 스토어 주문을 변경할 권한이 없습니다.');
    }
    if (role === 'driver') {
      await this.driverScope.assertMutationEligibility({
        requesterId,
        requesterRole: role,
        storeId,
        order,
        expectedStatus: String(order['status']),
        nextStatus,
      });
      return;
    }
    if (role === 'consumer' && order['userId'] === requesterId) return;
    throw new ForbiddenException('해당 주문을 변경할 권한이 없습니다.');
  }

  private async updateDriverStatusInTransaction(input: {
    storeId: string;
    orderId: string;
    requesterId: string;
    requesterRole: string;
    expectedStatus: OrderStatus;
    dto: UpdateStatusDto;
    now: unknown;
  }) {
    await this.firestore.runTransaction(async (transaction) => {
      const orderRef = this.firestore.doc(`orders/${input.orderId}`);
      const latestSnap = await transaction.get(orderRef);
      if (!latestSnap.exists || latestSnap.data()?.['storeId'] !== input.storeId) {
        throwDriverOrderNotFound();
      }
      const latestOrder = latestSnap.data()!;
      if (this.hasPendingLegacyCancellation(latestOrder)) {
        throwDriverOrderStateConflict('주문 취소가 처리 중이어서 상태를 변경할 수 없습니다.', true);
      }
      const mutationInput = {
        requesterId: input.requesterId,
        requesterRole: input.requesterRole,
        storeId: input.storeId,
        order: { ...latestOrder, id: input.orderId },
        expectedStatus: input.expectedStatus,
        nextStatus: input.dto.status,
      };
      if (latestOrder['driverId'] == null && input.dto.status === 'DELIVERING') {
        await this.driverScope.assertFirstClaimEligibilityInTransaction(transaction, mutationInput);
      } else {
        await this.driverScope.assertMutationEligibilityInTransaction(transaction, mutationInput);
      }
      if (input.dto.status === 'DELIVERING') {
        await assertPaidRedeliveryResume({
          tx: transaction,
          firestore: this.firestore,
          order: { ...latestOrder, id: input.orderId },
          orderId: input.orderId,
          requesterRole: 'driver',
        });
      }
      const currentPaymentRequired = isCurrentRedeliveryPaymentRequired(latestOrder);
      const heldOrderDelta =
        input.dto.status === 'DELIVERY_HELD'
          ? 1
          : (input.dto.status === 'DELIVERING' && currentPaymentRequired) ||
              (input.expectedStatus === 'DELIVERY_HELD' && !currentPaymentRequired)
            ? -1
            : 0;
      if (heldOrderDelta !== 0 && latestOrder['roundId']) {
        // Single-owner held counter (driver envelope preserved inside the primitive).
        await this.capacity.adjustHeldOrderCountInTransaction(transaction, {
          storeId: input.storeId,
          roundId: latestOrder['roundId'],
          delta: heldOrderDelta,
          now: input.now,
          driverOrder: true,
        });
      }
      transaction.update(
        orderRef,
        this.buildStatusUpdate(latestOrder, input.dto, input.requesterId, input.now),
      );
    });
  }

  private buildStatusUpdate(
    order: Record<string, any>,
    dto: UpdateStatusDto,
    requesterId: string,
    now: unknown,
    confirmedCancelReason: string | null = null,
  ): Record<string, unknown> {
    const update: Record<string, unknown> = {
      status: dto.status,
      updatedAt: now,
    };
    if (confirmedCancelReason) update['cancelReason'] = confirmedCancelReason;
    if (dto.status === 'PREPARING' && dto.preparedAt) {
      const date = new Date(dto.preparedAt);
      if (isNaN(date.getTime())) {
        throw new BadRequestException('preparedAt must be a valid ISO8601 date');
      }
      update['preparedAt'] = this.firestore.Timestamp.fromDate(date);
    }
    if (dto.status === 'DELIVERING') update['driverId'] = requesterId;
    // 배송 완료 시각. 리뷰·환불로 상태와 updatedAt이 바뀌어도 남아 기사 오늘 완료 수가 이 값으로 센다.
    if (dto.status === 'DELIVERED') update['deliveredAt'] = now;
    if ((dto.status === 'HUB_ARRIVED' || dto.status === 'DELIVERED') && dto.photoUrl) {
      update['deliveryPhotoUrl'] = dto.photoUrl;
    }
    if (dto.status === 'DELIVERY_HELD') {
      const hold = dto.deliveryHold as Record<string, unknown> | undefined;
      if (!hold?.['reasonCode'] || !hold?.['reasonMessage']) {
        throw new BadRequestException('배송 보류 사유가 필요합니다.');
      }
      assertDeliveryHoldPolicy(hold);
      update['deliveryHold'] = {
        ...hold,
        heldAt: this.toIso(now),
        customerResponsible: hold['customerResponsible'] ?? false,
        redeliveryFee: hold['redeliveryFee'] ?? null,
        nextContactAt: hold['nextContactAt'] ?? null,
        nextDeliveryAt: hold['nextDeliveryAt'] ?? null,
        resolvedAt: null,
      };
      // 보류 회차 번호. 보류·재개 알림의 멱등 키와 반복 상한(order-transition-notice)에 쓴다.
      update['deliveryHoldCount'] = readDeliveryHoldCount(order) + 1;
      // 완료되지 않은 채 연결된 사진은 이 보류로 떼어 다음 배송 회차가 사진 없이 시작한다.
      Object.assign(update, detachDeliveryPhotosOnHold(order, dto.status, this.toIso(now)));
    } else if (
      (dto.status === 'DELIVERING' && isCurrentRedeliveryPaymentRequired(order)) ||
      (order['status'] === 'DELIVERY_HELD' && !isCurrentRedeliveryPaymentRequired(order))
    ) {
      update['deliveryHold'] = {
        ...(order['deliveryHold'] as Record<string, unknown>),
        resolvedAt: this.toIso(now),
      };
    }
    return update;
  }

  private toIso(value: unknown) {
    if (value instanceof Date) return value.toISOString();
    if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
      return (value as { toDate: () => Date }).toDate().toISOString();
    }
    return new Date(value as string | number).toISOString();
  }

  // 기사가 보류한 주문만 운영자에게 알린다(판매자·관리자가 직접 한 보류는 이미 안다). 응답을 늦추지 않게
  // 기다리지 않는다. 상태 변경이 커밋된 뒤에만 부른다.
  private alertDriverHold(
    role: string | undefined,
    dto: UpdateStatusDto,
    order: Record<string, unknown>,
    orderId: string,
  ) {
    if (role !== 'driver' || dto.status !== 'DELIVERY_HELD') return;
    void this.orderAlerts?.deliveryHeldByDriver(order, orderId, dto.deliveryHold?.reasonCode);
  }

  // 상태 변경이 커밋된 뒤 고객 알림을 응답과 분리해 보낸다. 같은 주문은 순서대로, 예외는 짧게 다시
  // 시도한 뒤 운영 알림으로 남긴다(OrderNoticeDispatcher). 알림은 멱등 키로 한 번만 나간다.
  // 서버 종료 중에만 알림이 끝날 때까지 기다린다. 알림 예외로 reject하지 않는다.
  private async notifyTransitionAfterCommit(
    order: Record<string, unknown>,
    from: OrderStatus,
    to: OrderStatus,
    orderId: string,
    idempotencyKey?: string,
    extraVariables: Record<string, string> = {},
  ): Promise<void> {
    // 밤 시간에는 배송 시작 알림을 보내지 않고 배송 완료 알림은 아침 감시 작업에 맡긴다(night-notice.ts).
    const night = nightNoticeDecision(order, to, timestampMillis(order['deliveredAt']), this.noticeClock());
    if (night !== 'send') {
      this.logger.log(
        `밤 시간이라 고객 알림을 지금 보내지 않습니다 (orderId=${orderId}, ${from}→${to}, ${night})`,
      );
      return;
    }
    await this.noticeDispatcher.dispatch(orderId, `${from}→${to}`, () =>
      this.sendTransitionNotification(order, from, to, orderId, idempotencyKey, extraVariables),
    );
    if (to !== 'DELIVERY_HELD') return;
    // 재배송비가 있는 보류는 결제 안내를 이어서 보낸다. 재배송 준비로 돌릴 때와 같은 안내·멱등 키라 한 보류에 한 번만 간다.
    await this.noticeDispatcher.dispatch(orderId, '보류 뒤 재배송비 결제 안내', async () => {
      const held = (await this.firestore.doc(`orders/${orderId}`).get()).data();
      if (held?.['status'] !== 'DELIVERY_HELD' && held?.['status'] !== 'PREPARING') return;
      await this.sendTransitionNotification(held, 'DELIVERY_HELD', 'PREPARING', orderId);
    });
  }

  private async sendTransitionNotification(
    order: Record<string, unknown>,
    from: OrderStatus,
    to: OrderStatus,
    orderId: string,
    idempotencyKey?: string,
    extraVariables: Record<string, string> = {},
  ) {
    const isGroup = order['saleType'] === 'group';

    // 공동구매 전용 템플릿 오버라이드 (스펙: 전체 참여자 알림 필요)
    const GROUP_TEMPLATE_OVERRIDES: Partial<
      Record<OrderStatus, Partial<Record<OrderStatus, string>>>
    > = {
      PREPARING: { DELIVERING: 'GROUP_DELIVERING' },
      DELIVERING: { DELIVERED: 'GROUP_DELIVERED' },
    };

    if (
      from === 'DELIVERY_HELD' &&
      to === 'PREPARING' &&
      (!isCurrentRedeliveryPaymentRequired(order) || isPaymentRequestedForCurrentHold(order))
    ) {
      return;
    }
    // 고객이 현재 보류의 재배송비를 미리 결제했거나 결제할 수 없으면(유료 재배송 뒤 다시 보류한 주문 등)
    // 결제 요청 알림톡을 보내지 않는다.
    if (
      from === 'DELIVERY_HELD' &&
      to === 'PREPARING' &&
      !(await this.canPayCurrentRedeliveryFee(order, orderId))
    ) {
      return;
    }

    const isRedeliveryResume =
      to === 'DELIVERING' &&
      (from === 'DELIVERY_HELD' ||
        (from === 'PREPARING' && isCurrentRedeliveryPaymentRequired(order)));
    const templateCode: string | null =
      isRedeliveryResume
        ? 'ORDER_DELIVERING'
        : (isGroup ? GROUP_TEMPLATE_OVERRIDES[from]?.[to] : null) ??
          NOTIFICATION_MAP[from]?.[to] ??
          (to === 'CANCELLED' ? 'ORDER_CANCELLED' : null);

    if (!templateCode) return;

    // 같은 전이 알림은 결정적인 멱등 키로 한 번만 보내고, 보류·재개를 반복하면 보류 회차 상한까지만 보낸다.
    const holdCycle = transitionHoldCycle(order, to);
    if (exceedsDeliveryHoldNoticeLimit(from, to, holdCycle)) {
      this.logger.warn(
        `배송 보류 알림 상한(${MAX_NOTIFIED_DELIVERY_HOLDS}회)을 넘어 알림을 보내지 않습니다 (orderId=${orderId}, holdCycle=${holdCycle}, ${from}→${to})`,
      );
      return;
    }
    const noticeKey = idempotencyKey ?? orderTransitionNoticeKey(orderId, from, to, holdCycle);

    const variables: Record<string, string> = {
      orderId: customerOrderLabel(order, orderId),
      ...extraVariables,
    };
    if (templateCode === 'ORDER_HUB_ARRIVED') {
      variables['productName'] = textField(order['productName']);
      variables['pickupCode'] = textField(order['pickupCode']);
      variables['hubAddress'] = textField(order['hubAddress']);
    }
    const GROUP_TEMPLATES = [
      'GROUP_PREPARING',
      'GROUP_DELIVERING',
      'GROUP_DELIVERED',
      'GROUP_CONFIRMED',
    ];

    if (isGroup && GROUP_TEMPLATES.includes(templateCode)) {
      variables['productName'] = textField(order['productName']);
      // 전체 참여자 알림은 참여 주문마다 같은 단계 알림을 한 번만 보낸다(여러 참여 주문이 같은 단계로
      // 바뀌어도 참여자가 같은 알림을 거듭 받지 않는다).
      await this.notifications.sendToGroupParticipants(
        order['productId'] as string,
        templateCode as any,
        variables,
        groupTransitionNoticeScope(String(order['productId']), templateCode),
      );
    } else {
      await this.notifications.sendToUser(
        order['userId'] as string,
        templateCode as any,
        variables,
        orderId,
        noticeKey,
      );
    }
  }

  // 손님이 현재 보류의 재배송비를 지금 결제할 수 있는지 본다. 판정은 손님 화면의 결제 버튼과 같은
  // resolveRedeliveryPaymentActionability().canPay를 쓴다. 알림은 best effort라 charge를 읽지 못하면
  // 결제 요청 알림을 기존대로 보낸다.
  private async canPayCurrentRedeliveryFee(
    order: Record<string, unknown>,
    orderId: string,
  ): Promise<boolean> {
    const chargeId = order['redeliveryChargeId'];
    if (typeof chargeId !== 'string' || chargeId.length === 0) return true;
    try {
      const chargeSnap = await this.firestore.doc(`orderCharges/${chargeId}`).get();
      return resolveRedeliveryPaymentActionability({
        order: { ...order, id: orderId },
        chargeExists: chargeSnap.exists,
        charge: chargeSnap.exists ? chargeSnap.data() : undefined,
      }).canPay;
    } catch (error) {
      // 주문 id와 오류 코드만 남긴다(고객 정보·charge 본문은 로그에 남기지 않는다).
      const code = (error as { code?: unknown } | null)?.code;
      const reason = textField(code, error instanceof Error ? error.name : 'unknown');
      this.logger.warn(
        `재배송비 결제 상태를 읽지 못해 결제 요청 알림을 그대로 보냅니다 (orderId=${orderId}, error=${reason})`,
      );
      return true;
    }
  }

  private resolveDeliveryHoldCustomerReason(reasonCode: unknown): string {
    if (
      typeof reasonCode !== 'string' ||
      !DELIVERY_HOLD_CUSTOMER_REASONS[reasonCode]
    ) {
      throw new BadRequestException('올바른 배송 보류 사유 코드가 필요합니다.');
    }
    return DELIVERY_HOLD_CUSTOMER_REASONS[reasonCode];
  }

  private normalizeSellerCancelReason(reason: unknown): string {
    if (reason === undefined || reason === null) return '판매자 취소';
    if (typeof reason !== 'string') {
      throw new BadRequestException('취소 사유는 문자열이어야 합니다.');
    }
    const normalized = reason.trim();
    if (normalized.length === 0) return '판매자 취소';
    if (normalized.length > 100) {
      throw new BadRequestException('취소 사유는 100자 이하여야 합니다.');
    }
    if (
      Array.from(normalized).some((character) => {
        const code = character.charCodeAt(0);
        return code <= 31 || code === 127;
      })
    ) {
      throw new BadRequestException('취소 사유에는 줄바꿈이나 제어문자를 사용할 수 없습니다.');
    }
    // 취소 사유는 고객 알림톡(ORDER_CANCELLED)에 그대로 실리므로 연락처·링크를 받지 않는다.
    // 전화번호는 휴대폰뿐 아니라 유선·인터넷전화·안심번호·대표번호(1588 등)도 막는다.
    if (
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(normalized) ||
      /(?:01[016789])[\s-]?\d{3,4}[\s-]?\d{4}/.test(normalized) ||
      containsPhoneNumber(normalized)
    ) {
      throw new BadRequestException('취소 사유에는 이메일이나 전화번호를 포함할 수 없습니다.');
    }
    if (containsLinkLike(normalized)) {
      throw new BadRequestException('취소 사유에는 웹 주소나 도메인을 포함할 수 없습니다.');
    }
    return normalized;
  }

}
