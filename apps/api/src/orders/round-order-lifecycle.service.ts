import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  assertCancellationClaim,
  timestampMillis,
  type SaleRoundCancellationClaim,
  type SaleRoundRecord,
} from '../sale-rounds/sale-round-state.contract';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  REFUND_NOTICE_REASONS,
  type RefundNoticeKind,
  refundNoticeIdempotencyKey,
} from '../notifications/refund-notice-reasons';
import { sendIfUnrecorded } from '../notifications/unrecorded-notice';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { FINALIZATION_REFUND_OWNER } from '../payments/_lib/refund-ownership';
import { PaymentsService } from '../payments/payments.service';
import { tidyFinishedRefundIssues } from '../payments/_lib/finished-refund-issue';
import { isSettlementCancellationFinished } from '../settlements/_lib/settlement-cancellation';
import { SettlementsService } from '../settlements/settlements.service';
import { assertDeliveryHoldPolicy } from './delivery-hold-policy';
import { detachDeliveryPhotosOnHold, hasCurrentCycleDeliveryPhoto } from './delivery-photo-cycle';
import { deliveryTransitionViolation } from './orders.helpers';
import {
  isAllowedRedeliveryFee,
  REDELIVERY_FEE_RANGE_MESSAGE,
  type OrderStatus,
  type UpdateStatusDto,
} from './dto/update-status.dto';
import {
  isPaidRedeliveryFailed,
  redeliveryFailurePatch,
  stageRedeliveryFailure,
} from './_lib/redelivery-failure';
import {
  hasUnrefundedPaymentInTransaction,
  isPaymentRefunded,
  readRefundStateInTransaction,
} from './_lib/unrefunded-payment';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';
import { OrderCapacityService } from './order-capacity.service';
import { DriverOrderScopeService } from './driver-order-scope.service';
import { RoundWriteQueueService } from './round-write-queue.service';
import {
  CANCELLED_BEFORE_PAYMENT_FIELD,
  isBeforeRoundOrderClose,
  isCancellableOrderStatus,
  isOrderCancellationInProgress,
} from './order-cancellation-state';
import { readDeliveryHoldCount } from './order-transition-notice';
import {
  type CancelRefundNoticeKind,
  claimRefundNotice,
  isRefundNoticeClaimed,
} from './refund-notice-claim';
import {
  assertPaidRedeliveryResume,
  isCurrentRedeliveryPaymentRequired,
  isDeliveryHoldUnresolved,
} from './redelivery-resume-gate';
import {
  throwDriverOrderNotFound,
  throwDriverOrderStateConflict,
} from './driver-order-error';
import { customerOrderLabel } from '../notifications/customer-order-label';

type OrderRecord = Record<string, any>;

/** 환불된 취소를 손님에게 알린다. 취소를 끝낸 주문을 받으며 예외를 던지지 않는다. */
type OnRefunded = (order: OrderRecord) => Promise<void>;

type LocalCancellationResult = {
  completed: boolean;
  needsRefund: boolean;
  /** 손님에게 환불을 알릴 차례면 취소를 끝낸 주문. */
  noticeOrder?: OrderRecord;
  /** 끝난 취소의 본 결제가 환불돼 있다. */
  paymentRefunded?: boolean;
};

@Injectable()
export class RoundOrderLifecycleService {
  private readonly driverScope: DriverOrderScopeService;
  private readonly issueWriter: OperationIssueWriterService;

  constructor(
    private readonly firestore: FirestoreService,
    private readonly payments: PaymentsService,
    private readonly settlements: SettlementsService,
    private readonly capacity: OrderCapacityService,
    driverScope?: DriverOrderScopeService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly notices: OrderNoticeDispatcher = new OrderNoticeDispatcher(),
    @Optional() issueWriter?: OperationIssueWriterService,
    @Optional() private readonly queue: RoundWriteQueueService = new RoundWriteQueueService(),
  ) {
    this.driverScope = driverScope ?? new DriverOrderScopeService(firestore);
    this.issueWriter = issueWriter ?? new OperationIssueWriterService(firestore);
  }

  async updateStatus(input: {
    storeId: string;
    orderId: string;
    expectedStatus: OrderStatus;
    dto: UpdateStatusDto;
    requesterId: string;
    requesterRole?: string;
    /** 취소일 때, 환불된 취소를 이 요청이 손님에게 알릴 차례면 한 번 부른다. */
    onRefunded?: OnRefunded;
  }) {
    if (input.dto.status === 'CANCELLED') {
      return this.cancel({
        storeId: input.storeId,
        orderId: input.orderId,
        reason: input.dto.reason ?? '판매자 취소',
        notice: input.onRefunded && { kind: 'SELLER_CANCEL', send: input.onRefunded },
      });
    }

    const now = this.firestore.Timestamp.now();
    const failureIssue = await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${input.orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== input.storeId) {
        if (input.requesterRole === 'driver') {
          throwDriverOrderNotFound();
        }
        throw new NotFoundException();
      }
      const order = orderSnap.data() as OrderRecord;
      if (order['status'] !== input.expectedStatus) {
        if (input.requesterRole === 'driver') {
          throwDriverOrderStateConflict('주문 상태가 변경되었습니다.', true);
        }
        throw new ConflictException('주문 상태가 변경되었습니다.');
      }
      if (isOrderCancellationInProgress(order)) {
        if (input.requesterRole === 'driver') {
          throwDriverOrderStateConflict(
            '주문 취소가 진행 중이어서 배송 상태를 변경할 수 없습니다.',
            true,
          );
        }
        throw new ConflictException('주문 취소가 진행 중이어서 주문 상태를 변경할 수 없습니다.');
      }
      // 진입 검사는 트랜잭션 밖에서 읽은 주문으로 했다. 재배송하지 않는 보류(상품 파손)의 해제 금지는
      // 최신 주문으로 다시 본다(그 사이 보류가 바뀌어도 취소 외 전이를 막는다).
      const holdLockViolation = deliveryTransitionViolation(
        order['status'] as OrderStatus,
        input.dto.status,
        order,
      );
      if (holdLockViolation) {
        if (input.requesterRole === 'driver') {
          throwDriverOrderStateConflict(holdLockViolation, true);
        }
        throw new ForbiddenException(holdLockViolation);
      }
      if (input.requesterRole === 'driver') {
        const mutationInput = {
          requesterId: input.requesterId,
          requesterRole: input.requesterRole,
          storeId: input.storeId,
          order: { ...order, id: input.orderId },
          expectedStatus: input.expectedStatus,
          nextStatus: input.dto.status,
        };
        if (order['driverId'] == null && input.dto.status === 'DELIVERING') {
          await this.driverScope.assertFirstClaimEligibilityInTransaction(tx, mutationInput);
        } else {
          await this.driverScope.assertMutationEligibilityInTransaction(tx, mutationInput);
        }
      }
      if (input.dto.status === 'DELIVERING') {
        await assertPaidRedeliveryResume({
          tx,
          firestore: this.firestore,
          order: { ...order, id: input.orderId },
          orderId: input.orderId,
          requesterRole: input.requesterRole,
        });
      }
      // 재배송비 결제를 기다리는 보류는 PREPARING으로 돌아와도 보류 집계에 남고, 결제는 그 보류의
      // heldAt에 연결돼 있다. 다시 보류하면 집계가 두 번 늘고 새 heldAt이 결제 연결을 끊으므로
      // 결제로 재개하거나 취소할 때까지 거절한다.
      if (
        input.dto.status === 'DELIVERY_HELD' &&
        order['status'] === 'PREPARING' &&
        isCurrentRedeliveryPaymentRequired(order)
      ) {
        const message =
          '재배송비 결제를 기다리는 주문은 다시 배송 보류할 수 없습니다. 결제를 기다리거나 주문을 취소해 주세요.';
        if (input.requesterRole === 'driver') {
          throwDriverOrderStateConflict(message, true);
        }
        throw new ConflictException(message);
      }
      // 이번 배송 회차에 연결된 사진만 완료 근거로 본다. 보류 전 사진은 보류 전이가 떼고,
      // 연결 시점을 알 수 없는 예전 연결은 보류 이력이 있으면 인정하지 않는다(delivery-photo-cycle).
      if (
        input.dto.status === 'DELIVERED' &&
        order['deliveryMethod'] === 'direct' &&
        !hasCurrentCycleDeliveryPhoto(order)
      ) {
        if (input.requesterRole === 'driver') {
          throwDriverOrderStateConflict('배송 사진 연결 후에만 배송을 완료할 수 있습니다.');
        }
        throw new ForbiddenException('배송 사진 연결 후에만 배송을 완료할 수 있습니다.');
      }
      if (
        input.dto.status === 'DELIVERED' &&
        order['deliveryMethod'] === 'direct' &&
        input.dto.photoUrl
      ) {
        throw new BadRequestException('회차 직배송 사진은 공개 URL로 연결할 수 없습니다.');
      }

      const update = this.buildStatusUpdate(order, input.dto, input.requesterId, now);
      // 재배송비를 낸 재배송이 또 보류되면 손님은 다시 결제할 수 없다. 보류와 함께 운영 기록을 남긴다.
      const held = { ...order, ...update };
      const heldAt = String(held['deliveryHold']?.['heldAt'] ?? '');
      const redeliveryFailure =
        input.dto.status === 'DELIVERY_HELD' && isPaidRedeliveryFailed(held)
          ? await stageRedeliveryFailure(this.issueWriter, tx, {
              order: held,
              orderId: input.orderId,
              heldAt,
            })
          : null;
      const currentPaymentRequired = isCurrentRedeliveryPaymentRequired(order);
      const heldOrderDelta =
        input.dto.status === 'DELIVERY_HELD'
          ? 1
          : (input.dto.status === 'DELIVERING' && currentPaymentRequired) ||
              (input.expectedStatus === 'DELIVERY_HELD' && !currentPaymentRequired)
            ? -1
            : 0;
      if (heldOrderDelta !== 0) {
        // Single-owner held counter: OrderCapacityService is the sole writer.
        // Read-before-write holds (order read above, round read inside the
        // primitive, writes after), fail-closed on missing/underflow.
        await this.capacity.adjustHeldOrderCountInTransaction(tx, {
          storeId: input.storeId,
          roundId: order['roundId'],
          delta: heldOrderDelta,
          now,
          driverOrder: input.requesterRole === 'driver',
        });
      }
      redeliveryFailure?.write();
      tx.update(orderRef, {
        ...update,
        ...(redeliveryFailure ? redeliveryFailurePatch(redeliveryFailure, heldAt) : {}),
      });
      return redeliveryFailure;
    });
    if (failureIssue) this.issueWriter.alertIfOpened(failureIssue);
    return { orderId: input.orderId, status: input.dto.status };
  }

  async cancelByConsumer(input: {
    storeId: string;
    orderId: string;
    userId: string;
    reason?: string;
    /** 환불된 취소를 이 요청이 손님에게 알릴 차례면 한 번 부른다. */
    onRefunded?: OnRefunded;
  }) {
    const orderSnap = await this.firestore.doc(`orders/${input.orderId}`).get();
    if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== input.storeId) {
      throw new NotFoundException();
    }
    const order = orderSnap.data() as OrderRecord;
    if (order['userId'] !== input.userId) throw new ForbiddenException();
    // 이미 끝난 취소를 다시 부르면 줄을 서지 않고 같은 답을 준다. 이 취소로 알리기로 한 안내는 다시 맡긴다.
    if (await this.isCancellationFinished(order, input.orderId)) {
      if (isRefundNoticeClaimed(order, 'CUSTOMER_CANCEL')) await input.onRefunded?.(order);
      return { orderId: input.orderId, status: 'CANCELLED' };
    }
    return this.cancel({
      storeId: input.storeId,
      orderId: input.orderId,
      reason: input.reason ?? '소비자 취소',
      requireOpenRound: true,
      customerId: input.userId,
      notice: input.onRefunded && { kind: 'CUSTOMER_CANCEL', send: input.onRefunded },
    });
  }

  /** 취소가 끝났고 환불할 본 결제도 남지 않았는지. claimCancellation이 더 할 일이 없다고 보는 조건과 같다. */
  private async isCancellationFinished(order: OrderRecord, orderId: string): Promise<boolean> {
    if (order['status'] !== 'CANCELLED' || order['cancellation']?.['status'] !== 'COMPLETED') {
      return false;
    }
    const payment = (await this.firestore.doc(`payments/${orderId}`).get()).data();
    return payment?.['status'] !== 'PAID' || Boolean(payment['refundedAt']);
  }

  async cancelForRound(input: {
    storeId: string;
    orderId: string;
    expectedStatus: OrderStatus;
    reason: string;
    cancellationClaim?: SaleRoundCancellationClaim;
    /** 결제가 환불된 주문이면 취소 완료 뒤 고객에게 ORDER_CANCELLED를 보낸다. */
    customerNotice?: RefundNoticeKind;
  }) {
    const kind = input.customerNotice;
    return this.cancel({
      storeId: input.storeId,
      orderId: input.orderId,
      reason: input.reason,
      cancellationClaim: input.cancellationClaim,
      notice: kind && {
        kind,
        send: (order) => this.sendRefundNotice(order, input.orderId, kind),
      },
    });
  }

  private async sendRefundNotice(
    order: Record<string, any>,
    orderId: string,
    kind: RefundNoticeKind,
  ) {
    const { notifications } = this;
    if (!notifications || typeof order['userId'] !== 'string') return;
    // 안내 실패가 이미 끝난 환불·취소를 되돌리지 않는다. 예외는 디스패처가 다시 시도하고 운영 알림으로 남긴다.
    const key = refundNoticeIdempotencyKey(kind, orderId);
    await this.notices.dispatch(
      orderId,
      `${kind} 환불 안내`,
      sendIfUnrecorded(this.firestore, key, () =>
        notifications.sendToUser(
          order['userId'],
          'ORDER_CANCELLED',
          {
            orderId: customerOrderLabel(order, orderId),
            reason: REFUND_NOTICE_REASONS[kind],
          },
          orderId,
          key,
        ),
      ),
    );
  }

  private async cancel(input: {
    storeId: string;
    orderId: string;
    reason: string;
    requireOpenRound?: boolean;
    cancellationClaim?: SaleRoundCancellationClaim;
    /** 손님이 부른 취소면 그 손님. 줄에서 그 손님의 몫으로 센다. */
    customerId?: string;
    /** 환불된 취소를 손님에게 알리는 방법. 없으면 알리지 않는다. */
    notice?: { kind: CancelRefundNoticeKind; send: OnRefunded };
  }) {
    const claimed = await this.claimCancellation(input);
    if (claimed.done) {
      if (input.notice && claimed.order && isRefundNoticeClaimed(claimed.order, input.notice.kind)) {
        await input.notice.send(claimed.order);
      }
      return { orderId: input.orderId, status: 'CANCELLED' };
    }

    if (claimed.needsRefund) {
      await this.processCancellationRefund(input);
    }

    let localCancellation: LocalCancellationResult;
    try {
      localCancellation = await this.applyLocalCancellation(input, {
        refundTried: claimed.needsRefund,
      });
    } catch (error) {
      await this.recordCancellationState(input, 'LOCAL_FAILED');
      throw error;
    }
    if (localCancellation.needsRefund) {
      await this.processCancellationRefund(input);
      try {
        localCancellation = await this.applyLocalCancellation(input, {
          refundTried: true,
          lastAttempt: true,
        });
      } catch (error) {
        await this.recordCancellationState(input, 'LOCAL_FAILED');
        throw error;
      }
    }
    if (!localCancellation.completed) {
      throw new ConflictException('환불 처리 결과를 확인할 수 없어 주문 취소를 완료하지 못했습니다.');
    }
    // 취소와 환불은 끝났다. 아래 정산이 실패해도 손님 안내는 빠지지 않게 먼저 맡긴다.
    if (localCancellation.noticeOrder) await input.notice?.send(localCancellation.noticeOrder);

    try {
      if (input.cancellationClaim) {
        await this.assertRoundCancellationClaim(input.orderId, input.cancellationClaim);
      }
      await this.settlements.cancelSettlement(input.orderId);
    } catch (error) {
      // 주문은 이미 완료됐지만 정산이 남았을 수 있다. 이 기록이 있어야 다음 시도가 정산을 다시 정리한다.
      await this.recordCancellationState(input, 'LOCAL_FAILED', { settlementFailed: true });
      throw error;
    }
    if (localCancellation.paymentRefunded) {
      await tidyFinishedRefundIssues(this.firestore, input.orderId);
    }
    return { orderId: input.orderId, status: 'CANCELLED' };
  }

  private async claimCancellation(input: {
    storeId: string;
    orderId: string;
    reason: string;
    requireOpenRound?: boolean;
    cancellationClaim?: SaleRoundCancellationClaim;
    customerId?: string;
  }) {
    // Retry purity: the post-transaction decision must come from the committed
    // attempt's return value only. An outer `let result` mutated inside the
    // callback would leak an aborted attempt's done/needsRefund decision into
    // the committed retry.
    const claim = () => this.firestore.runTransaction<{
      done: boolean;
      needsRefund: boolean;
      /** 이미 닫힌 주문이면 읽은 그대로. */
      order?: OrderRecord;
    }>(
      async (tx) => {
        const orderRef = this.firestore.doc(`orders/${input.orderId}`);
        const paymentRef = this.firestore.doc(`payments/${input.orderId}`);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== input.storeId) {
          throw new NotFoundException();
        }
        const order = orderSnap.data() as OrderRecord;
        const paymentSnap = await tx.get(paymentRef);
        const payment = paymentSnap.exists ? (paymentSnap.data() as OrderRecord) : null;
        const paymentIsPaid = payment?.['status'] === 'PAID' && !payment['refundedAt'];
        if (input.cancellationClaim) {
          await this.assertRoundCancellationClaimInTransaction(tx, order, input.cancellationClaim);
        }
        if (order['status'] === 'CANCELLED') {
          if (paymentIsPaid) this.markCancelledOrderRefunding(tx, orderRef, order);
          return {
            done: order['cancellation']?.['status'] === 'COMPLETED' && !paymentIsPaid,
            needsRefund: paymentIsPaid,
            order,
          };
        }
        const cancellationStatus = order['cancellation']?.['status'] as string | undefined;
        if (cancellationStatus === 'REFUNDING') {
          // 본 결제가 이미 환불됐어도 재배송비 환불 전에 멈췄을 수 있어 환불 단계부터 이어 간다.
          return { done: false, needsRefund: true };
        }
        if (!['LOCAL_PENDING', 'LOCAL_FAILED'].includes(cancellationStatus ?? '')) {
          if (!isCancellableOrderStatus(order)) {
            throw new ForbiddenException('취소할 수 없는 주문 상태입니다.');
          }
          if (input.requireOpenRound) await this.assertRoundOpen(tx, order, input.storeId);
          if (cancellationStatus === 'REFUNDING') {
            throw new ConflictException('주문 취소가 이미 처리 중입니다.');
          }
          const needsRefund = order['status'] !== 'PENDING' || paymentIsPaid;
          tx.update(orderRef, {
            cancellation: {
              status: needsRefund ? 'REFUNDING' : 'LOCAL_PENDING',
              reason: input.reason,
              updatedAt: this.toIso(this.firestore.Timestamp.now()),
            },
            updatedAt: this.firestore.Timestamp.now(),
          });
          return { done: false, needsRefund };
        }
        return { done: false, needsRefund: false };
      },
    );
    // 503이나 429가 되면 아직 아무것도 쓰지 않았다. 다시 누르면 처음부터 한다.
    return this.queue.run(claim, { customerId: input.customerId });
  }

  private async applyLocalCancellation(
    input: {
      storeId: string;
      orderId: string;
      reason: string;
      cancellationClaim?: SaleRoundCancellationClaim;
      customerId?: string;
      notice?: { kind: CancelRefundNoticeKind };
    },
    options: { refundTried?: boolean; lastAttempt?: boolean } = {},
  ) {
    const now = this.firestore.Timestamp.now();
    // Retry purity: same committed-callback-return-only principle as
    // claimCancellation. Every non-throw path returns its decision; no outer
    // mutable result may carry an aborted attempt's values into the caller.
    const apply = () => this.firestore.runTransaction<LocalCancellationResult>(
      async (tx) => {
        const orderRef = this.firestore.doc(`orders/${input.orderId}`);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== input.storeId) {
          throw new NotFoundException();
        }
        const order = orderSnap.data() as OrderRecord;
        // 완료 판단과 같은 트랜잭션에서 본다. 어느 상태에서 이어 왔든 환불할 본 결제나 재배송비가
        // 남아 있으면 완료하지 않고 환불 단계로 돌아간다.
        const { remains: refundRemains, payment } = await readRefundStateInTransaction(
          this.firestore,
          tx,
          input.orderId,
        );
        const paymentRefunded = isPaymentRefunded(payment);
        if (input.cancellationClaim) {
          await this.assertRoundCancellationClaimInTransaction(tx, order, input.cancellationClaim);
        }
        if (order['status'] === 'CANCELLED') {
          if (refundRemains) {
            if (refundRemains === 'payment') this.markCancelledOrderRefunding(tx, orderRef, order);
            return { completed: false, needsRefund: true };
          }
          // 다른 요청이 먼저 닫은 주문이다. 취소 기록 없이 닫힌 주문은 이 요청이 환불했을 때만 알린다.
          const notice =
            input.notice && paymentRefunded && (order['cancellation'] || options.refundTried)
              ? claimRefundNotice(order, input.notice.kind)
              : null;
          if (order['cancellation']?.['status'] !== 'COMPLETED') {
            // 시간 초과·결제 실패로 먼저 닫힌 주문의 취소도 결제 기록이 없으면 결제 전에 취소한 것이다.
            const cancelledBeforePayment = !payment && !order[CANCELLED_BEFORE_PAYMENT_FIELD];
            tx.update(orderRef, {
              ...notice?.patch,
              ...(cancelledBeforePayment ? { [CANCELLED_BEFORE_PAYMENT_FIELD]: now } : {}),
              cancellation: {
                status: 'COMPLETED',
                reason: input.reason,
                completedAt: this.toIso(now),
                updatedAt: this.toIso(now),
              },
              updatedAt: now,
            });
          } else if (notice && Object.keys(notice.patch).length > 0) {
            tx.update(orderRef, notice.patch);
          }
          return {
            completed: true,
            needsRefund: false,
            noticeOrder: notice?.send ? order : undefined,
            paymentRefunded,
          };
        }
        // 시작된 취소면 어느 진행 표시든 받는다. 겹친 요청이나 예전 서버가 표시를 REFUND_FAILED로 덮어썼어도
        // 완료할 수 있는지는 표시가 아니라 위에서 읽은 남은 환불로 정한다.
        if (!isOrderCancellationInProgress(order)) {
          throw new ConflictException('주문 취소 재시도 상태가 아닙니다.');
        }
        if (refundRemains) {
          // 이 요청이 환불을 더 하지 않으면(lastAttempt) 표시를 바꾸지 않는다. 다른 요청이 남긴 실패를
          // REFUNDING으로 가리지 않기 위해서다. 이미 REFUNDING이면 다시 쓰지 않아 멈춘 취소의 기준 시각을 지킨다.
          if (!options.lastAttempt && order['cancellation']?.['status'] !== 'REFUNDING') {
            tx.update(orderRef, {
              cancellation: {
                status: 'REFUNDING',
                reason: input.reason,
                updatedAt: this.toIso(now),
              },
              updatedAt: now,
            });
          }
          return { completed: false, needsRefund: true };
        }
        // Re-read guard: the cancellation was claimed from a cancellable status.
        // If the order has since moved elsewhere (e.g. delivery progressed), do
        // not blindly overwrite it to CANCELLED; the caller records LOCAL_FAILED.
        if (!isCancellableOrderStatus(order)) {
          throw new ConflictException(
            '주문 상태가 취소 가능한 상태가 아니어서 주문 취소를 완료하지 못했습니다.',
          );
        }
        // An unresolved paid-redelivery hold keeps the order in the held
        // projection even after DELIVERY_HELD → PREPARING (see updateStatus
        // heldOrderDelta), so cancelling from there must exit it too.
        const holdStillCounted =
          order['status'] === 'DELIVERY_HELD' ||
          (order['status'] === 'PREPARING' && isCurrentRedeliveryPaymentRequired(order));
        // Single-owner cancellation convergence: reservation ordered
        // projection and held projection move exactly once in one read phase
        // (reservation + round + items) followed by one write phase. No direct
        // FieldValue.increment outside OrderCapacityService.
        const needsHeldExit = holdStillCounted && order['roundId'];
        if (order['reservationId'] || needsHeldExit) {
          await this.capacity.releaseForOrderCancellationInTransaction(tx, {
            reservationId: order['reservationId'] ?? null,
            storeId: input.storeId,
            roundId: order['roundId'] ?? null,
            decrementHeld: Boolean(needsHeldExit),
            now,
            cancelledUnpaidByCustomer: input.customerId !== undefined && !payment,
          });
        }
        const notice =
          input.notice && paymentRefunded ? claimRefundNotice(order, input.notice.kind) : null;
        const cancelledUpdate: OrderRecord = {
          ...notice?.patch,
          status: 'CANCELLED',
          cancelReason: input.reason,
          cancellation: {
            status: 'COMPLETED',
            reason: input.reason,
            completedAt: this.toIso(now),
            updatedAt: this.toIso(now),
          },
          updatedAt: now,
          // 결제 전에 취소했다는 표시. 뒤늦게 결제되면 10분 작업이 이 표시로 찾아 환불하고 손님에게 알린다.
          ...(order['status'] === 'PENDING' ? { [CANCELLED_BEFORE_PAYMENT_FIELD]: now } : {}),
        };
        // Close any open delivery hold so a cancelled order no longer asks for
        // a redelivery fee payment.
        if (isDeliveryHoldUnresolved(order['deliveryHold'])) {
          cancelledUpdate['deliveryHold'] = {
            ...(order['deliveryHold'] as OrderRecord),
            resolvedAt: this.toIso(now),
          };
        }
        tx.update(orderRef, cancelledUpdate);
        return {
          completed: true,
          needsRefund: false,
          noticeOrder: notice?.send ? order : undefined,
          paymentRefunded,
        };
      },
    );
    // 시작한 취소를 끝내는 일이다. 환불한 뒤 여기서 멈추면 사람이 다시 눌러야 하므로 오래 기다렸어도 끝낸다.
    return this.queue.run(apply, {
      first: true,
      startWhenLate: true,
      customerId: input.customerId,
    });
  }

  private async processCancellationRefund(input: {
    storeId: string;
    orderId: string;
    reason: string;
    cancellationClaim?: SaleRoundCancellationClaim;
  }) {
    try {
      await this.payments.processRefundByOrderId(input.orderId, input.reason);
      const charges = await this.payments.refundOrderChargesByOrderId(input.orderId, input.reason);
      // 다른 시도가 처리 중이거나 결과가 불확실해 PAID로 남은 재배송비가 있으면 취소를 완료하지 않는다.
      if (charges.unsettledCount > 0) {
        throw new ConflictException(
          '재배송비 환불이 아직 끝나지 않아 주문 취소를 완료하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
        );
      }
    } catch (error) {
      await this.recordCancellationState(input, 'REFUND_FAILED');
      throw error;
    }
    await this.recordCancellationState(input, 'LOCAL_PENDING');
  }

  private async recordCancellationState(
    input: {
      storeId: string;
      orderId: string;
      reason: string;
      cancellationClaim?: SaleRoundCancellationClaim;
    },
    requestedStatus: 'LOCAL_PENDING' | 'REFUND_FAILED' | 'LOCAL_FAILED',
    options: { settlementFailed?: boolean } = {},
  ) {
    await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${input.orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== input.storeId) {
        throw new NotFoundException();
      }
      const order = orderSnap.data() as OrderRecord;
      if (input.cancellationClaim) {
        await this.assertRoundCancellationClaimInTransaction(tx, order, input.cancellationClaim);
      }
      // 이미 CANCELLED인 주문은 화면에 버튼이 없어, 여기서 실패 표시로 되돌리면 이어 갈 사람이 없다. 남은 환불은
      // 표시 없이도 맡는 곳이 있다. 재배송비와 끝난 취소의 본 결제는 10분 작업이 이어받고, 취소가 끝나지 않은
      // 주문의 본 결제는 환불 전에 남긴 REFUNDING을 멈춘 취소 알림이 찾는다(markCancelledOrderRefunding).
      // 정산이 남았을 때의 실패만 다음 시도가 정리하도록 남긴다.
      if (
        order['status'] === 'CANCELLED' &&
        (!options.settlementFailed || (await this.isSettlementFinished(tx, input.orderId)))
      ) {
        return;
      }
      const status =
        requestedStatus === 'LOCAL_FAILED'
          ? requestedStatus
          : await this.resolveRefundStageStatus(tx, input.orderId, order, requestedStatus);
      if (!status) return;
      const now = this.firestore.Timestamp.now();
      tx.update(orderRef, {
        cancellation: { status, reason: input.reason, updatedAt: this.toIso(now) },
        updatedAt: now,
      });
    });
  }

  /**
   * 환불 단계의 결과로 남길 표시. 겹친 요청의 늦은 기록일 수 있어 요청이 본 결과가 아니라 같은 트랜잭션에서 읽은
   * 남은 환불로 정한다. null이면 지금 표시를 그대로 둔다.
   * - 성공: 환불이 정말 남지 않았을 때만 LOCAL_PENDING. 다른 요청이 아직 환불 중이면 그 요청의 표시를 둔다.
   * - 실패: 환불이 남았으면 REFUND_FAILED. 모두 끝났으면 환불 실패가 아니므로, 이미 마무리 단계면 두고
   *   아니면 마무리만 남았다는 LOCAL_FAILED로 남겨 다시 누를 수 있게 한다.
   */
  private async resolveRefundStageStatus(
    tx: any,
    orderId: string,
    order: OrderRecord,
    requestedStatus: 'LOCAL_PENDING' | 'REFUND_FAILED',
  ): Promise<'LOCAL_PENDING' | 'REFUND_FAILED' | 'LOCAL_FAILED' | null> {
    const refundRemains = await hasUnrefundedPaymentInTransaction(this.firestore, tx, orderId);
    if (requestedStatus === 'LOCAL_PENDING') return refundRemains ? null : 'LOCAL_PENDING';
    if (refundRemains) return 'REFUND_FAILED';
    const current = order['cancellation']?.['status'];
    return current === 'LOCAL_PENDING' || current === 'LOCAL_FAILED' ? null : 'LOCAL_FAILED';
  }

  /**
   * 이미 CANCELLED지만 취소가 끝나지 않은 주문에 본 결제가 남아 있으면 환불하기 전에 REFUNDING을 남긴다.
   * 본 결제 자동 작업은 진행 중인 취소를 제외하므로(isAutomaticRefundTarget), 환불 전에 멈추면 멈춘 취소
   * 알림만 찾을 수 있다. 끝났거나 표시가 없는 취소, 확정 환불이 소유한 취소는 그 자동 작업이 맡으므로 바꾸지
   * 않는다. 이미 REFUNDING이면 다시 쓰지 않아 같은 시도에 알림이 또 생기지 않는다.
   */
  private markCancelledOrderRefunding(tx: any, orderRef: unknown, order: OrderRecord) {
    const cancellation = order['cancellation'] as OrderRecord | undefined;
    if (
      !isOrderCancellationInProgress(order) ||
      cancellation?.['status'] === 'REFUNDING' ||
      cancellation?.['owner'] === FINALIZATION_REFUND_OWNER
    ) {
      return;
    }
    const now = this.firestore.Timestamp.now();
    tx.update(orderRef, {
      cancellation: { ...cancellation, status: 'REFUNDING', updatedAt: this.toIso(now) },
      updatedAt: now,
    });
  }

  private async isSettlementFinished(tx: any, orderId: string): Promise<boolean> {
    const snap = await tx.get(this.firestore.doc(`settlements/${orderId}`));
    return isSettlementCancellationFinished(snap.exists ? snap.data() : null);
  }

  private async assertRoundCancellationClaim(
    orderId: string,
    claim: SaleRoundCancellationClaim,
  ) {
    await this.firestore.runTransaction(async (tx) => {
      const orderSnap = await tx.get(this.firestore.doc(`orders/${orderId}`));
      if (!orderSnap.exists) throw new NotFoundException();
      await this.assertRoundCancellationClaimInTransaction(
        tx,
        orderSnap.data() as OrderRecord,
        claim,
      );
    });
  }

  private async assertRoundCancellationClaimInTransaction(
    tx: any,
    order: OrderRecord,
    claim: SaleRoundCancellationClaim,
  ) {
    const roundId = order['roundId'];
    if (!roundId) {
      throw new ConflictException('회차 주문의 취소 소유권을 확인할 수 없습니다.');
    }
    const roundSnap = await tx.get(this.firestore.doc(`saleRounds/${roundId}`));
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== order['storeId']) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    assertCancellationClaim(
      roundSnap.data() as SaleRoundRecord,
      claim,
      timestampMillis(this.firestore.Timestamp.now()),
    );
  }

  private async assertRoundOpen(tx: any, order: OrderRecord, storeId: string) {
    const roundSnap = await tx.get(this.firestore.doc(`saleRounds/${order['roundId']}`));
    if (!roundSnap.exists || roundSnap.data()?.['storeId'] !== storeId) {
      throw new NotFoundException('회차를 찾을 수 없습니다.');
    }
    if (!isBeforeRoundOrderClose(roundSnap.data() as OrderRecord, Date.now())) {
      throw new ForbiddenException('주문 마감 후에는 직접 취소할 수 없습니다.');
    }
  }

  private buildStatusUpdate(
    order: OrderRecord,
    dto: UpdateStatusDto,
    requesterId: string,
    now: unknown,
  ) {
    const update: OrderRecord = { status: dto.status, updatedAt: now };
    if (dto.preparedAt) {
      const date = new Date(dto.preparedAt);
      if (Number.isNaN(date.getTime())) {
        throw new BadRequestException('preparedAt must be a valid ISO8601 date');
      }
      update['preparedAt'] = this.firestore.Timestamp.fromDate(date);
    }
    if (dto.status === 'DELIVERING') update['driverId'] = requesterId;
    // 배송 완료 시각. 리뷰·환불로 상태와 updatedAt이 바뀌어도 남아 기사 오늘 완료 수가 이 값으로 센다.
    if (dto.status === 'DELIVERED') update['deliveredAt'] = now;
    if (['HUB_ARRIVED', 'DELIVERED'].includes(dto.status) && dto.photoUrl) {
      update['deliveryPhotoUrl'] = dto.photoUrl;
    }
    if (dto.status === 'DELIVERY_HELD') {
      const hold = dto.deliveryHold as Record<string, unknown> | undefined;
      if (!hold?.['reasonCode'] || !hold?.['reasonMessage']) {
        throw new BadRequestException('배송 보류 사유가 필요합니다.');
      }
      assertDeliveryHoldPolicy(hold);
      if (!isAllowedRedeliveryFee(hold['redeliveryFee'])) {
        throw new BadRequestException(REDELIVERY_FEE_RANGE_MESSAGE);
      }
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

  private toIso(value: any) {
    if (value instanceof Date) return value.toISOString();
    if (typeof value?.toDate === 'function') return value.toDate().toISOString();
    return new Date(value).toISOString();
  }
}
