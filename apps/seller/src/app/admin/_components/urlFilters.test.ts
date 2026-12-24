import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readDriverFilters } from '../drivers/_lib';
import { readOrderFilters } from '../orders/_lib';
import { readSettlementFilters } from '../settlements/_lib';
import { buildFilterUrl, readDateParam, readStoreParam } from './urlFilters';

const q = (search: string) => new URLSearchParams(search);
const sourceOf = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('주소에서 거르기 읽기', () => {
  it('주문: 상태와 가게를 읽고, 모르는 값은 전체로 읽는다', () => {
    expect(readOrderFilters(q('status=DELIVERY_HELD&store=store-1'))).toEqual({
      status: 'DELIVERY_HELD',
      store: 'store-1',
    });
    expect(readOrderFilters(q(''))).toEqual({ status: '', store: '' });
    expect(readOrderFilters(q('status=NOPE&store=a/b'))).toEqual({ status: '', store: '' });
  });

  it('정산: 상태·가게·기간을 읽는다', () => {
    expect(
      readSettlementFilters(q('status=confirmed&store=s_1&from=2026-12-01&to=2026-12-24')),
    ).toEqual({ status: 'confirmed', store: 's_1', from: '2026-12-01', to: '2026-12-24' });
    expect(readSettlementFilters(q('status=x&from=2026-02-31&to=어제'))).toEqual({
      status: 'all',
      store: '',
      from: '',
      to: '',
    });
  });

  it('기사: 탭을 읽는다', () => {
    expect(readDriverFilters(q('tab=suspended'))).toEqual({ tab: 'suspended' });
    expect(readDriverFilters(q('tab=pending'))).toEqual({ tab: 'all' });
  });

  it('가게 id와 날짜는 모양을 확인한다', () => {
    expect(readStoreParam(q('store=홍길동'))).toBe('');
    expect(readDateParam(q('from=2024-02-29'), 'from')).toBe('2024-02-29');
    expect(readDateParam(q('from=2026-02-29'), 'from')).toBe('');
  });
});

describe('거르기를 담은 주소', () => {
  const defaults = readSettlementFilters(q(''));

  it('기본값은 빼고, 바꾼 값만 남기며, 다시 읽으면 같은 거르기다', () => {
    const filters = { ...defaults, status: 'confirmed' as const, from: '2026-12-01' };
    const url = buildFilterUrl('/admin/settlements', '', filters, defaults);
    expect(url).toBe('/admin/settlements?status=confirmed&from=2026-12-01');
    expect(readSettlementFilters(q(url.split('?')[1]))).toEqual(filters);
    expect(buildFilterUrl('/admin/settlements', '?status=confirmed', defaults, defaults)).toBe(
      '/admin/settlements',
    );
  });

  it('거르기가 아닌 값은 건드리지 않는다', () => {
    expect(
      buildFilterUrl('/admin/drivers', '?x=1&tab=all', { tab: 'approved' }, { tab: 'all' }),
    ).toBe('/admin/drivers?x=1&tab=approved');
  });
});

describe('목록 화면 배선', () => {
  it('주문·정산·기사는 거르기를 주소에서 읽고 쓴다', () => {
    expect(sourceOf('../orders/_client.tsx')).toContain('useAdminUrlFilters(readOrderFilters)');
    expect(sourceOf('../settlements/_client.tsx')).toContain(
      'useAdminUrlFilters(readSettlementFilters)',
    );
    expect(sourceOf('../drivers/_client.tsx')).toContain('useAdminUrlFilters(readDriverFilters)');
    // 거르기마다 브라우저 기록이 쌓이지 않는다.
    const hook = sourceOf('./useAdminUrlFilters.ts');
    expect(hook).toContain('window.history.replaceState(');
    expect(hook).not.toContain('pushState');
  });

  it.each([
    '../orders/_client.tsx',
    '../settlements/_client.tsx',
    '../drivers/_client.tsx',
    '../users/_client.tsx',
    '../stores/_components/StoresFilters.tsx',
    '../invite/_client.tsx',
    '../varieties/_client.tsx',
    '../audit/page.tsx',
    '../partner-inquiries/page.tsx',
    '../reviews/page.tsx',
  ])('%s에 새로고침 버튼이 있다', (path) => {
    expect(sourceOf(path)).toContain('<RefreshButton ');
  });
});
