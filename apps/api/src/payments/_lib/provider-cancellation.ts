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
