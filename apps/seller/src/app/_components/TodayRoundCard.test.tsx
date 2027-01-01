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

describe('오늘 카드 — 취소가 끝나지 않은 주문의 꽃', () => {
  it('포장 목록처럼 살 꽃에서 빼고 뺀 개수를 알린다', () => {
    const item = (id: string, name: string, orderedQuantity: number, displayOrder: number) => ({
      id: `item-${id}`,
      productId: id,
      productNameSnapshot: name,
      productImageUrlSnapshot: null,
      orderedQuantity,
      reservedQuantity: 0,
      displayOrder,
    });
    const html = renderToStaticMarkup(
      <TodayRoundCard
        round={round}
        detail={{ ...round, items: [item('v3', 'V3', 10, 0), item('big', '빅립', 8, 1)] } as never}
        orders={
          [
            { id: 'a', status: 'ACCEPTED' },
            {
              id: 'b',
              status: 'ACCEPTED',
              cancellationProgress: 'stopped',
              // 주문 목록 응답의 품목에는 이름과 수량만 있다.
              orderItems: [{ productName: 'V3', quantity: 2 }],
            },
          ] as unknown as Order[]
        }
        completing={false}
        completeDisabled={false}
        onComplete={async () => {}}
      />,
    );
    expect(html).toContain('경매에서 살 꽃 16개');
    expect(html).toContain('취소 처리 중 2개는 뺐어요');
  });
});

describe('오늘 카드 — 준비를 마친 회차', () => {
  const LINK = 'href="https://driver.greenlove.co.kr"';

  it('기사 앱을 여는 링크를 보인다', () => {
    const html = render([{ id: 'a', status: 'PREPARING' }]);
    expect(html).toContain('기사 앱 열기');
    expect(html).toContain(LINK);
  });

  it('준비를 마치기 전에는 보이지 않는다', () => {
    expect(render([{ id: 'a', status: 'ACCEPTED' }])).not.toContain(LINK);
  });
});
