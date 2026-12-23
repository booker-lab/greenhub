/**
 * 취소된 주문에 `SettlementsService.cancelSettlement()`가 더 할 일이 없는지 본다: 정산이 없거나, 취소됐거나,
 * 지급 뒤라면 회수 필요까지 기록됐다. 정산은 배송이 끝난 주문에만 생기고 `cancelSettlement()`도 문서가 없으면
 * 아무것도 하지 않는다. 그 밖의 상태(모르는 값 포함)면 끝났다고 보지 않는다.
 */
export function isSettlementCancellationFinished(
  settlement: Record<string, unknown> | null | undefined,
): boolean {
  if (!settlement || settlement['status'] === 'cancelled') return true;
  return settlement['status'] === 'paid' && settlement['recoveryRequired'] === true;
}
