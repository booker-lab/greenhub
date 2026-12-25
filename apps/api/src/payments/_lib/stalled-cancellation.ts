import { createHash } from 'node:crypto';
import { timestampMillis } from '../../sale-rounds/sale-round-state.contract';

type OrderRecord = Record<string, any>;

export const ORDER_CANCELLATION_STALLED_TYPE = 'ORDER_CANCELLATION_STALLED' as const;
export const STALLED_CANCELLATION_CLAIM_GRACE_MS = 10 * 60 * 1000;
export const STALLED_CANCELLATION_UPDATED_AT_GRACE_MS = 30 * 60 * 1000;
export const STALLED_CANCELLATION_FAILURE_STAGE = 'cancellation_stalled';

export type StalledCancellationPath = 'legacy_cancel' | 'round_cancel' | 'post_delivery_refund';

function readCancellation(order: OrderRecord | null | undefined): Record<string, any> | null {
  const value = order?.['cancellation'];
  return value && typeof value === 'object' ? (value as Record<string, any>) : null;
}

function readRefundClaim(order: OrderRecord | null | undefined): Record<string, any> | null {
  const value = readCancellation(order)?.['refundClaim'];
  return value && typeof value === 'object' ? (value as Record<string, any>) : null;
}

/** 취소 기록의 시각. 취소 경로는 ISO 문자열로, 결제 확정 경로는 Timestamp로 적으므로 둘 다 읽는다. */
export function parseStalledCancellationUpdatedAt(value: unknown): number | null {
  if (typeof value === 'number') return null;
  const parsed = timestampMillis(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readRefundClaimExpiresAt(order: OrderRecord | null | undefined): number | null {
  const value = readRefundClaim(order)?.['expiresAt'];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 이 취소가 멈춘 것으로 판정되는 시각(epoch ms). `cancellation.status`가 REFUNDING이 아니면 null이다.
 * - refundClaim.expiresAt이 숫자면 그 시각 + 10분
 * - 없거나 읽을 수 없으면 cancellation.updatedAt + 30분
 * - updatedAt도 읽을 수 없으면 0(이미 멈춘 것으로 본다)
 */
export function stalledCancellationDueAtMs(
  order: OrderRecord | null | undefined,
): number | null {
  const cancellation = readCancellation(order);
  if (cancellation?.['status'] !== 'REFUNDING') return null;
  const expiresAt = readRefundClaimExpiresAt(order);
  if (expiresAt !== null) return expiresAt + STALLED_CANCELLATION_CLAIM_GRACE_MS;
  const updatedAtMs = parseStalledCancellationUpdatedAt(cancellation?.['updatedAt']);
  if (updatedAtMs === null) return 0;
  return updatedAtMs + STALLED_CANCELLATION_UPDATED_AT_GRACE_MS;
}

export function isStalledRefundingCancellation(
  order: OrderRecord | null | undefined,
  nowMs: number,
): boolean {
  const dueAtMs = stalledCancellationDueAtMs(order);
  return dueAtMs !== null && nowMs >= dueAtMs;
}

/**
 * 사람이 봐야 하는 취소인지. 어드민 "처리할 일"과 10분 작업의 멈춘 취소 알림이 함께 쓴다.
 * - REFUND_FAILED·LOCAL_FAILED: 실패로 멈췄다.
 * - REFUNDING: isStalledRefundingCancellation(환불 소유 기한 + 10분, 없으면 마지막 기록 + 30분).
 * - LOCAL_PENDING: 환불 뒤 같은 요청 안에서 끝나는 단계라 소유 기한이 없다. 위와 같이 마지막 기록 + 30분으로 본다.
 */
export function isStoppedCancellation(order: OrderRecord, nowMs: number): boolean {
  const cancellation = readCancellation(order);
  switch (cancellation?.['status']) {
    case 'REFUND_FAILED':
    case 'LOCAL_FAILED':
      return true;
    case 'REFUNDING':
      return isStalledRefundingCancellation(order, nowMs);
    case 'LOCAL_PENDING': {
      const updatedAt = timestampMillis(cancellation['updatedAt']);
      return !(nowMs < updatedAt + STALLED_CANCELLATION_UPDATED_AT_GRACE_MS);
    }
    default:
      return false;
  }
}

/** 오래 멈춘 순서로 세울 때 쓰는 시각. 읽을 수 없으면 0(가장 먼저). */
export function stoppedCancellationSinceMs(order: OrderRecord): number {
  const dueAtMs = stalledCancellationDueAtMs(order);
  if (dueAtMs !== null) return dueAtMs;
  const updatedAtMs = timestampMillis(readCancellation(order)?.['updatedAt']);
  return Number.isFinite(updatedAtMs) ? updatedAtMs : 0;
}

/** 주문 문서의 모양으로 취소를 시작한 경로를 거칠게 나눈다. 개인정보·사유·메모는 보지 않는다. */
export function stalledCancellationPath(order: OrderRecord): StalledCancellationPath {
  if (order['postDeliveryRefund']) return 'post_delivery_refund';
  if (order['schemaVersion'] === 2 && order['roundId']) return 'round_cancel';
  return 'legacy_cancel';
}

/**
 * 같은 취소 시도인지 가르는 값. 토큰 원문은 기록에 남기지 않도록 해시한다. 자동 재시도는 실패할 때마다 `updatedAt`을
 * 바꾸므로, 결제 확정 경로가 남긴 시도 시작 시각(`attemptStartedAt`)이 있으면 그 값을 쓴다.
 */
export function stalledCancellationAttemptId(order: OrderRecord): string {
  const token = readRefundClaim(order)?.['token'];
  if (typeof token === 'string' && token.length > 0) {
    return `token:${createHash('sha256').update(token).digest('hex')}`;
  }
  const cancellation = readCancellation(order);
  const updatedAtMs = parseStalledCancellationUpdatedAt(
    cancellation?.['attemptStartedAt'] ?? cancellation?.['updatedAt'],
  );
  const updatedAt = updatedAtMs === null ? 'unknown' : new Date(updatedAtMs).toISOString();
  return `updated:${updatedAt}`;
}

export function stalledCancellationIssueKey(orderId: string, order: OrderRecord): string {
  return `order-cancellation-stalled:${orderId}:${stalledCancellationAttemptId(order)}`;
}

export function stalledCancellationSnapshot(order: OrderRecord, paymentStatus: string | null) {
  const orderStatus = typeof order['status'] === 'string' ? order['status'] : null;
  return {
    orderStatus: orderStatus ? orderStatus.slice(0, 80) : null,
    paymentStatus:
      typeof paymentStatus === 'string' && paymentStatus.length > 0
        ? paymentStatus.slice(0, 80)
        : null,
    cancellationPath: stalledCancellationPath(order),
    failureStage: STALLED_CANCELLATION_FAILURE_STAGE,
  };
}
