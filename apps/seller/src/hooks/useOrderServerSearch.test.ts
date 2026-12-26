import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildOrderSearchRequest } from './useOrderServerSearch';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));

describe('판매자 주문 전화번호·주소 검색 요청', () => {
  it.each(['01012345678', '101동 302호'])('"%s"를 URL이 아니라 POST 본문으로 보낸다', (query) => {
    const { path, init } = buildOrderSearchRequest('store-1', query);

    expect(path).toBe('/stores/store-1/orders/search');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ query });
    expect(init.timeoutMs).toBe(10_000);
  });

  it('매장 id는 경로 조각으로 인코딩한다', () => {
    const { path } = buildOrderSearchRequest('store id/한글', '5678');
    expect(path).toBe(`/stores/${encodeURIComponent('store id/한글')}/orders/search`);
  });

  it('검색어를 쿼리에 붙이는 경로를 만들지 않는다', () => {
    const source = readFileSync(new URL('./useOrderServerSearch.ts', import.meta.url), 'utf8');
    expect(source).toContain('buildOrderSearchRequest(storeId, query)');
    expect(source).not.toMatch(/\?(phone|query|q)=/);
  });
});
