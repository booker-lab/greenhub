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
  finalizationRefundExpiresAt,
  isFinalizationRefundQueryable,
  isFinalizationRefundResumeDue,
  isFinalizationRefundUnfinished,
  RefundInFlightException,
} from './_lib/refund-ownership';
import {
  isPaymentHeld,
  PAYMENT_HELD_STATUS,
  PAYMENT_HOLD_STATUS_FIELD,
} from './_lib/payment-context-hold';
import { isProviderCancelled, PROVIDER_CANCELLED_REASON } from './_lib/provider-cancellation';
import {
  isStalledRefundingCancellation,
  ORDER_CANCELLATION_STALLED_TYPE,
  stalledCancellationAttemptId,
  stalledCancellationDueAtMs,
  stalledCancellationIssueKey,
  stalledCancellationSnapshot,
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
const PROVIDER_REVERSAL_ISSUE_TYPE = 'PROVIDER_REVERSAL_DETECTED';

// 매분 도는 PENDING 정리 cron의 PortOne 동시 호출 수.
const CLEANUP_CONCURRENCY = 4;

// 손님 결제 확인 요청: 같은 주문의 PortOne 조회 간격 하한. PortOne 조회 시간 상한(10초)과 같게 두어
// 앞선 조회가 끝나기 전에 같은 주문을 또 조회하지 않게 한다.
export const ORDER_PAYMENT_CHECK_MIN_INTERVAL_MS = 10_000;
const ORDER_PAYMENT_CHECK_FIELD = 'paymentCheckRequestedAtMs';
const ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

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

// 늦은 결제 수렴(MONEY-2): 결제 시간 초과(timeout)·결제 실패 웹훅(payment_failed)으로 먼저 취소한 주문에
// 그 뒤 결제가 완료되고 결제 완료 웹훅까지 빠지면 아무도 맞추지 않는다. 최근 취소 주문을 PortOne에 다시 물어
// PAID면 웹훅과 같은 finalizePaidOrder로 넘긴다(timeout은 한도를 다시 잡아 확정하거나 자리가 없으면 환불,
// payment_failed는 환불). PAID가 아니면 아무것도 바꾸지 않는다.
export const LATE_PAYMENT_CANCEL_REASONS = ['timeout', 'payment_failed'] as const;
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
// 결제 건이 없다는 PortOne 404. E2E 가짜 PortOne은 실행 범위 밖 결제에 E2E_PAYMENT_OUT_OF_SCOPE를 준다.
const PAYMENT_ABSENT_404_TYPES = new Set(['PAYMENT_NOT_FOUND', 'E2E_PAYMENT_OUT_OF_SCOPE']);

/**
 * 취소 주문 늦은 결제 확인 결과.
 * - skipped: 대상이 아니거나 방금 조회해 이번에는 조회하지 않았다.
 * - not_paid: PortOne에 결제가 없거나 PAID가 아니라 아무것도 바꾸지 않았다.
 * - lookup_failed: PortOne 조회가 실패·시간 초과돼 아무것도 바꾸지 않았다.
 * - finalized: PortOne이 PAID라 기존 결제 확정 경로(확정 또는 환불)를 거쳤다.
 * - finalize_failed: 확정 경로가 오류를 냈다(다음 간격에 다시 본다).
 */
export type CancelledOrderPaymentCheckResult =
  | 'skipped'
  | 'not_paid'
  | 'lookup_failed'
  | 'finalized'
  | 'finalize_failed';

/**
 * 손님 결제 확인 요청 결과.
 * - not_pending: 이미 확정·취소된 주문이라 PortOne을 조회하지 않았다.
 * - throttled: 같은 주문을 방금 조회해 이번에는 조회하지 않았다.
 * - not_paid: PortOne이 아직 결제 완료가 아니라고 답해 아무것도 바꾸지 않았다.
 * - lookup_failed: PortOne 조회가 실패·시간 초과돼 아무것도 바꾸지 않았다.
 * - finalized: PortOne이 PAID라 기존 결제 확정 경로를 거쳤다.
 */
export type OrderPaymentCheckResult =
  | 'not_pending'
  | 'throttled'
  | 'not_paid'
  | 'lookup_failed'
  | 'finalized';

/** 결제사 되돌림을 알린 웹훅, 또는 조회로 확인한 취소를 같은 모양으로 만든 값. */
type ProviderReversalEvent = { type: string; data: { cancellationId?: string } };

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

/** 가장 최근 취소의 ID. 여러 번 나눠 취소됐으면 마지막 취소가 전액 취소 웹훅의 취소다. */
function lastCancellationId(
  paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>,
): string | undefined {
  const cancellations = (paymentData.cancellations ?? []).filter(
    ({ id, status }) => typeof id === 'string' && status !== 'FAILED',
  );
  const cancelledAtMs = (value: unknown) => toMillis(value) ?? 0;
  return cancellations.sort(
    (a, b) => cancelledAtMs(b.cancelledAt) - cancelledAtMs(a.cancelledAt),
  )[0]?.id;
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
        return this.settleProviderCancelled(orderId, 'payment_failed', dto);
      }
      await this.finalization.cancelPendingOrder(orderId, 'payment_failed');
      if (
        order['status'] !== 'PENDING' &&
        (PROVIDER_CANCELLATION_EVENTS.has(dto.type) || PROVIDER_DISPUTE_EVENTS.has(dto.type))
      ) {
        return this.reconcileProviderReversal(orderId, dto);
      }
      return { ok: true };
    }

    const paymentData = await this.readProviderPayment(orderId, 'payment_failed');
    if (order['status'] === 'CANCELLED' && paymentData.status !== 'PAID') {
      return { ok: true, reason: 'payment_not_paid' };
    }
    if (paymentData.status === 'CANCELLED') return { ok: true, reason: PROVIDER_CANCELLED_REASON };
    return this.finalization.finalizePaidOrder(orderId, paymentData);
  }

  /**
   * 본 결제를 PortOne에서 읽는 공용 함수. 전액 취소를 읽으면 취소 웹훅과 같은 처리를 끝낸 뒤 돌려준다. 읽고도
   * 남기지 않으면 취소 전에 읽은 PAID 응답이 늦게 와 취소된 결제를 확정한다. 새 조회도 이 함수를 쓴다.
   */
  private async readProviderPayment(orderId: string, cancelReason: string) {
    const paymentData = await this.portone.getPayment(orderId);
    if (paymentData.status === 'CANCELLED') {
      await this.settleProviderCancelled(
        orderId,
        cancelReason,
        {
          type: 'Transaction.Cancelled',
          // 취소 웹훅과 같은 취소 ID를 써 같은 운영 기록에 합쳐지게 한다.
          data: { cancellationId: lastCancellationId(paymentData) },
        },
        paymentData.status,
      );
    }
    return paymentData;
  }

  /**
   * 결제사가 전액 취소한 본 결제를 끝낸다. 취소 사실을 먼저 남기고, 끝나지 않은 확정 환불은 PortOne을 다시 읽어
   * 마무리하고(환불을 요청하는 시도가 처리 중이면 그 시도에 맡긴다), 이미 확정된 주문이면 되돌림으로 기록한다.
   */
  private async settleProviderCancelled(
    orderId: string,
    cancelReason: string,
    event: ProviderReversalEvent,
    providerStatus?: string,
  ) {
    const closed = await this.finalization.closeProviderCancelledOrder(orderId, cancelReason);
    try {
      await this.finalization.resumeFinalizationRefund(orderId);
    } catch (error) {
      if (!(error instanceof RefundInFlightException)) throw error;
    }
    return closed ? { ok: true } : this.reconcileProviderReversal(orderId, event, providerStatus);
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
    if (!ORDER_ID_PATTERN.test(orderId)) throw new NotFoundException('주문을 찾을 수 없습니다.');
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

    let paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>;
    try {
      paymentData = await this.readProviderPayment(orderId, 'payment_failed');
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
      return { status: 'PENDING', result: 'lookup_failed' };
    }
    const latestStatus = async () => String((await orderRef.get()).data()?.['status'] ?? 'PENDING');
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
    if (!ORDER_ID_PATTERN.test(orderId)) throw new NotFoundException('결제 내역을 찾을 수 없습니다.');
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
        paymentData = await this.readProviderPayment(doc.id, 'timeout');
      } catch (error) {
        if (
          error instanceof PortoneError &&
          error.status === 404 &&
          error.type === 'PAYMENT_NOT_FOUND'
        ) {
          await this.finalization.cancelPendingOrder(doc.id, 'timeout');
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
      try {
        // 멈춘 주문은 cancelPendingOrder가 거른다.
        await this.finalization.cancelPendingOrder(doc.id, 'timeout');
      } catch (error) {
        await this.finalization.recordPaymentLookupFailure(doc.id, error);
        this.logCleanupError(doc.id, error);
      }
    });
    this.logger.log(`[PaymentsScheduler] PENDING 타임아웃 확인 ${snap.size}건`);
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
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
   * `cancellation.status == 'REFUNDING'`에 멈춘 주문을 찾아 운영 기록(ORDER_CANCELLATION_STALLED)을 남긴다.
   * 주문·결제·정산 문서는 바꾸지 않고 PortOne에 요청하지 않는다. 같은 시도(토큰 또는 updatedAt)에는 기록이
   * 하나이고, 이미 기록이 있으면 다시 쓰지 않는다. 그 기록이 50건 자리를 차지해 새 기록이 밀리지 않게
   * 기존 기록을 거른 뒤 오래 멈춘 것부터 최대 50건만 처리한다.
   */
  private async runReportStalledCancellations() {
    const nowMs = Date.now();
    const snap = await this.firestore
      .collection('orders')
      .where('cancellation.status', '==', 'REFUNDING')
      .get();
    if (snap.empty) return;

    const due = snap.docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ data }) => isStalledRefundingCancellation(data, nowMs))
      .sort((a, b) => {
        const left = stalledCancellationDueAtMs(a.data) ?? 0;
        const right = stalledCancellationDueAtMs(b.data) ?? 0;
        return left - right || a.id.localeCompare(b.id);
      });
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
        title: '주문 취소가 환불 중에 멈춤',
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
            isStalledRefundingCancellation(fresh, nowMs) &&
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
    // 멈춘 결제는 취소 사유·기간과 상관없이 다시 확인한다. 웹훅에는 200으로 답해 재전송이 없다.
    const [recent, held] = await Promise.all([
      orders
        .where('status', '==', 'CANCELLED')
        .where('cancelReason', 'in', [...LATE_PAYMENT_CANCEL_REASONS])
        .where('updatedAt', '>=', this.firestore.Timestamp.fromDate(since))
        .get(),
      orders.where(PAYMENT_HOLD_STATUS_FIELD, '==', PAYMENT_HELD_STATUS).get(),
    ]);
    const docs = [...new Map([...recent.docs, ...held.docs].map((doc) => [doc.id, doc])).values()];
    if (docs.length === 0) return;

    // 조회한 적 없는 주문부터, 그다음 오래전에 조회한 주문 순으로 상한만큼만 본다.
    const candidates = docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ data }) => isLatePaymentCheckDue(data, nowMs))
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
  }

  /** 최근 취소 주문 한 건의 늦은 결제를 PortOne 조회로 수렴시킨다. 오류를 밖으로 던지지 않는다. */
  async reconcileCancelledOrderPayment(orderId: string): Promise<CancelledOrderPaymentCheckResult> {
    const orderRef = this.firestore.doc(`orders/${orderId}`);
    // 대상 확인과 조회 시각 기록을 한 트랜잭션에서 해 겹친 실행·여러 서버가 같은 주문을 간격 안에
    // 다시 조회하지 않게 한다. status·cancelReason·updatedAt은 건드리지 않는다(updatedAt은 조회 범위 기준).
    const claimed: boolean = await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) return false;
      const nowMs = Date.now();
      if (!isLatePaymentCheckDue(snap.data() as Record<string, any>, nowMs)) return false;
      tx.update(orderRef, { [LATE_PAYMENT_CHECK_FIELD]: nowMs });
      return true;
    });
    if (!claimed) return 'skipped';

    let paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>;
    try {
      paymentData = await this.readProviderPayment(orderId, 'timeout');
    } catch (error) {
      if (
        error instanceof PortoneError &&
        error.status === 404 &&
        PAYMENT_ABSENT_404_TYPES.has(error.type)
      ) {
        return 'not_paid';
      }
      this.logLatePaymentError('결제 조회 보류', orderId, error);
      return 'lookup_failed';
    }
    if (paymentData.status !== 'PAID') return 'not_paid';

    try {
      const outcome = await this.finalization.finalizePaidOrder(orderId, paymentData, {
        autoRetryLimit: AUTO_REFUND_RETRY_LIMIT,
      });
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
      return 'finalize_failed';
    }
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
   * 결제가 확정된(PENDING이 아닌) 주문에 결제사 쪽 취소·부분 취소·분쟁 웹훅이 오면
   * 운영 확인 기록을 남긴다. 주문·결제·정산 문서는 바꾸지 않는다(정산 보류 상태가 아직 없다).
   * 같은 웹훅이 다시 와도 같은 idempotencyKey로 하나의 기록에 합쳐진다.
   * @param knownProviderStatus 방금 PortOne에서 읽은 상태. 없으면 여기서 읽는다.
   */
  private async reconcileProviderReversal(
    orderId: string,
    dto: ProviderReversalEvent,
    knownProviderStatus?: string,
  ) {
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
      if (
        payment?.['status'] === 'CANCELLED' ||
        payment?.['refundedAt'] ||
        payment?.['refundClaim'] ||
        order['finalizationRefund']
      ) {
        return { ok: true, reason: 'refund_owned_locally' };
      }
    }

    const providerStatus = knownProviderStatus ?? (await this.lookupProviderStatus(orderId));
    const settlementSnap = await this.firestore.doc(`settlements/${orderId}`).get();
    const settlementStatus = settlementSnap.exists
      ? ((settlementSnap.data() as Record<string, unknown>)['status'] ?? null)
      : null;
    const cancellationId = dto.data.cancellationId ?? null;

    await this.issueWriter.createOrMergeIssue(
      {
        storeId: String(order['storeId'] ?? ''),
        orderId,
        paymentId: orderId,
        type: PROVIDER_REVERSAL_ISSUE_TYPE,
        severity: 'critical',
        title: isDispute ? '결제사 분쟁 접수' : '결제사 쪽 결제 취소 감지',
        message: isDispute
          ? '결제가 확정된 주문에 결제사 분쟁이 접수됐습니다. 정산 지급 전에 PortOne 콘솔에서 확인하세요.'
          : '결제가 확정된 주문이 결제사 쪽에서 취소됐습니다. 정산 지급 전에 PortOne 콘솔에서 확인하세요.',
        idempotencyKey: `provider-reversal:${orderId}:${dto.type}:${cancellationId ?? '-'}`,
        latestSnapshot: {
          orderStatus,
          paymentStatus: typeof payment?.['status'] === 'string' ? payment['status'] : null,
          providerStatus,
          providerEvent: dto.type,
          settlementStatus,
          failureStage: 'provider_reversal',
        },
      },
      undefined,
      // 같은 결제사 이벤트의 재전송은 새 사건이 아니다. 관리자가 확인하고 닫은 기록을 다시 열면
      // 정산 확정·지급이 다시 보류되고 알림이 또 간다. 새 취소·분쟁은 cancellationId·이벤트 유형이
      // 달라 다른 기록이 된다.
      { keepClosed: true },
    );
    this.logger.warn(
      `[PaymentsWebhook] 결제사 되돌림 감지 orderId=${orderId} event=${dto.type} orderStatus=${orderStatus} providerStatus=${providerStatus} settlementStatus=${textField(settlementStatus, 'null')}`,
    );
    return { ok: true, reason: 'provider_reversal_recorded' };
  }

  private async lookupProviderStatus(orderId: string): Promise<string> {
    let status: string;
    try {
      const paymentData = await this.portone.getPayment(orderId);
      status = typeof paymentData.status === 'string' ? paymentData.status.slice(0, 40) : 'UNKNOWN';
    } catch (error) {
      const label =
        error instanceof PortoneError
          ? `status=${error.status} type=${error.type}`
          : 'networkError';
      this.logger.error(`[PaymentsWebhook] 되돌림 확인 결제 조회 실패 orderId=${orderId} ${label}`);
      return 'LOOKUP_FAILED';
    }
    // 되돌림 기록은 호출자가 지금 남긴다. 취소된 주문의 분쟁이면 취소 사실만 더 남긴다.
    if (status === 'CANCELLED') {
      await this.finalization.closeProviderCancelledOrder(orderId, 'payment_failed');
    }
    return status;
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
    this.logger.error(`[PaymentsScheduler] 결제 확정·환불 보류 orderId=${orderId} ${detail}`);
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

// 늦은 결제 확인 대상: 최근 timeout·payment_failed 취소 주문 중 환불·취소 처리가 이미 시작되지 않았거나,
// 결제 확정이 멈춘 취소 주문. 마지막 조회 뒤 간격 하한이 지나야 한다. 멈춘 PENDING 주문은 매분 정리 작업이 본다.
function isLatePaymentCheckDue(order: Record<string, any>, nowMs: number): boolean {
  if (order['status'] !== 'CANCELLED') return false;
  // 결제사에서 이미 취소된 결제는 다시 PAID가 되지 않는다. 멈춘 확정 환불은 환불 이어받기가 다시 확인한다.
  if (isProviderCancelled(order) || isFinalizationRefundUnfinished(order)) return false;
  if (isPaymentHeld(order)) {
    return nowMs - latePaymentCheckedAtMs(order) >= LATE_PAYMENT_RECHECK_MS;
  }
  if (!(LATE_PAYMENT_CANCEL_REASONS as readonly string[]).includes(order['cancelReason'])) {
    return false;
  }
  // 늦은 결제 환불·확정 환불·취소 환불 재시도는 각자의 경로가 소유한다.
  if (order['latePaymentRefundedAt'] || order['finalizationRefund'] || order['cancellation']) {
    return false;
  }
  const updatedAtMs = toMillis(order['updatedAt']);
  if (updatedAtMs === null || nowMs - updatedAtMs > LATE_PAYMENT_LOOKBACK_MS) return false;
  return nowMs - latePaymentCheckedAtMs(order) >= LATE_PAYMENT_RECHECK_MS;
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
