import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/form-parts', () => import('../../../components/form-parts'));
vi.mock('@/components/StateViews', () => import('../../../components/StateViews'));
vi.mock('@/components/WorkCard', () => import('../../../components/WorkCard'));
vi.mock('./SettlementTable', () => ({
  SettlementListHead: ({ text }: { text: string }) => `${text} CSV 다운로드`,
  SettlementTable: ({ settlements }: { settlements: { id: string }[] }) => settlements[0].id,
}));

const { PeriodTab } = await import('./PeriodTab');

type Props = ComponentProps<typeof PeriodTab>;
const JANUARY = { from: '2027-01-01', to: '2027-01-26' };
const settlement = { id: 'settlement-1' } as Props['settlements'][number];

const draw = (over: Partial<Props>) =>
  renderToStaticMarkup(
    <PeriodTab
      {...JANUARY}
      setFrom={() => {}}
      setTo={() => {}}
      settlements={[settlement]}
      account="registered"
      listQuery={JANUARY}
      listLoading={false}
      listError=""
      hasMore={false}
      loadingMore={false}
      loadMoreError=""
      onSearch={() => {}}
      onLoadMore={() => {}}
      {...over}
    />,
  );

describe('정산 기간별 목록', () => {
  it('지금 고른 기간을 조회한 결과면 건수와 CSV를 함께 보인다', () => {
    const html = draw({});
    expect(html).toContain('settlement-1');
    expect(html).toContain('1건 조회됨');
    expect(html).toContain('CSV 다운로드');
  });

  it.each<[string, Partial<Props>]>([
    ['주문별 탭에서 받은 목록', { listQuery: {} }],
    ['주문별 탭에서 상태를 골라 받은 목록', { listQuery: { ...JANUARY, status: 'pending' } }],
    ['날짜를 바꾸고 아직 조회하지 않은 목록', { from: '2026-12-01' }],
    ['읽지 못한 목록', { listError: '조회에 실패했습니다' }],
  ])('%s은 이 기간의 결과로 보이지 않는다', (_label, over) => {
    const html = draw(over);
    expect(html).not.toContain('settlement-1');
    expect(html).not.toContain('조회됨');
    expect(html).not.toContain('CSV 다운로드');
    expect(html).not.toContain('이 기간에 정산 내역이 없습니다');
  });

  it('이 기간을 읽었는데 없을 때만 없다고 한다', () => {
    const none = '이 기간에 정산 내역이 없습니다';
    expect(draw({ settlements: [] })).toContain(none);
    expect(draw({ settlements: [], listQuery: null })).not.toContain(none);
    expect(draw({ settlements: [], from: '2026-12-01' })).not.toContain(none);
    expect(draw({ settlements: [], listLoading: true })).not.toContain(none);
    expect(draw({ settlements: [], listError: '조회에 실패했습니다' })).not.toContain(none);
  });

  it('다른 탭의 조회가 진행 중이거나 실패한 것은 이 기간의 일로 보이지 않는다', () => {
    const html = draw({ listQuery: {}, listLoading: true, listError: '조회에 실패했습니다' });
    expect(html).not.toContain('조회 중...');
    expect(html).not.toContain('조회에 실패했습니다');
  });
});
