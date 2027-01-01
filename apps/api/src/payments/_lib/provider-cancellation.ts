import type { PortoneClient } from '../portone.client';

type DocData = Record<string, any>;

/**
 * 결제사가 이 결제를 전액 취소했다는 사실. 본 결제는 주문, 재배송비는 청구 문서에 남기고 지우지 않는다.
 * 취소 전에 읽은 PAID 응답이 늦게 와도 이 기록이 있으면 확정하거나 새로 환불하지 않는다. 한 결제 ID는 한 번만
 * 결제되므로(PortOne V2 결제 연동 문서의 "중복 결제 방지") 정상 결제를 막지 않는다. 부분 취소는 남기지 않는다.
 */
const PROVIDER_CANCELLED_FIELD = 'providerCancelledAt';
export const PROVIDER_CANCELLED_REASON = 'provider_cancelled';

export function isProviderCancelled(doc: DocData | null | undefined): boolean {
  return Boolean(doc?.[PROVIDER_CANCELLED_FIELD]);
}

export function markProviderCancelled(tx: any, ref: any, doc: DocData, now: unknown): void {
  // updatedAt은 바꾸지 않는다(주기 작업의 조회 범위 기준).
  if (!isProviderCancelled(doc)) tx.update(ref, { [PROVIDER_CANCELLED_FIELD]: now });
}

/** 가장 최근 취소의 ID. 여러 번 나눠 취소됐으면 마지막 취소가 전액 취소 웹훅의 취소다. */
export function lastCancellationId(
  paymentData: Awaited<ReturnType<PortoneClient['getPayment']>>,
): string | undefined {
  const cancelledAtMs = (value: string | undefined) => Date.parse(value ?? '') || 0;
  return (paymentData.cancellations ?? [])
    .filter(({ id, status }) => typeof id === 'string' && status !== 'FAILED')
    .sort((a, b) => cancelledAtMs(b.cancelledAt) - cancelledAtMs(a.cancelledAt))[0]?.id;
}

/** PortOne 조회는 됐는데 읽은 취소를 처리하지 못했다. 호출자가 조회 실패로 답하거나 기록하지 않게 구분한다. */
export class ProviderCancellationNotSettledError extends Error {
  constructor(cause: unknown) {
    super(`결제사 취소를 처리하지 못했습니다: ${cause instanceof Error ? cause.message : 'unknown'}`, {
      cause,
    });
    this.name = 'ProviderCancellationNotSettledError';
  }
}
