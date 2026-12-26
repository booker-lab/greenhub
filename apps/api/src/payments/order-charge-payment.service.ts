import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DOCUMENT_ID_PATTERN } from '../common/document-id';
import { AlertOnJobFailure } from '../common/job-failure-alert';
import { FirestoreService } from '../firestore/firestore.service';
import {
  type CreateOperationIssueInput,
  OperationIssueWriterService,
  type StagedOperationIssue,
} from '../operations/operation-issue-writer.service';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { redeliveryFeePaidAlert } from '../ops-alerts/redelivery-fee-paid-alert';
import {
  isOrderCancellationInProgress,
  isOrderCancelledOrCancelling,
} from '../orders/order-cancellation-state';
import {
  chargePaymentActivityMs,
  isChargeForCurrentHold,
  isCurrentRedeliveryChargeLinked,
  isCurrentRedeliveryPaymentRequired,
  isMismatchedChargePayment,
} from '../orders/redelivery-resume-gate';
import {
  PortoneClient,
  PortoneError,
  createPortoneRefundIdempotencyKey,
} from './portone.client';
import {
  findPortonePaymentContextMismatch,
  type PortonePaymentContextMismatch,
  type PortonePaymentContextPolicy,
  resolvePortonePaymentContextPolicyFromConfig,
} from './portone-payment-context';
import {
  heldPaymentIssue,
  holdPaymentInTransaction,
  isPaymentHeld,
  PAYMENT_HELD_STATUS,
  PAYMENT_HOLD_STATUS_FIELD,
  PAYMENT_ON_HOLD_REASON,
  type PaymentHoldDecision,
  preparePaymentHoldRelease,
  recordPaymentHold,
  REFUNDED_PAYMENT_ALERT_KEY,
  refundedPaymentIssue,
} from './_lib/payment-context-hold';
import {
  isProviderCancelled,
  markProviderCancelled,
  PROVIDER_CANCELLED_REASON,
  ProviderCancellationNotSettledError,
} from './_lib/provider-cancellation';
import { chargeReversalIssue, recordReversalInTransaction } from './_lib/provider-reversal';
import { readProviderPaymentOutcome } from './_lib/provider-payment-outcome';

type PaymentData = Awaited<ReturnType<PortoneClient['getPayment']>>;

const PAYMENT_ID_PREFIX = 'order-charge-';
const REFUND_CLAIM_MS = 5 * 60 * 1000;
const REFUND_OWNER = 'order-charge-refund';
const CANCELLED_ORDER_CHARGE_REFUND_REASON = '주문 취소에 따른 재배송비 환불';
const UNNEEDED_CHARGE_REFUND_REASON = '재배송이 필요 없어진 재배송비 결제 환불';
const MISMATCHED_CHARGE_REFUND_REASON = '결제 상점·통화·채널 불일치';
const CHARGE_REVERSED_REASON = 'provider_reversal_recorded';
const MISMATCHED_CHARGE_REASON = 'payment_context_mismatch';
// 재배송비 결제가 실제로 필요한 주문 상태(보류 중이거나 결제 후 재개 대기).
const CHARGE_PAYABLE_ORDER_STATUSES = ['DELIVERY_HELD', 'PREPARING'];

// 웹훅 밖 수렴: 오래된 PENDING 재배송비를 PortOne에 직접 물어 확정한다(본 결제 15분 정리와 같은 관례).
const PENDING_CHARGE_MIN_AGE_MS = 15 * 60 * 1000;
// 매분 실행의 PortOne 동시 호출 수와 한 번에 조회할 청구 수 상한.
const PENDING_CHARGE_CONCURRENCY = 4;
const PENDING_CHARGE_BATCH_LIMIT = 50;
// 같은 청구를 다시 조회하는 간격. 결제창을 다시 열 수 있는 PENDING이 오래 남아도 PortOne 호출이
// 매분 쌓이지 않게, 손님이 결제하려 한 지 하루가 지난 청구는 한 시간에 한 번만 본다.
const PENDING_CHARGE_RECHECK_MS = 5 * 60 * 1000;
const PENDING_CHARGE_SLOW_RECHECK_AFTER_MS = 24 * 60 * 60 * 1000;
const PENDING_CHARGE_SLOW_RECHECK_MS = 60 * 60 * 1000;
// 필요 없어진 청구를 FAILED로 닫기 전에, 손님이 마지막으로 결제하려 한 때부터 기다리는 시간. 막 열린 결제창이
// 끝날 시간을 남긴다.
const UNNEEDED_CHARGE_FAIL_MIN_AGE_MS = 24 * 60 * 60 * 1000;
// 조회 시각(epoch ms). 여러 서버·겹친 실행이 같은 청구를 간격 안에 다시 조회하지 않게 트랜잭션으로 남긴다.
const PROVIDER_CHECK_FIELD = 'providerCheckedAtMs';
// 돈이 PortOne에 잡혀 있지 않은 원격 상태. 이때만 필요 없어진 청구를 FAILED로 닫는다.
// 가상계좌 발급·결제 대기·부분 취소 등은 바꾸지 않고 다음 조회로 남긴다. CANCELLED(결제 뒤 결제사 쪽 전액 취소)는
// 다시 결제될 수 없어 바로 닫는다(closeProviderCancelled).
const PROVIDER_NO_MONEY_STATUSES = new Set(['READY', 'FAILED']);

// 손님 재배송비 결제 확인: 같은 청구의 PortOne 조회 간격 하한. 본 결제 손님 확인과 같게
// PortOne 조회 시간 상한(10초)으로 두어 앞선 조회가 끝나기 전에 같은 청구를 또 조회하지 않게 한다.
export const ORDER_CHARGE_PAYMENT_CHECK_MIN_INTERVAL_MS = 10_000;
const ORDER_CHARGE_PAYMENT_CHECK_FIELD = 'paymentCheckRequestedAtMs';

/**
 * 손님 재배송비 결제 확인 결과.
 * - not_pending: 연결된 재배송비가 없거나 이미 확정·실패·환불돼 PortOne을 조회하지 않았다.
 * - throttled: 같은 청구를 방금 조회해 이번에는 조회하지 않았다.
 * - not_paid: PortOne이 아직 결제 완료가 아니라고 답해(결제 없음 포함) 아무것도 바꾸지 않았다.
 * - lookup_failed: PortOne 조회가 실패·시간 초과돼 아무것도 바꾸지 않았다.
 * - finalized: PortOne이 PAID라 웹훅과 같은 finalizePaid를 거쳤다.
 */
export type OrderChargePaymentCheckResult =
  | 'not_pending'
  | 'throttled'
  | 'not_paid'
  | 'lookup_failed'
  | 'finalized';

/**
 * 고객 사유 종결 직전 재배송비 확인 결과.
 * - not_pending: 청구가 없거나 다시 결제할 수 있는 상태(PENDING·FAILED)가 아니어서 PortOne을 조회하지 않았다(트랜잭션이 기존 판정표로 다시 본다).
 *   받을 수 없는 결제라 방금 환불한 청구도 여기에 든다.
 * - not_paid: PortOne이 결제 없음·결제 전(READY)·실패·취소라고 답했다. 돈이 잡혀 있지 않다.
 * - finalized: PortOne이 PAID라 웹훅과 같은 finalizePaid로 확정했다(재배송을 해야 하므로 종결 불가).
 * - inconclusive: 조회 실패·시간 초과·간격 안 재조회·가상계좌 대기·결제 멈춤 등 결제 여부를 확정하지 못했다(종결 불가).
 */
export type ClosureChargeCheckResult = 'not_pending' | 'not_paid' | 'finalized' | 'inconclusive';

// 종결을 막지 않는, 돈이 잡혀 있지 않은 PortOne 상태. CANCELLED는 결제사 쪽에서 이미 취소된 결제다.
// 가상계좌 발급·결제 대기·부분 취소 등은 결제 여부를 확정할 수 없어 종결을 막는다.
const CLOSURE_PROVIDER_NOT_PAID_STATUSES = new Set(['READY', 'FAILED', 'CANCELLED']);

/**
 * 재배송비를 고치거나 다시 요청하기 직전 확인 결과.
 * - unpaid: 돈이 잡혀 있지 않다(결제 시도 없음·결제창만 열림·실패·취소).
 * - paid: 결제됐다. 아직 기록되지 않았으면 웹훅과 같은 finalizePaid로 확정했다.
 * - in_progress: 결제사 승인이나 입금을 기다리는 중이다.
 * - unknown: 결제 여부를 확인하지 못했다.
 */
export type FeeChangeChargeCheckResult = 'unpaid' | 'paid' | 'in_progress' | 'unknown';

// 결제가 곧 끝날 수 있는 상태. READY(결제창만 열림)는 들지 않는다. 그 창에서 늦게 결제하면 환불한다.
const PROVIDER_AWAITING_STATUSES = new Set(['PAY_PENDING', 'VIRTUAL_ACCOUNT_ISSUED']);

/**
 * 웹훅 밖 재배송비 확인 한 건의 결과.
 * - skipped: 이미 확정됐거나 간격 안에 다른 실행이 조회해 이번에는 조회하지 않았다.
 * - finalized: PortOne이 PAID라 웹훅과 같은 finalizePaid를 거쳤다.
 * - held: PortOne은 PAID지만 우리 결제인지 확인할 수 없어 멈췄다. 확정도 환불도 하지 않았다.
 * - reversed: 조회하는 사이 정상 결제로 확정된 청구가 결제사에서 취소돼 있어 되돌림으로 기록했다.
 * - already_processed: 조회하는 사이 다른 경로가 닫았거나 환불했거나 환불하고 있다.
 * - failed: 결제사에서 전액 취소됐거나, 주문에 필요 없어진 오래된 청구이고 PortOne에 돈이 없어 FAILED로 닫았다.
 * - left_pending: PAID가 아니어서 그대로 두었다(손님이 같은 결제를 다시 시도할 수 있다).
 * - lookup_failed: PortOne 조회 실패·시간 초과. 상태를 바꾸지 않았다.
 * - finalize_failed: 확정·환불 경로가 오류로 끝났다(검증 불일치·환불 진행 중 등). 결제사 취소 처리의 오류도 여기에 든다.
 */
export type PendingChargeCheckResult =
  | 'skipped'
  | 'finalized'
  | 'held'
  | 'reversed'
  | 'already_processed'
  | 'failed'
  | 'left_pending'
  | 'lookup_failed'
  | 'finalize_failed';

// READY: 환불할 결제를 PAID로 기록하며 함께 남긴 표시. 아직 아무도 환불을 시작하지 않았다.
type ChargeRefundClaimStatus = 'READY' | 'CLAIMED' | 'UNKNOWN';

// - verifyTarget: 운영자 재시도. 소유권 트랜잭션이 최신 주문으로 환불해야 하는 재배송비인지 확인한다.
// - autoRetryLimit: 주기 작업. 같은 확인을 하고 사유도 그 트랜잭션이 정한다.
type ChargeRefundRequest = { reason: string; verifyTarget?: true } | { autoRetryLimit: number };

type ChargeRefundHandOverStage =
  | 'order_missing'
  | 'charge_mismatch'
  | 'charge_in_use'
  | 'ownership_marker'
  | 'auto_retry_stopped';

type ChargeRefundPayload = {
  chargeId: string;
  orderId: string;
  storeId: string;
  portonePaymentId: string;
  amount: number;
  /** 상점·통화·채널 불일치로 시작한 환불. 요청 직전에 다시 읽어 우리 결제인지 모르게 됐으면 요청하지 않는다. */
  contextMismatch: boolean;
};

type ChargeRefundClaimOutcome =
  | {
      // readback_only: 자동 재시도 상한에 닿아 요청하지 않고 PortOne이 이미 취소했는지만 확인한다.
      outcome: 'claimed_fresh' | 'claimed_retry' | 'readback_only';
      token: string;
      providerKey: string;
      providerReason: string;
      payload: ChargeRefundPayload;
    }
  | { outcome: 'already_handled' }
  // 다른 시도가 아직 만료되지 않은 CLAIMED claim을 쥐고 있고 환불은 끝나지 않았다.
  | { outcome: 'claim_in_flight' }
  | { outcome: 'doc_missing' }
  // 환불 표시가 있는데 읽을 수 없다. 이미 요청했을 수 있어 새 키로 환불하지 않는다.
  | { outcome: 'claim_unreadable' }
  // 운영자 재시도에만 돌려준다.
  | { outcome: 'not_refundable' }
  // 아래는 주기 작업에만 돌려준다.
  | { outcome: 'auto_retry_stopped' }
  | { outcome: 'not_automatic_target' }
  | {
      outcome: 'hand_over';
      failureStage: ChargeRefundHandOverStage;
      token: unknown;
      payload: ChargeRefundPayload;
    };

/**
 * 환불 시도 결과.
 * - claim_in_flight: 다른 시도가 claim을 쥔 채 환불을 끝내지 않았다.
 * - claim_unreadable: 환불 표시를 읽을 수 없어 환불하지 않았다. 아무것도 쓰지 않았고 청구는 PAID로 남는다.
 * - auto_retry_stopped: 주기 작업이 더 이어받지 않는다. 운영 기록으로 사람에게 넘겼다.
 * - not_automatic_target: 주기 작업이 환불할 재배송비가 아니다. 아무것도 쓰지 않았다.
 * - held: 요청 직전에 다시 읽으니 우리 결제인지 확인할 수 없어 요청하지 않고 멈췄다. 키는 그대로 남는다.
 * - not_refundable: 운영자가 다시 시도했지만 환불해야 하는 재배송비인지 확인되지 않았다. 아무것도 쓰지 않았다.
 */
export type ChargeRefundRunResult =
  | 'handled'
  | 'claim_in_flight'
  | 'claim_unreadable'
  | 'auto_retry_stopped'
  | 'not_automatic_target'
  | 'held'
  | 'not_refundable';

/** 확정 트랜잭션의 결정. refundReason·hold는 커밋 뒤 이 서비스가 처리하고 나머지만 호출자에게 답한다. */
type ChargeFinalizeDecision = Record<string, unknown> & {
  refundReason?: string;
  hold?: PaymentHoldDecision & { issue: CreateOperationIssueInput };
  /** 받을 수 없는 결제로 기록하면서 함께 남긴 운영 기록. 커밋된 뒤 알린다. */
  refundIssue?: StagedOperationIssue | null;
  /** 재배송비로 받아들인 결제일 때만 있다. 멈추거나 환불하는 결제에는 없다. 커밋된 뒤 알린다. */
  paidAlert?: ReturnType<typeof redeliveryFeePaidAlert>;
};

/**
 * PAID로 기록된 재배송비를 이어서 환불해도 되는지. 웹훅 재전송·10분 작업·운영자 재시도가 함께 쓴다.
 * - refund: 취소(진행) 주문이거나 필요 없어진 결제, 받을 수 없는 결제(상점·통화·채널 불일치)로 기록됐다.
 * - normal: 정상 재배송비다.
 * - unsafe: 환불 조건에는 맞지만 문서끼리 어긋나거나 주문이 지금 쓰는 결제라 사람이 봐야 한다.
 */
type ContinuedChargeRefund =
  | { kind: 'refund'; reason: string }
  | { kind: 'normal' }
  | { kind: 'unsafe'; failureStage: 'charge_mismatch' | 'charge_in_use' };

function continuedChargeRefund(
  order: Record<string, any> | null,
  charge: Record<string, any>,
  chargeId: string,
): ContinuedChargeRefund {
  const cancelled = isOrderCancelledOrCancelling(order);
  const mismatched = isMismatchedChargePayment(charge);
  if (!cancelled && !mismatched && !charge['unneededPaidAt']) return { kind: 'normal' };
  if (
    charge['id'] !== chargeId ||
    charge['portonePaymentId'] !== `${PAYMENT_ID_PREFIX}${chargeId}` ||
    (order &&
      ((order['id'] ?? charge['orderId']) !== charge['orderId'] ||
        order['storeId'] !== charge['storeId']))
  ) {
    return { kind: 'unsafe', failureStage: 'charge_mismatch' };
  }
  // 주문에 연결돼 있어도 재배송에 쓸 수 없는 결제다. charge_in_use로 넘기지 않고 환불한다.
  if (mismatched) return { kind: 'refund', reason: MISMATCHED_CHARGE_REFUND_REASON };
  if (cancelled) return { kind: 'refund', reason: CANCELLED_ORDER_CHARGE_REFUND_REASON };
  if (order && isChargeUsedByOrder(order, charge, chargeId)) {
    return { kind: 'unsafe', failureStage: 'charge_in_use' };
  }
  return { kind: 'refund', reason: UNNEEDED_CHARGE_REFUND_REASON };
}

/**
 * 주문의 마지막 유료 보류에 연결된 청구인지. 보류가 풀린 뒤에도 연결이 남으므로 재배송을 기다리는 주문과
 * 그 결제로 재개한 주문을 함께 가린다. 결제 없이 보류를 닫는 고객 사유 종결은 이 결제를 쓰지 않는다.
 */
function isChargeUsedByOrder(
  order: Record<string, any>,
  charge: Record<string, any>,
  chargeId: string,
): boolean {
  if (order['status'] === 'CLOSED_UNDELIVERED') return false;
  const hold = order['deliveryHold'] as Record<string, any> | null | undefined;
  return isCurrentRedeliveryChargeLinked(
    { ...order, deliveryHold: hold ? { ...hold, resolvedAt: null } : null },
    charge,
    chargeId,
  );
}

/** 이 버전이 이어받을 수 있는 환불 표시. 주기 작업은 모르는 소유자·상태의 표시를 덮어쓰지 않는다. */
function isResumableRefundClaim(stored: Record<string, any>): boolean {
  const { token, owner = REFUND_OWNER, status = 'CLAIMED' } = stored;
  return (
    typeof token === 'string' &&
    token.length > 0 &&
    owner === REFUND_OWNER &&
    ['READY', 'CLAIMED', 'UNKNOWN'].includes(status)
  );
}

/** 환불할 결제를 PAID로 기록하는 트랜잭션이 함께 쓴다. 환불 전에 멈춰도 10분 작업이 이 표시로 찾는다. */
function createReadyChargeRefundClaim(now: unknown): Record<string, unknown> {
  return {
    token: randomUUID(),
    owner: REFUND_OWNER,
    status: 'READY' satisfies ChargeRefundClaimStatus,
    providerKey: createPortoneRefundIdempotencyKey('order-charge-refund'),
    expiresAt: Date.now() + REFUND_CLAIM_MS,
    updatedAt: now,
  };
}

@Injectable()
export class OrderChargePaymentService {
  private readonly logger = new Logger(OrderChargePaymentService.name);
  private readonly paymentContextPolicy: PortonePaymentContextPolicy;
  // 같은 프로세스 안에서 이전 확인 실행이 끝나기 전에 다음 실행이 겹치지 않게 막는다.
  private pendingChargeCheckInFlight = false;

  constructor(
    private readonly firestore: FirestoreService,
    private readonly portone: PortoneClient,
    @Optional() private readonly issueWriter?: OperationIssueWriterService,
    @Optional() private readonly opsAlert?: OpsAlertService,
    // Nest DI는 전역 ConfigService를 항상 주입한다. 직접 생성하는 테스트만 process.env를 쓴다.
    @Inject(ConfigService) config?: ConfigService,
  ) {
    this.paymentContextPolicy = resolvePortonePaymentContextPolicyFromConfig(config);
  }

  isOrderChargePaymentId(paymentId: string) {
    return paymentId.startsWith(PAYMENT_ID_PREFIX);
  }

  async handleWebhook(type: string, paymentId: string) {
    const chargeId = this.chargeIdFromPaymentId(paymentId);
    if (type === 'Transaction.Ready') {
      return { ok: true, reason: 'transaction_ready_ignored' };
    }
    if (type !== 'Transaction.Paid') {
      // 전액 취소는 되돌아가지 않는 사실이라 바로 남긴다. 그 밖에는 웹훅 종류가 아니라 PortOne의 지금 상태를 따른다.
      return type === 'Transaction.Cancelled'
        ? this.closeProviderCancelled(chargeId, paymentId)
        : this.settlePendingChargeByProvider(chargeId, paymentId);
    }

    const { paymentData } = await this.readProviderPayment(chargeId, paymentId);
    if (paymentData.status === 'CANCELLED') return { ok: true, reason: PROVIDER_CANCELLED_REASON };
    return this.finalizePaid(chargeId, paymentId, paymentData);
  }

  /**
   * 재배송비를 PortOne에서 읽는 공용 함수. 전액 취소를 읽으면 취소 웹훅과 같은 처리를 끝낸 뒤 돌려준다. 읽고도
   * 남기지 않으면 취소 전에 읽은 PAID 응답이 늦게 와 취소된 결제를 확정한다. 새 조회도 이 함수를 쓴다.
   * 조회는 됐는데 처리가 실패하면 ProviderCancellationNotSettledError를 던진다. `closed`는 취소를 처리한 결과다.
   */
  private async readProviderPayment(
    chargeId: string,
    paymentId: string,
  ): Promise<{ paymentData: PaymentData; closed?: Record<string, unknown> }> {
    const paymentData = await this.portone.getPayment(paymentId);
    if (paymentData?.status !== 'CANCELLED') return { paymentData };
    try {
      return { paymentData, closed: await this.closeProviderCancelled(chargeId, paymentId) };
    } catch (error) {
      throw new ProviderCancellationNotSettledError(error);
    }
  }

  /** 닫거나 고치기 전에 묻는 결제사 상태. 읽은 취소는 readProviderPayment가 이미 남겼다. */
  private readPaymentOutcome(chargeId: string, paymentId: string) {
    return readProviderPaymentOutcome(
      async () => (await this.readProviderPayment(chargeId, paymentId)).paymentData,
    );
  }

  /**
   * 완료가 아닌 웹훅이 왔을 때. 본 결제와 같이 PortOne을 다시 읽어 그 상태를 따른다. 실패로 끝났어도 지금 보류에
   * 필요한 청구는 PENDING으로 두어 같은 결제 ID로 다시 결제할 수 있게 한다(매분 작업과 같은 기준). 진행 중이거나
   * 읽지 못하면 그대로 두고 매분 작업에 맡긴다.
   */
  private async settlePendingChargeByProvider(chargeId: string, paymentId: string) {
    const snap = await this.firestore.doc(`orderCharges/${chargeId}`).get();
    if (!snap.exists) return { ok: false, reason: 'charge_not_found' };
    const charge = snap.data() as Record<string, any>;
    if (charge['portonePaymentId'] !== paymentId) {
      throw new BadRequestException('재배송비 결제 정보가 일치하지 않습니다.');
    }
    if (charge['status'] !== 'PENDING') return { ok: true, reason: 'already_processed' };

    const outcome = await this.readPaymentOutcome(chargeId, paymentId);
    if (outcome.kind === 'paid') return this.finalizePaid(chargeId, paymentId, outcome.payment);
    if (outcome.kind === 'ended') return this.closeUnneededCharge(chargeId, paymentId);
    if (outcome.kind === 'unknown') {
      this.logger.warn(
        `[PaymentsWebhook] 재배송비 결제 상태 확인 보류 chargeId=${chargeId} ${outcome.label}`,
      );
      return { ok: true, reason: 'payment_lookup_deferred' };
    }
    return { ok: true, reason: 'payment_in_progress' };
  }

  /**
   * 재배송비 결제 뒤 주문 상세 화면이 기다리는 동안 손님(주문 당사자)이 부르는 결제 확인.
   * 주문에 연결된 PENDING 재배송비만 PortOne에 조회하고, PAID면 웹훅·scheduler와 같은
   * finalizePaid로 확정한다. 결제사에서 전액 취소됐으면 취소 웹훅처럼 닫고, 그 밖에는 아무것도 바꾸지 않는다.
   */
  async checkOrderChargePayment(
    orderId: string,
    requesterId: string,
  ): Promise<{ status: string; result: OrderChargePaymentCheckResult }> {
    if (!DOCUMENT_ID_PATTERN.test(orderId)) throw new NotFoundException('주문을 찾을 수 없습니다.');
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    if (!orderSnap.exists) throw new NotFoundException('주문을 찾을 수 없습니다.');
    const order = orderSnap.data() as Record<string, any>;
    if (!requesterId || order['userId'] !== requesterId) throw new ForbiddenException();
    const chargeId = order['redeliveryChargeId'];
    if (typeof chargeId !== 'string' || !DOCUMENT_ID_PATTERN.test(chargeId)) {
      return { status: 'NONE', result: 'not_pending' };
    }
    const paymentId = `${PAYMENT_ID_PREFIX}${chargeId}`;
    const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);

    // PENDING 확인과 조회 시각 기록을 한 트랜잭션에서 해 간격 하한을 여러 요청·여러 서버에서 지킨다.
    const claim = await this.firestore.runTransaction(
      async (tx): Promise<{ status: string; result?: OrderChargePaymentCheckResult }> => {
        const snap = await tx.get(chargeRef);
        if (!snap.exists) return { status: 'NONE', result: 'not_pending' };
        const charge = snap.data() as Record<string, any>;
        const status = String(charge['status'] ?? 'NONE');
        if (
          charge['status'] !== 'PENDING' ||
          charge['orderId'] !== orderId ||
          charge['userId'] !== requesterId ||
          charge['type'] !== 'REDELIVERY_FEE' ||
          charge['portonePaymentId'] !== paymentId
        ) {
          return { status, result: 'not_pending' };
        }
        const now = Date.now();
        const lastRequestedAt = charge[ORDER_CHARGE_PAYMENT_CHECK_FIELD];
        if (
          typeof lastRequestedAt === 'number' &&
          now - lastRequestedAt >= 0 &&
          now - lastRequestedAt < ORDER_CHARGE_PAYMENT_CHECK_MIN_INTERVAL_MS
        ) {
          return { status: 'PENDING', result: 'throttled' };
        }
        // status·updatedAt은 바꾸지 않는다.
        tx.update(chargeRef, { [ORDER_CHARGE_PAYMENT_CHECK_FIELD]: now });
        return { status: 'PENDING' };
      },
    );
    if (claim.result) return { status: claim.status, result: claim.result };

    const latestStatus = async () => String((await chargeRef.get()).data()?.['status'] ?? 'PENDING');
    let paymentData: PaymentData;
    try {
      ({ paymentData } = await this.readProviderPayment(chargeId, paymentId));
    } catch (error) {
      // 결제창이 아직 진행 중이면 PortOne에 결제가 없을 수 있다. 일시 오류·시간 초과도 청구를 바꾸지 않는다.
      // 운영 확인 기록(PAYMENT_LOOKUP_FAILED)은 매분 scheduler의 조회만 남긴다.
      if (
        error instanceof PortoneError &&
        error.status === 404 &&
        error.type === 'PAYMENT_NOT_FOUND'
      ) {
        return { status: 'PENDING', result: 'not_paid' };
      }
      const label =
        error instanceof PortoneError
          ? `status=${error.status} type=${error.type}`
          : `networkError=${error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 200) : 'unknown'}`;
      this.logger.warn(`[OrderChargePaymentCheck] 손님 재배송비 결제 확인 조회 보류 chargeId=${chargeId} ${label}`);
      if (error instanceof ProviderCancellationNotSettledError) {
        return { status: await latestStatus(), result: 'not_paid' };
      }
      return { status: 'PENDING', result: 'lookup_failed' };
    }
    if (paymentData.status === 'CANCELLED') {
      return { status: await latestStatus(), result: 'not_paid' };
    }
    if (paymentData.status !== 'PAID') return { status: 'PENDING', result: 'not_paid' };

    await this.finalizePaid(chargeId, paymentId, paymentData);
    return { status: await latestStatus(), result: 'finalized' };
  }

  /**
   * 고객 사유 종결(환불 없음) 직전에 판매자·관리자 요청으로 부르는 재배송비 확인.
   * 결제 기한 마지막 날 늦게 결제했는데 웹훅이 늦거나 빠지면 청구가 PENDING으로 남는다. 그대로 종결하면
   * 뒤늦은 확정이 재배송비만 돌려주고 주문은 환불 없이 끝나므로, PENDING이면 나이와 관계없이 PortOne에
   * 직접 묻는다. PAID면 웹훅·scheduler와 같은 finalizePaid로 확정한다. 매분 scheduler의 조회 간격(5분·1시간)은
   * 기다리지 않지만, 손님 결제 확인과 같은 청구별 하한(10초)은 지켜 겹친 요청이 PortOne을 연달아 부르지 않게 한다.
   * 결제사 전액 취소가 아니면 PAID가 아니어도 청구를 FAILED로 닫지 않는다(손님이 같은 결제를 다시 시도할 수 있다). 오류를 밖으로 던지지 않는다.
   */
  async checkPendingChargeBeforeClosure(chargeId: string): Promise<ClosureChargeCheckResult> {
    if (!DOCUMENT_ID_PATTERN.test(chargeId)) return 'inconclusive';
    const paymentId = `${PAYMENT_ID_PREFIX}${chargeId}`;
    const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);
    let claim: ClosureChargeCheckResult | 'claimed' | 'claimed_held';
    try {
      claim = await this.firestore.runTransaction(
        async (tx): Promise<ClosureChargeCheckResult | 'claimed' | 'claimed_held'> => {
          const snap = await tx.get(chargeRef);
          if (!snap.exists) return 'not_pending';
          const charge = snap.data() as Record<string, any>;
          // 멈춘 결제는 FAILED로 남은 청구라도 손님 돈이 잡혀 있을 수 있다.
          const held = isPaymentHeld(charge);
          // FAILED도 손님이 다시 결제할 수 있으므로 PENDING과 같이 PortOne에 묻는다.
          if (!['PENDING', 'FAILED'].includes(charge['status'])) return 'not_pending';
          if (charge['type'] !== 'REDELIVERY_FEE' || charge['portonePaymentId'] !== paymentId) {
            return 'inconclusive';
          }
          const now = Date.now();
          const lastRequestedAt = charge[ORDER_CHARGE_PAYMENT_CHECK_FIELD];
          if (
            typeof lastRequestedAt === 'number' &&
            now - lastRequestedAt >= 0 &&
            now - lastRequestedAt < ORDER_CHARGE_PAYMENT_CHECK_MIN_INTERVAL_MS
          ) {
            // 다른 확인이 방금 조회를 시작했다. 결과를 모르므로 종결하지 않는다.
            return 'inconclusive';
          }
          // status·updatedAt은 바꾸지 않는다.
          tx.update(chargeRef, { [ORDER_CHARGE_PAYMENT_CHECK_FIELD]: now });
          return held ? 'claimed_held' : 'claimed';
        },
      );
    } catch (error) {
      this.logClosureCheck('조회 기록 실패', chargeId, error);
      return 'inconclusive';
    }
    if (claim !== 'claimed' && claim !== 'claimed_held') return claim;
    const held = claim === 'claimed_held';

    let paymentData: PaymentData;
    try {
      ({ paymentData } = await this.readProviderPayment(chargeId, paymentId));
    } catch (error) {
      if (
        error instanceof PortoneError &&
        error.status === 404 &&
        error.type === 'PAYMENT_NOT_FOUND'
      ) {
        // 결제창을 연 적이 없는 청구다. 돈이 없다. 멈춘 결제는 PAID였으므로 믿지 않는다.
        return held ? 'inconclusive' : 'not_paid';
      }
      this.logClosureCheck('결제 조회 보류', chargeId, error);
      return 'inconclusive';
    }
    if (paymentData.status === 'PAID') {
      try {
        const outcome = await this.finalizePaid(chargeId, paymentId, paymentData);
        if (outcome['reason'] === PAYMENT_ON_HOLD_REASON) return 'inconclusive';
        if (outcome['reason'] === PROVIDER_CANCELLED_REASON) return 'not_paid';
        return outcome['reason'] === MISMATCHED_CHARGE_REASON ? 'not_pending' : 'finalized';
      } catch (error) {
        this.logClosureCheck('확정 보류', chargeId, error);
        return 'inconclusive';
      }
    }
    if (held && paymentData.status !== 'CANCELLED') return 'inconclusive';
    return CLOSURE_PROVIDER_NOT_PAID_STATUSES.has(paymentData.status) ? 'not_paid' : 'inconclusive';
  }

  /**
   * 판매자가 재배송비를 고치거나, 받지 않거나, 다시 요청하기 직전의 결제 확인. 결제됐으면 확정까지 끝낸다.
   * 결과는 확인한 순간의 값이므로 호출자는 트랜잭션에서 청구를 다시 읽어야 한다. 오류를 던지지 않는다.
   */
  async checkChargeBeforeFeeChange(chargeId: string): Promise<FeeChangeChargeCheckResult> {
    if (!DOCUMENT_ID_PATTERN.test(chargeId)) return 'unknown';
    const paymentId = `${PAYMENT_ID_PREFIX}${chargeId}`;
    try {
      const snap = await this.firestore.doc(`orderCharges/${chargeId}`).get();
      const charge = snap.data() as Record<string, any> | undefined;
      if (charge?.['status'] === 'PAID') return 'paid';
      if (
        !charge ||
        !['PENDING', 'FAILED'].includes(charge['status']) ||
        charge['portonePaymentId'] !== paymentId
      ) {
        return 'unknown';
      }
      const outcome = await this.readPaymentOutcome(chargeId, paymentId);
      if (outcome.kind === 'paid') {
        const { reason } = await this.finalizePaid(chargeId, paymentId, outcome.payment);
        if (reason === PROVIDER_CANCELLED_REASON) return 'unpaid';
        // 우리 결제인지 몰라 멈췄거나 받을 수 없어 환불하는 결제다. 재배송비를 낸 것이 아니고 돈이 남아 있을 수 있다.
        return reason === PAYMENT_ON_HOLD_REASON || reason === MISMATCHED_CHARGE_REASON
          ? 'unknown'
          : 'paid';
      }
      // 멈춘 결제는 PAID로 확인된 돈이다. 결제사가 취소했다고 할 때만 돈이 없다고 본다.
      if (isPaymentHeld(charge)) {
        return outcome.kind === 'ended' && outcome.status === 'CANCELLED' ? 'unpaid' : 'unknown';
      }
      switch (outcome.kind) {
        case 'ended':
          return 'unpaid';
        case 'open':
          if (outcome.status === 'READY') return 'unpaid';
          return PROVIDER_AWAITING_STATUSES.has(outcome.status) ? 'in_progress' : 'unknown';
        case 'unknown':
          if (outcome.notFound) return 'unpaid';
          this.logger.warn(
            `[RedeliveryFeeChange] 결제 조회 보류 chargeId=${chargeId} ${outcome.label}`,
          );
          return 'unknown';
      }
    } catch (error) {
      this.logger.warn(
        `[RedeliveryFeeChange] 결제 확인 보류 chargeId=${chargeId} error=${error instanceof Error ? error.name : 'unknown'}`,
      );
      return 'unknown';
    }
  }

  private logClosureCheck(stage: string, chargeId: string, error: unknown) {
    const label =
      error instanceof PortoneError
        ? `status=${error.status} type=${error.type}`
        : `error=${error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 200) : 'unknown'}`;
    this.logger.warn(`[CustomerFaultClosureCheck] ${stage} chargeId=${chargeId} ${label}`);
  }

  /**
   * 웹훅이 빠져도 재배송비 결제가 PENDING에 남지 않게 하는 매분 확인.
   * 15분보다 오래된 PENDING 청구를 PortOne에 직접 조회해 PAID면 웹훅과 같은 finalizePaid로 확정한다
   * (필요 없어진 결제면 기존 로직대로 기록 뒤 환불). PAID가 아니면 손님이 같은 결제를 다시 시도할 수
   * 있게 그대로 두고, 주문에 더는 필요 없는 오래된 청구만 closeUnneededCharge로 닫는다.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  @AlertOnJobFailure('재배송비 결제 확인')
  async reconcilePendingCharges() {
    if (this.pendingChargeCheckInFlight) {
      this.logger.warn(
        '[OrderChargeScheduler] 이전 재배송비 확인이 아직 진행 중이라 이번 실행을 건너뜁니다.',
      );
      return;
    }
    this.pendingChargeCheckInFlight = true;
    try {
      await this.runReconcilePendingCharges();
    } finally {
      this.pendingChargeCheckInFlight = false;
    }
  }

  private async runReconcilePendingCharges() {
    const nowMs = Date.now();
    const cutoff = new Date(nowMs - PENDING_CHARGE_MIN_AGE_MS);
    const charges = this.firestore.collection('orderCharges');
    // 멈춘 결제는 실패 웹훅이 먼저 와 FAILED로 남은 청구일 수 있어 따로 찾는다.
    const [pending, held] = await Promise.all([
      charges
        .where('status', '==', 'PENDING')
        .where('createdAt', '<', this.firestore.Timestamp.fromDate(cutoff))
        .get(),
      charges.where(PAYMENT_HOLD_STATUS_FIELD, '==', PAYMENT_HELD_STATUS).get(),
    ]);
    const docs = [...new Map([...pending.docs, ...held.docs].map((doc) => [doc.id, doc])).values()];
    if (docs.length === 0) return;

    // 조회한 적 없는 청구부터, 그다음 오래전에 조회한 청구 순으로 상한만큼만 본다.
    const due = docs
      .map((doc: any) => ({ id: String(doc.id), data: doc.data() as Record<string, any> }))
      .filter(({ id, data }) => this.isPendingChargeDue(id, data, nowMs))
      .sort((a, b) => this.providerCheckedAtMs(a.data) - this.providerCheckedAtMs(b.data))
      .slice(0, PENDING_CHARGE_BATCH_LIMIT);
    if (due.length === 0) return;

    const results = await mapWithConcurrency(due, PENDING_CHARGE_CONCURRENCY, ({ id }) =>
      this.reconcilePendingCharge(id),
    );
    const counts = results.reduce<Record<string, number>>((acc, result) => {
      acc[result] = (acc[result] ?? 0) + 1;
      return acc;
    }, {});
    this.logger.log(
      `[OrderChargeScheduler] 재배송비 PENDING 확인 ${due.length}건(대상 ${docs.length}건) ${Object.entries(
        counts,
      )
        .map(([key, value]) => `${key}=${value}`)
        .join(' ')}`,
    );
  }

  /** 오래된 PENDING 청구 한 건을 PortOne 조회로 수렴시킨다. 오류를 밖으로 던지지 않는다. */
  async reconcilePendingCharge(chargeId: string): Promise<PendingChargeCheckResult> {
    const paymentId = `${PAYMENT_ID_PREFIX}${chargeId}`;
    const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);
    // PENDING 확인과 조회 시각 기록을 한 트랜잭션에서 해 겹친 실행·여러 서버가 같은 청구를
    // 간격 안에 다시 조회하지 않게 한다. status·updatedAt은 건드리지 않는다.
    const claim: { charge: Record<string, any> } | null = await this.firestore.runTransaction(
      async (tx) => {
        const snap = await tx.get(chargeRef);
        if (!snap.exists) return null;
        const charge = snap.data() as Record<string, any>;
        const nowMs = Date.now();
        if (!this.isPendingChargeDue(chargeId, charge, nowMs)) return null;
        tx.update(chargeRef, { [PROVIDER_CHECK_FIELD]: nowMs });
        return { charge };
      },
    );
    if (!claim) return 'skipped';

    let paymentData: PaymentData;
    let closed: Record<string, unknown> | undefined;
    try {
      ({ paymentData, closed } = await this.readProviderPayment(chargeId, paymentId));
    } catch (error) {
      if (
        error instanceof PortoneError &&
        error.status === 404 &&
        error.type === 'PAYMENT_NOT_FOUND'
      ) {
        // 결제창을 연 적이 없는 청구다. 돈이 없으므로 PAID가 아닌 경우와 같게 다룬다.
        return this.settleUnpaidPendingCharge(chargeId, paymentId, 'NOT_FOUND');
      }
      if (error instanceof ProviderCancellationNotSettledError) {
        // 청구가 아직 PENDING이면 다음 간격에 다시 본다.
        this.logPendingChargeError('결제사 취소 처리 보류', chargeId, error);
        return 'finalize_failed';
      }
      this.logPendingChargeError('결제 조회 보류', chargeId, error);
      await this.recordChargeLookupFailure(chargeId, claim.charge, error);
      return 'lookup_failed';
    }

    // 결제사에서 취소된 청구는 조회할 때 이미 처리했다.
    if (closed) {
      if (closed['status'] === 'FAILED') return 'failed';
      return closed['reason'] === CHARGE_REVERSED_REASON ? 'reversed' : 'already_processed';
    }
    if (paymentData.status !== 'PAID') {
      return this.settleUnpaidPendingCharge(chargeId, paymentId, paymentData.status);
    }
    try {
      // 웹훅과 같은 확정 경로다. 상태·식별자·금액 검증, 필요 없는 결제의 기록 뒤 환불,
      // 그리고 상점·통화·채널 검증이 그대로 적용되고 웹훅과 겹쳐도 트랜잭션 상태 확인으로 한 번만 반영된다.
      const outcome = await this.finalizePaid(chargeId, paymentId, paymentData);
      return outcome['reason'] === PAYMENT_ON_HOLD_REASON ? 'held' : 'finalized';
    } catch (error) {
      this.logPendingChargeError('확정 보류', chargeId, error);
      return 'finalize_failed';
    }
  }

  private async settleUnpaidPendingCharge(
    chargeId: string,
    paymentId: string,
    providerStatus: string,
  ): Promise<PendingChargeCheckResult> {
    if (providerStatus !== 'NOT_FOUND' && !PROVIDER_NO_MONEY_STATUSES.has(providerStatus)) {
      return 'left_pending';
    }
    try {
      const result = await this.closeUnneededCharge(chargeId, paymentId);
      return result['status'] === 'FAILED' ? 'failed' : 'left_pending';
    } catch (error) {
      this.logPendingChargeError('실패 기록 보류', chargeId, error);
      return 'left_pending';
    }
  }

  private isPendingChargeDue(chargeId: string, charge: Record<string, any>, nowMs: number) {
    const awaitsPayment =
      charge['status'] === 'PENDING' || (charge['status'] === 'FAILED' && isPaymentHeld(charge));
    if (
      !awaitsPayment ||
      charge['type'] !== 'REDELIVERY_FEE' ||
      charge['portonePaymentId'] !== `${PAYMENT_ID_PREFIX}${chargeId}`
    ) {
      return false;
    }
    const createdAtMs = toMillis(charge['createdAt']);
    if (createdAtMs === null || nowMs - createdAtMs < PENDING_CHARGE_MIN_AGE_MS) return false;
    const interval =
      nowMs - chargePaymentActivityMs(charge) >= PENDING_CHARGE_SLOW_RECHECK_AFTER_MS
        ? PENDING_CHARGE_SLOW_RECHECK_MS
        : PENDING_CHARGE_RECHECK_MS;
    return nowMs - this.providerCheckedAtMs(charge) >= interval;
  }

  private providerCheckedAtMs(charge: Record<string, any>) {
    const value = charge[PROVIDER_CHECK_FIELD];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }

  /**
   * 본 결제 scheduler와 같은 PAYMENT_LOOKUP_FAILED 운영 기록. 청구마다 같은 키로 합쳐지고,
   * 새로 열릴 때만 알린다. 같은 청구는 조회 간격(5분·1시간)마다만 다시 조회하므로 매분 쌓이지 않는다.
   */
  private async recordChargeLookupFailure(
    chargeId: string,
    charge: Record<string, any>,
    error: unknown,
  ) {
    if (!this.issueWriter) return;
    try {
      await this.issueWriter.createOrMergeIssue({
        storeId: String(charge['storeId'] ?? ''),
        orderId: String(charge['orderId'] ?? ''),
        paymentId: null,
        chargeId,
        type: 'PAYMENT_LOOKUP_FAILED',
        severity: 'critical',
        title: '재배송비 결제 조회 실패',
        message: '재배송비 결제 상태를 확인하지 못해 운영 확인이 필요합니다.',
        idempotencyKey: `charge-payment-lookup-failed:${chargeId}`,
        latestSnapshot: {
          chargeStatus: 'PENDING',
          failureStage: 'charge_payment_lookup',
          providerStatus: error instanceof PortoneError ? error.status : null,
          providerType:
            error instanceof PortoneError ? String(error.type).slice(0, 80) : 'networkError',
        },
      });
    } catch (recordError) {
      this.logPendingChargeError('운영 기록 실패', chargeId, recordError);
    }
  }

  private logPendingChargeError(stage: string, chargeId: string, error: unknown) {
    const label =
      error instanceof PortoneError
        ? `status=${error.status} type=${error.type}`
        : `error=${error instanceof Error ? error.message.replace(/[\r\n\t]/g, ' ').slice(0, 300) : 'unknown'}`;
    this.logger.error(`[OrderChargeScheduler] ${stage} chargeId=${chargeId} ${label}`);
  }

  /**
   * 주문의 PAID 재배송비를 환불하고, 끝난 뒤에도 PAID로 남은 재배송비 수를 돌려준다.
   * 다른 시도가 환불 중(claim_in_flight)이거나 결과가 불확실해 멈춘(UNKNOWN) 청구는 PAID로 남으므로,
   * 호출 측은 이 값이 0일 때만 주문 취소를 완료한다.
   */
  async refundByOrderId(orderId: string, reason: string): Promise<{ unsettledCount: number }> {
    const paidCharges = () =>
      this.firestore
        .collection('orderCharges')
        .where('orderId', '==', orderId)
        .where('status', '==', 'PAID')
        .get();
    const snap = await paidCharges();
    if (snap.docs.length === 0) return { unsettledCount: 0 };
    await Promise.all(snap.docs.map((doc) => this.refundCharge(doc.ref, { reason })));
    const remaining = await paidCharges();
    return { unsettledCount: remaining.docs.length };
  }

  /**
   * 10분 작업이 멈춘 재배송비 환불 한 건을 이어받는다. 웹훅 재전송이 환불을 이어 가는 재배송비만 대상이고,
   * 취소가 진행 중이며 아직 CANCELLED가 아닌 주문의 재배송비는 그 취소 소유자가 끝내므로 제외한다. 이어받은
   * 횟수가 상한에 닿으면 요청하지 않고 PortOne을 한 번 더 읽어, 이미 취소됐으면 끝내고 아니면 사람에게 넘긴다.
   */
  async resumeStoppedRefund(
    chargeId: string,
    options: { autoRetryLimit: number },
  ): Promise<ChargeRefundRunResult> {
    return this.refundCharge(this.firestore.doc(`orderCharges/${chargeId}`), options);
  }

  /** 운영자가 다시 시도한 재배송비 한 건만 환불한다. 환불해야 하는 재배송비가 아니면 아무것도 쓰지 않는다. */
  async retryRefund(chargeId: string, reason: string): Promise<ChargeRefundRunResult> {
    return this.refundCharge(this.firestore.doc(`orderCharges/${chargeId}`), {
      reason,
      verifyTarget: true,
    });
  }

  private async finalizePaid(chargeId: string, paymentId: string, paymentData: PaymentData) {
    const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);
    const mismatch = findPortonePaymentContextMismatch(paymentData, this.paymentContextPolicy);
    // Retry purity: the post-transaction decision must come only from the
    // committed attempt's return value. An outer `let result` would leak an
    // aborted attempt's decision across OCC retry.
    const result: ChargeFinalizeDecision =
      await this.firestore.runTransaction(async (tx) => {
        const chargeSnap = await tx.get(chargeRef);
        if (!chargeSnap.exists) return { ok: false, reason: 'charge_not_found' };
        const charge = chargeSnap.data() as Record<string, any>;
        // 이미 환불까지 끝난 결제의 Transaction.Paid 재전송은 처리 완료로 답해
        // PortOne이 재시도를 멈추게 한다.
        if (charge['status'] === 'REFUNDED' || charge['refundedAt']) {
          return { ok: true, reason: 'already_processed' };
        }
        if (charge['status'] === 'PAID') {
          // A PAID charge on a cancelled/cancelling order must not stay
          // captured; a redelivered webhook resumes the claim-based refund.
          const paidOrderSnap = await tx.get(this.firestore.doc(`orders/${charge['orderId']}`));
          const paidOrder = paidOrderSnap.exists
            ? (paidOrderSnap.data() as Record<string, any>)
            : null;
          const target = continuedChargeRefund(paidOrder, charge, chargeId);
          return target.kind === 'refund'
            ? { ok: true, reason: 'already_processed', refundReason: target.reason }
            : { ok: true, reason: 'already_processed' };
        }
        // 실패 웹훅이 먼저 와 FAILED가 된 청구도 PortOne이 PAID를 확정하면 실제 결제다.
        if (
          !['PENDING', 'FAILED'].includes(charge['status']) ||
          charge['type'] !== 'REDELIVERY_FEE' ||
          charge['portonePaymentId'] !== paymentId ||
          paymentData.status !== 'PAID' ||
          // 운영에서는 상점·통화·채널 판정이 금액보다 먼저다. 비운영은 어느 쪽이 달라도 확정하지 않고 그대로 둔다.
          (mismatch
            ? !this.paymentContextPolicy.production
            : paymentData.amount.total !== charge['amount'])
        ) {
          throw new BadRequestException('재배송비 결제 정보가 일치하지 않습니다.');
        }
        // 결제사에서 이미 전액 취소됐다. 늦게 온 PAID 응답으로 확정하거나 환불하지 않는다.
        if (isProviderCancelled(charge)) return { ok: true, reason: PROVIDER_CANCELLED_REASON };

        const orderSnap = await tx.get(this.firestore.doc(`orders/${charge['orderId']}`));
        const order = orderSnap.data() as Record<string, any> | undefined;
        if (orderSnap.exists && order?.['storeId'] !== charge['storeId']) {
          throw new BadRequestException('재배송비 결제 정보가 일치하지 않습니다.');
        }
        const now = this.firestore.Timestamp.now();
        const issueTarget = {
          storeId: String(charge['storeId'] ?? ''),
          orderId: String(charge['orderId'] ?? ''),
          chargeId,
          portonePaymentId: paymentId,
        };
        if (mismatch?.action === 'hold') {
          return {
            ok: false,
            reason: PAYMENT_ON_HOLD_REASON,
            hold: {
              ...holdPaymentInTransaction(tx, chargeRef, charge, mismatch, now),
              issue: heldPaymentIssue({ ...issueTarget, mismatch }),
            },
          };
        }
        const releaseHold = await preparePaymentHoldRelease(
          this.firestore,
          tx,
          chargeRef,
          charge,
          paymentId,
          now,
        );
        const paidUpdate = {
          status: 'PAID',
          portoneTransactionId: paymentData.transactionId,
          payMethod: paymentData.method?.type ?? null,
          paidAt: now,
          failedAt: null,
          updatedAt: now,
        };
        if (mismatch) {
          // 받을 수 없는 결제다. 환불할 결제로 기록하고 환불한다. 이 표시가 있는 청구로는 재배송을 재개하지 않는다.
          const staged = await this.issueWriter?.stageIssue(
            refundedPaymentIssue({ ...issueTarget, mismatch }),
            tx,
            { keepClosed: true },
          );
          staged?.write();
          // 멈춤은 여기서 풀지 않는다. 환불 요청 직전에 다시 읽어 허가할 때 끝낸다.
          tx.update(chargeRef, {
            ...paidUpdate,
            // 청구 금액과 다르게 결제됐어도 결제된 금액 전부를 돌려준다.
            paymentContextMismatch: { field: mismatch.field, amount: paymentData.amount.total },
            refundClaim: createReadyChargeRefundClaim(now),
          });
          return {
            ok: false,
            reason: MISMATCHED_CHARGE_REASON,
            refundReason: MISMATCHED_CHARGE_REFUND_REASON,
            refundIssue: staged,
          };
        }
        releaseHold();
        if (isOrderCancelledOrCancelling(order)) {
          // The customer completed payment after the order was cancelled (or
          // while cancellation is in progress). Record the provider-confirmed
          // payment and refund it instead of applying it to a cancelled order.
          tx.update(chargeRef, { ...paidUpdate, refundClaim: createReadyChargeRefundClaim(now) });
          return {
            ok: true,
            status: 'PAID',
            reason: 'cancelled_order_refund',
            refundReason: CANCELLED_ORDER_CHARGE_REFUND_REASON,
          };
        }
        if (
          !orderSnap.exists ||
          !CHARGE_PAYABLE_ORDER_STATUSES.includes(order?.['status']) ||
          !isCurrentRedeliveryPaymentRequired({ ...order, id: charge['orderId'] }) ||
          !isCurrentRedeliveryChargeLinked(
            { ...order, id: charge['orderId'] },
            charge,
            chargeId,
          )
        ) {
          // 승인된 돈인데 현재 보류에 필요 없는 결제다(주문 없음·보류 해소·다른 보류로 교체·배송 재개 뒤).
          // 400으로 끝내면 결제만 되고 기록·환불이 남지 않으므로 결제를 기록하고 환불한다.
          tx.update(chargeRef, {
            ...paidUpdate,
            unneededPaidAt: now,
            refundClaim: createReadyChargeRefundClaim(now),
          });
          return {
            ok: true,
            status: 'PAID',
            reason: 'unneeded_charge_refund',
            refundReason: UNNEEDED_CHARGE_REFUND_REASON,
          };
        }
        tx.update(chargeRef, paidUpdate);
        return { ok: true, status: 'PAID', paidAlert: redeliveryFeePaidAlert(order, charge) };
      });
    const { refundReason, refundIssue, hold, paidAlert, ...response } = result;
    if (refundIssue) this.issueWriter?.alertIfOpened(refundIssue, REFUNDED_PAYMENT_ALERT_KEY);
    if (hold?.needsRecord && mismatch && this.issueWriter) {
      await recordPaymentHold(
        this.firestore,
        this.issueWriter,
        chargeRef,
        mismatch.field,
        hold.issue,
        hold.recorded,
      );
    }
    // 새 주문 알림과 같이 결제 응답을 기다리게 하지 않는다. send는 throw하지 않는다.
    if (paidAlert) void this.opsAlert?.send(paidAlert);
    if (refundReason) {
      const refund = await this.refundCharge(chargeRef, { reason: refundReason });
      if (refund === 'held') return { ok: false, reason: PAYMENT_ON_HOLD_REASON };
      if (refund === 'claim_in_flight' || refund === 'claim_unreadable') {
        // 다른 시도가 claim을 잡은 뒤 환불 POST나 UNKNOWN 기록 전에 멈췄거나, 환불 표시를 읽을 수 없다.
        // 끝난 환불로 답하지 않고 재시도 가능한 응답을 준다. 멈춘 claim은 만료되면 PortOne 재전송이나 10분
        // 작업이 이어받아 끝낸다.
        throw new ServiceUnavailableException(
          '재배송비 환불이 아직 끝나지 않았습니다. 잠시 후 다시 시도해 주세요.',
        );
      }
    }
    return response;
  }

  /**
   * 결제사가 전액 취소한 결제를 끝낸다. 취소 사실, 멈춤 해제와 그 운영 기록 닫기, FAILED로 닫기를 한 트랜잭션에
   * 남긴다. 이미 PAID로 기록된 청구는 상태를 바꾸지 않고 취소 사실만 남긴다. 우리가 환불하는 청구가 아니면
   * 결제사 쪽 되돌림이므로 같은 트랜잭션에서 운영 기록도 만든다.
   */
  private async closeProviderCancelled(
    chargeId: string,
    paymentId: string,
  ): Promise<Record<string, unknown>> {
    const now = this.firestore.Timestamp.now();
    const { issue, ...response } = await this.firestore.runTransaction<
      Record<string, unknown> & { issue?: StagedOperationIssue | null }
    >(async (tx) => {
      const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);
      const snap = await tx.get(chargeRef);
      if (!snap.exists) return { ok: false, reason: 'charge_not_found' };
      const charge = snap.data() as Record<string, any>;
      if (charge['portonePaymentId'] !== paymentId) {
        throw new BadRequestException('재배송비 결제 정보가 일치하지 않습니다.');
      }
      if (!['PENDING', 'FAILED', 'PAID'].includes(charge['status'])) {
        return { ok: true, reason: 'already_processed' };
      }
      // 환불 표시가 있거나 취소(진행 중) 주문의 재배송비면 우리가 돌려주는 돈이다.
      let reversal: CreateOperationIssueInput | undefined;
      if (charge['status'] === 'PAID' && charge['refundClaim'] == null) {
        const orderSnap = await tx.get(this.firestore.doc(`orders/${charge['orderId']}`));
        const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
        if (!isOrderCancelledOrCancelling(order)) {
          reversal = chargeReversalIssue(chargeId, charge, order);
        }
      }
      const releaseHold = await preparePaymentHoldRelease(
        this.firestore,
        tx,
        chargeRef,
        charge,
        paymentId,
        now,
      );
      const staged =
        reversal && this.issueWriter
          ? await recordReversalInTransaction(this.issueWriter, tx, reversal)
          : null;
      markProviderCancelled(tx, chargeRef, charge, now);
      releaseHold();
      if (reversal) return { ok: true, reason: CHARGE_REVERSED_REASON, issue: staged };
      if (charge['status'] !== 'PENDING') return { ok: true, reason: 'already_processed' };
      tx.update(chargeRef, { status: 'FAILED', failedAt: now, updatedAt: now });
      return { ok: true, status: 'FAILED' };
    });
    if (issue) this.issueWriter?.alertIfOpened(issue);
    return response;
  }

  /** 돈이 잡혀 있지 않은 청구를 FAILED로 닫는다. 손님이 마지막으로 결제하려 한 지 24시간이 지났고 주문에 더는 필요 없는 청구만 닫는다. */
  private async closeUnneededCharge(chargeId: string, paymentId: string) {
    const activeBeforeMs = Date.now() - UNNEEDED_CHARGE_FAIL_MIN_AGE_MS;
    // Retry purity: the post-transaction decision must come only from the
    // committed attempt's return value. An outer `let result` would leak an
    // aborted attempt's decision across OCC retry.
    const result: Record<string, unknown> =
      await this.firestore.runTransaction(async (tx) => {
        const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);
        const chargeSnap = await tx.get(chargeRef);
        if (!chargeSnap.exists) return { ok: false, reason: 'charge_not_found' };
        const charge = chargeSnap.data() as Record<string, any>;
        if (charge['portonePaymentId'] !== paymentId) {
          throw new BadRequestException('재배송비 결제 정보가 일치하지 않습니다.');
        }
        if (charge['status'] !== 'PENDING') {
          return { ok: true, reason: 'already_processed' };
        }
        // 멈춘 결제는 PAID로 확인된 돈이다. 늦게 온 실패 웹훅이나 조회 결과로 실패 처리하지 않는다.
        if (isPaymentHeld(charge)) return { ok: true, reason: PAYMENT_ON_HOLD_REASON };
        // 매분 작업은 FAILED를 다시 조회하지 않으므로, 손님이 다시 결제할 수 있는 청구는 닫지 않는다.
        const activityMs = chargePaymentActivityMs(charge);
        if (!Number.isFinite(activityMs) || activityMs >= activeBeforeMs) {
          return { ok: true, reason: 'charge_too_recent' };
        }
        const orderSnap = await tx.get(this.firestore.doc(`orders/${charge['orderId']}`));
        const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : undefined;
        if (!this.isChargePermanentlyUnneeded(order, charge, chargeId)) {
          return { ok: true, reason: 'charge_still_needed' };
        }
        const now = this.firestore.Timestamp.now();
        tx.update(chargeRef, { status: 'FAILED', failedAt: now, updatedAt: now });
        return { ok: true, status: 'FAILED' };
      });
    return result;
  }

  /**
   * 다시 필요해질 수 없는 청구인지: 주문이 없거나 취소 완료됐거나, 현재 보류(해소·교체 포함)와
   * 더는 맞지 않는다. 보류 식별자(heldAt)가 바뀌거나 해소된 보류는 되돌아오지 않는다.
   */
  private isChargePermanentlyUnneeded(
    order: Record<string, any> | undefined,
    charge: Record<string, any>,
    chargeId: string,
  ) {
    if (!order) return true;
    if (order['status'] === 'CANCELLED') return true;
    return !isChargeForCurrentHold({ ...order, id: charge['orderId'] }, charge, chargeId);
  }

  private async refundCharge(
    chargeRef: any,
    request: ChargeRefundRequest,
  ): Promise<ChargeRefundRunResult> {
    const token = randomUUID();
    // Retry purity: only the committed attempt's return value may authorize
    // the provider refund. An outer `let claimed` would leak an aborted
    // attempt's decision across OCC retry. See
    // PAYMENT-REFUND-OCC-RETRY-PURITY-CLOSURE-01.
    const claimResult: ChargeRefundClaimOutcome = await this.firestore.runTransaction(
      async (tx): Promise<ChargeRefundClaimOutcome> => {
        const snap: any = await tx.get(chargeRef);
        if (!snap.exists) return { outcome: 'doc_missing' };
        const charge = snap.data() as Record<string, any>;
        if (charge['status'] === 'REFUNDED' || charge['refundedAt']) {
          return { outcome: 'already_handled' };
        }
        if (charge['status'] !== 'PAID') return { outcome: 'already_handled' };
        const marker = this.readRefundMarker(charge);
        const now = this.firestore.Timestamp.now();
        // Immutable payload for the external side effect.
        const payload: ChargeRefundPayload = {
          // 운영 기록과 재시도가 가리킬 대상이라 문서 안의 id가 아니라 실제 문서 ID를 쓴다.
          chargeId: String(chargeRef.id),
          orderId: String(charge['orderId'] ?? ''),
          storeId: String(charge['storeId'] ?? ''),
          portonePaymentId: charge['portonePaymentId'],
          amount: charge['paymentContextMismatch']?.['amount'] ?? charge['amount'],
          contextMismatch: isMismatchedChargePayment(charge),
        };
        const automatic = 'autoRetryLimit' in request;
        const readOrder = async () => {
          if (!payload.orderId) return null;
          const orderSnap = await tx.get(this.firestore.doc(`orders/${payload.orderId}`));
          return orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
        };
        let reason: string;
        if (automatic) {
          const stored = charge['refundClaim'] as Record<string, any> | null | undefined;
          if (!stored) return { outcome: 'not_automatic_target' };
          if (stored['expiresAt'] > Date.now()) return { outcome: 'claim_in_flight' };
          if (stored['autoRetryExhaustedAt']) {
            // 넘긴 뒤 사람의 재시도가 멈추며 남긴 기한이다. 다시 조회되지 않게 비운다.
            tx.update(chargeRef, { refundClaim: { ...stored, expiresAt: null } });
            return { outcome: 'auto_retry_stopped' };
          }
          const order = await readOrder();
          const handOver = { outcome: 'hand_over', token: stored['token'], payload } as const;
          // 주문을 모르면 정상 재배송비인지 가릴 수 없다. 환불하지 않고 사람에게 넘긴다.
          if (typeof order?.['status'] !== 'string') {
            return { ...handOver, failureStage: 'order_missing' };
          }
          // 아직 CANCELLED가 아닌 취소는 그 소유자가 환불까지 끝낸다. 이미 CANCELLED면 취소 표시와 상관없이
          // 이어받는다. 끝난 취소에 늦은 실패 표시가 남아도 아무도 맡지 않는 틈이 생기지 않는다.
          if (order['status'] !== 'CANCELLED' && isOrderCancellationInProgress(order)) {
            return { outcome: 'not_automatic_target' };
          }
          const target = continuedChargeRefund(order, charge, chargeRef.id);
          if (target.kind === 'normal') return { outcome: 'not_automatic_target' };
          if (target.kind === 'unsafe') return { ...handOver, failureStage: target.failureStage };
          if (!isResumableRefundClaim(stored)) {
            return { ...handOver, failureStage: 'ownership_marker' };
          }
          reason = target.reason;
        } else {
          if (request.verifyTarget) {
            const order = await readOrder();
            if (!order || continuedChargeRefund(order, charge, chargeRef.id).kind !== 'refund') {
              return { outcome: 'not_refundable' };
            }
          }
          reason = request.reason;
        }
        if (!marker && charge['refundClaim'] != null) return { outcome: 'claim_unreadable' };
        if (!marker) {
          // Fresh charge refund operation: fix the stable provider
          // idempotency identity now (charge namespace, disjoint from
          // payment-refund). Persisted with the claim; every UNKNOWN retry
          // POST of this operation reuses it while the local token may rotate.
          const providerKey = createPortoneRefundIdempotencyKey('order-charge-refund');
          tx.update(chargeRef, {
            refundClaim: {
              token,
              owner: REFUND_OWNER,
              status: 'CLAIMED' satisfies ChargeRefundClaimStatus,
              providerKey,
              reason,
              expiresAt: Date.now() + REFUND_CLAIM_MS,
              updatedAt: now,
            },
            updatedAt: now,
          });
          return { outcome: 'claimed_fresh', token, providerKey, providerReason: reason, payload };
        }
        if (marker.owner !== REFUND_OWNER) return { outcome: 'already_handled' };
        if (marker.status === 'CLAIMED' && marker.expiresAt > Date.now()) {
          return { outcome: 'claim_in_flight' };
        }
        // Expired CLAIMED or any UNKNOWN: a prior attempt may already have
        // reached the provider, so claimed_retry makes a getPayment readback
        // mandatory before any refund POST. The local token is reissued, but
        // the provider idempotency identity is preserved. 실행 중에는 CLAIMED로
        // 두어 응답이 늦는 동안 다른 호출이 끼어들지 못하게 하고, 실패하거나 결과가
        // 불명확해진 뒤에만 UNKNOWN으로 바꾼다(persistUncertainRefund).
        // (Legacy claims without a key predate 28B and their prior POST, if
        // any, was unkeyed, so minting one at takeover is safe.)
        const providerKey =
          marker.providerKey ?? createPortoneRefundIdempotencyKey('order-charge-refund');
        // 같은 키의 재요청은 본문도 같아야 하므로 그 키로 처음 보낸 사유를 그대로 쓴다.
        // 사유가 없는 예전 claim은 본 결제 환불처럼 이번 사유를 저장하고 이후 그 사유로 고정한다.
        const providerReason = marker.reason ?? reason;
        const exhausted = automatic && marker.autoRetryCount >= request.autoRetryLimit;
        tx.update(chargeRef, {
          refundClaim: {
            ...charge['refundClaim'],
            token,
            owner: REFUND_OWNER,
            status: 'CLAIMED' satisfies ChargeRefundClaimStatus,
            providerKey,
            reason: providerReason,
            ...(automatic && !exhausted ? { autoRetryCount: marker.autoRetryCount + 1 } : {}),
            expiresAt: Date.now() + REFUND_CLAIM_MS,
            updatedAt: now,
          },
          updatedAt: now,
        });
        return {
          outcome: exhausted ? 'readback_only' : 'claimed_retry',
          token,
          providerKey,
          providerReason,
          payload,
        };
      },
    );
    if (
      claimResult.outcome === 'claim_in_flight' ||
      claimResult.outcome === 'claim_unreadable' ||
      claimResult.outcome === 'auto_retry_stopped' ||
      claimResult.outcome === 'not_automatic_target' ||
      claimResult.outcome === 'not_refundable'
    ) {
      return claimResult.outcome;
    }
    if (claimResult.outcome === 'hand_over') {
      const { payload, failureStage, token: storedToken } = claimResult;
      return this.handOverToOperator(chargeRef, payload, failureStage, storedToken);
    }
    if (claimResult.outcome === 'already_handled' || claimResult.outcome === 'doc_missing') {
      return 'handled';
    }

    const charge = claimResult.payload;
    const claimToken = claimResult.token;
    const { providerKey, providerReason } = claimResult;
    if (claimResult.outcome === 'readback_only') {
      if (await this.isCancelledAtProvider(charge)) {
        await this.completeAfterReadback(chargeRef, charge, providerReason, claimToken, providerKey);
        return 'handled';
      }
      return this.handOverToOperator(chargeRef, charge, 'auto_retry_stopped', claimToken);
    }
    if (claimResult.outcome === 'claimed_retry' || charge.contextMismatch) {
      const reconciled = await this.reconcileUncertainRefund(
        chargeRef,
        charge,
        providerReason,
        claimToken,
        providerKey,
        'autoRetryLimit' in request,
      );
      if (reconciled === 'held') return 'held';
      if (reconciled !== 'proceed') return 'handled';
    }
    const permission = await this.permitRefundRequest(chargeRef, charge, claimToken, providerKey);
    if (permission === 'ownership_lost') return 'handled';
    if (permission === 'provider_cancelled') {
      // 그 사이 결제사에서 전액 취소됐다. 요청하지 않고 이 환불을 끝낸다.
      await this.completeAfterReadback(chargeRef, charge, providerReason, claimToken, providerKey);
      return 'handled';
    }

    try {
      await this.portone.refund(
        charge.portonePaymentId,
        charge.amount,
        providerReason,
        providerKey,
      );
    } catch (error) {
      // Provider result UNKNOWN: never blind-release; persist uncertainty and
      // fail closed so the next attempt must read back provider state first.
      await this.persistUncertainRefund(chargeRef, charge, claimToken, providerKey, 'provider_refund');
      throw error;
    }
    try {
      await this.completeRefund(chargeRef, claimToken, providerReason);
    } catch (error) {
      // Provider POST already started; local persistence failure leaves the
      // outcome uncertain. Never blind-release.
      await this.persistUncertainRefund(
        chargeRef,
        charge,
        claimToken,
        providerKey,
        'local_completion',
      );
      throw error;
    }
    return 'handled';
  }

  private async isCancelledAtProvider(charge: ChargeRefundPayload): Promise<boolean> {
    try {
      const { closed } = await this.readProviderPayment(charge.chargeId, charge.portonePaymentId);
      return closed !== undefined;
    } catch {
      return false;
    }
  }

  /**
   * 10분 작업이 더 이어받지 않고 사람에게 넘긴다. 이때는 닫힌 운영 기록도 다시 열어 알린다. 넘긴 표시
   * (autoRetryExhaustedAt)가 있으면 기록을 건드리지 않으므로, 그 뒤 사람이 닫은 기록은 다시 열리지 않는다.
   * 표시의 키·사유는 그대로 두고 기한만 비워 다시 조회되지 않게 한다. 그 사이 소유자가 바뀌었으면 쓰지 않는다.
   */
  private async handOverToOperator(
    chargeRef: any,
    charge: ChargeRefundPayload,
    failureStage: ChargeRefundHandOverStage,
    token: unknown,
  ): Promise<ChargeRefundRunResult> {
    const readStopped = async (tx: { get(ref: any): Promise<any> }) => {
      const fresh = ((await tx.get(chargeRef)).data() ?? {}) as Record<string, any>;
      const stored = fresh['refundClaim'] as Record<string, any> | null | undefined;
      return fresh['status'] === 'PAID' &&
        stored &&
        stored['token'] === token &&
        !stored['autoRetryExhaustedAt']
        ? stored
        : null;
    };
    await this.issueWriter?.createOrMergeIssue(this.refundIssue(charge, failureStage), undefined, {
      precondition: async (tx) => (await readStopped(tx)) !== null,
    });
    await this.firestore.runTransaction(async (tx) => {
      const stored = await readStopped(tx);
      if (!stored) return;
      const now = this.firestore.Timestamp.now();
      tx.update(chargeRef, {
        refundClaim: { ...stored, expiresAt: null, autoRetryExhaustedAt: now },
        updatedAt: now,
      });
    });
    return 'auto_retry_stopped';
  }

  /**
   * UNKNOWN retry must reconcile via provider readback before any refund POST.
   * Terminal CANCELLED converges locally with zero additional POST.
   * Still-PAID proceeds to the pre-request permission (permitRefundRequest).
   * Anything else fails closed with zero POST.
   */
  private async reconcileUncertainRefund(
    chargeRef: any,
    charge: ChargeRefundPayload,
    reason: string,
    token: string,
    providerKey: string,
    automatic: boolean,
  ): Promise<'proceed' | 'already_handled' | 'held'> {
    let providerState: Record<string, any>;
    try {
      const read = await this.readProviderPayment(charge.chargeId, charge.portonePaymentId);
      providerState = read.paymentData as Record<string, any>;
    } catch (error) {
      await this.persistUncertainRefund(chargeRef, charge, token, providerKey, 'provider_readback');
      throw error;
    }
    if (providerState?.['status'] === 'CANCELLED') {
      // Provider already terminal: converge locally, never re-POST.
      await this.completeAfterReadback(chargeRef, charge, reason, token, providerKey);
      return 'already_handled';
    }
    if (charge.contextMismatch && providerState?.['status'] === 'PAID') {
      const mismatch = findPortonePaymentContextMismatch(providerState, this.paymentContextPolicy);
      if (mismatch?.action === 'hold') {
        const held = await this.holdChargeRefund(chargeRef, charge, token, mismatch, automatic);
        return held ? 'held' : 'already_handled';
      }
    }
    const providerTotal = (providerState?.['amount'] as { total?: unknown } | undefined)?.[
      'total'
    ];
    const providerId = providerState?.['id'];
    if (
      providerState?.['status'] !== 'PAID' ||
      providerTotal !== charge.amount ||
      (providerId !== undefined && providerId !== charge.portonePaymentId)
    ) {
      const error = new Error('PortOne 결제 상태를 확정할 수 없어 환불을 중단합니다.');
      await this.persistUncertainRefund(chargeRef, charge, token, providerKey, 'provider_readback');
      throw error;
    }
    return 'proceed';
  }

  /**
   * PortOne에 환불을 요청하기 바로 전에 항상 부른다. 이 시도가 아직 소유자이고 결제사 취소가 기록되지 않았을 때만
   * 허가한다.
   */
  private async permitRefundRequest(
    chargeRef: any,
    charge: ChargeRefundPayload,
    token: string,
    providerKey: string,
  ): Promise<'granted' | 'ownership_lost' | 'provider_cancelled'> {
    try {
      return await this.firestore.runTransaction(async (tx) => {
        const snap: any = await tx.get(chargeRef);
        if (!snap.exists) return 'ownership_lost';
        const fresh = snap.data() as Record<string, any>;
        const marker = this.readRefundMarker(fresh);
        if (marker?.token !== token || marker?.owner !== REFUND_OWNER) return 'ownership_lost';
        if (isProviderCancelled(fresh)) return 'provider_cancelled';
        // 멈춰 있었으면 요청을 허가하면서 멈춤을 끝낸다.
        const releaseHold = await preparePaymentHoldRelease(
          this.firestore,
          tx,
          chargeRef,
          fresh,
          charge.portonePaymentId,
          this.firestore.Timestamp.now(),
        );
        releaseHold();
        return 'granted';
      });
    } catch (error) {
      await this.persistUncertainRefund(chargeRef, charge, token, providerKey, 'provider_readback');
      throw error;
    }
  }

  /**
   * 요청 직전에 우리 결제인지 모르게 된 환불을 멈춘다. 키와 사유는 그대로 두고 다음 확인이 다시 읽어 이어 간다.
   * 요청하지 않았으므로 주기 작업이 이번에 센 자동 재시도 횟수를 되돌린다. 소유권을 잃었으면 false다.
   */
  private async holdChargeRefund(
    chargeRef: any,
    charge: ChargeRefundPayload,
    token: string,
    mismatch: PortonePaymentContextMismatch,
    automatic: boolean,
  ): Promise<boolean> {
    const now = this.firestore.Timestamp.now();
    const decision = await this.firestore.runTransaction(async (tx) => {
      const snap: any = await tx.get(chargeRef);
      const fresh = (snap.exists ? snap.data() : {}) as Record<string, any>;
      const marker = this.readRefundMarker(fresh);
      if (marker?.token !== token) return null;
      const hold = holdPaymentInTransaction(tx, chargeRef, fresh, mismatch, now);
      tx.update(chargeRef, {
        refundClaim: {
          ...fresh['refundClaim'],
          status: 'UNKNOWN' satisfies ChargeRefundClaimStatus,
          autoRetryCount: Math.max(0, marker.autoRetryCount - (automatic ? 1 : 0)),
          expiresAt: fresh['refundClaim']['autoRetryExhaustedAt']
            ? null
            : Date.now() + REFUND_CLAIM_MS,
          updatedAt: now,
        },
      });
      return hold;
    });
    if (!decision) return false;
    if (decision.needsRecord && this.issueWriter) {
      await recordPaymentHold(
        this.firestore,
        this.issueWriter,
        chargeRef,
        mismatch.field,
        heldPaymentIssue({
          storeId: charge.storeId,
          orderId: charge.orderId,
          chargeId: charge.chargeId,
          portonePaymentId: charge.portonePaymentId,
          mismatch,
        }),
        decision.recorded,
      );
    }
    return true;
  }

  /** PortOne에서 이미 취소된 결제의 기록을 맞춘다. 실패하면 기한을 기다리지 않고 다시 할 수 있게 UNKNOWN으로 둔다. */
  private async completeAfterReadback(
    chargeRef: any,
    charge: ChargeRefundPayload,
    reason: string,
    token: string,
    providerKey: string,
  ): Promise<void> {
    try {
      await this.completeRefund(chargeRef, token, reason);
    } catch (error) {
      await this.persistUncertainRefund(chargeRef, charge, token, providerKey, 'local_completion');
      throw error;
    }
  }

  private async completeRefund(chargeRef: any, token: string, reason: string) {
    await this.firestore.runTransaction(async (tx) => {
      const snap: any = await tx.get(chargeRef);
      if (this.readRefundMarker(snap.data() as Record<string, any>)?.token !== token) return;
      // Ownership re-verified inside the committing transaction; a stale
      // token (loser) writes nothing and authorizes no side effect.
      if ((snap.data() as Record<string, any>)?.['refundClaim']?.['token'] !== token) return;
      const now = this.firestore.Timestamp.now();
      const charge = snap.data() as Record<string, any>;
      const releaseHold = await preparePaymentHoldRelease(
        this.firestore,
        tx,
        chargeRef,
        charge,
        String(charge['portonePaymentId']),
        now,
      );
      releaseHold();
      tx.update(chargeRef, {
        status: 'REFUNDED',
        refundedAt: now,
        refundReason: reason,
        refundClaim: null,
        updatedAt: now,
      });
    });
  }

  private async persistUncertainRefund(
    chargeRef: any,
    charge: ChargeRefundPayload,
    token: string,
    providerKey: string,
    failureStage: 'provider_refund' | 'provider_readback' | 'local_completion',
  ): Promise<void> {
    const now = this.firestore.Timestamp.now();
    await this.firestore.runTransaction(async (tx) => {
      const snap: any = await tx.get(chargeRef);
      if (!snap.exists) return;
      const fresh = snap.data() as Record<string, any>;
      const marker = this.readRefundMarker(fresh);
      if (marker?.token !== token) return;
      tx.update(chargeRef, {
        refundClaim: {
          ...fresh['refundClaim'],
          token,
          owner: REFUND_OWNER,
          status: 'UNKNOWN' satisfies ChargeRefundClaimStatus,
          // Preserve the operation's provider identity across UNKNOWN
          // persistence so every retry POST reuses the first POST's key.
          providerKey: marker?.providerKey ?? providerKey,
          reason: marker.reason,
          // 사람에게 넘긴 환불은 다시 실패해도 10분 작업의 조회에 걸리지 않게 둔다.
          expiresAt: fresh['refundClaim']['autoRetryExhaustedAt']
            ? null
            : Date.now() + REFUND_CLAIM_MS,
          updatedAt: now,
        },
        updatedAt: now,
      });
    });
    await this.issueWriter?.createOrMergeIssue(this.refundIssue(charge, failureStage));
  }

  private refundIssue(
    charge: ChargeRefundPayload,
    failureStage:
      | 'provider_refund'
      | 'provider_readback'
      | 'local_completion'
      | ChargeRefundHandOverStage,
  ) {
    // 환불을 요청하지 않고 넘긴 경우. 이미 요청했는지와 섞이지 않게 문구를 나눈다.
    const notRequested = ['order_missing', 'charge_mismatch', 'charge_in_use'].includes(
      failureStage,
    );
    // 판매자 운영 화면은 매장 범위로 기록을 보여 주므로 charge의 storeId로 남긴다.
    // 본 결제(payments) 문서가 아니므로 paymentId는 비우고 chargeId로 재시도 대상을 가리킨다.
    return {
      storeId: charge.storeId,
      orderId: charge.orderId,
      paymentId: null,
      chargeId: charge.chargeId,
      type: 'AUTO_REFUND_FAILED',
      severity: 'critical',
      title: notRequested ? '재배송비 환불 여부 확인 필요' : '재배송비 환불 결과 불명확',
      message: notRequested
        ? '환불해야 하는 재배송비인지 확인하지 못해 자동으로 환불하지 않았습니다. 주문과 결제사 결제를 확인하세요.'
        : '재배송비 환불 요청 결과를 확정하지 못해 blind 재시도 없이 운영 확인이 필요합니다.',
      idempotencyKey: `auto-charge-refund-failed:${charge.orderId}:${charge.chargeId}`,
      latestSnapshot: {
        chargeStatus: 'UNKNOWN',
        failureStage,
      },
    };
  }

  private readRefundMarker(charge: Record<string, any>): {
    token: string;
    owner: string;
    status: ChargeRefundClaimStatus;
    providerKey: string | null;
    reason: string | null;
    expiresAt: number;
    autoRetryCount: number;
  } | null {
    const marker = charge['refundClaim'] as Record<string, any> | null | undefined;
    if (!marker || typeof marker !== 'object') return null;
    if (typeof marker['token'] !== 'string' || marker['token'].length === 0) return null;
    const status: ChargeRefundClaimStatus =
      marker['status'] === 'UNKNOWN' || marker['status'] === 'READY' ? marker['status'] : 'CLAIMED';
    const owner = typeof marker['owner'] === 'string' ? marker['owner'] : REFUND_OWNER;
    const providerKey =
      typeof marker['providerKey'] === 'string' && marker['providerKey'].length > 0
        ? marker['providerKey']
        : null;
    const expiresAt = typeof marker['expiresAt'] === 'number' ? marker['expiresAt'] : 0;
    // 빈 문자열도 처음 보낸 사유다. 같은 키에는 그대로 다시 보낸다.
    const reason = typeof marker['reason'] === 'string' ? marker['reason'] : null;
    const autoRetryCount =
      typeof marker['autoRetryCount'] === 'number' ? marker['autoRetryCount'] : 0;
    return { token: marker['token'], owner, status, providerKey, reason, expiresAt, autoRetryCount };
  }

  private chargeIdFromPaymentId(paymentId: string) {
    if (!this.isOrderChargePaymentId(paymentId)) {
      throw new BadRequestException('재배송비 결제 식별자가 올바르지 않습니다.');
    }
    return paymentId.slice(PAYMENT_ID_PREFIX.length);
  }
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

// 고정 개수 worker가 items를 순서대로 나눠 처리하고 결과를 같은 순서로 돌려준다.
// handler는 오류를 던지지 않는다(한 건의 실패가 나머지를 막지 않게 호출부가 결과로 바꾼다).
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  handler: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await handler(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
