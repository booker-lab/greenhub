import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/PillTabs', () => ({ PillTabs: () => null }));
vi.mock('@/components/StateViews', () => import('../../../components/StateViews'));
vi.mock('./SettlementTable', () => ({
  SettlementListHead: () => null,
  SettlementTable: ({ settlements }: { settlements: { id: string }[] }) => settlements[0].id,
}));

const { OrdersTab } = await import('./OrdersTab');

const draw = (over: Partial<ComponentProps<typeof OrdersTab>>) =>
  renderToStaticMarkup(
    <OrdersTab
      settlements={[]}
      account="registered"
      listLoading={false}
      listError=""
      fetchSettlements={() => {}}
      hasMore={false}
      loadingMore={false}
      loadMoreError=""
      onLoadMore={() => {}}
      {...over}
    />,
  );

describe('정산 주문별 목록', () => {
  it('읽었는데 없으면 없다고 한다', () => {
    expect(draw({})).toContain('정산 내역이 없습니다');
  });

  it('읽지 못했으면 없다고 하지 않고 다시 시도하게 한다', () => {
    const html = draw({ listError: '조회에 실패했습니다' });
    expect(html).not.toContain('정산 내역이 없습니다');
    expect(html).toContain('정산 내역을 불러오지 못했어요');
    expect(html).toContain('다시 시도');
  });

  it('고른 상태를 읽지 못했으면 앞서 받은 다른 상태의 목록을 보이지 않는다', () => {
    const settlement = { id: 'settlement-1' } as ComponentProps<
      typeof OrdersTab
    >['settlements'][number];
    expect(draw({ settlements: [settlement] })).toContain('settlement-1');
    expect(draw({ settlements: [settlement], listError: '조회에 실패했습니다' })).not.toContain(
      'settlement-1',
    );
  });
});
