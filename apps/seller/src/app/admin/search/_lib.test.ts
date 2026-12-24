import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { describeSearchResult, ORDER_SEARCH_PATH } from './_lib';

const client = readFileSync(new URL('./_client.tsx', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../_components/AdminShell.tsx', import.meta.url), 'utf8');

const base = {
  orders: [] as unknown[],
  moreMatches: false,
  searchedCount: 120,
  oldestSearchedAt: '2026-10-01T00:00:00.000Z',
  truncated: false,
};

describe('검색 결과 문장', () => {
  it('모두 찾아봤는데 없으면 "없음"이다', () => {
    expect(describeSearchResult(base)).toEqual({
      headline: '맞는 주문이 없습니다.',
      notes: ['주문 120건을 모두 찾아봤습니다.'],
    });
  });

  it('더 오래된 주문이 남아 있으면 "없음"이라고 하지 않고 어디까지 찾았는지 쓴다', () => {
    const view = describeSearchResult({ ...base, searchedCount: 500, truncated: true });
    expect(view.headline).toBe('최근 주문에는 맞는 주문이 없습니다.');
    expect(view.notes).toHaveLength(1);
    expect(view.notes[0]).toContain('최근 주문 500건(2026-10-01까지)만 찾아봤고');
    expect(view.notes[0]).toContain('더 오래된 주문은 찾지 않았습니다');
    expect(view.notes[0]).toContain('전체로 적으면 오래된 주문도 찾습니다');
  });

  it('온전한 주문번호는 훑지 않으므로 훑은 건수를 말하지 않는다', () => {
    const view = describeSearchResult({ ...base, searchedCount: 0, oldestSearchedAt: null });
    expect(view.headline).toBe('맞는 주문이 없습니다.');
    expect(view.notes[0]).not.toContain('0건');
  });

  it('찾은 건수와 더 있음, 찾지 않은 범위를 함께 쓴다', () => {
    expect(describeSearchResult({ ...base, orders: [1, 2] })).toEqual({
      headline: '2건 찾음',
      notes: [],
    });
    const many = describeSearchResult({
      ...base,
      orders: Array(50).fill(1),
      moreMatches: true,
      truncated: true,
    });
    expect(many.headline).toBe('50건 이상 찾음');
    expect(many.notes).toHaveLength(2);
    expect(many.notes[0]).toContain('더 길게 적으면 좁혀집니다');
  });
});

describe('주문 찾기 화면 배선', () => {
  it('찾기를 눌렀을 때만 보내고, 입력칸은 이름 없이 두어 주소·자동 완성에 남지 않는다', () => {
    expect(client).toContain('event.preventDefault()');
    expect(client).toContain('if (query) void search(query);');
    expect(client).toContain('autoComplete="off"');
    expect(client).not.toMatch(/\sname="/);
    expect(client).not.toMatch(/localStorage|sessionStorage|console\.|replaceState|router\./);
  });

  it('결과에서 지금 있는 환불로 잇고, 상세는 자기 가게 주문에만 잇는다', () => {
    expect(client).toContain('onRefund={openRefund}');
    expect(client).toContain('onPostDeliveryRefund={openDeliveredRefund}');
    expect(client).toContain('{dialogs}');
    expect(client).toContain('order.storeId === ownStoreId');
  });

  it('좁은 화면 위쪽 막대에서도 바로 간다', () => {
    expect(shell).toMatch(/href=\{ORDER_SEARCH_PATH\}\s+aria-label="주문 찾기"/);
    expect(ORDER_SEARCH_PATH).toBe('/admin/search');
  });
});
