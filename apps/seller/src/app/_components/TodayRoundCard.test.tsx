import type { Order, SaleRound } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TodayRoundCard } from './TodayRoundCard';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));

const round = {
  id: 'round-1',
  name: '첫 회차',
  status: 'CLOSED',
  schedule: {
    orderOpenAt: '2026-09-28T00:00:00.000Z',
    orderCloseAt: '2026-09-30T15:00:00.000Z',
    auctionAt: '2026-10-01T03:00:00.000Z',
    deliveryStartAt: '2026-10-02T11:00:00.000Z',
    deliveryEndAt: '2026-10-03T00:00:00.000Z',
  },
  counters: { orderedItemQuantity: 0 },
  cancellation: null,
} as SaleRound;

const render = (orders: Array<Partial<Order>>) =>
  renderToStaticMarkup(
    <TodayRoundCard
      round={round}
      detail={null}
      orders={orders as Order[]}
      completing={false}
      completeDisabled={false}
      onComplete={async () => {}}
    />,
  );

describe('오늘 카드 — 취소가 끝나지 않은 주문만 남은 회차', () => {
  it('회차 완료를 권하지 않고 그 주문이 있는 탭으로 보낸다', () => {
    const html = render([
      { id: 'a', status: 'DELIVERED' },
      { id: 'b', status: 'PREPARING', cancellationProgress: 'stopped' },
    ]);
    expect(html).toContain('취소가 끝나지 않은 주문 1건만 남았어요');
    expect(html).not.toContain('회차 완료');
    expect(html).toContain('tab=WAITING');
    expect(html).toContain('round=round-1');
  });

  it('취소가 모두 끝나면 회차 완료를 누를 차례다', () => {
    expect(render([{ id: 'a', status: 'DELIVERED' }])).toContain('회차 완료');
  });
});
