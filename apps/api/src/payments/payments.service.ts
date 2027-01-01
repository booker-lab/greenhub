import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Payment } from '@greenhub/shared';
import { DOCUMENT_ID_PATTERN } from '../common/document-id';
import { isRetryableUnavailable } from '../common/filters/firestore-retryable-error.filter';
import { AlertOnJobFailure } from '../common/job-failure-alert';
import { FirestoreService } from '../firestore/firestore.service';
import {
  operationIssueId,
  OperationIssueWriterService,
} from '../operations/operation-issue-writer.service';
import type { PortoneWebhookDto } from './dto/portone-webhook.dto';
import { type ChargeRefundRunResult, OrderChargePaymentService } from './order-charge-payment.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { type PaymentRefundRunResult, PaymentRefundService } from './payment-refund.service';
import { PortoneClient, PortoneError } from './portone.client';
import { textField } from '../common/text-field';
import {
  CANCELLATION_IN_PROGRESS_STATUSES,
  CANCELLED_BEFORE_PAYMENT_FIELD,
  isOrderCancellationInProgress,
  SYSTEM_CLOSE_REASONS,
  type SystemCloseReason,
  systemCloseReason,
} from '../orders/order-cancellation-state';
import { PROVIDER_REVERSAL_ISSUE_TYPE } from '../settlements/_lib/provider-reversal-hold';
import { isSettlementCancellationFinished } from '../settlements/_lib/settlement-cancellation';
import {
  finalizationRefundExpiresAt,
  isFinalizationRefundQueryable,
  isFinalizationRefundResumeDue,
  isFinalizationRefundUnfinished,
  RefundInFlightException,
} from './_lib/refund-ownership';
import {
  AUTO_REFUND_FAILED_TYPE,
  autoResolvePatch,
  closeFinishedRefundIssue,
} from './_lib/finished-refund-issue';
import { closeFinishedLookupIssue, PAYMENT_LOOKUP_FAILED_TYPE } from './_lib/finished-lookup-issue';
import {
  isEndedProviderPayment,
  isUnpaidProviderPayment,
  readProviderPaymentOutcome,
} from './_lib/provider-payment-outcome';
import {
  isPaymentHeld,
  PAYMENT_HELD_STATUS,
  PAYMENT_HOLD_STATUS_FIELD,
} from './_lib/payment-context-hold';
import {
  isProviderCancelled,
  lastCancellationId,
  PROVIDER_CANCELLED_REASON,
  ProviderCancellationNotSettledError,
} from './_lib/provider-cancellation';
import { isRefundOwnedLocally, orderReversalIssue } from './_lib/provider-reversal';
import {
  isStoppedCancellation,
  ORDER_CANCELLATION_STALLED_TYPE,
  stalledCancellationAttemptId,
  stalledCancellationIssueKey,
  stalledCancellationSnapshot,
  stoppedCancellationSinceMs,
} from './_lib/stalled-cancellation';

const REFUNDABLE_STATUSES = ['ACCEPTED', 'RECRUITING', 'CONFIRMED', 'PREPARING'];

// 결제가 확정된 주문에 결제사 쪽에서 생긴 되돌림(콘솔 직접 취소·부분 취소·분쟁)을 알리는 웹훅.
// PENDING이 아닌 주문에서는 조용히 무시하지 않고 운영 확인 기록으로 남긴다.
const PROVIDER_CANCELLATION_EVENTS = new Set([
  'Transaction.Cancelled',
  'Transaction.PartialCancelled',
  'Transaction.CancelPending',
]);
const PROVIDER_DISPUTE_EVENTS = new Set(['Transaction.DisputeCreated']);

// 매분 도는 PENDING 정리 cron의 PortOne 동시 호출 수.
const CLEANUP_CONCURRENCY = 4;

// 손님 결제 확인 요청: 같은 주문의 PortOne 조회 간격 하한. PortOne 조회 시간 상한(10초)과 같게 두어
// 앞선 조회가 끝나기 전에 같은 주문을 또 조회하지 않게 한다.
export const ORDER_PAYMENT_CHECK_MIN_INTERVAL_MS = 10_000;
const ORDER_PAYMENT_CHECK_FIELD = 'paymentCheckRequestedAtMs';

// 주문 상세 "영수증 보기"(소비자 감사 빠진 기능 7순위, 2026-12-05). PortOne 결제의 PG사 영수증 주소를
// 주문자에게만 준다. 처음 찾은 주소는 결제 기록(payments/{orderId}.receiptUrl)에 남겨 다시 묻지 않는다.
export const RECEIPT_NOT_AVAILABLE_CODE = 'RECEIPT_NOT_AVAILABLE';
export const RECEIPT_LOOKUP_FAILED_CODE = 'RECEIPT_LOOKUP_FAILED';
const RECEIPT_URL_MAX_LENGTH = 2048;

/** 영수증 주소로 쓸 수 있는 https 주소만 돌려준다. */
export function readReceiptUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > RECEIPT_URL_MAX_LENGTH) {
    return null;
  }
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

// 늦은 결제 수렴(MONEY-2): 결제 시간 초과(timeout)·결제 실패(payment_failed)로 먼저 취소한 주문에
// 그 뒤 결제가 완료되고 결제 완료 웹훅까지 빠지면 아무도 맞추지 않는다. 최근 취소 주문을 PortOne에 다시 물어
// PAID면 웹훅과 같은 finalizePaidOrder로 넘긴다(timeout은 한도를 다시 잡아 확정하거나 자리가 없으면 환불,
// payment_failed는 환불). PAID가 아니면 아무것도 바꾸지 않는다. 결제 전에 손님·가게·회차가 취소한 주문
// (cancelledBeforePaymentAt)도 같은 틈이 있어 함께 본다. 결제되면 취소 주문의 결제로 환불한다.

// 취소 뒤 이 기간 안의 주문만 본다. 결제창에서 늦게 승인되는 경우는 분 단위라 넉넉하게 잡았다.
const LATE_PAYMENT_LOOKBACK_MS = 72 * 60 * 60 * 1000;
// 같은 주문을 다시 조회하는 간격 하한(여러 서버·겹친 실행에서도 트랜잭션 기록으로 지킨다).
const LATE_PAYMENT_RECHECK_MS = 30 * 60 * 1000;
const LATE_PAYMENT_BATCH_LIMIT = 50;
// 멈춘 취소 주문은 조회 기한이 없어 따로 센다. 많아도 기한이 있는 일반 취소 주문의 자리를 줄이지 않는다.
const HELD_PAYMENT_BATCH_LIMIT = 20;
const LATE_PAYMENT_CONCURRENCY = 4;
// 멈춘 확정 환불과 본 결제 환불을 이어받는 10분 작업의 한 실행 상한(각각).
const REFUND_RESUME_BATCH_LIMIT = 50;
const LATE_PAYMENT_CHECK_FIELD = 'latePaymentCheckedAtMs';
// 닫힌 주문의 결제를 확인했지만 확정이나 환불을 끝내지 못한 첫 시각. 있으면 위 72시간과 상관없이 다시 본다.
const LATE_PAYMENT_UNSETTLED_FIELD = 'latePaymentUnsettledAt';
// 결제 건이 없다는 PortOne 404. E2E 가짜 PortOne은 실행 범위 밖 결제에 E2E_PAYMENT_OUT_OF_SCOPE를 준다.
const PAYMENT_ABSENT_404_TYPES = new Set(['PAYMENT_NOT_FOUND', 'E2E_PAYMENT_OUT_OF_SCOPE']);

/**
 * 취소 주문 늦은 결제 확인 결과.
 * - skipped: 대상이 아니거나 방금 조회해 이번에는 조회하지 않았다.
 * - not_paid: PortOne에 결제가 없거나 PAID가 아니라 아무것도 바꾸지 않았다.
 * - lookup_failed: PortOne 조회가 실패·시간 초과돼 아무것도 바꾸지 않았다.
 * - finalized: PortOne이 PAID라 기존 결제 확정 경로(확정 또는 환불)를 거쳤다.
 * - finalize_failed: 확정 경로나 결제사 취소 처리가 오류를 냈다(취소 주문이면 다음 간격에 다시 본다).
 * - finalize_failed_unmarked: 확정이 실패했고 다시 볼 표시도 남기지 못했다. 조회 기한이 지나면 아무도 보지 않을 수 있다.
 */
export type CancelledOrderPaymentCheckResult =
  | 'skipped'
  | 'not_paid'
  | 'lookup_failed'
  | 'finalized'
  | 'finalize_failed'
  | 'finalize_failed_unmarked';

/**
 * 손님 결제 확인 요청 결과.
 * - not_pending: 이미 확정·취소된 주문이라 PortOne을 조회하지 않았다.
 * - throttled: 같은 주문을 방금 조회해 이번에는 조회하지 않았다.
 * - not_paid: PortOne이 결제 완료가 아니라고 답했다. 전액 취소가 아니면 아무것도 바꾸지 않았다.
 * - lookup_failed: PortOne 조회가 실패·시간 초과돼 아무것도 바꾸지 않았다.
 * - finalized: PortOne이 PAID라 기존 결제 확정 경로를 거쳤다.
 */
export type OrderPaymentCheckResult =
  | 'not_pending'
  | 'throttled'
  | 'not_paid'
  | 'lookup_failed'
  | 'finalized';

/** 결제 조회 응답. 공통 타입 Payment의 필드만 싣는다. 환불 소유 표시(키 포함) 같은 내부 기록은 내보내지 않는다. */
function paymentResponse(payment: Record<string, any>): Record<keyof Payment, unknown> {
  return {
    id: payment['id'],
    orderId: payment['orderId'],
    userId: payment['userId'],
    storeId: payment['storeId'],
    amount: payment['amount'],
    payMethod: payment['payMethod'],
    status: payment['status'],
    portonePaymentId: payment['portonePaymentId'],
    portoneTransactionId: payment['portoneTransactionId'],
    refundAmount: payment['refundAmount'],
    refundedAt: payment['refundedAt'],
    refundReason: payment['refundReason'],
    createdAt: payment['createdAt'],
    updatedAt: payment['updatedAt'],
  };
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly portone: PortoneClient,
    private readonly finalization: PaymentFinalizationService,
    private readonly refunds: PaymentRefundService,
    private readonly orderChargePayments: OrderChargePaymentService,
    private readonly issueWriter: OperationIssueWriterService,
  ) {}

  // 같은 프로세스 안에서 이전 cleanup 실행이 끝나기 전에 다음 실행이 겹치지 않게 막는다.
  private cleanupInFlight = false;
  // 같은 프로세스 안에서 이전 늦은 결제 확인이 끝나기 전에 다음 실행이 겹치지 않게 막는다.
  private latePaymentCheckInFlight = false;

  async handleWebhook(dto: PortoneWebhookDto) {
    const orderId = dto.data.paymentId;
    if (this.orderChargePayments.isOrderChargePaymentId(orderId)) {
      return this.orderChargePayments.handleWebhook(dto.type, orderId);
    }
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) return { ok: false, reason: 'order_not_found' };
    const order = orderSnap.data() as Record<string, any>;

    if (dto.type === 'Transaction.Ready') {
      return { ok: true, reason: 'transaction_ready_ignored' };
    }
    if (dto.type !== 'Transaction.Paid') {
      if (dto.type === 'Transaction.Cancelled') {
        const settled = await this.settleProviderCancelled(orderId, dto.data.cancellationId);
        if (order['status'] === 'CANCELLED') {
          await this.finalization.resendLatePaymentRefundNotice(orderId);
        }
        return settled;
      }
      if (order['status'] === 'PENDING') return this.settlePendingOrderByProvider(orderId);
      if (PROVIDER_CANCELLATION_EVENTS.has(dto.type) || PROVIDER_DISPUTE_EVENTS.has(dto.type)) {
        return this.reconcileProviderReversal(orderId, dto);
      }
      return { ok: true };
    }

    const paymentData = await this.readProviderPayment(orderId);
    if (order['status'] === 'CANCELLED' && paymentData.status !== 'PAID') {
      // 환불을 끝낸 뒤 다시 온 웹훅이면 PortOne은 이미 취소로 답한다.
      await this.finalization.resendLatePaymentRefundNotice(orderId);
      return { ok: true, reason: 'payment_not_paid' };
    }
    if (paymentData.status === 'CANCELLED') return { ok: true, reason: PROVIDER_CANCELLED_REASON };
    const finalize = () => this.finalization.finalizePaidOrder(orderId, paymentData);
    return order['status'] === 'CANCELLED'
      ? this.finalizeClosedOrder(orderId, finalize)
      : finalize();
  }

  /**
   * 결제 대기 주문에 완료가 아닌 웹훅이 왔을 때. 웹훅만 보고 닫지 않고 PortOne을 다시 읽어 실패·취소로 끝났을
   * 때만 닫는다. 결제됐으면 확정하고, 진행 중이거나 읽지 못하면 그대로 두어 15분 정리가 본다.
   */
  private async settlePendingOrderByProvider(orderId: string) {
    const fresh = (await this.firestore.doc(`orders/${orderId}`).get()).data();
    // 끝나지 않은 확정 환불이 있으면 그 환불을 끝낸 시도가 주문을 닫는다.
    if (fresh?.['status'] !== 'PENDING' || isFinalizationRefundUnfinished(fresh)) {
      return { ok: true };
    }
    const outcome = await readProviderPaymentOutcome(() => this.readProviderPayment(orderId));
    if (outcome.kind === 'paid') {
      return this.finalization.finalizePaidOrder(orderId, outcome.payment);
    }
    if (outcome.kind === 'ended') {
      await this.finalization.cancelPendingOrder(orderId, 'payment_failed');
      return { ok: true };
    }
    if (outcome.kind === 'unknown') {
      this.logger.warn(`[PaymentsWebhook] 결제 상태 확인 보류 orderId=${orderId} ${outcome.label}`);
      return { ok: true, reason: 'payment_lookup_deferred' };
    }
    return { ok: true, reason: 'payment_in_progress' };
  }

  /**
   * 본 결제를 PortOne에서 읽는 공용 함수. 전액 취소를 읽으면 취소 웹훅과 같은 처리를 끝낸 뒤 돌려준다. 읽고도
   * 남기지 않으면 취소 전에 읽은 PAID 응답이 늦게 와 취소된 결제를 확정한다. 새 조회도 이 함수를 쓴다.
   * 조회는 됐는데 처리가 실패하면 ProviderCancellationNotSettledError를 던진다.
   */
  private async readProviderPayment(orderId: string) {
    const paymentData = await this.portone.getPayment(orderId);
    if (paymentData.status === 'CANCELLED') {
      try {
        // 취소 웹훅과 같은 취소 ID를 써 같은 운영 기록에 합쳐지게 한다.
        await this.settleProviderCancelled(orderId, lastCancellationId(paymentData));
      } catch (error) {
        throw new ProviderCancellationNotSettledError(error);
      }
    }
    return paymentData;
  }

  /**
   * 결제사가 전액 취소한 본 결제를 끝낸다. 취소 사실(이미 확정된 주문이면 되돌림 기록도)을 먼저 남기고, 끝나지 않은
   * 확정 환불은 PortOne을 다시 읽어 마무리한다. 환불을 요청하는 시도가 처리 중이면 그 시도에 맡긴다.
   */
  private async settleProviderCancelled(
    orderId: string,
    cancellationId: string | undefined,
  ): Promise<{ ok: true; reason?: string }> {
    const outcome = await this.finalization.closeProviderCancelledOrder(
      orderId,
      'payment_failed',
      cancellationId,
    );
    try {
      await this.finalization.resumeFinalizationRefund(orderId);
    } catch (error) {
      if (!(error instanceof RefundInFlightException)) throw error;
    }
    if (outcome === 'refund_first') {
      // 결제 기록을 PortOne에 맞추고 주문까지 닫는다. 다른 시도가 처리 중이면 그 시도가 끝낸다.
      try {
        await this.finalization.retryCancelledOrderRefund(orderId);
      } catch (error) {
        if (!(error instanceof RefundInFlightException)) throw error;
      }
    }
    if (outcome === 'reversed') return { ok: true, reason: 'provider_reversal_recorded' };
    if (outcome === 'refund_owned') return { ok: true, reason: 'refund_owned_locally' };
    return { ok: true };
  }

  /**
   * 결제 완료 화면이 기다리는 동안 손님(주문 당사자)이 부르는 결제 확인.
   * 웹훅이 늦거나 빠져도 PortOne이 이미 PAID라고 답하면 웹훅·scheduler와 같은
   * finalizePaidOrder로 확정한다. 결제사에서 전액 취소됐으면 취소 웹훅처럼 닫는다. 그 밖에는 아무것도
   * 바꾸지 않는다(시간 초과 취소는 15분 scheduler만 한다).
   */
  async checkOrderPayment(
    orderId: string,
    requesterId: string,
  ): Promise<{ status: string; result: OrderPaymentCheckResult }> {
    if (!DOCUMENT_ID_PATTERN.test(orderId)) throw new NotFoundException('주문을 찾을 수 없습니다.');
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) throw new NotFoundException('주문을 찾을 수 없습니다.');
    const order = orderSnap.data() as Record<string, any>;
    if (!requesterId || order['userId'] !== requesterId) throw new ForbiddenException();
    if (order['status'] !== 'PENDING') {
      return { status: String(order['status']), result: 'not_pending' };
    }

    // PENDING 확인과 조회 시각 기록을 한 트랜잭션에서 해 간격 하한을 여러 요청·여러 서버에서 지킨다.
    const claim = await this.firestore.runTransaction(
      async (tx): Promise<{ status: string; result?: OrderPaymentCheckResult }> => {
        const freshSnap = await tx.get(orderRef);
        const fresh = freshSnap.exists ? (freshSnap.data() as Record<string, any>) : null;
        if (!fresh || fresh['status'] !== 'PENDING') {
          return { status: String(fresh?.['status'] ?? 'PENDING'), result: 'not_pending' };
        }
        const now = Date.now();
        const lastRequestedAt = fresh[ORDER_PAYMENT_CHECK_FIELD];
        if (
          typeof lastRequestedAt === 'number' &&
          now - lastRequestedAt >= 0 &&
          now - lastRequestedAt < ORDER_PAYMENT_CHECK_MIN_INTERVAL_MS
        ) {
          return { status: 'PENDING', result: 'throttled' };
        }
        tx.update(orderRef, { [ORDER_PAYMENT_CHECK_FIELD]: now });
        return { status: 'PENDING' };
      },
    );
    if (claim.result) return { status: claim.status, result: claim.result };

    const latestStatus = async () => String((await orderRef.get()).data()?.['status'] ?? 'PENDING');
    let paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>;
    try {
      paymentData = await this.readProviderPayment(orderId);
    } catch (error) {
      // 결제창이 아직 진행 중이면 PortOne에 결제가 없을 수 있다. 일시 오류·시간 초과도 주문을 바꾸지 않는다.
      // 운영 확인 기록(PAYMENT_LOOKUP_FAILED)은 15분 scheduler의 최종 조회만 남긴다.
      if (
        error instanceof PortoneError &&
        error.status === 404 &&
        error.type === 'PAYMENT_NOT_FOUND'
      ) {
        return { status: 'PENDING', result: 'not_paid' };
      }
      this.logPaymentCheckError(orderId, error);
      if (error instanceof ProviderCancellationNotSettledError) {
        return { status: await latestStatus(), result: 'not_paid' };
      }
      return { status: 'PENDING', result: 'lookup_failed' };
    }
    if (paymentData.status === 'CANCELLED') {
      return { status: await latestStatus(), result: 'not_paid' };
    }
    if (paymentData.status !== 'PAID') return { status: 'PENDING', result: 'not_paid' };

    try {
      await this.finalization.finalizePaidOrder(orderId, paymentData);
    } catch (error) {
      // 다른 시도가 환불을 처리 중이다. 손님에게 오류로 알리지 않고 현재 주문 상태를 돌려준다.
      if (!(error instanceof RefundInFlightException)) throw error;
    }
    return { status: await latestStatus(), result: 'finalized' };
  }

  /**
   * 주문 결제의 PG사 영수증 주소(주문자만). 결제 기록이 없으면 404, 다른 사람이면 403이다.
   * PortOne이 주소를 주지 않으면 404 `RECEIPT_NOT_AVAILABLE`, 조회가 실패하면 503
   * `RECEIPT_LOOKUP_FAILED`이고 결제 기록은 바꾸지 않는다.
   */
  async getOrderReceipt(orderId: string, requesterId: string): Promise<{ receiptUrl: string }> {
    if (!DOCUMENT_ID_PATTERN.test(orderId)) throw new NotFoundException('결제 내역을 찾을 수 없습니다.');
    const paymentRef = this.firestore.doc(`payments/${orderId}`);
    const snap = await paymentRef.get();
    if (!snap.exists) throw new NotFoundException('결제 내역을 찾을 수 없습니다.');
    const payment = snap.data() as Record<string, any>;
    if (!requesterId || payment['userId'] !== requesterId) throw new ForbiddenException();

    const stored = readReceiptUrl(payment['receiptUrl']);
    if (stored) return { receiptUrl: stored };

    let receiptUrl: string | null;
    try {
      const paymentData = await this.portone.getPayment(
        String(payment['portonePaymentId'] ?? orderId),
      );
      receiptUrl = readReceiptUrl(paymentData.receiptUrl);
    } catch (error) {
      this.logReceiptLookupError(orderId, error);
      throw new ServiceUnavailableException({
        statusCode: 503,
        message: '영수증을 불러오지 못했습니다.',
        error: 'Service Unavailable',
        code: RECEIPT_LOOKUP_FAILED_CODE,
      });
    }
    if (!receiptUrl) {
      throw new NotFoundException({
        statusCode: 404,
        message: '영수증을 찾을 수 없습니다.',
        error: 'Not Found',
        code: RECEIPT_NOT_AVAILABLE_CODE,
      });
    }
    await paymentRef.update({ receiptUrl });
    return { receiptUrl };
  }

  async getPayment(paymentId: string, requesterId: string) {
    const snap = await this.firestore.doc(`payments/${paymentId}`).get();
    if (!snap.exists) throw new BadRequestException('결제 내역을 찾을 수 없습니다.');
    const payment = snap.data()!;
    if (payment['userId'] === requesterId) return paymentResponse(payment);

    const userData = (await this.firestore.doc(`users/${requesterId}`).get()).data();
    if (userData?.['role'] === 'admin') return paymentResponse(payment);
    if (userData?.['role'] === 'seller' && userData?.['storeId'] === payment['storeId']) {
      return paymentResponse(payment);
    }
    throw new ForbiddenException();
  }

  async getPaymentByOrder(storeId: string, orderId: string, requesterId: string) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists || orderSnap.data()!['storeId'] !== storeId) {
      throw new BadRequestException('주문을 찾을 수 없습니다.');
    }
    const userData = (await this.firestore.doc(`users/${requesterId}`).get()).data();
    if (userData?.['role'] !== 'admin' && userData?.['storeId'] !== storeId) {
      throw new ForbiddenException();
    }
    const snap = await this.firestore
      .collection('payments')
      .where('orderId', '==', orderId)
      .limit(1)
      .get();
    if (snap.empty) throw new BadRequestException('결제 내역을 찾을 수 없습니다.');
    return paymentResponse(snap.docs[0].data());
  }

  async refundOrder(storeId: string, orderId: string, requesterId: string, reason?: string) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists || orderSnap.data()!['storeId'] !== storeId) {
      throw new BadRequestException('주문을 찾을 수 없습니다.');
    }
    const order = orderSnap.data()!;
    if (!REFUNDABLE_STATUSES.includes(order['status'])) {
      throw new ForbiddenException(`${order['status']} 상태에서는 환불할 수 없습니다.`);
    }
    this.logger.log(
      `payment.refunded orderId=${orderId} storeId=${storeId} requesterId=${requesterId} reason=${reason ?? '판매자 취소'}`,
    );
    await this.refunds.refundByOrderId(orderId, reason ?? '판매자 취소');
    return { ok: true };
  }

  /** 'claim_in_flight'면 다른 시도가 처리 중이라 환불이 끝나지 않았다. 호출자는 취소를 완료하지 않는다. */
  async processRefundByOrderId(
    orderId: string,
    reason: string,
    options?: { verifyProviderFirst?: boolean },
  ): Promise<PaymentRefundRunResult> {
    return this.refunds.refundByOrderId(orderId, reason, options);
  }

  /** 결제 전에 취소된 주문에 뒤늦게 확인된 결제의 멈춘 환불을 사람이 다시 시도한다(취소 마무리·안내 포함). */
  async retryCancelledOrderRefund(orderId: string): Promise<void> {
    await this.finalization.retryCancelledOrderRefund(orderId);
  }

  /** 주문 상세 화면의 재배송비 결제 확인(주문 당사자만). */
  async checkOrderChargePayment(orderId: string, requesterId: string) {
    return this.orderChargePayments.checkOrderChargePayment(orderId, requesterId);
  }

  /** 주문의 재배송비를 환불하고 아직 PAID로 남은 재배송비 수를 돌려준다(0이어야 취소 완료 가능). */
  async refundOrderChargesByOrderId(
    orderId: string,
    reason: string,
  ): Promise<{ unsettledCount: number }> {
    return this.orderChargePayments.refundByOrderId(orderId, reason);
  }

  /** 운영 기록이 가리키는 재배송비 한 건만 다시 환불한다. 환불해야 하는 재배송비가 아니면 `not_refundable`. */
  async retryOrderChargeRefund(chargeId: string, reason: string): Promise<ChargeRefundRunResult> {
    return this.orderChargePayments.retryRefund(chargeId, reason);
  }

  @Cron(CronExpression.EVERY_MINUTE)
  @AlertOnJobFailure('결제 대기 주문 정리')
  async cleanupPendingOrders() {
    if (this.cleanupInFlight) {
      this.logger.warn(
        '[PaymentsScheduler] 이전 PENDING 정리가 아직 진행 중이라 이번 실행을 건너뜁니다.',
      );
      return;
    }
    this.cleanupInFlight = true;
    try {
      await this.runCleanupPendingOrders();
    } finally {
      this.cleanupInFlight = false;
    }
  }

  private async runCleanupPendingOrders() {
    const cutoff = new Date(Date.now() - 15 * 60 * 1000);
    const snap = await this.firestore
      .collection('orders')
      .where('status', '==', 'PENDING')
      .where('createdAt', '<', this.firestore.Timestamp.fromDate(cutoff))
      .get();
    if (snap.empty) return;

    await runWithConcurrency(snap.docs, CLEANUP_CONCURRENCY, async (doc) => {
      // 취소 뒤 결제 환불이 자동 재시도 상한만큼 실패한 주문은 매분 다시 부르지 않는다.
      // 환불 서비스가 남긴 AUTO_REFUND_FAILED 운영 기록과 취소 소유자·관리자 재시도가 맡는다.
      if (hasExhaustedAutoRefundRetries(doc.data() as Record<string, any>)) return;
      // 확정 환불이 끝나지 않은 주문은 10분 작업(runResumeFinalizationRefunds)이 이어받아 닫는다.
      if (isFinalizationRefundUnfinished(doc.data())) {
        // status가 없는 표시는 10분 작업의 조회 조건에 걸리지 않으므로 여기서 사람에게 넘긴다.
        if (
          !isFinalizationRefundQueryable(doc.data()) &&
          isFinalizationRefundResumeDue(doc.data(), Date.now())
        ) {
          await this.resumeFinalizationRefund(doc.id);
        }
        return;
      }
      let paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>;
      try {
        paymentData = await this.readProviderPayment(doc.id);
      } catch (error) {
        if (
          error instanceof PortoneError &&
          error.status === 404 &&
          error.type === 'PAYMENT_NOT_FOUND'
        ) {
          await this.closeUnpaidOrder(doc.id, 'timeout');
          return;
        }
        // 조회는 됐다. 주문이 아직 PENDING이면 다음 실행이 다시 본다.
        if (error instanceof ProviderCancellationNotSettledError) {
          this.logCleanupFinalizeError(doc.id, error);
          return;
        }
        await this.finalization.recordPaymentLookupFailure(doc.id, error);
        this.logCleanupError(doc.id, error);
        return;
      }
      if (paymentData.status === 'PAID') {
        try {
          await this.finalization.finalizePaidOrder(doc.id, paymentData);
        } catch (error) {
          // 결제 조회는 성공했다. 확정·환불 실패를 조회 실패(PAYMENT_LOOKUP_FAILED)로 남기지 않는다.
          // 환불 실패는 환불 서비스가 AUTO_REFUND_FAILED로 이미 남긴다.
          this.logCleanupFinalizeError(doc.id, error);
        }
        return;
      }
      // 결제사에서 취소된 결제는 조회할 때 이미 닫았다.
      if (paymentData.status === 'CANCELLED') return;
      // 일부만 환불된 결제에는 돈이 남아 있다. 결제가 없던 주문처럼 닫지 않고 사람에게 알린다.
      if (paymentData.status === 'PARTIAL_CANCELLED') {
        await this.reportPartlyCancelledPayment(doc.id);
        return;
      }
      if (!isEndedProviderPayment(paymentData) && !isUnpaidProviderPayment(paymentData)) {
        const error = new PortoneError(200, 'UNKNOWN_PAYMENT_STATUS', '알 수 없는 결제 상태');
        await this.finalization.recordPaymentLookupFailure(doc.id, error);
        this.logCleanupError(doc.id, error);
        return;
      }
      try {
        // 멈춘 주문은 cancelPendingOrder가 거른다.
        // 결제를 시도했다가 실패한 주문(실패 웹훅이 오지 않은 경우)은 결제하지 않고 시간이 지난 주문과 구분한다.
        await this.closeUnpaidOrder(
          doc.id,
          isEndedProviderPayment(paymentData) ? 'payment_failed' : 'timeout',
        );
      } catch (error) {
        // 조회는 됐다. 주문이 PENDING으로 남아 다음 실행이 다시 취소한다.
        this.logCleanupFinalizeError(doc.id, error);
      }
    });
    this.logger.log(`[PaymentsScheduler] PENDING 타임아웃 확인 ${snap.size}건`);
  }

  /**
   * 확정하기 전에 결제사에서 일부만 환불된 결제를 주문당 한 번 알린다. 주문은 바꾸지 않는다. 결제를 기다리던 주문은
   * 결제사에서 나머지까지 환불하면 다음 정리가 결제 실패로 닫는다.
   */
  private async reportPartlyCancelledPayment(orderId: string) {
    const idempotencyKey = `provider-reversal:${orderId}:before-confirm`;
    if (await this.operationIssueExists(idempotencyKey)) return;
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    const order = (orderSnap.exists ? orderSnap.data() : {}) as Record<string, any>;
    await this.issueWriter.createOrMergeIssue(
      {
        storeId: String(order['storeId'] ?? ''),
        orderId,
        paymentId: orderId,
        type: PROVIDER_REVERSAL_ISSUE_TYPE,
        idempotencyKey,
        severity: 'critical',
        title: '확정 전 결제가 일부만 환불됨',
        message:
          '주문이 확정되기 전에 결제사 쪽에서 결제가 일부만 환불됐습니다. 남은 금액이 있으니 PortOne 콘솔에서 나머지도 환불하세요. 결제를 기다리던 주문은 그 뒤 저절로 닫힙니다.',
        latestSnapshot: {
          orderStatus: order['status'] ?? null,
          paymentStatus: null,
          providerStatus: 'PARTIAL_CANCELLED',
          failureStage: 'provider_reversal',
        },
      },
      undefined,
      { keepClosed: true },
    );
  }

  /** 주문이 몰려 닫지 못했으면 주문은 그대로다. 결제 조회 실패나 작업 실패로 알리지 않고 다음 실행이 다시 닫는다. */
  private async closeUnpaidOrder(orderId: string, reason: SystemCloseReason) {
    try {
      await this.finalization.cancelPendingOrder(orderId, reason);
    } catch (error) {
      if (!isRetryableUnavailable(error)) throw error;
      this.logger.warn(`[PaymentsScheduler] 주문 닫기 미룸 orderId=${orderId}`);
    }
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  @AlertOnJobFailure('멈춘 환불·늦은 결제 확인')
  async reconcileCancelledOrderPayments() {
    if (this.latePaymentCheckInFlight) {
      this.logger.warn(
        '[LatePaymentScheduler] 이전 늦은 결제 확인이 아직 진행 중이라 이번 실행을 건너뜁니다.',
      );
      return;
    }
    this.latePaymentCheckInFlight = true;
    try {
      // 어느 단계가 실패해도 나머지 단계는 실행하고, 실패는 작업 결과로 드러낸다.
      const stages: Array<[name: string, run: () => Promise<void>]> = [
        ['확정 환불 이어받기', () => this.runResumeFinalizationRefunds()],
        ['취소 환불 이어받기', () => this.runResumeCancelledOrderRefunds()],
        ['재배송비 환불 이어받기', () => this.runResumeOrderChargeRefunds()],
        ['멈춘 취소 알림', () => this.runReportStalledCancellations()],
        ['끝난 취소 기록 닫기', () => this.runCloseFinishedStalledCancellations()],
        ['끝난 환불 기록 닫기', () => this.runCloseFinishedRefundIssues()],
        ['끝난 결제 조회 기록 닫기', () => this.runCloseFinishedLookupIssues()],
        ['늦은 결제 확인', () => this.runReconcileCancelledOrderPayments()],
      ];
      let firstError: { error: unknown } | null = null;
      for (const [name, run] of stages) {
        try {
          await run();
        } catch (error) {
          // 던지는 것은 첫 오류뿐이라 단계마다 로그를 남긴다. 메시지 원문은 적지 않는다.
          const kind = error instanceof Error ? error.name : 'unknown';
          const code = (error as { code?: unknown } | null)?.code;
          this.logger.error(
            `[LatePaymentScheduler] 단계 실패 stage=${name} error=${kind}${typeof code === 'number' ? ` code=${code}` : ''}`,
          );
          firstError ??= { error };
        }
      }
      if (firstError) throw firstError.error;
    } finally {
      this.latePaymentCheckInFlight = false;
    }
  }

  /**
   * 환불 소유 표시를 남기고 멈췄거나 결과가 불명확한 확정 환불을 주문 상태와 상관없이 이어받는다.
   * 단일 필드 조건이라 복합 인덱스가 필요 없고, 끝난 환불(REFUNDED)은 조회되지 않는다. 이 버전이 모르는
   * status도 찾아 사람에게 넘긴다.
   */
  private async runResumeFinalizationRefunds() {
    const snap = await this.firestore
      .collection('orders')
      .where('finalizationRefund.status', '!=', 'REFUNDED')
      .get();
    if (snap.empty) return;
    const nowMs = Date.now();
    const due = snap.docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ data }) => isFinalizationRefundResumeDue(data, nowMs))
      .sort((a, b) => finalizationRefundExpiresAt(a.data) - finalizationRefundExpiresAt(b.data))
      .slice(0, REFUND_RESUME_BATCH_LIMIT);

    await runWithConcurrency(due, LATE_PAYMENT_CONCURRENCY, ({ id }) =>
      this.resumeFinalizationRefund(id),
    );
  }

  private async resumeFinalizationRefund(orderId: string): Promise<void> {
    try {
      const outcome = await this.finalization.resumeFinalizationRefund(orderId, {
        autoRetryLimit: AUTO_REFUND_RETRY_LIMIT,
      });
      this.logger.warn(
        `[LatePaymentScheduler] 멈춘 확정 환불 확인 orderId=${orderId} reason=${outcome.reason}`,
      );
    } catch (error) {
      this.logLatePaymentError('확정 환불 보류', orderId, error);
    }
  }

  /**
   * 취소가 끝난 주문에서 멈췄거나 결과가 불명확한 본 결제 환불(payments.refundClaim)을 이어받는다.
   * 환불이 끝나면 refundClaim이 null이 되어 조회되지 않는다. 단일 필드 조건이라 복합 인덱스가 필요 없다.
   */
  private async runResumeCancelledOrderRefunds() {
    const snap = await this.firestore
      .collection('payments')
      .where('refundClaim.expiresAt', '<=', Date.now())
      .get();
    if (snap.empty) return;
    const due = snap.docs
      .map((doc: any) => doc.data() as Record<string, any>)
      .filter((payment) => !payment['refundClaim']?.['autoRetryExhaustedAt'])
      .sort((a, b) => a['refundClaim']['expiresAt'] - b['refundClaim']['expiresAt']);

    // 동시에 도는 건이 상한을 넘지 않게 처리 전에 자리를 잡는다. 취소 소유자가 끝낼 결제는 자리를 돌려줘
    // 뒤의 대상을 밀어내지 않는다.
    let attempted = 0;
    await runWithConcurrency(due, LATE_PAYMENT_CONCURRENCY, async (payment) => {
      if (attempted >= REFUND_RESUME_BATCH_LIMIT) return;
      attempted += 1;
      const orderId = String(payment['orderId']);
      try {
        const outcome = await this.finalization.resumeCancelledOrderRefund(orderId, {
          autoRetryLimit: AUTO_REFUND_RETRY_LIMIT,
        });
        if (!outcome.attempted) {
          attempted -= 1;
          return;
        }
        this.logger.warn(
          `[LatePaymentScheduler] 멈춘 취소 주문 환불 확인 orderId=${orderId} reason=${outcome.reason}`,
        );
      } catch (error) {
        this.logLatePaymentError('취소 주문 환불 보류', orderId, error);
      }
    });
  }

  /**
   * 취소가 끝난 주문이나 필요 없어진 결제의 재배송비 환불(orderCharges.refundClaim)이 멈췄으면 이어받는다.
   * 정상 재배송비에는 refundClaim이 없어 조회되지 않고, 환불이 끝나거나 사람에게 넘기면 기한이 비어 빠진다.
   * 단일 필드 조건이라 복합 인덱스가 필요 없다. 대상인지는 환불 소유권 트랜잭션이 최신 주문으로 정한다.
   */
  private async runResumeOrderChargeRefunds() {
    const snap = await this.firestore
      .collection('orderCharges')
      .where('refundClaim.expiresAt', '<=', Date.now())
      .get();
    if (snap.empty) return;
    const due = snap.docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ data }) => data['status'] === 'PAID')
      .sort((a, b) => a.data['refundClaim']['expiresAt'] - b.data['refundClaim']['expiresAt']);

    // 취소 환불 이어받기와 같이 처리 전에 자리를 잡고, 대상이 아닌 재배송비는 자리를 돌려준다.
    let attempted = 0;
    await runWithConcurrency(due, LATE_PAYMENT_CONCURRENCY, async ({ id }) => {
      if (attempted >= REFUND_RESUME_BATCH_LIMIT) return;
      attempted += 1;
      try {
        const outcome = await this.orderChargePayments.resumeStoppedRefund(id, {
          autoRetryLimit: AUTO_REFUND_RETRY_LIMIT,
        });
        if (outcome === 'not_automatic_target') {
          attempted -= 1;
          return;
        }
        this.logger.warn(
          `[LatePaymentScheduler] 멈춘 재배송비 환불 확인 chargeId=${id} result=${outcome}`,
        );
      } catch (error) {
        this.logLatePaymentError('재배송비 환불 보류', id, error);
      }
    });
  }

  /**
   * 끝나지 않고 멈춘 취소(환불 중·환불 실패·마무리 전·마무리 실패)를 찾아 운영 기록(ORDER_CANCELLATION_STALLED)을
   * 남긴다. 판정은 어드민 "처리할 일"과 같다(isStoppedCancellation).
   * 주문·결제·정산 문서는 바꾸지 않고 PortOne에 요청하지 않는다. 같은 시도(토큰 또는 updatedAt)에는 기록이
   * 하나이고, 이미 기록이 있으면 다시 쓰지 않는다. 그 기록이 50건 자리를 차지해 새 기록이 밀리지 않게
   * 기존 기록을 거른 뒤 오래 멈춘 것부터 최대 50건만 처리한다.
   */
  private async runReportStalledCancellations() {
    const nowMs = Date.now();
    const snap = await this.firestore
      .collection('orders')
      .where('cancellation.status', 'in', [...CANCELLATION_IN_PROGRESS_STATUSES])
      .get();
    if (snap.empty) return;

    const due = snap.docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ data }) => isStoppedCancellation(data, nowMs))
      .sort(
        (a, b) =>
          stoppedCancellationSinceMs(a.data) - stoppedCancellationSinceMs(b.data) ||
          a.id.localeCompare(b.id),
      );
    if (due.length === 0) return;

    const fresh: Array<{ id: string; data: Record<string, any>; key: string }> = [];
    for (const candidate of due) {
      if (fresh.length >= REFUND_RESUME_BATCH_LIMIT) break;
      const key = stalledCancellationIssueKey(candidate.id, candidate.data);
      try {
        if (await this.operationIssueExists(key)) continue;
      } catch (error) {
        // 한 건의 조회 실패가 나머지를 막지 않는다. 이 건은 다음 실행에서 다시 본다.
        this.logLatePaymentError('멈춘 취소 기록 조회', candidate.id, error);
        continue;
      }
      fresh.push({ ...candidate, key });
    }
    if (fresh.length === 0) return;

    await runWithConcurrency(fresh, LATE_PAYMENT_CONCURRENCY, async (candidate) => {
      try {
        await this.reportStalledCancellation(candidate.id, candidate.data, candidate.key, nowMs);
      } catch (error) {
        this.logLatePaymentError('멈춘 취소 확인', candidate.id, error);
      }
    });
    this.logger.warn(
      `[LatePaymentScheduler] 멈춘 취소 확인 ${fresh.length}건(대상 ${snap.size}건)`,
    );
  }

  /**
   * 열린 멈춘 취소 기록 가운데 그 주문의 취소가 끝난 것을 닫는다. 알리지 않고 닫은 까닭만 남긴다. 다른 종류의
   * 기록과 사람이 닫은 기록은 건드리지 않는다. 동등 조건만 써서 복합 인덱스가 필요 없다.
   */
  private async runCloseFinishedStalledCancellations() {
    const snap = await this.firestore
      .collection('operationIssues')
      .where('type', '==', ORDER_CANCELLATION_STALLED_TYPE)
      .where('status', '==', 'OPEN')
      .get();
    if (snap.empty) return;
    let closed = 0;
    await runWithConcurrency(snap.docs, LATE_PAYMENT_CONCURRENCY, async (doc: any) => {
      const orderId = textField(doc.data()['orderId']);
      try {
        if (orderId && (await this.closeFinishedStalledCancellation(String(doc.id), orderId))) {
          closed += 1;
        }
      } catch (error) {
        this.logLatePaymentError('끝난 취소 기록 닫기', orderId, error);
      }
    });
    if (closed > 0) {
      this.logger.log(`[LatePaymentScheduler] 끝난 취소의 멈춤 기록 ${closed}건을 닫음`);
    }
  }

  /**
   * 열린 환불 실패 기록 가운데 환불이 끝난 것을 닫는다. 환불을 끝낸 요청이 바로 닫지만, 예전 방식 취소나 정산 정리가
   * 늦게 끝난 주문, 환불을 끝낸 뒤 늦게 적힌 기록은 여기서 닫는다. 판정은 finished-refund-issue.ts가 한다.
   */
  private async runCloseFinishedRefundIssues() {
    const snap = await this.firestore
      .collection('operationIssues')
      .where('type', '==', AUTO_REFUND_FAILED_TYPE)
      .where('status', '==', 'OPEN')
      .get();
    if (snap.empty) return;
    let closed = 0;
    await runWithConcurrency(snap.docs, LATE_PAYMENT_CONCURRENCY, async (doc: any) => {
      try {
        if (await closeFinishedRefundIssue(this.firestore, String(doc.id))) closed += 1;
      } catch (error) {
        this.logLatePaymentError('끝난 환불 기록 닫기', textField(doc.data()['orderId']), error);
      }
    });
    if (closed > 0) this.logger.log(`[LatePaymentScheduler] 끝난 환불의 기록 ${closed}건을 닫음`);
  }

  /** 결제사가 멈춘 동안 열린 조회 실패 기록을 그 뒤 결제사 확인이 끝났으면 닫는다. */
  private async runCloseFinishedLookupIssues() {
    const snap = await this.firestore
      .collection('operationIssues')
      .where('type', '==', PAYMENT_LOOKUP_FAILED_TYPE)
      .where('status', '==', 'OPEN')
      .get();
    if (snap.empty) return;
    let closed = 0;
    await runWithConcurrency(snap.docs, LATE_PAYMENT_CONCURRENCY, async (doc: any) => {
      try {
        if (await closeFinishedLookupIssue(this.firestore, String(doc.id))) closed += 1;
      } catch (error) {
        this.logLatePaymentError('끝난 조회 기록 닫기', textField(doc.data()['orderId']), error);
      }
    });
    if (closed > 0) this.logger.log(`[LatePaymentScheduler] 끝난 조회의 기록 ${closed}건을 닫음`);
  }

  private async closeFinishedStalledCancellation(issueId: string, orderId: string) {
    return this.firestore.runTransaction(async (tx): Promise<boolean> => {
      const issueRef = this.firestore.doc(`operationIssues/${issueId}`);
      const issueSnap = await tx.get(issueRef);
      const issue = issueSnap.exists ? (issueSnap.data() as Record<string, any>) : null;
      if (issue?.['status'] !== 'OPEN') return false;
      const orderSnap = await tx.get(this.firestore.doc(`orders/${orderId}`));
      const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
      if (order?.['status'] !== 'CANCELLED' || isOrderCancellationInProgress(order)) return false;
      const settlementSnap = await tx.get(this.firestore.doc(`settlements/${orderId}`));
      if (!isSettlementCancellationFinished(settlementSnap.exists ? settlementSnap.data() : null)) {
        return false;
      }
      tx.update(
        issueRef,
        autoResolvePatch(
          issue,
          this.firestore.Timestamp.now(),
          '주문 취소가 끝난 것을 확인해 자동으로 닫음',
        ),
      );
      return true;
    });
  }

  private async operationIssueExists(idempotencyKey: string): Promise<boolean> {
    const issueId = operationIssueId(idempotencyKey);
    const snap = await this.firestore.doc(`operationIssues/${issueId}`).get();
    return snap.exists;
  }

  private async reportStalledCancellation(
    orderId: string,
    order: Record<string, any>,
    idempotencyKey: string,
    nowMs: number,
  ): Promise<void> {
    const paymentSnap = await this.firestore.doc(`payments/${orderId}`).get();
    const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
    const paymentStatus = typeof payment?.['status'] === 'string' ? payment['status'] : null;
    const attemptId = stalledCancellationAttemptId(order);
    const refunding = order['cancellation']?.['status'] === 'REFUNDING';

    // 호출자 트랜잭션을 넘기지 않는다. 넘기면 작성기가 알림을 보내지 않는다.
    // title·message는 알림 본문으로 그대로 나가므로 고정 문장만 쓴다. 경로별 방법은 payments.md §8 표에 있다.
    await this.issueWriter.createOrMergeIssue(
      {
        storeId: String(order['storeId'] ?? ''),
        orderId,
        paymentId: orderId,
        type: ORDER_CANCELLATION_STALLED_TYPE,
        idempotencyKey,
        severity: 'critical',
        title: refunding ? '주문 취소가 환불 중에 멈춤' : '주문 취소가 끝나지 않음',
        message:
          '결제된 주문의 취소·환불이 중간에 멈췄습니다. 먼저 PortOne에서 본 결제와 재배송비가 각각 환불됐는지 확인하세요. 배송 완료 주문은 관리자 주문 목록에서 배송 후 환불을 누르세요. 재배송비도 함께 환불합니다. 그 밖의 주문은 관리자 주문 목록에서 환불을 누르세요. 본 결제가 이미 환불됐어도 남은 재배송비를 환불하고 취소를 끝냅니다. 실패하면 두 번까지 더 누르세요. 버튼이 없거나 그래도 끝나지 않으면 기술 담당자에게 알리세요.',
        latestSnapshot: stalledCancellationSnapshot(order, paymentStatus),
      },
      undefined,
      {
        // 기록과 같은 트랜잭션에서 본다. 이미 있는 기록은 열려 있든 닫혔든 다시 쓰지 않고,
        // 주문이 아직 같은 시도로 멈춰 있을 때만 남긴다. 새 시도는 키가 달라 새 기록이 된다.
        precondition: async (tx) => {
          const issueId = operationIssueId(idempotencyKey);
          const issueSnap = await tx.get(this.firestore.doc(`operationIssues/${issueId}`));
          if (issueSnap.exists) return false;
          const orderSnap = await tx.get(this.firestore.doc(`orders/${orderId}`));
          const fresh = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
          return (
            fresh !== null &&
            isStoppedCancellation(fresh, nowMs) &&
            stalledCancellationAttemptId(fresh) === attemptId
          );
        },
      },
    );
  }

  private async runReconcileCancelledOrderPayments() {
    const nowMs = Date.now();
    const since = new Date(nowMs - LATE_PAYMENT_LOOKBACK_MS);
    const orders = this.firestore.collection('orders');
    const sinceTimestamp = this.firestore.Timestamp.fromDate(since);
    // 멈춘 결제는 취소 사유·기간과 상관없이 다시 확인한다. 웹훅에는 200으로 답해 재전송이 없다.
    const [expired, cancelledBeforePayment, unsettled, held] = await Promise.all([
      orders
        .where('status', '==', 'CANCELLED')
        .where('cancelReason', 'in', [...SYSTEM_CLOSE_REASONS])
        .where('updatedAt', '>=', sinceTimestamp)
        .get(),
      orders.where(CANCELLED_BEFORE_PAYMENT_FIELD, '>=', sinceTimestamp).get(),
      orders
        .where(LATE_PAYMENT_UNSETTLED_FIELD, '>', this.firestore.Timestamp.fromDate(new Date(0)))
        .get(),
      orders.where(PAYMENT_HOLD_STATUS_FIELD, '==', PAYMENT_HELD_STATUS).get(),
    ]);
    const docs = [
      ...new Map(
        [...expired.docs, ...cancelledBeforePayment.docs, ...unsettled.docs, ...held.docs].map(
          (doc) => [doc.id, doc],
        ),
      ).values(),
    ];
    if (docs.length === 0) return;

    // 조회한 적 없는 주문부터, 그다음 오래전에 조회한 주문 순으로 상한만큼만 본다.
    const candidates = docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ data }) => isLatePaymentCheckDue(data, nowMs) || hasStaleUnsettledMark(data))
      .sort((a, b) => latePaymentCheckedAtMs(a.data) - latePaymentCheckedAtMs(b.data));
    const due = [
      ...candidates.filter(({ data }) => !isPaymentHeld(data)).slice(0, LATE_PAYMENT_BATCH_LIMIT),
      ...candidates.filter(({ data }) => isPaymentHeld(data)).slice(0, HELD_PAYMENT_BATCH_LIMIT),
    ];
    if (due.length === 0) return;

    const counts: Record<string, number> = {};
    await runWithConcurrency(due, LATE_PAYMENT_CONCURRENCY, async ({ id }) => {
      const result = await this.reconcileCancelledOrderPayment(id);
      counts[result] = (counts[result] ?? 0) + 1;
    });
    this.logger.log(
      `[LatePaymentScheduler] 취소 주문 늦은 결제 확인 ${due.length}건(대상 ${docs.length}건) ${Object.entries(
        counts,
      )
        .map(([key, value]) => `${key}=${value}`)
        .join(' ')}`,
    );
    // 나머지 주문을 모두 처리한 뒤 이 실행을 실패로 끝내 작업 실패 알림이 나가게 한다.
    if (counts['finalize_failed_unmarked']) {
      throw new Error('확인한 결제를 다시 볼 표시를 남기지 못했습니다.');
    }
  }

  /** 최근 취소 주문 한 건의 늦은 결제를 PortOne 조회로 수렴시킨다. 오류를 밖으로 던지지 않는다. */
  async reconcileCancelledOrderPayment(orderId: string): Promise<CancelledOrderPaymentCheckResult> {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    // 대상 확인과 조회 시각 기록을 한 트랜잭션에서 해 겹친 실행·여러 서버가 같은 주문을 간격 안에
    // 다시 조회하지 않게 한다. status·cancelReason·updatedAt은 건드리지 않는다(updatedAt은 조회 범위 기준).
    const claim = await this.firestore.runTransaction(
      async (tx): Promise<{ unsettled: boolean } | null> => {
        const snap = await tx.get(orderRef);
        if (!snap.exists) return null;
        const order = snap.data() as Record<string, any>;
        if (hasStaleUnsettledMark(order)) {
          tx.update(orderRef, { [LATE_PAYMENT_UNSETTLED_FIELD]: null });
          return null;
        }
        const nowMs = Date.now();
        if (!isLatePaymentCheckDue(order, nowMs)) return null;
        tx.update(orderRef, { [LATE_PAYMENT_CHECK_FIELD]: nowMs });
        return { unsettled: Boolean(order[LATE_PAYMENT_UNSETTLED_FIELD]) };
      },
    );
    if (!claim) return 'skipped';

    const result = await this.settleCancelledOrderPayment(orderId, claim.unsettled);
    if (result === 'finalize_failed' || (claim.unsettled && result !== 'finalized')) {
      try {
        await this.reportUnsettledLatePayment(orderId);
      } catch (error) {
        this.logLatePaymentError('끝내지 못한 결제 기록', orderId, error);
      }
    }
    return result;
  }

  /** @param unsettled 앞선 확인에서 결제된 것을 봤지만 끝내지 못한 주문인지. */
  private async settleCancelledOrderPayment(
    orderId: string,
    unsettled: boolean,
  ): Promise<Exclude<CancelledOrderPaymentCheckResult, 'skipped'>> {
    let paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>;
    try {
      paymentData = await this.readProviderPayment(orderId);
    } catch (error) {
      if (
        error instanceof PortoneError &&
        error.status === 404 &&
        PAYMENT_ABSENT_404_TYPES.has(error.type)
      ) {
        return 'not_paid';
      }
      if (error instanceof ProviderCancellationNotSettledError) {
        this.logLatePaymentError('결제사 취소 처리 보류', orderId, error);
        return 'finalize_failed';
      }
      this.logLatePaymentError('결제 조회 보류', orderId, error);
      return 'lookup_failed';
    }
    if (paymentData.status !== 'PAID') {
      if (paymentData.status === 'PARTIAL_CANCELLED') {
        try {
          await this.reportPartlyCancelledPayment(orderId);
        } catch (error) {
          this.logLatePaymentError('일부만 환불된 결제 기록', orderId, error);
        }
      }
      // 그사이 결제가 취소돼 돈이 돌아갔다. 더 할 일이 없다.
      if (unsettled && paymentData.status === 'CANCELLED') {
        await this.clearUnsettledLatePayment(orderId, { settled: true });
      }
      return 'not_paid';
    }

    let unmarked = false;
    try {
      const outcome = await this.finalizeClosedOrder(
        orderId,
        () =>
          this.finalization.finalizePaidOrder(orderId, paymentData, {
            autoRetryLimit: AUTO_REFUND_RETRY_LIMIT,
          }),
        () => {
          // 앞선 확인이 남긴 표시가 있으면 그 표시로 다시 본다.
          unmarked = !unsettled;
        },
      );
      this.logger.warn(
        `[LatePaymentScheduler] 취소 뒤 결제 확인 orderId=${orderId} reason=${textField(
          (outcome as { reason?: unknown })?.reason ??
            (outcome as { status?: unknown })?.status,
          '-',
        )}`,
      );
      return 'finalized';
    } catch (error) {
      this.logLatePaymentError('확정 보류', orderId, error);
      return unmarked ? 'finalize_failed_unmarked' : 'finalize_failed';
    }
  }

  /**
   * 닫힌 주문에 확인된 결제를 확정하거나 환불한다. 시작하기 전에 표시를 남겨, 실패하거나 도중에 멈추면 10분 작업이
   * 조회 기한과 상관없이 이어받게 한다. 결과가 나왔거나 환불 경로가 맡았으면 표시를 지운다.
   * @param onUnmarked 확정이 실패했는데 표시를 두 번 다 남기지 못했을 때 부른다. 확정의 오류는 그대로 던진다.
   */
  private async finalizeClosedOrder<T>(
    orderId: string,
    finalize: () => Promise<T>,
    onUnmarked?: () => void,
  ): Promise<T> {
    // 표시를 남기지 못해도 확정은 해 본다.
    const marked = await this.markUnsettledLatePayment(orderId);
    let settled = false;
    try {
      const outcome = await finalize();
      settled = true;
      return outcome;
    } catch (error) {
      if (!marked && !(await this.markUnsettledLatePayment(orderId))) onUnmarked?.();
      throw error;
    } finally {
      await this.clearUnsettledLatePayment(orderId, { settled });
    }
  }

  /** 다른 경로가 맡았거나 끝난 주문에는 남기지 않는다. @returns 저장하지 못했으면 false. */
  private async markUnsettledLatePayment(orderId: string): Promise<boolean> {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    try {
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(orderRef);
        const order = snap.exists ? (snap.data() as Record<string, any>) : null;
        if (!order || order[LATE_PAYMENT_UNSETTLED_FIELD] || !isUnownedClosedOrder(order)) return;
        tx.update(orderRef, { [LATE_PAYMENT_UNSETTLED_FIELD]: this.firestore.Timestamp.now() });
      });
      return true;
    } catch (error) {
      this.logLatePaymentError('끝내지 못한 결제 표시', orderId, error);
      return false;
    }
  }

  /** 끝난 주문의 표시를 지운다. 지우지 못해도 결과를 바꾸지 않는다. 10분 작업이 다시 지운다. */
  private async clearUnsettledLatePayment(orderId: string, { settled }: { settled: boolean }) {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    try {
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(orderRef);
        const order = snap.exists ? (snap.data() as Record<string, any>) : null;
        if (!order?.[LATE_PAYMENT_UNSETTLED_FIELD]) return;
        if (!settled && isUnownedClosedOrder(order)) return;
        tx.update(orderRef, { [LATE_PAYMENT_UNSETTLED_FIELD]: null });
      });
    } catch (error) {
      this.logLatePaymentError('끝낸 결제 표시 지우기', orderId, error);
    }
  }

  /** 닫힌 지 72시간이 넘도록 끝내지 못한 결제를 사람에게 한 번만 알린다. 다시 시도는 계속한다. */
  private async reportUnsettledLatePayment(orderId: string) {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    const isOverdue = (order: Record<string, any> | null | undefined) =>
      Boolean(order?.[LATE_PAYMENT_UNSETTLED_FIELD]) &&
      isUnownedClosedOrder(order!) &&
      !isWithinLatePaymentLookback(order!, Date.now());
    const order = (await orderRef.get()).data() as Record<string, any> | undefined;
    if (!order || !isOverdue(order)) return;
    const idempotencyKey = `late-payment-unsettled:${orderId}`;
    if (await this.operationIssueExists(idempotencyKey)) return;
    await this.issueWriter.createOrMergeIssue(
      {
        storeId: textField(order['storeId']),
        orderId,
        paymentId: orderId,
        type: 'PAYMENT_LOOKUP_FAILED',
        idempotencyKey,
        severity: 'critical',
        title: '취소된 주문의 결제를 처리하지 못함',
        message:
          '취소된 지 72시간이 넘은 주문에 결제가 확인됐지만 주문 확정이나 환불을 끝내지 못했습니다. 자동으로 계속 다시 시도합니다. PortOne에서 결제 상태를 확인하고, 아직 결제된 상태면 기술 담당자에게 알리세요.',
        latestSnapshot: {
          orderStatus: textField(order['status']),
          failureStage: 'late_payment_finalization',
          providerStatus: 'PAID',
        },
      },
      undefined,
      {
        precondition: async (tx) => {
          const issueRef = this.firestore.doc(`operationIssues/${operationIssueId(idempotencyKey)}`);
          if ((await tx.get(issueRef)).exists) return false;
          return isOverdue((await tx.get(orderRef)).data() as Record<string, any> | undefined);
        },
      },
    );
  }

  private logLatePaymentError(stage: string, orderId: string, error: unknown) {
    if (error instanceof PortoneError) {
      this.logger.error(
        `[LatePaymentScheduler] ${stage} orderId=${orderId} status=${error.status} type=${error.type}`,
      );
      return;
    }
    const message =
      error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 300) : 'unknown';
    this.logger.error(`[LatePaymentScheduler] ${stage} orderId=${orderId} error=${message}`);
  }

  /**
   * 결제가 확정된(PENDING이 아닌) 주문에 결제사 쪽 부분 취소·취소 대기·분쟁 웹훅이 오면
   * 운영 확인 기록을 남긴다. 주문·결제·정산 문서는 바꾸지 않는다(정산 보류 상태가 아직 없다).
   * 전액 취소는 closeProviderCancelledOrder가 취소 사실과 함께 남긴다.
   * 같은 웹훅이 다시 와도 같은 idempotencyKey로 하나의 기록에 합쳐진다.
   */
  private async reconcileProviderReversal(orderId: string, dto: PortoneWebhookDto) {
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) return { ok: true };
    const order = orderSnap.data() as Record<string, any>;
    const orderStatus = typeof order['status'] === 'string' ? order['status'] : null;
    // PENDING은 기존 결제 실패 정리가 맡는다.
    if (!orderStatus || orderStatus === 'PENDING') return { ok: true };

    const isDispute = PROVIDER_DISPUTE_EVENTS.has(dto.type);
    const paymentSnap = await this.firestore.doc(`payments/${orderId}`).get();
    const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, any>) : null;
    if (!isDispute) {
      // 우리 쪽 취소·환불 흐름이 만든 취소 웹훅은 정상 결과이므로 기록하지 않는다.
      if (orderStatus === 'CANCELLED') return { ok: true, reason: 'order_cancelled' };
      if (isRefundOwnedLocally(order, payment)) {
        return { ok: true, reason: 'refund_owned_locally' };
      }
    }

    const providerStatus = await this.lookupProviderStatus(orderId);
    const settlementSnap = await this.firestore.doc(`settlements/${orderId}`).get();
    const settlement = settlementSnap.exists
      ? (settlementSnap.data() as Record<string, any>)
      : null;

    await this.issueWriter.createOrMergeIssue(
      orderReversalIssue({
        orderId,
        order,
        payment,
        settlement,
        event: dto.type,
        cancellationId: dto.data.cancellationId,
        providerStatus,
        isDispute,
      }),
      undefined,
      // 같은 결제사 이벤트의 재전송은 새 사건이 아니다. 관리자가 확인하고 닫은 기록을 다시 열면
      // 정산 확정·지급이 다시 보류되고 알림이 또 간다. 새 취소·분쟁은 cancellationId·이벤트 유형이
      // 달라 다른 기록이 된다.
      { keepClosed: true },
    );
    this.logger.warn(
      `[PaymentsWebhook] 결제사 되돌림 감지 orderId=${orderId} event=${dto.type} orderStatus=${orderStatus} providerStatus=${providerStatus} settlementStatus=${textField(settlement?.['status'], 'null')}`,
    );
    return { ok: true, reason: 'provider_reversal_recorded' };
  }

  private async lookupProviderStatus(orderId: string): Promise<string> {
    let paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>;
    try {
      paymentData = await this.portone.getPayment(orderId);
    } catch (error) {
      const label =
        error instanceof PortoneError
          ? `status=${error.status} type=${error.type}`
          : 'networkError';
      this.logger.error(`[PaymentsWebhook] 되돌림 확인 결제 조회 실패 orderId=${orderId} ${label}`);
      return 'LOOKUP_FAILED';
    }
    // 이 웹훅의 기록과 별개로 전액 취소를 남긴다. 뒤에 올 취소 웹훅과 같은 기록이다.
    if (paymentData.status === 'CANCELLED') {
      await this.finalization.closeProviderCancelledOrder(
        orderId,
        'payment_failed',
        lastCancellationId(paymentData),
      );
    }
    return typeof paymentData.status === 'string' ? paymentData.status.slice(0, 40) : 'UNKNOWN';
  }

  private logReceiptLookupError(orderId: string, error: unknown) {
    const label =
      error instanceof PortoneError
        ? `status=${error.status} type=${error.type}`
        : `networkError=${error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 200) : 'unknown'}`;
    this.logger.warn(`[PaymentReceipt] 영수증 조회 실패 orderId=${orderId} ${label}`);
  }

  private logPaymentCheckError(orderId: string, error: unknown) {
    const label =
      error instanceof PortoneError
        ? `status=${error.status} type=${error.type}`
        : `networkError=${error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 200) : 'unknown'}`;
    this.logger.warn(`[PaymentCheck] 손님 결제 확인 조회 보류 orderId=${orderId} ${label}`);
  }

  private logCleanupFinalizeError(orderId: string, error: unknown) {
    const detail =
      error instanceof PortoneError
        ? `status=${error.status} type=${error.type}`
        : `error=${error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 300) : 'unknown'}`;
    this.logger.error(`[PaymentsScheduler] 결제 확정·환불·취소 보류 orderId=${orderId} ${detail}`);
  }

  private logCleanupError(orderId: string, error: unknown) {
    if (error instanceof PortoneError) {
      this.logger.error(
        `[PaymentsScheduler] 결제 조회 보류 orderId=${orderId} status=${error.status} type=${error.type} message=${error.message}`,
      );
      return;
    }
    const message =
      error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 500) : 'unknown';
    this.logger.error(
      `[PaymentsScheduler] 결제 조회 보류 orderId=${orderId} networkError=${message}`,
    );
  }
}

// 고정 개수 worker가 items를 순서대로 나눠 처리한다. 한 건이 실패해도 나머지는 끝까지 처리하고,
// 모든 worker가 끝난 뒤 첫 오류를 다시 던진다(실행 중 겹침 방지 guard가 일찍 풀리지 않게).
// 취소 뒤 결제 환불의 자동 재시도 상한(정리 작업 기준). 웹훅·손님 결제 확인처럼 밖에서 오는 확정은 막지 않는다.
export const AUTO_REFUND_RETRY_LIMIT = 5;

function hasExhaustedAutoRefundRetries(order: Record<string, any>): boolean {
  const cancellation = order['cancellation'] as Record<string, unknown> | null | undefined;
  return (
    cancellation?.['status'] === 'REFUND_FAILED' &&
    typeof cancellation['autoRefundFailures'] === 'number' &&
    cancellation['autoRefundFailures'] >= AUTO_REFUND_RETRY_LIMIT
  );
}

// 늦은 결제 확인 대상: 최근 timeout·payment_failed로 닫혔거나 결제 전에 취소를 끝낸 주문 중 환불·취소 처리가
// 진행 중이지 않거나, 결제 확정이 멈춘 취소 주문. 마지막 조회 뒤 간격 하한이 지나야 한다. 멈춘 PENDING 주문은
// 매분 정리 작업이 본다.
function isLatePaymentCheckDue(order: Record<string, any>, nowMs: number): boolean {
  if (order['status'] !== 'CANCELLED') return false;
  // 결제사에서 이미 취소된 결제는 다시 PAID가 되지 않는다. 멈춘 확정 환불은 환불 이어받기가 다시 확인한다.
  if (isProviderCancelled(order) || isFinalizationRefundUnfinished(order)) return false;
  if (isPaymentHeld(order)) return isLatePaymentRecheckTime(order, nowMs);
  if (order[LATE_PAYMENT_UNSETTLED_FIELD]) {
    return isUnownedClosedOrder(order) && isLatePaymentRecheckTime(order, nowMs);
  }
  const cancelledBeforePaymentAtMs = toMillis(order[CANCELLED_BEFORE_PAYMENT_FIELD]);
  if (cancelledBeforePaymentAtMs === null && systemCloseReason(order) === null) return false;
  // 늦은 결제 환불·확정 환불·취소 환불 재시도는 각자의 경로가 소유한다.
  if (order['latePaymentRefundedAt'] || order['finalizationRefund']) return false;
  // 결제 전 취소는 끝난 취소 기록이 늘 있다. 환불 실패 등으로 다시 진행 중이 된 취소는 보지 않는다.
  if (
    order['cancellation'] &&
    !(cancelledBeforePaymentAtMs !== null && order['cancellation']['status'] === 'COMPLETED')
  ) {
    return false;
  }
  return isWithinLatePaymentLookback(order, nowMs) && isLatePaymentRecheckTime(order, nowMs);
}

function isWithinLatePaymentLookback(order: Record<string, any>, nowMs: number): boolean {
  const closedAtMs = toMillis(order[CANCELLED_BEFORE_PAYMENT_FIELD]) ?? toMillis(order['updatedAt']);
  return closedAtMs !== null && nowMs - closedAtMs <= LATE_PAYMENT_LOOKBACK_MS;
}

function isLatePaymentRecheckTime(order: Record<string, any>, nowMs: number): boolean {
  return nowMs - latePaymentCheckedAtMs(order) >= LATE_PAYMENT_RECHECK_MS;
}

/**
 * 닫힌 주문이고, 늦은 결제 환불·확정 환불·진행 중인 취소처럼 결제를 끝낼 다른 경로가 아직 맡지 않았는지. 멈춘 결제는
 * 멈춤 표시가 기한 없이 다시 확인하게 하고, 결제사에서 취소된 결제는 남은 돈이 없다.
 */
function isUnownedClosedOrder(order: Record<string, any>): boolean {
  return (
    order['status'] === 'CANCELLED' &&
    !order['latePaymentRefundedAt'] &&
    !order['finalizationRefund'] &&
    !isPaymentHeld(order) &&
    !isProviderCancelled(order) &&
    !isOrderCancellationInProgress(order)
  );
}

/** 표시가 남았지만 주문이 끝났거나 다른 경로가 맡아 지워야 하는지. */
function hasStaleUnsettledMark(order: Record<string, any>): boolean {
  return Boolean(order[LATE_PAYMENT_UNSETTLED_FIELD]) && !isUnownedClosedOrder(order);
}

function latePaymentCheckedAtMs(order: Record<string, any>): number {
  const value = order[LATE_PAYMENT_CHECK_FIELD];
  return typeof value === 'number' ? value : 0;
}

function toMillis(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (value && typeof (value as { toMillis?: unknown }).toMillis === 'function') {
    return (value as { toMillis(): number }).toMillis();
  }
  if (typeof value === 'string') {
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  handler: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  let firstError: { error: unknown } | null = null;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      try {
        await handler(item);
      } catch (error) {
        firstError ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (firstError) throw (firstError as { error: unknown }).error;
}
