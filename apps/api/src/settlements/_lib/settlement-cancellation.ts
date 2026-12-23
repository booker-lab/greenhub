/**
 * `SettlementsService.cancelSettlement()`가 정산 정리를 끝낸 모양인지 본다: 취소됐거나, 지급 뒤라면
 * 회수 필요까지 기록됐다. 문서가 없거나 다른 상태면 끝났다고 보지 않는다.
 */
export function isSettlementCancellationFinished(
  settlement: Record<string, unknown> | null | undefined,
): boolean {
  if (settlement?.['status'] === 'cancelled') return true;
  return settlement?.['status'] === 'paid' && settlement['recoveryRequired'] === true;
}
