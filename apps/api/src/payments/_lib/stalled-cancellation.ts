import { createHash } from 'node:crypto';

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

export function parseStalledCancellationUpdatedAt(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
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

/** 주문 문서의 모양으로 취소를 시작한 경로를 거칠게 나눈다. 개인정보·사유·메모는 보지 않는다. */
export function stalledCancellationPath(order: OrderRecord): StalledCancellationPath {
  if (order['postDeliveryRefund']) return 'post_delivery_refund';
  if (order['schemaVersion'] === 2 && order['roundId']) return 'round_cancel';
  return 'legacy_cancel';
}

/** 같은 취소 시도인지 가르는 값. 토큰 원문은 기록에 남기지 않도록 해시한다. */
export function stalledCancellationAttemptId(order: OrderRecord): string {
  const token = readRefundClaim(order)?.['token'];
  if (typeof token === 'string' && token.length > 0) {
    return `token:${createHash('sha256').update(token).digest('hex')}`;
  }
  const updatedAtMs = parseStalledCancellationUpdatedAt(readCancellation(order)?.['updatedAt']);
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
