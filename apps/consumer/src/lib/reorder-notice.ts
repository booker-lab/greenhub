import type { SaleRound, SaleRoundItem } from '@greenhub/shared';
import { formatRoundTime, isRoundFull, ROUND_FULL_TITLE } from '@/lib/round-schedule-label';

type ReorderRound = Pick<SaleRound, 'status' | 'schedule' | 'closeReason'> & {
  items: ReadonlyArray<Pick<SaleRoundItem, 'productId' | 'status'>>;
};

export const REORDER_CHECKING_LABEL = '회차를 확인하고 있어요';
export const REORDER_PREPARING_LABEL = '다음 회차를 준비하고 있어요';

/**
 * 주문했던 상품을 지금 다시 담을 수 없을 때 "다시 주문" 자리에 보일 글. 회차를 읽은 뒤에만 부른다.
 * 1. 자리가 모두 찬 이번 회차에 있음: 자리가 찼다고 한다(자리가 나면 다시 열린다).
 * 2. 예정 회차에 있음: 가장 먼저 열리는 회차의 주문 시작 시각. 서버가 아직 열지 않았는데 시각이 지났으면 "곧"이라고 한다.
 * 3. 이번 회차에 있지만 품절: 품절이라고 한다.
 * 4. 주문받는 회차도 예정 회차도 없음: 다음 회차를 준비하고 있다고 한다.
 * 5. 회차에 정말 없음: 없다고 한다.
 */
export function reorderUnavailableLabel(
  rounds: readonly ReorderRound[],
  productIds: readonly string[],
  nowMillis: number,
): string {
  const countIn = (round: ReorderRound, status: SaleRoundItem['status']) =>
    productIds.filter((id) =>
      round.items.some((item) => item.productId === id && item.status === status),
    ).length;

  const open = rounds.find((round) => round.status === 'OPEN');
  const full = open ? undefined : rounds.find((round) => isRoundFull(round, nowMillis));
  if (full && countIn(full, 'ACTIVE') > 0) return ROUND_FULL_TITLE;

  const scheduled = rounds
    .filter((round) => round.status === 'SCHEDULED')
    .sort((a, b) => Date.parse(a.schedule.orderOpenAt) - Date.parse(b.schedule.orderOpenAt));
  const next = scheduled.find((round) => countIn(round, 'ACTIVE') > 0);
  if (next) {
    const { orderOpenAt } = next.schedule;
    const time = Date.parse(orderOpenAt) > nowMillis ? formatRoundTime(orderOpenAt) : null;
    const count = countIn(next, 'ACTIVE');
    const part = count < productIds.length ? ` (${count}개\u00a0상품)` : '';
    return `${time ? `${time}부터` : '곧'} 다시 주문할 수 있어요${part}`;
  }

  const current = open ?? full;
  if (current) {
    return countIn(current, 'SOLD_OUT') > 0
      ? '이번 회차에는 품절이에요'
      : '이번 회차에는 같은 상품이 없어요';
  }
  return scheduled.length > 0 ? '다음 회차에는 같은 상품이 없어요' : REORDER_PREPARING_LABEL;
}
