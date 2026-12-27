import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import {
  operationIssueId,
  OperationIssueWriterService,
} from '../operations/operation-issue-writer.service';
import { isPaymentRefunded } from '../orders/_lib/unrefunded-payment';
import { RetentionService } from '../retention/retention.service';
import { createPortoneRefundIdempotencyKey, PortoneClient } from './portone.client';
import { textField } from '../common/text-field';
import {
  FINALIZATION_REFUND_PROVIDER_REASONS,
  finalizationRefundExpiresAt,
  isAutomaticRefundTarget,
  readFinalizationRefund,
  readFinalizationRefundMarker,
  RefundOwnershipConflictException,
} from './_lib/refund-ownership';

const REFUND_CLAIM_MS = 5 * 60 * 1000;
const REFUND_OWNER = 'payment-refund';

// READY: 취소 주문의 결제를 PAID로 기록하며 함께 남긴 표시. 아직 아무도 환불을 시작하지 않았다.
type RefundClaimStatus = 'READY' | 'CLAIMED' | 'UNKNOWN';

type RefundPayload = {
  id: unknown;
  portonePaymentId: string;
  amount: number;
  storeId: unknown;
  userId: unknown;
  status: unknown;
};

type RefundClaimOutcome =
  | {
      // readback_only: 자동 재시도 상한에 닿아 요청하지 않고 PortOne이 이미 취소했는지만 확인한다.
      outcome: 'claimed_fresh' | 'claimed_retry' | 'readback_only';
      token: string;
      providerKey: string;
      providerReason: string;
      payload: RefundPayload;
    }
  // 읽을 수 없는 표시가 있거나 두 표시의 키가 달라 이 결제를 자동으로 환불하지 않는다.
  | { outcome: 'conflict'; payload: RefundPayload }
  | { outcome: 'auto_retry_stopped' }
  | { outcome: 'not_automatic_target' }
  | { outcome: 'already_handled' }
  | { outcome: 'claim_in_flight' }
  | { outcome: 'doc_missing' };

/**
 * - claim_in_flight: 다른 시도가 이 결제의 환불을 처리 중이라 이 호출은 환불을 끝내지 않았다.
 * - auto_retry_stopped: 주기 작업이 더 이어받지 않는다. 운영 기록으로 사람에게 넘겼다.
 * - not_automatic_target: 주기 작업이 환불할 주문이 아니다(취소 소유자가 처리 중 등). 아무것도 쓰지 않았다.
 */
export type PaymentRefundRunResult =
  | 'handled'
  | 'claim_in_flight'
  | 'auto_retry_stopped'
  | 'not_automatic_target';

/** 본 결제를 PAID로 기록하는 트랜잭션이 함께 쓰는 환불 대기 표시. 키를 여기서 정해 이후 모든 시도가 쓴다. */
export function createReadyRefundClaim(now: unknown): Record<string, unknown> {
  return {
    token: randomUUID(),
    owner: REFUND_OWNER,
    status: 'READY' satisfies RefundClaimStatus,
    providerKey: createPortoneRefundIdempotencyKey('payment-refund'),
    expiresAt: Date.now() + REFUND_CLAIM_MS,
    updatedAt: now,
  };
}

@Injectable()
export class PaymentRefundService {
  constructor(
    private readonly firestore: FirestoreService,
    private readonly portone: PortoneClient,
    private readonly issueWriter: OperationIssueWriterService,
    private readonly retention: RetentionService,
  ) {}

  /**
   * @param options.verifyProviderFirst true면 첫 환불 POST 전에도 PortOne 상태를 먼저 읽는다.
   *   이미 취소된 결제(콘솔 수동 환불 등)는 추가 POST 없이 로컬만 맞추고, 결제 상태가 PAID·금액 일치가
   *   아니면 POST 없이 중단한다(fail closed). 배송 후 환불처럼 수동 환불과 겹칠 수 있는 경로가 쓴다.
   * @param options.autoRetryLimit 주기 작업이 넘긴다. 소유권 트랜잭션에서 최신 주문이 자동 환불 대상인지 다시
   *   확인하고 아니면 아무것도 쓰지 않는다. 시작한 환불은 소유 기한이 지났을 때만 이어받고, 이어받은 횟수가 이 값에
   *   닿으면 요청하지 않는다. PortOne을 한 번 더 읽어 이미 취소됐으면 끝내고, 아니면 사람에게 넘긴다.
   */
  async refundByOrderId(
    orderId: string,
    reason: string,
    options: { verifyProviderFirst?: boolean; autoRetryLimit?: number } = {},
  ): Promise<PaymentRefundRunResult> {
    const paymentSnap = await this.firestore
      .collection('payments')
      .where('orderId', '==', orderId)
      .limit(1)
      .get();
    if (paymentSnap.empty) return 'handled';

    const paymentRef = paymentSnap.docs[0].ref;
    const token = randomUUID();

    // Retry purity: the claim decision must come from the committed attempt's
    // return value only. An outer `let claimed` mutated inside the callback
    // would leak an aborted attempt's decision and authorize a duplicate
    // provider refund after retry. See PAYMENT-REFUND-OCC-RETRY-PURITY-CLOSURE-01.
    const claimResult: RefundClaimOutcome = await this.firestore.runTransaction(
      async (tx): Promise<RefundClaimOutcome> => {
        const freshSnap = await tx.get(paymentRef);
        if (!freshSnap.exists) return { outcome: 'doc_missing' };
        const payment = freshSnap.data() as Record<string, any>;
        if (payment['status'] === 'CANCELLED' || payment['refundedAt']) {
          return { outcome: 'already_handled' };
        }
        if (payment['status'] !== 'PAID') return { outcome: 'already_handled' };
        const now = this.firestore.Timestamp.now();
        const nowMs = Date.now();
        const orderSnap = await tx.get(this.firestore.doc(`orders/${orderId}`));
        const order = orderSnap.exists ? (orderSnap.data() as Record<string, any>) : null;
        const finalizationStored = readFinalizationRefund(order);
        const finalization = readFinalizationRefundMarker(order);
        const stored = payment['refundClaim'] as Record<string, any> | null | undefined;
        const marker = this.readRefundMarker(payment);
        const automatic = options.autoRetryLimit !== undefined;
        if (automatic && !isAutomaticRefundTarget(order)) {
          return { outcome: 'not_automatic_target' };
        }
        // Immutable payload for the external side effect. A fresh copy, never
        // the live snapshot object, so a later retry cannot mutate it.
        const payload: RefundPayload = {
          id: payment['id'],
          portonePaymentId: payment['portonePaymentId'],
          amount: payment['amount'],
          storeId: payment['storeId'],
          userId: payment['userId'],
          status: payment['status'],
        };

        if (automatic && stored?.['autoRetryExhaustedAt']) return { outcome: 'auto_retry_stopped' };
        // READY는 아직 아무도 시작하지 않은 환불이라 기한과 상관없이 바로 잡는다.
        const waits =
          !marker ||
          marker.owner !== REFUND_OWNER ||
          marker.status === 'CLAIMED' ||
          (automatic && marker.status === 'UNKNOWN');
        if (stored?.['expiresAt'] > nowMs && waits) return { outcome: 'claim_in_flight' };
        // 이 버전이 모르는 소유 표시가 있으면 새 키를 만들지 않는다.
        if ((stored != null && !marker) || (marker && marker.owner !== REFUND_OWNER)) {
          return { outcome: 'conflict', payload };
        }
        if (finalizationStored && !finalization) {
          return finalizationRefundExpiresAt(order!) > nowMs
            ? { outcome: 'claim_in_flight' }
            : { outcome: 'conflict', payload };
        }
        if (
          marker?.providerKey &&
          finalization?.providerKey &&
          marker.providerKey !== finalization.providerKey
        ) {
          return { outcome: 'conflict', payload };
        }

        // The provider idempotency identity is fixed by the first claim and
        // reused by every retry POST and takeover; only the local ownership
        // token is reissued. 확정 환불이 먼저 시작된 결제면 그 키를 이어 쓴다.
        // (Legacy claims without a key predate 28B and their prior POST, if
        // any, was unkeyed, so minting one at takeover is safe.)
        const providerKey =
          marker?.providerKey ??
          finalization?.providerKey ??
          createPortoneRefundIdempotencyKey('payment-refund');
        // 같은 키의 재요청은 본문도 같아야 하므로 그 키로 처음 보낸 사유를 그대로 쓴다.
        const providerReason =
          finalization && finalization.providerKey === providerKey
            ? FINALIZATION_REFUND_PROVIDER_REASONS[finalization.reason]
            : (marker?.reason ?? reason);
        // Expired CLAIMED, any UNKNOWN, or a refund started by finalization: a
        // prior attempt may already have reached the provider. Take over as
        // uncertain so a getPayment readback is mandatory before any refund POST.
        const uncertain = finalization !== null || (marker !== null && marker.status !== 'READY');
        const autoRetryCount = marker?.autoRetryCount ?? 0;
        const exhausted = automatic && autoRetryCount >= options.autoRetryLimit!;
        tx.update(paymentRef, {
          refundClaim: {
            ...stored,
            token,
            owner: REFUND_OWNER,
            status: (uncertain ? 'UNKNOWN' : 'CLAIMED') satisfies RefundClaimStatus,
            providerKey,
            reason: providerReason,
            expiresAt: nowMs + REFUND_CLAIM_MS,
            ...(automatic && !exhausted ? { autoRetryCount: autoRetryCount + 1 } : {}),
            updatedAt: now,
          },
          updatedAt: now,
        });
        return {
          // READY를 넘겨받을 때까지 콘솔 등에서 이미 취소됐을 수 있어 PortOne을 먼저 읽는다.
          outcome: exhausted
            ? 'readback_only'
            : uncertain || marker
              ? 'claimed_retry'
              : 'claimed_fresh',
          token,
          providerKey,
          providerReason,
          payload,
        };
      },
    );
    if (
      claimResult.outcome === 'claim_in_flight' ||
      claimResult.outcome === 'auto_retry_stopped' ||
      claimResult.outcome === 'not_automatic_target'
    ) {
      return claimResult.outcome;
    }
    if (claimResult.outcome === 'already_handled' || claimResult.outcome === 'doc_missing') {
      return 'handled';
    }
    if (claimResult.outcome === 'conflict') {
      await this.recordRefundIssue(paymentRef, orderId, claimResult.payload, 'ownership_marker', {
        keepClosed: true,
      });
      if (options.autoRetryLimit === undefined) throw new RefundOwnershipConflictException();
      await this.stopAutoRetry(paymentRef);
      return 'auto_retry_stopped';
    }

    const payment = claimResult.payload;
    const claimToken = claimResult.token;
    const { providerKey, providerReason } = claimResult;
    if (claimResult.outcome === 'readback_only') {
      if (await this.isProviderCancelled(payment.portonePaymentId)) {
        return this.completeRefund(paymentRef, orderId, payment, providerReason, claimToken);
      }
      await this.recordRefundIssue(paymentRef, orderId, payment, 'auto_retry_stopped');
      await this.stopAutoRetry(paymentRef);
      return 'auto_retry_stopped';
    }
    if (claimResult.outcome === 'claimed_retry' || options.verifyProviderFirst) {
      const reconciled = await this.reconcileUncertainRefund(
        paymentRef,
        orderId,
        payment,
        providerReason,
        claimToken,
        providerKey,
      );
      if (reconciled !== 'proceed') return reconciled;
    }

    try {
      await this.portone.refund(payment.portonePaymentId, payment.amount, providerReason, providerKey);
    } catch (error) {
      // Provider result UNKNOWN (throw/timeout included): the cancel may or
      // may not have landed. Never blind-release; persist uncertainty and
      // fail closed so the next attempt must read back provider state first.
      await this.persistUncertainRefund(
        paymentRef,
        orderId,
        payment,
        claimToken,
        providerKey,
        'provider_refund',
      );
      throw error;
    }
    try {
      return await this.completeRefund(paymentRef, orderId, payment, providerReason, claimToken);
    } catch (error) {
      // Provider POST already started; local persistence failure leaves the
      // provider outcome uncertain. Never blind-release.
      await this.persistUncertainRefund(
        paymentRef,
        orderId,
        payment,
        claimToken,
        providerKey,
        'local_completion',
      );
      throw error;
    }
  }

  private async isProviderCancelled(portonePaymentId: string): Promise<boolean> {
    try {
      return (await this.portone.getPayment(portonePaymentId))?.status === 'CANCELLED';
    } catch {
      return false;
    }
  }

  /** 10분 작업이 더 이어받지 않게 한다. 소유 표시(키 포함)는 그대로 둔다. */
  private async stopAutoRetry(paymentRef: any): Promise<void> {
    const now = this.firestore.Timestamp.now();
    await this.firestore.runTransaction(async (tx: any) => {
      const snap: any = await tx.get(paymentRef);
      const payment = (snap.data() ?? {}) as Record<string, any>;
      if (payment['status'] !== 'PAID' || !payment['refundClaim']) return;
      tx.update(paymentRef, {
        refundClaim: { ...payment['refundClaim'], autoRetryExhaustedAt: now },
        updatedAt: now,
      });
    });
  }

  /**
   * UNKNOWN retry must reconcile via provider readback before any refund POST.
   * Terminal CANCELLED converges locally with zero additional POST.
   * Still-PAID proceeds only after a fresh ownership recheck.
   * Anything else fails closed with zero POST.
   */
  private async reconcileUncertainRefund(
    paymentRef: any,
    orderId: string,
    payment: RefundPayload,
    reason: string,
    token: string,
    providerKey: string,
  ): Promise<'proceed' | PaymentRefundRunResult> {
    let providerState: Record<string, any>;
    try {
      providerState = (await this.portone.getPayment(payment.portonePaymentId)) as Record<
        string,
        any
      >;
    } catch (error) {
      await this.persistUncertainRefund(
        paymentRef,
        orderId,
        payment,
        token,
        providerKey,
        'provider_readback',
      );
      throw error;
    }
    if (providerState?.['status'] === 'CANCELLED') {
      // Provider already terminal: converge locally, never re-POST.
      return this.completeRefund(paymentRef, orderId, payment, reason, token);
    }
    const providerTotal = (providerState?.['amount'] as { total?: unknown } | undefined)?.[
      'total'
    ];
    const providerId = providerState?.['id'];
    if (
      providerState?.['status'] !== 'PAID' ||
      providerTotal !== payment.amount ||
      (providerId !== undefined && providerId !== payment.portonePaymentId)
    ) {
      const error = new Error('PortOne 결제 상태를 확정할 수 없어 환불을 중단합니다.');
      await this.persistUncertainRefund(
        paymentRef,
        orderId,
        payment,
        token,
        providerKey,
        'provider_readback',
      );
      throw error;
    }
    // Fresh ownership recheck: only the current token holder may POST.
    const stillOwner: boolean = await this.firestore.runTransaction(async (tx: any) => {
      const snap: any = await tx.get(paymentRef);
      if (!snap.exists) return false;
      const marker = this.readRefundMarker(snap.data() as Record<string, any>);
      return marker?.token === token && marker?.owner === REFUND_OWNER;
    });
    if (!stillOwner) return 'claim_in_flight';
    return 'proceed';
  }

  /** 이 시도가 완료를 커밋했거나 다른 시도가 이미 환불을 끝냈으면 handled, 아니면 claim_in_flight. */
  private async completeRefund(
    paymentRef: any,
    orderId: string,
    payment: RefundPayload,
    reason: string,
    token: string,
  ): Promise<PaymentRefundRunResult> {
    const now = this.firestore.Timestamp.now();
    return this.firestore.runTransaction(async (tx: any): Promise<PaymentRefundRunResult> => {
      const freshSnap: any = await tx.get(paymentRef);
      const fresh = (freshSnap.data() ?? {}) as Record<string, any>;
      // Ownership re-verified inside the committing transaction; a stale
      // token (loser) writes nothing and authorizes no side effect.
      if (this.readRefundMarker(fresh)?.token !== token) {
        return fresh['status'] === 'CANCELLED' || fresh['refundedAt']
          ? 'handled'
          : 'claim_in_flight';
      }
      tx.update(paymentRef, {
        status: 'CANCELLED',
        refundAmount: payment.amount,
        refundedAt: now,
        refundReason: reason,
        refundClaim: null,
        updatedAt: now,
      });
      await this.retention.saveRecord({
        id: `${textField(payment.id, orderId)}:refund`,
        purpose: 'LEGAL_DISPUTE',
        basisAt: this.toDate(now),
        metadata: {
          orderId,
          paymentId: textField(payment.id, orderId),
          storeId: textField(payment.storeId),
          userId: textField(payment.userId),
          recordTypes: ['REFUND', 'DISPUTE', 'SUPPORT'],
          amount: payment.amount,
          orderStatus: 'CANCELLED',
          paymentStatus: 'CANCELLED',
        },
        transaction: tx,
      });
      return 'handled';
    });
  }

  private async persistUncertainRefund(
    paymentRef: any,
    orderId: string,
    payment: RefundPayload,
    token: string,
    providerKey: string,
    failureStage: 'provider_refund' | 'provider_readback' | 'local_completion',
  ): Promise<void> {
    const now = this.firestore.Timestamp.now();
    await this.firestore.runTransaction(async (tx: any) => {
      const freshSnap: any = await tx.get(paymentRef);
      if (!freshSnap.exists) return;
      const fresh = freshSnap.data() as Record<string, any>;
      const marker = this.readRefundMarker(fresh);
      if (marker?.token !== token) return;
      tx.update(paymentRef, {
        refundClaim: {
          ...fresh['refundClaim'],
          token,
          owner: REFUND_OWNER,
          status: 'UNKNOWN' satisfies RefundClaimStatus,
          // Preserve the operation's provider identity across UNKNOWN
          // persistence so every retry POST reuses the first POST's key.
          providerKey: marker?.providerKey ?? providerKey,
          expiresAt: Date.now() + REFUND_CLAIM_MS,
          updatedAt: now,
        },
        updatedAt: now,
      });
    });
    await this.recordRefundIssue(paymentRef, orderId, payment, failureStage);
  }

  /**
   * 환불 실패를 운영 기록으로 남긴다. 그사이 다른 시도가 환불을 끝냈으면 늦게 도착한 실패이므로 이미 닫힌 기록을
   * 다시 열지 않는다.
   */
  private async recordRefundIssue(
    paymentRef: any,
    orderId: string,
    payment: RefundPayload,
    failureStage:
      | 'provider_refund'
      | 'provider_readback'
      | 'local_completion'
      | 'ownership_marker'
      | 'auto_retry_stopped',
    options: { keepClosed?: boolean } = {},
  ): Promise<void> {
    const issue = {
      storeId: textField(payment.storeId),
      orderId,
      paymentId: textField(payment.id),
      type: 'AUTO_REFUND_FAILED',
      severity: 'critical',
      title: '자동 환불 결과 불명확',
      message: '자동 환불 요청 결과를 확정하지 못해 blind 재시도 없이 운영 확인이 필요합니다.',
      idempotencyKey: `auto-refund-failed:${orderId}:${textField(payment.id)}`,
      latestSnapshot: {
        orderStatus: 'CANCELLED',
        paymentStatus: 'UNKNOWN',
        failureStage,
      },
    };
    const issueRef = this.firestore.doc(`operationIssues/${operationIssueId(issue.idempotencyKey)}`);
    await this.issueWriter.createOrMergeIssue(issue, undefined, {
      ...options,
      precondition: async (tx) => {
        const recorded = (await tx.get(issueRef)).data() as Record<string, any> | undefined;
        if (!recorded || recorded['status'] === 'OPEN') return true;
        const paid = (await tx.get(paymentRef)).data() as Record<string, any> | undefined;
        return !isPaymentRefunded(paid);
      },
    });
  }

  /**
   * 이 버전이 이어받을 수 있는 환불 소유 표시. status·owner가 아예 없는 옛 형식은 CLAIMED·이 서비스 소유로
   * 읽고, 모르는 값이면 null이다.
   */
  private readRefundMarker(payment: Record<string, any>): {
    token: string;
    owner: string;
    status: RefundClaimStatus;
    providerKey: string | null;
    reason: string | null;
    expiresAt: number;
    autoRetryCount: number;
  } | null {
    const marker = payment['refundClaim'] as Record<string, any> | null | undefined;
    if (!marker || typeof marker !== 'object') return null;
    if (typeof marker['token'] !== 'string' || marker['token'].length === 0) return null;
    const { status = 'CLAIMED', owner = REFUND_OWNER } = marker;
    if (status !== 'READY' && status !== 'CLAIMED' && status !== 'UNKNOWN') return null;
    if (typeof owner !== 'string') return null;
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

  private toDate(value: { toDate?: () => Date } | Date): Date {
    return value instanceof Date ? value : value.toDate!();
  }
}
