import { randomUUID } from 'node:crypto';
import { forwardRef, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../common/audit/audit.service';
import { DocumentReads } from '../common/firestore/document-reads';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  REFUND_NOTICE_REASONS,
  refundNoticeIdempotencyKey,
} from '../notifications/refund-notice-reasons';
import { sendIfUnrecorded } from '../notifications/unrecorded-notice';
import {
  type CreateOperationIssueInput,
  OperationIssueWriterService,
  type StagedOperationIssue,
} from '../operations/operation-issue-writer.service';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { orderAlertLink } from '../ops-alerts/ops-alert-links';
import { orderAlertItemLines } from '../ops-alerts/order-alert-items';
import {
  LatePaymentCapacityError,
  OrderCapacityService,
} from '../orders/order-capacity.service';
import { collectOptionStockLines } from '../orders/_lib/round-order-extras';
import { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';
import { RoundWriteQueueService } from '../orders/round-write-queue.service';
import {
  CANCELLED_BEFORE_PAYMENT_FIELD,
  isCancelledBeforePayment,
  isOrderCancellationInProgress,
  systemCloseReason,
} from '../orders/order-cancellation-state';
import {
  claimRefundNotice,
  isRefundNoticeClaimed,
  REFUND_NOTICE_KIND_FIELD,
} from '../orders/refund-notice-claim';
import { RetentionService } from '../retention/retention.service';
import { createPortoneRefundIdempotencyKey, PortoneClient } from './portone.client';
import { createReadyRefundClaim, PaymentRefundService } from './payment-refund.service';
import {
  findPortonePaymentContextMismatch,
  type PortonePaymentContextMismatch,
  type PortonePaymentContextPolicy,
  resolvePortonePaymentContextPolicyFromConfig,
} from './portone-payment-context';
import {
  isLegacyDailyCapacityEligible,
  LegacyDailyCapacityError,
  reacquireLegacyDailyCapacityInTransaction,
  releaseLegacyDailyCapacityInTransaction,
} from './_lib/legacy-daily-capacity';
import {
  FINALIZATION_REFUND_OWNER,
  FINALIZATION_REFUND_PROVIDER_REASONS,
  finalizationRefundExpiresAt,
  isAutomaticRefundTarget,
  type FinalizationRefundReasonClass,
  isFinalizationRefundUnfinished,
  isMismatchRefund,
  readFinalizationRefund,
  readFinalizationRefundMarker,
  RefundInFlightException,
} from './_lib/refund-ownership';
import {
  heldPaymentIssue,
  holdPaymentInTransaction,
  isPaymentHeld,
  PAYMENT_ON_HOLD_REASON,
  type PaymentHoldDecision,
  preparePaymentHoldRelease,
  recordPaymentHold,
  REFUNDED_PAYMENT_ALERT_KEY,
  refundedPaymentIssue,
} from './_lib/payment-context-hold';
import {
  isProviderCancelled,
  lastCancellationId,
  markProviderCancelled,
  PROVIDER_CANCELLED_REASON,
} from './_lib/provider-cancellation';
import {
  isRefundOwnedLocally,
  orderReversalIssue,
  recordReversalInTransaction,
} from './_lib/provider-reversal';
import { PAYMENT_LOOKUP_FAILED_TYPE, paymentLookupIssueKey } from './_lib/finished-lookup-issue';
import { tidyFinishedRefundIssues } from './_lib/finished-refund-issue';
import { customerOrderLabel } from '../notifications/customer-order-label';
import {
  orderAcceptedVariables,
  paymentConfirmedNoticeKey,
} from '../notifications/order-accepted-notice';
import { textField } from '../common/text-field';

type PaymentData = Awaited<ReturnType<PortoneClient['getPayment']>>;
/** 결제사 전액 취소를 처리한 결과. closeProviderCancelledOrder를 본다. */
type ProviderCancelOutcome =
  | 'closed'
  | 'reversed'
  | 'refund_owned'
  | 'order_missing'
  // 취소 중이던 대기 주문에 결제 기록이 남아 있다. 그 환불을 먼저 맞춰야 주문이 닫힌다.
  | 'refund_first';
// 새 주문 알림에 상품 줄을 이만큼까지만 싣는다(나머지는 "외 N개").
const NEW_ORDER_ALERT_MAX_ITEMS = 10;

// Payment-finalization-owned refund ownership (local to this service).
// A direct provider cancel is authorized only by a persisted claim written
// BEFORE the provider call. The claim lives on the order document because the
// internal payment document may not exist yet on these paths (provider says
// PAID, internal PAID commit never happened), so PaymentRefundService's
// `status === PAID` claim condition cannot cover them.
const FINALIZATION_REFUND_CLAIM_MS = 5 * 60 * 1000;

// Retry purity: the settle decision is the COMMITTED attempt's return value.
// Outer `let` mutation inside the callback would leak an aborted attempt's
// decision to the caller (F1).
type FinalizeSettleDecision =
  | { kind: 'applied' }
  | { kind: 'refund_cancelled_order' }
  | { kind: 'finalization_refund_owned' }
  // 운영에서 받을 수 없는 결제(TEST 채널·KRW가 아닌 통화). 확정 환불로 돌려준다.
  | { kind: 'mismatch_refund' }
  // 우리 결제인지 확인할 수 없다. 확정도 환불도 하지 않는다.
  | ({ kind: 'held' } & PaymentHoldDecision)
  // 결제사에서 이미 전액 취소됐다. 늦게 온 PAID 응답으로 확정하거나 환불하지 않는다.
  | { kind: 'provider_cancelled' }
  | { kind: 'noop' };

type FinalizationRefundClaim = {
  outcome: 'claimed_fresh' | 'claimed_retry';
  token: string;
  providerKey: string;
  reason: FinalizationRefundReasonClass;
  /** 새 환불을 맡으면서 함께 남긴 운영 기록. 커밋된 뒤 알린다. */
  startIssue?: StagedOperationIssue | null;
};

// 이 시도가 확정 환불을 직접 요청하지 않는 결과.
type FinalizationRefundUnclaimed =
  // 이 결제의 환불이 이미 끝났다.
  | { outcome: 'already_refunded'; reason: FinalizationRefundReasonClass | null }
  // 결제가 PAID로 기록돼 있어 환불은 PaymentRefundService의 refundClaim·키가 소유한다.
  | { outcome: 'payment_refund_owned' }
  // 확정이 먼저 커밋됐다. 이 경로로 환불하지 않는다.
  | { outcome: 'order_finalized' }
  // 결제사에서 이미 전액 취소돼 새로 환불할 돈이 없다.
  | { outcome: 'provider_cancelled' }
  // 자동 재시도 상한에 닿았거나 자동으로 이어받을 수 없다(주기 작업만).
  | { outcome: 'auto_retry_stopped' }
  | { outcome: 'order_missing' };

type FinalizationRefundClaimOutcome =
  | FinalizationRefundClaim
  | FinalizationRefundUnclaimed
  // 자동 재시도 상한에 닿았다. 요청하지 않고 PortOne을 한 번 읽어 이미 취소됐는지만 확인한다.
  | { outcome: 'readback_only'; token: string; reason: FinalizationRefundReasonClass }
  // 다른 시도가 처리 중이다.
  | { outcome: 'in_flight' }
  // 이 버전이 이어받을 수 없는 소유 표시가 기한을 넘겼다.
  | { outcome: 'unreadable' };

type FinalizationRefundResult =
  | { outcome: 'refunded'; reason: FinalizationRefundReasonClass }
  // 요청 직전에 다시 읽으니 우리 결제인지 확인할 수 없다. 요청하지 않고 멈췄다.
  | { outcome: 'held' }
  | FinalizationRefundUnclaimed;

/** 취소 주문 결제 환불의 PortOne 사유: 주문 취소 사유, 없으면 취소 진행 기록의 사유. */
function cancelledOrderRefundReason(order: Record<string, any>): string {
  const cancellation = order['cancellation'] as Record<string, unknown> | null | undefined;
  const reason = order['cancelReason'] ?? cancellation?.['reason'];
  return typeof reason === 'string' && reason ? reason : '취소 후 확인된 결제 환불';
}

@Injectable()
export class PaymentFinalizationService {
  private readonly logger = new Logger(PaymentFinalizationService.name);
  private readonly paymentContextPolicy: PortonePaymentContextPolicy;

  constructor(
    private readonly firestore: FirestoreService,
    private readonly portone: PortoneClient,
    @Inject(forwardRef(() => NotificationsService))
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly capacity: OrderCapacityService,
    private readonly issueWriter: OperationIssueWriterService,
    private readonly retention: RetentionService,
    private readonly refunds: PaymentRefundService,
    @Optional() @Inject(OpsAlertService) private readonly opsAlert?: OpsAlertService,
    @Optional() private readonly notices: OrderNoticeDispatcher = new OrderNoticeDispatcher(),
    @Optional() private readonly queue: RoundWriteQueueService = new RoundWriteQueueService(),
    // Nest DI는 전역 ConfigService를 항상 주입한다. 직접 생성하는 테스트만 process.env를 쓴다.
    @Inject(ConfigService) config?: ConfigService,
  ) {
    this.paymentContextPolicy = resolvePortonePaymentContextPolicyFromConfig(config);
    const policy = this.paymentContextPolicy;
    if (policy.production && !policy.expectedStoreId) {
      this.logger.warn('PORTONE_STORE_ID가 없어 결제 확정 시 PortOne 상점 비교를 건너뜁니다.');
    }
  }

  async recordPaymentLookupFailure(orderId: string, error: unknown) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) return;
    const order = orderSnap.data() as Record<string, unknown>;
    const failure = this.safeLookupFailure(error);
    const issue = {
      storeId: textField(order['storeId']),
      orderId,
      paymentId: orderId,
      type: PAYMENT_LOOKUP_FAILED_TYPE,
      severity: 'critical',
      title: '결제 조회 최종 실패',
      message:
        '결제사에 물어보지 못해 결제가 됐는지 아직 몰라요. 1분마다 다시 확인하고, 확인되면 이 기록도 저절로 닫혀요.',
      idempotencyKey: paymentLookupIssueKey(orderId),
      latestSnapshot: {
        orderStatus: order['status'] ?? null,
        failureStage: 'payment_lookup',
        providerStatus: failure.status,
        providerType: failure.type,
      },
    };
    // 결제사가 멈추면 기다리던 주문마다 기록이 한꺼번에 열린다. 알림은 30분에 한 번만 보낸다.
    await this.issueWriter.createOrMergeIssue(issue, undefined, {
      alertDedupeKey: PAYMENT_LOOKUP_FAILED_TYPE,
    });
  }

  /**
   * @param options.autoRetryLimit 10분 작업의 늦은 결제 확인이 넘긴다. 이 확정이 환불로 끝나면 이어받기와 같은
   *   상한·중단 판정을 받는다. 웹훅·손님 결제 확인은 넘기지 않는다.
   */
  async finalizePaidOrder(
    orderId: string,
    paymentData: PaymentData,
    options: { autoRetryLimit?: number } = {},
  ) {
    const { autoRetryLimit } = options;
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) return { ok: false, reason: 'order_not_found' };
    const order = orderSnap.data() as Record<string, any>;
    if (paymentData.status !== 'PAID') {
      return { ok: true, reason: 'payment_not_paid' };
    }
    if (!this.canFinalize(order) && !this.isCancellationSettlementCandidate(order)) {
      await this.resendLatePaymentRefundNotice(orderId);
      return { ok: true, reason: 'already_processed' };
    }

    // 상점·통화·채널 판정이 금액보다 먼저다. 확정 트랜잭션 안에서 이미 시작된 환불 다음에 적용한다.
    const mismatch = findPortonePaymentContextMismatch(paymentData, this.paymentContextPolicy);
    if (!mismatch && paymentData.amount.total !== order['totalAmount']) {
      await this.audit.log('payment.amount_tampered', {
        userId: order['userId'] as string,
        detail: { orderId, expected: order['totalAmount'], actual: paymentData.amount.total },
      });
      return this.settleFinalizationRefund(
        orderId,
        order,
        paymentData,
        'amount_mismatch',
        autoRetryLimit,
      );
    }

    // Late-payment reacquisition is atomic inside the finalize transaction
    // below (reacquireAndConsumeLatePaymentInTransaction). No separate
    // reserveCheckout transaction exists here, so no intermediate external
    // HELD leak is possible on crash between reserve and consume.
    const newStatus = order['saleType'] === 'group' ? 'RECRUITING' : 'ACCEPTED';
    const now = this.firestore.Timestamp.now();
    let decision: FinalizeSettleDecision;
    const settle = () =>
      this.firestore.runTransaction(async (tx): Promise<FinalizeSettleDecision> => {
        const orderRef = this.firestore.doc(`orders/${orderId}`);
        const paymentRef = this.firestore.doc(`payments/${orderId}`);
        // 줄을 짧게 잡도록 이 주문만 쓰는 문서를 한 번에 읽는다. 회차 문서는 예약을 소비할 때 한 번에 읽는다.
        const reads = DocumentReads.inTransaction(tx);
        await reads.load([
          orderRef,
          paymentRef,
          ...(order['schemaVersion'] === 2 && order['reservationId']
            ? [this.firestore.doc(`checkoutReservations/${order['reservationId']}`)]
            : []),
        ]);
        const freshSnap = await reads.get(orderRef);
        if (!freshSnap.exists) return { kind: 'noop' };
        const freshOrder = freshSnap.data() as Record<string, any>;
        const settlesCancellation = this.isCancellationSettlementCandidate(freshOrder);
        if (!settlesCancellation && !this.canFinalize(freshOrder)) return { kind: 'noop' };
        // 확정 환불이 시작된 결제는 확정하거나 PAID로 기록하지 않는다. 환불 소유권 획득도 같은 주문·결제
        // 문서를 읽고 주문에 쓰므로, 겹치면 먼저 커밋한 쪽만 남는다.
        if (readFinalizationRefund(freshOrder)) return { kind: 'finalization_refund_owned' };
        if (settlesCancellation) {
          const paymentSnap = await reads.get(paymentRef);
          const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
          if (payment?.['status'] !== 'CANCELLED' && !payment?.['refundedAt']) {
            if (payment?.['status'] !== 'PAID') {
              if (isProviderCancelled(freshOrder)) return { kind: 'provider_cancelled' };
              if (mismatch) return this.rejectMismatch(tx, orderRef, freshOrder, mismatch, now);
              const releaseHold = await preparePaymentHoldRelease(
                this.firestore,
                tx,
                orderRef,
                freshOrder,
                orderId,
                now,
              );
              await this.writePaidPaymentInTransaction(
                tx,
                orderId,
                freshOrder,
                payment,
                paymentData,
                now,
                freshOrder['status'],
                // 이 커밋 뒤 환불을 시작하기 전에 멈춰도 10분 작업이 찾아 이어받는다.
                createReadyRefundClaim(now),
              );
              releaseHold();
            }
            return { kind: 'refund_cancelled_order' };
          }
          return { kind: 'noop' };
        }
        if (isProviderCancelled(freshOrder)) return { kind: 'provider_cancelled' };
        if (mismatch) return this.rejectMismatch(tx, orderRef, freshOrder, mismatch, now);
        // 결제 문서는 아래 capacity·주문 write보다 먼저 읽는다(트랜잭션은 읽기가 쓰기보다 앞선다).
        const existingPaymentSnap = await reads.get(paymentRef);
        const existingPayment = existingPaymentSnap.exists
          ? (existingPaymentSnap.data() as Record<string, any>)
          : null;
        const releaseHold = await preparePaymentHoldRelease(
          this.firestore,
          tx,
          orderRef,
          freshOrder,
          orderId,
          now,
        );

        if (this.isLegacyTimeoutPaymentCandidate(freshOrder)) {
          await reacquireLegacyDailyCapacityInTransaction(this.firestore, tx, orderId, freshOrder);
        }
        let reservationId: string | undefined;
        if (freshOrder['schemaVersion'] === 2) {
          if (this.isRoundLatePaymentCandidate(freshOrder)) {
            // Single-commit reacquire + CONSUMED (no orphan HELD).
            // All capacity reads happen before any write in this tx.
            const lateItems = (
              freshOrder['orderItems'] as Array<Record<string, any>> | undefined
            )?.map((item) => ({
              roundItemId: item['roundItemId'],
              quantity: item['quantity'],
            }));
            if (!freshOrder['deliveryAddress'] || !lateItems?.length) {
              throw new LatePaymentCapacityError('결제 만료 후 회차 한도 마감');
            }
            const reacquired =
              await this.capacity.reacquireAndConsumeLatePaymentInTransaction(tx, {
                storeId: freshOrder['storeId'],
                roundId: freshOrder['roundId'],
                userId: freshOrder['userId'],
                orderId,
                paymentId: orderId,
                deliveryAddress: freshOrder['deliveryAddress'],
                items: lateItems,
                orderCreatedAt: freshOrder['createdAt'],
                // 주문 스냅샷의 옵션 재고를 다시 잡는다(부족하면 회차 한도처럼 늦은 결제 환불).
                optionStock: collectOptionStockLines(
                  (freshOrder['orderItems'] as Array<Record<string, any>>).map((item) => ({
                    quantity: item['quantity'],
                    selectedOptions: item['selectedOptions'],
                  })),
                ),
              });
            reservationId = reacquired.id;
          } else {
            reservationId = freshOrder['reservationId'] as string | undefined;
            if (!reservationId) throw new Error('결제 예약 식별자가 없습니다.');
            // PortOne이 PAID를 확인했다. 웹훅이 늦거나 빠져 15분 scheduler가 확정하는 경우
            // 예약은 이미 만료 시각이 지났지만 HELD로 한도를 계속 차지하고 있으므로 그대로
            // 소비한다(해제 후 재확보하면 그 사이 다른 주문이 자리를 가져가 결제 고객이 환불된다).
            await this.capacity.consumeReservationInTransaction(tx, {
              reservationId,
              orderId,
              paymentId: orderId,
              allowLapsedHold: true,
              reads,
            });
          }
        }
        tx.update(orderRef, {
          status: freshOrder['saleType'] === 'group' ? 'RECRUITING' : 'ACCEPTED',
          ...(reservationId ? { reservationId } : {}),
          updatedAt: now,
        });
        const finalStatus = freshOrder['saleType'] === 'group' ? 'RECRUITING' : 'ACCEPTED';
        await this.writePaidPaymentInTransaction(
          tx,
          orderId,
          freshOrder,
          existingPayment,
          paymentData,
          now,
          finalStatus,
        );
        releaseHold();
        return { kind: 'applied' };
      });
    try {
      // 이미 낸 돈이라 기다리는 주문 만들기보다 앞에 선다. 503이 되면 아무것도 쓰지 않았으므로 웹훅 재전송, 손님
      // 결제 확인, 15분 정리(닫힌 주문은 10분 작업)가 처음부터 다시 한다.
      decision = await this.queue.run(settle, { first: true });
    } catch (error) {
      if (error instanceof LatePaymentCapacityError) {
        return this.settleFinalizationRefund(
          orderId,
          order,
          paymentData,
          'late_capacity_round',
          autoRetryLimit,
        );
      }
      if (error instanceof LegacyDailyCapacityError) {
        return this.settleFinalizationRefund(
          orderId,
          order,
          paymentData,
          'late_capacity_legacy',
          autoRetryLimit,
        );
      }
      throw error;
    }
    if (decision.kind === 'finalization_refund_owned') {
      return this.settleFinalizationRefund(orderId, order, paymentData, null, autoRetryLimit);
    }
    if (decision.kind === 'refund_cancelled_order') {
      return this.refundCancelledOrderPayment(orderId, order, autoRetryLimit);
    }
    if (mismatch && decision.kind === 'mismatch_refund') {
      await this.auditMismatch(orderId, order, mismatch);
      return this.settleFinalizationRefund(
        orderId,
        order,
        paymentData,
        'payment_context_mismatch',
        autoRetryLimit,
        refundedPaymentIssue({
          storeId: textField(order['storeId']),
          orderId,
          portonePaymentId: orderId,
          mismatch,
        }),
      );
    }
    if (mismatch && decision.kind === 'held') {
      await this.reportHold(orderId, order, mismatch, decision);
      return { ok: false, reason: PAYMENT_ON_HOLD_REASON };
    }
    if (decision.kind === 'provider_cancelled') {
      return { ok: true, reason: PROVIDER_CANCELLED_REASON };
    }
    if (decision.kind !== 'applied') {
      await this.resendLatePaymentRefundNotice(orderId);
      return { ok: true, reason: 'already_processed' };
    }

    // 결제가 확정된 주문 한 건에 한 번만 오는 자리. 손님 알림을 늦추지 않게 기다리지 않는다.
    void this.sendNewOrderAlert(orderId, order, paymentData, newStatus);
    const acceptedTemplate = newStatus === 'ACCEPTED' ? 'ORDER_ACCEPTED' : 'GROUP_JOINED';
    await this.notices.dispatch(orderId, acceptedTemplate, () =>
      this.notifications.sendToUser(
        order['userId'],
        acceptedTemplate,
        newStatus === 'ACCEPTED'
          ? orderAcceptedVariables(order, orderId)
          : { orderId: customerOrderLabel(order, orderId) },
        orderId,
        paymentConfirmedNoticeKey(orderId),
      ),
    );
    return { ok: true, status: newStatus };
  }

  /** 확정할 수 없는 결제를 환불로 보내거나, 우리 결제인지 모르면 주문에 멈춤 표시를 남긴다. */
  private rejectMismatch(
    tx: any,
    orderRef: any,
    order: Record<string, any>,
    mismatch: PortonePaymentContextMismatch,
    now: unknown,
  ): FinalizeSettleDecision {
    if (mismatch.action === 'refund') return { kind: 'mismatch_refund' };
    return { kind: 'held', ...holdPaymentInTransaction(tx, orderRef, order, mismatch, now) };
  }

  /** 커밋된 멈춤을 운영에 알리고 감사 기록을 남긴다. */
  private async reportHold(
    orderId: string,
    order: Record<string, any>,
    mismatch: PortonePaymentContextMismatch,
    decision: PaymentHoldDecision,
  ) {
    if (decision.needsRecord) {
      await recordPaymentHold(
        this.firestore,
        this.issueWriter,
        this.firestore.doc(`orders/${orderId}`),
        mismatch.field,
        heldPaymentIssue({
          storeId: textField(order['storeId']),
          orderId,
          portonePaymentId: orderId,
          mismatch,
        }),
        decision.recorded,
      );
    }
    if (decision.isNew) await this.auditMismatch(orderId, order, mismatch);
  }

  private async auditMismatch(
    orderId: string,
    order: Record<string, any>,
    mismatch: PortonePaymentContextMismatch,
  ) {
    await this.audit.log('payment.context_mismatch', {
      userId: order['userId'] as string,
      detail: { orderId, ...mismatch },
    });
  }

  /**
   * 결제사가 전액 취소한 결제를 끝낸다. 취소 사실, 멈춤 해제와 그 운영 기록 닫기, 대기 주문의 취소를 한 트랜잭션에
   * 남겨, 취소 전에 읽은 PAID 응답이 어느 시점에 와도 확정하거나 환불하지 못하게 한다. 끝나지 않은 확정 환불이
   * 있으면 취소 사실만 남기고 그 환불을 끝낼 시도가 닫는다.
   *
   * 이미 확정된 주문이면 상태를 바꾸지 않고 취소 사실과 되돌림 운영 기록을 함께 남긴다(`reversed`). 정산은 그 기록이
   * 열려 있는 동안 보류된다. 우리 환불의 결과면 아무것도 남기지 않는다(`refund_owned`). 취소 중이던 대기 주문에 결제
   * 기록이 남아 있으면 취소 사실만 남긴다(`refund_first`). 호출자가 그 환불을 맞추면 주문까지 닫힌다.
   * @param cancellationId PortOne 취소 ID. 웹훅과 조회가 같은 취소를 같은 기록에 합친다.
   */
  async closeProviderCancelledOrder(
    orderId: string,
    cancelReason: string,
    cancellationId: string | undefined,
  ): Promise<ProviderCancelOutcome> {
    const now = this.firestore.Timestamp.now();
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    const close = () => this.firestore.runTransaction<{
      outcome: ProviderCancelOutcome;
      issue?: StagedOperationIssue;
    }>(async (tx) => {
      const snap = await tx.get(orderRef);
      const order = snap.exists ? (snap.data() as Record<string, any>) : null;
      if (!order) return { outcome: 'order_missing' };
      const refunding = isFinalizationRefundUnfinished(order);
      if (order['status'] !== 'PENDING' && order['status'] !== 'CANCELLED' && !refunding) {
        const paymentSnap = await tx.get(this.firestore.doc(`payments/${orderId}`));
        const settlementSnap = await tx.get(this.firestore.doc(`settlements/${orderId}`));
        const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
        if (isRefundOwnedLocally(order, payment)) return { outcome: 'refund_owned' };
        const issue = orderReversalIssue({
          orderId,
          order,
          payment,
          settlement: settlementSnap.exists
            ? (settlementSnap.data() as Record<string, any>)
            : null,
          event: 'Transaction.Cancelled',
          cancellationId,
          providerStatus: 'CANCELLED',
          isDispute: false,
        });
        const staged = await recordReversalInTransaction(this.issueWriter, tx, issue);
        markProviderCancelled(tx, orderRef, order, now);
        return { outcome: 'reversed', issue: staged };
      }
      const closesOrder = order['status'] === 'PENDING' && !refunding;
      const refundFirst =
        closesOrder && (await this.hasUnrefundedPaymentWhileCancelling(tx, orderId, order));
      const releaseHold = await preparePaymentHoldRelease(
        this.firestore,
        tx,
        orderRef,
        order,
        orderId,
        now,
      );
      if (closesOrder && !refundFirst) {
        await this.cancelPendingInTransaction(tx, orderRef, orderId, order, cancelReason, now);
      }
      markProviderCancelled(tx, orderRef, order, now);
      releaseHold();
      return { outcome: refundFirst ? 'refund_first' : 'closed' };
    });
    // 대기 주문을 닫으면 회차 수량을 돌려주므로 줄을 선다. 다른 상태의 주문은 PENDING으로 돌아가지 않는다.
    const pending = (await orderRef.get()).data()?.['status'] === 'PENDING';
    const { outcome, issue } = await (pending ? this.queue.run(close, { first: true }) : close());
    if (outcome === 'reversed') {
      this.logger.warn(`[PaymentsWebhook] 결제사 전액 취소 감지 orderId=${orderId}`);
      if (issue) this.issueWriter.alertIfOpened(issue);
    }
    return outcome;
  }

  /** 확정 환불이 PortOne을 읽는 공용 함수. 전액 취소를 읽으면 그 사실을 남긴 뒤 돌려준다. 새 조회도 이 함수를 쓴다. */
  private async readProviderPayment(orderId: string): Promise<PaymentData> {
    const payment = await this.portone.getPayment(orderId);
    if (payment?.status === 'CANCELLED') {
      await this.closeProviderCancelledOrder(
        orderId,
        'payment_failed',
        lastCancellationId(payment),
      );
    }
    return payment;
  }

  /**
   * 이미 시작된 확정 환불을 같은 키로 이어서 끝낸다. PortOne 상태를 먼저 다시 읽는다.
   * @param options.autoRetryLimit 주기 작업이 넘긴다. 소유 기한이 지난 환불만 이어받고, 이어받은 횟수가
   *   이 값에 닿으면 요청하지 않고 운영 기록으로 사람에게 넘긴다.
   */
  async resumeFinalizationRefund(orderId: string, options: { autoRetryLimit?: number } = {}) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) return { ok: false, reason: 'order_not_found' };
    const order = orderSnap.data() as Record<string, any>;
    if (!isFinalizationRefundUnfinished(order)) return { ok: true, reason: 'already_processed' };
    return this.settleFinalizationRefund(orderId, order, null, null, options.autoRetryLimit);
  }

  /**
   * 취소가 끝난 주문에서 멈춘 본 결제 환불을 같은 키로 이어서 끝낸다(10분 작업).
   * 취소 소유자가 진행 중인 취소는 정산·재배송비까지 그 소유자가 마무리하므로 건드리지 않는다.
   */
  async resumeCancelledOrderRefund(orderId: string, options: { autoRetryLimit: number }) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) return { ok: false, reason: 'order_not_found', attempted: false };
    const order = orderSnap.data() as Record<string, any>;
    // 대상이 아닌 주문을 싸게 거른다. 환불 여부는 PaymentRefundService의 소유권 트랜잭션이 다시 정한다.
    if (order['status'] !== 'CANCELLED' || !isAutomaticRefundTarget(order)) {
      return { ok: true, reason: 'not_automatic_target', attempted: false };
    }
    const settled = await this.refundCancelledOrderPayment(orderId, order, options.autoRetryLimit);
    return { ...settled, attempted: settled.reason !== 'not_automatic_target' };
  }

  /**
   * 이 경로가 맡은 취소 주문의 본 결제 환불을 사람이 다시 시도한다. 10분 작업의 이어받기와 같은 일을 하되 자동
   * 재시도 상한을 보지 않는다. 다른 소유자가 진행 중인 취소면 아무것도 하지 않는다.
   */
  async retryCancelledOrderRefund(orderId: string) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
    if (!order || !isAutomaticRefundTarget(order)) {
      return { ok: true, reason: 'not_automatic_target' };
    }
    return this.refundCancelledOrderPayment(orderId, order);
  }

  /**
   * 확정 환불을 시작하거나 이어받아 끝내고, 환불이 실제로 끝났을 때만 주문을 닫거나 손님에게 알린다.
   * 다른 시도가 처리 중이면 RefundInFlightException을 던진다.
   * @param startIssue 환불을 새로 시작하는 트랜잭션이 소유 표시와 함께 남길 운영 기록.
   */
  private async settleFinalizationRefund(
    orderId: string,
    order: Record<string, any>,
    paymentData: PaymentData | null,
    reason: FinalizationRefundReasonClass | null,
    autoRetryLimit?: number,
    startIssue?: CreateOperationIssueInput,
  ) {
    const result = await this.refundWithFinalizationOwnership(
      orderId,
      paymentData,
      reason,
      autoRetryLimit,
      startIssue,
    );
    if (result.outcome === 'order_missing') return { ok: false, reason: 'order_not_found' };
    if (result.outcome === 'held') return { ok: false, reason: PAYMENT_ON_HOLD_REASON };
    if (result.outcome === 'provider_cancelled') {
      return { ok: true, reason: PROVIDER_CANCELLED_REASON };
    }
    if (result.outcome === 'payment_refund_owned') {
      const settled = await this.refundCancelledOrderPayment(orderId, order, autoRetryLimit);
      if (settled.reason === 'refund_auto_retry_stopped') {
        await this.handOverFinalizationRefund(orderId);
      }
      if (isMismatchRefund(reason)) await this.closePendingOrder(orderId, reason);
      return settled;
    }
    if (result.outcome === 'order_finalized' || result.outcome === 'auto_retry_stopped') {
      // 주기 작업은 더 할 수 있는 일이 없는 환불을 한 번만 사람에게 넘긴다.
      if (autoRetryLimit !== undefined) await this.handOverFinalizationRefund(orderId);
      return {
        ok: true,
        reason:
          result.outcome === 'order_finalized' ? 'already_processed' : 'refund_auto_retry_stopped',
      };
    }
    if (isMismatchRefund(result.reason)) {
      await this.closePendingOrder(orderId, result.reason);
      return { ok: false, reason: result.reason };
    }
    if (result.outcome === 'refunded') await this.sendLatePaymentRefundNotice(order, orderId);
    return { ok: false, reason: 'late_payment_refunded' };
  }

  /** 취소(진행 중) 주문에 PAID로 기록된 결제를 PaymentRefundService의 소유 표시·키로 환불한다. */
  private async refundCancelledOrderPayment(
    orderId: string,
    order: Record<string, any>,
    autoRetryLimit?: number,
  ) {
    const refundReason = cancelledOrderRefundReason(order);
    let refund: Awaited<ReturnType<PaymentRefundService['refundByOrderId']>>;
    try {
      // 재전송 웹훅·정리 작업이 같은 결제를 다시 부를 수 있고, 배송 후 환불·콘솔 수동 환불이 먼저
      // 끝났을 수도 있다. 환불 요청 전에 PortOne 상태를 먼저 읽어 이미 취소된 결제에는 요청하지 않는다.
      refund = await this.refunds.refundByOrderId(orderId, refundReason, {
        verifyProviderFirst: true,
        autoRetryLimit,
      });
    } catch (error) {
      await this.recordCancelledOrderRefundFailure(orderId, refundReason);
      throw error;
    }
    if (refund === 'claim_in_flight') throw new RefundInFlightException();
    if (refund === 'auto_retry_stopped') return { ok: true, reason: 'refund_auto_retry_stopped' };
    if (refund === 'not_automatic_target') return { ok: true, reason: 'not_automatic_target' };
    const { notifyLatePayment } = await this.completeCancellationAfterRefund(
      orderId,
      order['status'] === 'PENDING',
    );
    if (notifyLatePayment) await this.sendLatePaymentRefundNotice(order, orderId);
    await tidyFinishedRefundIssues(this.firestore, orderId);
    return { ok: false, reason: 'cancelled_paid_refunded' };
  }

  /**
   * 운영자 텔레그램에 새 주문을 알린다. 회차 이름·상품명과 수량·결제 금액만 싣는다.
   * 결제 ID, storeId, 주문번호, 손님 이름·전화·주소, 요청사항, 옵션은 싣지 않는다(주문 ID는 링크 주소에만 있다).
   * 알림 실패는 결제 확정 결과를 바꾸지 않는다(절대 throw하지 않음).
   */
  private async sendNewOrderAlert(
    orderId: string,
    order: Record<string, any>,
    paymentData: PaymentData,
    status: 'ACCEPTED' | 'RECRUITING',
  ) {
    if (!this.opsAlert?.enabled) return;
    try {
      const lines: string[] = [];
      const roundName = await this.readRoundName(order['roundId']);
      if (roundName) lines.push(`회차: ${roundName}`);
      lines.push(...orderAlertItemLines(order, NEW_ORDER_ALERT_MAX_ITEMS));
      const amount = paymentData.amount.total;
      if (typeof amount === 'number') lines.push(`결제 금액: ${amount.toLocaleString('ko-KR')}원`);
      await this.opsAlert.send({
        level: 'info',
        title: status === 'RECRUITING' ? '공동구매 참여' : '새 주문',
        lines,
        links: [orderAlertLink(orderId)],
      });
    } catch (error) {
      this.logger.warn(
        `[NewOrderAlert] 알림 준비 실패: ${error instanceof Error ? error.name : 'unknown'}`,
      );
    }
  }

  // 회차 이름을 읽지 못하면 이름 줄만 빼고 알린다.
  private async readRoundName(roundId: unknown): Promise<string | null> {
    if (typeof roundId !== 'string' || !roundId) return null;
    try {
      const snap = await this.firestore.doc(`saleRounds/${roundId}`).get();
      const name = snap.exists ? snap.data()?.['name'] : null;
      return typeof name === 'string' && name.trim() ? name.trim() : null;
    } catch {
      return null;
    }
  }

  /**
   * 늦은 결제로 환불을 끝낸 주문에 같은 결제의 확인이나 웹훅이 다시 왔을 때 부른다. 앞 시도가 환불을 저장한 뒤
   * 안내를 맡기기 전에 멈췄을 수 있어 같은 멱등 키로 다시 맡긴다. 그 키의 발송 기록이 있으면 보내지 않고, 다른
   * 종류로 알리기로 한 주문에도 보내지 않는다.
   */
  async resendLatePaymentRefundNotice(orderId: string): Promise<void> {
    const order = (await this.firestore.doc(`orders/${orderId}`).get()).data() as
      | Record<string, any>
      | undefined;
    if (order?.['status'] !== 'CANCELLED') return;
    // 확정 경로가 바로 환불한 주문에는 안내 종류 대신 환불 시각이 남는다.
    const late =
      isRefundNoticeClaimed(order, 'LATE_PAYMENT') ||
      (!order[REFUND_NOTICE_KIND_FIELD] && order['latePaymentRefundedAt']);
    if (late) await this.sendLatePaymentRefundNotice(order, orderId);
  }

  // 결제는 됐지만 회차 한도가 없거나 이미 취소돼 자동 환불한 주문. 고객은 접수 알림을 받지 못했으므로
  // 왜 돈이 돌아왔는지 알려 준다. 같은 주문에는 멱등 키로 한 번만 나간다. 안내 실패는 환불 결과를 바꾸지 않는다.
  private async sendLatePaymentRefundNotice(order: Record<string, any>, orderId: string) {
    if (typeof order['userId'] !== 'string') return;
    const key = refundNoticeIdempotencyKey('LATE_PAYMENT', orderId);
    await this.notices.dispatch(
      orderId,
      'LATE_PAYMENT 환불 안내',
      sendIfUnrecorded(this.firestore, key, () =>
        this.notifications.sendToUser(
          order['userId'],
          'ORDER_CANCELLED',
          {
            orderId: customerOrderLabel(order, orderId),
            reason: REFUND_NOTICE_REASONS.LATE_PAYMENT,
          },
          orderId,
          key,
        ),
      ),
    );
  }

  /**
   * 취소 주문 결제 환불이 실패했을 때 남기는 기록. 취소 소유자가 남긴 cancellation 값(사유·처리자 등)을
   * 덮어쓰지 않고 상태만 REFUND_FAILED로 바꾼 뒤 자동 재시도 횟수를 센다. 이 경로가 처음 만든 기록이면
   * owner를 FINALIZATION_REFUND_OWNER('payment-finalization')로 남겨 환불 성공 뒤 이 경로가 마무리할 수 있게 한다.
   * 그사이 다른 시도가 환불을 끝냈으면(결제 문서가 환불됨) 늦게 도착한 실패이므로 아무것도 쓰지 않는다.
   */
  private async recordCancelledOrderRefundFailure(orderId: string, reason: string) {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) return;
      const order = snap.data() as Record<string, any>;
      const paymentSnap = await tx.get(this.firestore.doc(`payments/${orderId}`));
      const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
      if (payment?.['status'] === 'CANCELLED' || payment?.['refundedAt']) return;
      const existing = (order['cancellation'] ?? null) as Record<string, any> | null;
      const now = this.firestore.Timestamp.now();
      const failures =
        typeof existing?.['autoRefundFailures'] === 'number' ? existing['autoRefundFailures'] : 0;
      // 취소 기록이 없거나 이미 끝난(COMPLETED) 취소에 생긴 환불 실패는 원래 소유자가 다시 보지 않으므로
      // 이 경로가 소유한다. 진행 중인 취소는 원래 소유자를 그대로 둔다.
      const ownedHere = !existing || existing['status'] === 'COMPLETED';
      tx.update(orderRef, {
        cancellation: {
          ...existing,
          ...(ownedHere ? { owner: FINALIZATION_REFUND_OWNER } : {}),
          status: 'REFUND_FAILED',
          reason: existing?.['reason'] ?? reason,
          autoRefundFailures: failures + 1,
          // 자동 재시도가 거듭 실패해도 멈춘 취소 알림이 한 시도로 보게 한다. 사람이 다시 취소하면 새로 쓰인다.
          attemptStartedAt: ownedHere
            ? now
            : (existing['attemptStartedAt'] ?? existing['updatedAt'] ?? now),
          updatedAt: now,
        },
        updatedAt: now,
      });
    });
  }

  /**
   * 취소 주문 결제 환불이 끝난 뒤 이 경로가 마무리할 수 있는 취소를 끝낸다. 결제가 실제로 환불됐을 때만
   * (결제 문서 CANCELLED 또는 refundedAt) 움직인다.
   * - 환불 실패로 멈춘(REFUND_FAILED) PENDING 주문: 결제 전 주문이라 정산·재배송비가 없다. 취소 소유자의 로컬 취소와 같은
   *   방식으로 결제 예약(또는 legacy 일일 한도)을 돌려주고 CANCELLED·cancellation COMPLETED로 끝낸다.
   *   원래 취소 사유는 그대로 둔다.
   * - 이미 CANCELLED인 주문: 이 경로가 만든(owner 'payment-finalization') 진행 기록만 COMPLETED로 바꾼다.
   *   다른 소유자의 진행 중 취소는 그 소유자가 정산 정리까지 마치므로 건드리지 않는다.
   * 정산 정리·재배송비 환불이 필요한 결제 후 주문(ACCEPTED 등)은 취소 소유자 재시도가 맡는다.
   * @param mayReleaseSeat 환불 전에 읽은 주문이 PENDING이었는지. CANCELLED 주문은 PENDING으로 돌아가지 않으므로 이때만
   *   회차 수량이 바뀔 수 있다.
   * @returns notifyLatePayment 결제가 환불됐고 결제 전에 취소된 주문이라, 이 요청이 늦은 결제로 알릴 차례다.
   */
  private async completeCancellationAfterRefund(
    orderId: string,
    mayReleaseSeat: boolean,
  ): Promise<{ notifyLatePayment: boolean }> {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    const paymentRef = this.firestore.doc(`payments/${orderId}`);
    const complete = () => this.firestore.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) return { notifyLatePayment: false };
      const order = orderSnap.data() as Record<string, any>;
      const paymentSnap = await tx.get(paymentRef);
      const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
      if (!payment || (payment['status'] !== 'CANCELLED' && !payment['refundedAt'])) {
        return { notifyLatePayment: false };
      }
      // 결제 전에 취소된 주문은 취소 때 환불 안내가 나가지 않았다. 겹친 취소가 이미 알렸으면 보내지 않는다.
      // 저장한 뒤 답을 잃어 다시 도는 중이면 이미 끝난 취소로 보이므로, 남겨 둔 안내 종류로 이어 간다.
      const notice =
        isCancelledBeforePayment(order) || isRefundNoticeClaimed(order, 'LATE_PAYMENT')
          ? claimRefundNotice(order, 'LATE_PAYMENT')
          : { send: false, patch: {} };
      const result = { notifyLatePayment: notice.send };
      const existing = (order['cancellation'] ?? null) as Record<string, any> | null;
      const now = this.firestore.Timestamp.now();
      const nowIso = new Date(Date.now()).toISOString();

      // 환불 실패로 멈춘(REFUND_FAILED) 취소만 마무리한다. 소유자가 진행 중인 취소(REFUNDING·LOCAL_*)는
      // 그 소유자가 같은 트랜잭션 경계로 마무리한다.
      if (order['status'] === 'PENDING' && existing?.['status'] === 'REFUND_FAILED') {
        const reason = String(existing?.['reason'] ?? order['cancelReason'] ?? '취소 후 확인된 결제 환불');
        if (order['schemaVersion'] === 2) {
          if (order['reservationId']) {
            await this.capacity.releaseForOrderCancellationInTransaction(tx, {
              reservationId: order['reservationId'],
              storeId: order['storeId'],
              roundId: order['roundId'] ?? null,
              decrementHeld: false,
              now,
            });
          }
        } else {
          await releaseLegacyDailyCapacityInTransaction(this.firestore, tx, orderId, reason);
        }
        tx.update(orderRef, {
          ...notice.patch,
          status: 'CANCELLED',
          cancelReason: order['cancelReason'] ?? reason,
          cancellation: {
            ...existing,
            status: 'COMPLETED',
            reason,
            completedAt: nowIso,
            updatedAt: nowIso,
          },
          updatedAt: now,
        });
        return result;
      }

      if (
        order['status'] === 'CANCELLED' &&
        existing?.['owner'] === FINALIZATION_REFUND_OWNER &&
        isOrderCancellationInProgress(order)
      ) {
        tx.update(orderRef, {
          ...notice.patch,
          cancellation: { ...existing, status: 'COMPLETED', completedAt: nowIso, updatedAt: nowIso },
          updatedAt: now,
        });
      } else if (Object.keys(notice.patch).length > 0) {
        tx.update(orderRef, notice.patch);
      }
      return result;
    });
    // 환불은 이미 끝났다. 여기서 멈추면 손님 환불 안내를 다시 보낼 곳이 없어 오래 기다렸어도 끝낸다.
    return mayReleaseSeat
      ? this.queue.run(complete, { first: true, startWhenLate: true })
      : complete();
  }

  /**
   * PortOne에 결제가 남아 있지 않은 PENDING 주문을 닫는다. 이미 확인된 결제의 취소가 진행 중이면 닫는 대신 그
   * 환불을 PortOne 상태에 맞춰 끝내고, 그 경로가 주문까지 닫는다.
   */
  async cancelPendingOrder(orderId: string, reason: string): Promise<boolean> {
    const result = await this.closePendingOrder(orderId, reason);
    if (result !== 'refund_first') return result === 'closed';
    try {
      await this.retryCancelledOrderRefund(orderId);
    } catch (error) {
      // 환불 경로가 운영 기록과 재시도 횟수를 남겼다. 15분 정리가 상한까지 다시 본다.
      this.logger.warn(
        `[PendingOrder] 취소 중인 주문의 환불 확인 보류 orderId=${orderId} error=${
          error instanceof Error ? error.name : 'unknown'
        }`,
      );
    }
    return false;
  }

  private async closePendingOrder(
    orderId: string,
    reason: string,
  ): Promise<'closed' | 'skipped' | 'refund_first'> {
    const now = this.firestore.Timestamp.now();
    const close = () => this.firestore.runTransaction(async (tx): Promise<
      'closed' | 'skipped' | 'refund_first'
    > => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['status'] !== 'PENDING') return 'skipped';
      const order = orderSnap.data() as Record<string, any>;
      // 확정 환불이 끝나지 않은 주문은 그 환불을 끝낸 시도가 닫는다.
      if (isFinalizationRefundUnfinished(order)) return 'skipped';
      // 멈춘 결제는 PAID로 확인된 돈이다. 시간 초과나 늦게 온 실패 웹훅으로 자리를 돌려주지 않는다.
      if (isPaymentHeld(order)) return 'skipped';
      // 취소가 시작된 뒤 확인된 결제가 아직 환불되지 않았으면 그 환불을 끝낸 시도가 주문까지 닫는다.
      if (await this.hasUnrefundedPaymentWhileCancelling(tx, orderId, order)) return 'refund_first';
      await this.cancelPendingInTransaction(tx, orderRef, orderId, order, reason, now);
      return 'closed';
    });
    // 503이 되면 주문은 PENDING 그대로다. 매분 도는 15분 정리가 다시 닫는다.
    return this.queue.run(close);
  }

  /** 취소가 시작된 뒤 확인된 결제가 아직 환불되지 않았는지. 이런 주문은 그 환불을 끝낸 시도가 닫는다. */
  private async hasUnrefundedPaymentWhileCancelling(
    tx: any,
    orderId: string,
    order: Record<string, any>,
  ): Promise<boolean> {
    if (!isOrderCancellationInProgress(order)) return false;
    const paymentSnap = await tx.get(this.firestore.doc(`payments/${orderId}`));
    const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
    return payment?.['status'] === 'PAID' && !payment['refundedAt'];
  }

  private async cancelPendingInTransaction(
    tx: any,
    orderRef: any,
    orderId: string,
    order: Record<string, any>,
    reason: string,
    now: unknown,
  ) {
    // 환불은 끝났는데 주문을 닫기 전에 멈췄다. 닫는 호출자의 사유가 아니라 저장된 환불 사유로 닫는다.
    // 사람이 시작한 취소가 마무리 전이면 그 취소의 사유로 닫고 취소도 함께 끝낸다.
    const refundReason = readFinalizationRefundMarker(order)?.reason;
    const cancelling = isOrderCancellationInProgress(order);
    const cancellation = (order['cancellation'] ?? null) as Record<string, any> | null;
    const cancelReason = isMismatchRefund(refundReason)
      ? refundReason
      : cancelling
        ? textField(cancellation?.['reason'], reason)
        : reason;
    if (order['schemaVersion'] === 2) {
      if (order['reservationId']) {
        await this.capacity.releaseReservationInTransaction(
          tx,
          order['reservationId'],
          !cancelling && cancelReason === 'timeout' ? 'EXPIRED' : 'RELEASED',
        );
      }
    } else {
      await releaseLegacyDailyCapacityInTransaction(this.firestore, tx, orderId, cancelReason);
    }
    const nowIso = new Date(Date.now()).toISOString();
    tx.update(orderRef, {
      status: 'CANCELLED',
      cancelReason,
      ...(cancelling
        ? {
            cancellation: {
              ...cancellation,
              status: 'COMPLETED',
              completedAt: nowIso,
              updatedAt: nowIso,
            },
            // 취소 쪽이 끝냈을 때와 같은 표시. 뒤늦게 결제되면 10분 작업이 찾아 환불한다.
            [CANCELLED_BEFORE_PAYMENT_FIELD]: now,
          }
        : {}),
      updatedAt: now,
    });
  }

  /**
   * Direct provider-cancel entry point shared by the four finalization refund
   * paths (amount mismatch, payment context mismatch, round late-capacity,
   * legacy late-capacity).
   * F2: no provider cancel without persisted ownership recorded BEFORE the
   * provider call. F4/F5: any attempt that follows an unclear provider result
   * reconciles via getPayment readback before any cancel POST, and never
   * blind-retries when the provider state cannot be confirmed.
   * `refunded` means this attempt committed the completion; an attempt that
   * lost ownership reports in-flight because the new owner finishes it.
   */
  private async refundWithFinalizationOwnership(
    orderId: string,
    paymentData: PaymentData | null,
    requestedReason: FinalizationRefundReasonClass | null,
    autoRetryLimit?: number,
    startIssue?: CreateOperationIssueInput,
  ): Promise<FinalizationRefundResult> {
    const claim = await this.claimFinalizationRefund(
      orderId,
      requestedReason,
      autoRetryLimit,
      startIssue,
    );
    if (claim.outcome === 'claimed_fresh' && claim.startIssue) {
      this.issueWriter.alertIfOpened(claim.startIssue, REFUNDED_PAYMENT_ALERT_KEY);
    }
    if (claim.outcome === 'in_flight') throw new RefundInFlightException();
    if (claim.outcome === 'unreadable') {
      if (autoRetryLimit !== undefined) return { outcome: 'auto_retry_stopped' };
      await this.recordFinalizationRefundIssue(orderId, {
        reason: 'unreadable',
        failureStage: 'ownership_marker',
        keepClosed: true,
      });
      throw new RefundInFlightException();
    }
    if (claim.outcome === 'readback_only') {
      const { token, reason } = claim;
      return (await this.convergeIfProviderCancelled(orderId, token, reason))
        ? { outcome: 'refunded', reason }
        : { outcome: 'auto_retry_stopped' };
    }
    if (!('token' in claim)) return claim;

    const { token, providerKey, reason } = claim;
    const providerReason = FINALIZATION_REFUND_PROVIDER_REASONS[reason];
    let payment = paymentData;
    // 불일치로 시작한 환불은 처음 시도에서도 요청 직전에 다시 읽는다. 판정한 뒤 소유권을 잡는 사이에 다른
    // 조회가 멈췄을 수 있다(비운영 판정에는 멈춤이 없다). 우리 결제로 확인하고 시작한 환불(금액 불일치·늦은
    // 결제)은 다시 판정하지 않는다.
    const rechecksContext =
      reason === 'payment_context_mismatch' && this.paymentContextPolicy.production;
    if (claim.outcome === 'claimed_retry' || !payment || rechecksContext) {
      const reconciled = await this.reconcileUncertainFinalizationRefund(
        orderId,
        paymentData,
        reason,
        providerReason,
        token,
        autoRetryLimit !== undefined,
      );
      if (reconciled.kind === 'held') return { outcome: 'held' };
      if (reconciled.kind === 'ownership_lost') throw new RefundInFlightException();
      if (reconciled.kind === 'refunded') return { outcome: 'refunded', reason };
      payment = reconciled.payment;
    }
    const permission = await this.permitFinalizationRefundRequest(orderId, token);
    if (permission === 'order_missing') return { outcome: 'order_missing' };
    if (permission === 'ownership_lost') throw new RefundInFlightException();
    if (permission === 'provider_cancelled') {
      // 그 사이 결제사에서 전액 취소됐다. 요청하지 않고 이 환불을 끝낸다.
      if (
        !(await this.completeFinalizationRefund(orderId, payment, reason, providerReason, token))
      ) {
        throw new RefundInFlightException();
      }
      return { outcome: 'refunded', reason };
    }
    try {
      await this.portone.refund(orderId, payment.amount.total, providerReason, providerKey);
    } catch (error) {
      // The provider result is UNKNOWN (timeout included): the cancel may or
      // may not have landed. Never blind-retry; persist the uncertainty and
      // fail closed so the next attempt must read back provider state first.
      await this.persistUncertainFinalizationRefund(
        orderId,
        token,
        reason,
        error,
        'provider_refund',
      );
      throw error;
    }
    const completed = await this.completeFinalizationRefund(
      orderId,
      payment,
      reason,
      providerReason,
      token,
    );
    if (!completed) throw new RefundInFlightException();
    return { outcome: 'refunded', reason };
  }

  /**
   * 확정 환불 소유권. finalizePaidOrder의 확정 트랜잭션과 같은 주문·결제 문서를 읽는다.
   * requestedReason이 null이면 이미 있는 표시만 이어받는다.
   */
  private async claimFinalizationRefund(
    orderId: string,
    requestedReason: FinalizationRefundReasonClass | null,
    autoRetryLimit?: number,
    startIssue?: CreateOperationIssueInput,
  ): Promise<FinalizationRefundClaimOutcome> {
    const token = randomUUID();
    const now = this.firestore.Timestamp.now();
    return this.firestore.runTransaction(async (tx): Promise<FinalizationRefundClaimOutcome> => {
      const nowMs = Date.now();
      const expiresAt = nowMs + FINALIZATION_REFUND_CLAIM_MS;
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) return { outcome: 'order_missing' };
      const order = orderSnap.data() as Record<string, any>;
      const paymentSnap = await tx.get(this.firestore.doc(`payments/${orderId}`));
      const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
      const stored = readFinalizationRefund(order);
      const marker = readFinalizationRefundMarker(order);
      const automatic = autoRetryLimit !== undefined;
      const paid = payment?.['status'] === 'PAID';

      if (
        order['status'] !== 'PENDING' &&
        order['status'] !== 'CANCELLED' &&
        !this.isCancellationSettlementCandidate(order)
      ) {
        return { outcome: 'order_finalized' };
      }
      const moneyReturned =
        payment?.['status'] === 'CANCELLED' ||
        payment?.['refundedAt'] ||
        order['latePaymentRefundedAt'];
      // 주기 작업이 찾은 읽을 수 없는 표시는 돈이 돌아갔어도 사람에게 넘겨야 다시 뽑히지 않는다.
      if (moneyReturned && !(automatic && !marker)) {
        // 돈은 이미 돌아갔다. 끝나지 않은 표시가 남아 있으면 함께 닫는다.
        if (marker && marker.status !== 'REFUNDED') {
          tx.update(orderRef, {
            finalizationRefund: { ...stored, status: 'REFUNDED', updatedAt: now },
            updatedAt: now,
          });
        }
        return { outcome: 'already_refunded', reason: marker?.reason ?? requestedReason };
      }

      if (stored && !marker && (paid || stored['status'] !== 'REFUNDED')) {
        // 다른 소유자이거나 이 버전이 모르는 표시다. 덮어쓰거나 다른 키로 환불하지 않는다.
        return finalizationRefundExpiresAt(order) > nowMs
          ? { outcome: 'in_flight' }
          : { outcome: 'unreadable' };
      }
      const retry = marker && marker.status !== 'REFUNDED' ? marker : null;
      if (automatic && retry && retry.expiresAt > nowMs) return { outcome: 'in_flight' };

      if (paid) {
        if (automatic && retry) {
          // 횟수는 결제 문서의 refundClaim이 센다. 다음 실행에서 다른 건보다 먼저 뽑히지 않게 기한만 미룬다.
          tx.update(orderRef, {
            finalizationRefund: { ...stored, expiresAt, updatedAt: now },
            updatedAt: now,
          });
        }
        return { outcome: 'payment_refund_owned' };
      }
      if (stored?.['status'] === 'REFUNDED') {
        return { outcome: 'already_refunded', reason: marker?.reason ?? requestedReason };
      }
      if (payment?.['refundClaim'] != null) return { outcome: 'unreadable' };
      if (!retry) {
        if (!requestedReason) return { outcome: 'in_flight' };
        if (isProviderCancelled(order)) return { outcome: 'provider_cancelled' };
        // Fresh refund operation: fix the provider idempotency identity now,
        // persisted with the claim before any provider call.
        const providerKey = createPortoneRefundIdempotencyKey('finalization-refund');
        // 불일치 환불은 요청 직전에 다시 읽어 허가할 때 멈춤을 끝낸다. 나머지는 이미 우리 결제로 확인했다.
        const releaseHold =
          requestedReason === 'payment_context_mismatch'
            ? () => undefined
            : await preparePaymentHoldRelease(this.firestore, tx, orderRef, order, orderId, now);
        const staged = startIssue
          ? await this.issueWriter.stageIssue(startIssue, tx, { keepClosed: true })
          : null;
        staged?.write();
        releaseHold();
        tx.update(orderRef, {
          finalizationRefund: {
            token,
            owner: FINALIZATION_REFUND_OWNER,
            reason: requestedReason,
            status: 'CLAIMED',
            providerKey,
            claimedAt: now,
            expiresAt,
            updatedAt: now,
          },
          updatedAt: now,
        });
        return {
          outcome: 'claimed_fresh',
          token,
          providerKey,
          reason: requestedReason,
          startIssue: staged,
        };
      }
      if (retry.status === 'CLAIMED' && retry.expiresAt > nowMs) return { outcome: 'in_flight' };
      // Expired CLAIMED or any UNKNOWN: a prior attempt may already have
      // reached the provider. Take over as uncertain so a getPayment
      // readback is mandatory before any cancel POST. The local token is
      // reissued, but the provider idempotency identity and reason are
      // preserved so a retry POST is the same provider operation.
      const providerKey =
        retry.providerKey ?? createPortoneRefundIdempotencyKey('finalization-refund');
      const exhausted = automatic && retry.autoRetryCount >= autoRetryLimit;
      tx.update(orderRef, {
        finalizationRefund: {
          ...stored,
          token,
          status: 'UNKNOWN',
          providerKey,
          claimedAt: now,
          expiresAt,
          autoRetryCount: retry.autoRetryCount + (automatic && !exhausted ? 1 : 0),
          updatedAt: now,
        },
        updatedAt: now,
      });
      if (exhausted) return { outcome: 'readback_only', token, reason: retry.reason };
      return { outcome: 'claimed_retry', token, providerKey, reason: retry.reason };
    });
  }

  /**
   * 자동 재시도를 멈추기 전 마지막 확인. 마지막 요청이 성공했는데 응답을 잃었을 수 있어 PortOne을 한 번 읽고,
   * 이미 취소됐으면 요청 없이 끝낸다. 조회 실패는 사람에게 넘긴다(false).
   */
  private async convergeIfProviderCancelled(
    orderId: string,
    token: string,
    reason: FinalizationRefundReasonClass,
  ): Promise<boolean> {
    let payment: PaymentData;
    try {
      payment = await this.readProviderPayment(orderId);
    } catch {
      return false;
    }
    if (payment?.status !== 'CANCELLED' || typeof payment.amount?.total !== 'number') return false;
    const completed = await this.completeFinalizationRefund(
      orderId,
      payment,
      reason,
      FINALIZATION_REFUND_PROVIDER_REASONS[reason],
      token,
    );
    if (!completed) throw new RefundInFlightException();
    return true;
  }

  private async reconcileUncertainFinalizationRefund(
    orderId: string,
    paymentData: PaymentData | null,
    reason: FinalizationRefundReasonClass,
    providerReason: string,
    token: string,
    automatic: boolean,
  ): Promise<
    | { kind: 'proceed'; payment: PaymentData }
    | { kind: 'refunded' }
    | { kind: 'held' }
    | { kind: 'ownership_lost' }
  > {
    let providerState: PaymentData;
    try {
      providerState = await this.readProviderPayment(orderId);
    } catch (error) {
      await this.persistUncertainFinalizationRefund(
        orderId,
        token,
        reason,
        error,
        'provider_readback',
      );
      throw error;
    }
    const payment = paymentData ?? providerState;
    const providerTotal: unknown = providerState?.amount?.total;
    if (providerState?.status === 'CANCELLED' && typeof payment.amount?.total === 'number') {
      // Provider already terminal: converge locally, never re-POST.
      const completed = await this.completeFinalizationRefund(
        orderId,
        payment,
        reason,
        providerReason,
        token,
      );
      return { kind: completed ? 'refunded' : 'ownership_lost' };
    }
    if (reason === 'payment_context_mismatch' && providerState?.status === 'PAID') {
      const mismatch = findPortonePaymentContextMismatch(providerState, this.paymentContextPolicy);
      if (mismatch?.action === 'hold') {
        const held = await this.holdFinalizationRefund(orderId, token, mismatch, automatic);
        return { kind: held ? 'held' : 'ownership_lost' };
      }
    }
    if (
      providerState?.status !== 'PAID' ||
      typeof providerTotal !== 'number' ||
      providerTotal !== payment.amount.total
    ) {
      const error = new Error('PortOne 결제 상태를 확정할 수 없어 환불을 중단합니다.');
      await this.persistUncertainFinalizationRefund(
        orderId,
        token,
        reason,
        error,
        'provider_readback',
      );
      throw error;
    }
    return { kind: 'proceed', payment };
  }

  /**
   * PortOne에 환불을 요청하기 바로 전에 항상 부른다. 이 시도가 아직 소유자이고 결제사 취소가 기록되지 않았을 때만
   * 허가한다. 멈춰 있었으면 허가와 함께 멈춤을 끝낸다.
   */
  private async permitFinalizationRefundRequest(
    orderId: string,
    token: string,
  ): Promise<'granted' | 'order_missing' | 'ownership_lost' | 'provider_cancelled'> {
    const now = this.firestore.Timestamp.now();
    return this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const snap = await tx.get(orderRef);
      if (!snap.exists) return 'order_missing';
      const order = snap.data() as Record<string, any>;
      if (readFinalizationRefundMarker(order)?.token !== token) return 'ownership_lost';
      if (isProviderCancelled(order)) return 'provider_cancelled';
      const releaseHold = await preparePaymentHoldRelease(
        this.firestore,
        tx,
        orderRef,
        order,
        orderId,
        now,
      );
      releaseHold();
      return 'granted';
    });
  }

  /**
   * 요청 직전에 우리 결제인지 모르게 된 확정 환불을 멈춘다. 키와 사유는 그대로 두고 다음 확인이 다시 읽어 이어 간다.
   * 요청하지 않았으므로 주기 작업이 이번에 센 자동 재시도 횟수를 되돌린다. 소유권을 잃었으면 false다.
   */
  private async holdFinalizationRefund(
    orderId: string,
    token: string,
    mismatch: PortonePaymentContextMismatch,
    automatic: boolean,
  ): Promise<boolean> {
    const now = this.firestore.Timestamp.now();
    const held = await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const snap = await tx.get(orderRef);
      if (!snap.exists) return null;
      const order = snap.data() as Record<string, any>;
      const marker = readFinalizationRefundMarker(order);
      if (marker?.token !== token) return null;
      const decision = holdPaymentInTransaction(tx, orderRef, order, mismatch, now);
      tx.update(orderRef, {
        finalizationRefund: {
          ...readFinalizationRefund(order),
          status: 'UNKNOWN',
          autoRetryCount: Math.max(0, marker.autoRetryCount - (automatic ? 1 : 0)),
          expiresAt: Date.now() + FINALIZATION_REFUND_CLAIM_MS,
          updatedAt: now,
        },
      });
      return { order, decision };
    });
    if (!held) return false;
    await this.reportHold(orderId, held.order, mismatch, held.decision);
    return true;
  }

  // STALE_SUCCESS_MUST_NOT_WRITE_FOREIGN_OUTCOME: the REFUNDED marker, the late
  // marker and its payment document are written in one transaction, only by the
  // currently authoritative owner (matching token) and only from the
  // transaction's fresh order fields. A stale caller that lost ownership
  // between the provider success and persistence writes nothing (false).
  private async completeFinalizationRefund(
    orderId: string,
    paymentData: PaymentData,
    reason: FinalizationRefundReasonClass,
    providerReason: string,
    token: string,
  ): Promise<boolean> {
    const now = this.firestore.Timestamp.now();
    return this.firestore.runTransaction(async (tx): Promise<boolean> => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const snap = await tx.get(orderRef);
      if (!snap.exists) return false;
      const order = snap.data() as Record<string, any>;
      if (readFinalizationRefundMarker(order)?.token !== token) return false;
      const releaseHold = await preparePaymentHoldRelease(
        this.firestore,
        tx,
        orderRef,
        order,
        orderId,
        now,
      );
      releaseHold();
      // 늦은 결제 환불 기록은 한도를 다시 잡지 못한 환불(late_capacity_*)에만 남긴다.
      const recordsLateRefund = !isMismatchRefund(reason) && !order['latePaymentRefundedAt'];
      tx.update(orderRef, {
        finalizationRefund: {
          ...readFinalizationRefund(order),
          status: 'REFUNDED',
          updatedAt: now,
        },
        ...(recordsLateRefund ? { latePaymentRefundedAt: now } : {}),
        updatedAt: now,
      });
      if (recordsLateRefund) {
        tx.set(this.firestore.doc(`payments/${orderId}`), {
          id: orderId,
          orderId,
          userId: order['userId'],
          storeId: order['storeId'],
          amount: paymentData.amount.total,
          payMethod: paymentData.method?.type ?? null,
          status: 'CANCELLED',
          portonePaymentId: orderId,
          portoneTransactionId: paymentData.transactionId,
          refundAmount: paymentData.amount.total,
          refundedAt: now,
          refundReason: providerReason,
          refundClaim: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      return true;
    });
  }

  private async persistUncertainFinalizationRefund(
    orderId: string,
    token: string,
    reason: FinalizationRefundReasonClass,
    error: unknown,
    failureStage: 'provider_refund' | 'provider_readback',
  ): Promise<void> {
    const now = this.firestore.Timestamp.now();
    await this.firestore.runTransaction(async (tx) => {
      const orderRef = this.firestore.doc(`orders/${orderId}`);
      const snap = await tx.get(orderRef);
      if (!snap.exists) return;
      const order = snap.data() as Record<string, any>;
      if (readFinalizationRefundMarker(order)?.token !== token) return;
      tx.update(orderRef, {
        finalizationRefund: {
          ...readFinalizationRefund(order),
          status: 'UNKNOWN',
          expiresAt: Date.now() + FINALIZATION_REFUND_CLAIM_MS,
          updatedAt: now,
        },
        updatedAt: now,
      });
    });
    await this.recordFinalizationRefundIssue(orderId, { reason, failureStage, error });
  }

  /**
   * 주기 작업이 더 이어받지 않을 확정 환불을 사람에게 넘긴다. 운영 기록을 먼저 남긴 뒤 표시에 넘긴 시각을
   * 적어, 다음 실행이 같은 기록을 매번 다시 쓰지 않게 한다.
   */
  private async handOverFinalizationRefund(orderId: string) {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists || !isFinalizationRefundUnfinished(orderSnap.data())) return;
    const reason = readFinalizationRefundMarker(orderSnap.data())?.reason;
    await this.recordFinalizationRefundIssue(orderId, {
      reason: reason ?? 'unreadable',
      failureStage: 'auto_retry_stopped',
    });
    const now = this.firestore.Timestamp.now();
    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists || !isFinalizationRefundUnfinished(snap.data())) return;
      tx.update(orderRef, {
        finalizationRefund: {
          ...readFinalizationRefund(snap.data()),
          autoRetryExhaustedAt: now,
        },
        updatedAt: now,
      });
    });
  }

  private async recordFinalizationRefundIssue(
    orderId: string,
    input: {
      reason: FinalizationRefundReasonClass | 'unreadable';
      failureStage:
        | 'provider_refund'
        | 'provider_readback'
        | 'auto_retry_stopped'
        | 'ownership_marker';
      error?: unknown;
      keepClosed?: boolean;
    },
  ): Promise<void> {
    const failure = this.safeLookupFailure(input.error);
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
    const issue = {
      storeId: String(order?.['storeId'] ?? ''),
      orderId,
      paymentId: orderId,
      type: 'FINALIZATION_REFUND_FAILED',
      severity: 'critical',
      title: '확정 환불 결과 불명확',
      message: '환불 요청 결과를 확정하지 못해 blind 재시도 없이 운영 확인이 필요합니다.',
      idempotencyKey: `finalization-refund-uncertain:${orderId}:${input.reason}`,
      latestSnapshot: {
        orderStatus: order?.['status'] ?? null,
        paymentStatus: 'UNKNOWN',
        failureStage: input.failureStage,
        providerStatus: failure.status,
        providerType: failure.type,
      },
    };
    if (input.keepClosed) {
      await this.issueWriter.createOrMergeIssue(issue, undefined, { keepClosed: true });
    } else {
      await this.issueWriter.createOrMergeIssue(issue);
    }
  }

  private canFinalize(order: Record<string, any>) {
    return (
      order['status'] === 'PENDING' ||
      (systemCloseReason(order) === 'timeout' && !order['latePaymentRefundedAt'])
    );
  }

  // 진행 중 취소 판정은 주문 쪽 정본(order-cancellation-state)을 그대로 쓴다. 이 경로가 남긴
  // REFUND_FAILED도 환불 재시도 대기 중인 취소이므로 정상 접수(ACCEPTED)로 확정하지 않는다.
  private isCancellationSettlementCandidate(order: Record<string, any>) {
    return (
      (order['status'] === 'CANCELLED' && systemCloseReason(order) !== 'timeout') ||
      isOrderCancellationInProgress(order)
    );
  }

  private isLegacyTimeoutPaymentCandidate(order: Record<string, any>) {
    return systemCloseReason(order) === 'timeout' && isLegacyDailyCapacityEligible(order);
  }

  private isRoundLatePaymentCandidate(order: Record<string, any>) {
    return (
      order['schemaVersion'] === 2 &&
      systemCloseReason(order) === 'timeout' &&
      !order['latePaymentRefundedAt']
    );
  }

  private async writePaidPaymentInTransaction(
    tx: any,
    orderId: string,
    order: Record<string, any>,
    existingPayment: Record<string, any> | null,
    paymentData: PaymentData,
    now: any,
    orderStatus: string,
    refundClaim: Record<string, unknown> | null = null,
  ) {
    // 이 write는 결제 문서 전체를 PAID로 덮어쓴다. 환불 소유 기록(refundClaim)이나 환불 결과가
    // 남아 있으면 PortOne 환불이 실제로 됐는지 같은 providerKey로 다시 확인할 근거가 사라지므로
    // 덮어쓰지 않고 트랜잭션을 중단한다(fail closed).
    if (
      existingPayment &&
      (existingPayment['refundClaim'] != null ||
        existingPayment['refundedAt'] ||
        existingPayment['status'] === 'CANCELLED')
    ) {
      throw new Error('환불 기록이 남은 결제 문서는 PAID로 덮어쓰지 않습니다.');
    }
    const paymentRef = this.firestore.doc(`payments/${orderId}`);
    tx.set(paymentRef, {
      id: orderId,
      orderId,
      userId: order['userId'],
      storeId: order['storeId'],
      amount: paymentData.amount.total,
      payMethod: paymentData.method?.type ?? null,
      status: 'PAID',
      portonePaymentId: orderId,
      portoneTransactionId: paymentData.transactionId,
      refundAmount: null,
      refundedAt: null,
      refundReason: null,
      refundClaim,
      createdAt: now,
      updatedAt: now,
    });
    await this.retention.saveRecord({
      id: `${orderId}:payment`,
      purpose: 'LEGAL_ORDER',
      basisAt: this.toDate(now),
      metadata: {
        orderId,
        paymentId: orderId,
        storeId: order['storeId'],
        userId: order['userId'],
        recordTypes: ['PAYMENT'],
        amount: paymentData.amount.total,
        payMethod: paymentData.method?.type ?? null,
        orderStatus,
        paymentStatus: 'PAID',
      },
      transaction: tx,
    });
  }

  private safeLookupFailure(error: unknown) {
    const candidate = error as { status?: unknown; type?: unknown };
    return {
      status: typeof candidate?.status === 'number' ? candidate.status : null,
      type:
        typeof candidate?.type === 'string'
          ? candidate.type.replace(/[^A-Z0-9_]/g, '').slice(0, 80)
          : null,
    };
  }

  private toDate(value: { toDate?: () => Date } | Date): Date {
    return value instanceof Date ? value : value.toDate!();
  }
}
