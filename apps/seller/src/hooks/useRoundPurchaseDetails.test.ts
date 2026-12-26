import { describe, expect, it, vi } from 'vitest';
import type { SellerSaleRound } from './useSaleRounds';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'loading' }) }));
vi.mock('@/lib/api', () => ({ apiJson: vi.fn() }));

const { mergeRoundPurchaseDetails } = await import('./useRoundPurchaseDetails');

const round = (id: string, orderedQuantity: number) =>
  ({ id, items: [{ orderedQuantity }] }) as unknown as SellerSaleRound;

describe('회차 구매 목록 다시 읽기', () => {
  const previous = [
    { round: round('a', 11), readAt: 1_000 },
    { round: round('b', 5), readAt: 1_000 },
  ];

  it('새로 읽은 회차는 수량과 읽은 시각을 바꾼다', () => {
    expect(
      mergeRoundPurchaseDetails(previous, ['a', 'b'], [round('a', 18), round('b', 5)], 2_000),
    ).toEqual([
      { round: round('a', 18), readAt: 2_000 },
      { round: round('b', 5), readAt: 2_000 },
    ]);
  });

  it('읽지 못한 회차는 이전 수량을 이전 시각 그대로 둔다', () => {
    expect(mergeRoundPurchaseDetails(previous, ['a', 'b'], [null, round('b', 6)], 2_000)).toEqual([
      { round: round('a', 11), readAt: 1_000 },
      { round: round('b', 6), readAt: 2_000 },
    ]);
  });

  it('한 번도 읽지 못한 회차와 이제 보이지 않는 회차는 빠진다', () => {
    expect(mergeRoundPurchaseDetails(previous, ['c'], [null], 2_000)).toEqual([]);
  });
});
