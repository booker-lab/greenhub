import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildOrderSearchRequest,
  normalizeOrderSearchQuery,
  readOrderSearchResult,
} from './useAdmin.orderSearch.read';

const hook = readFileSync(new URL('./useAdmin.orderSearch.ts', import.meta.url), 'utf8');

describe('주문 검색 요청', () => {
  it('띄어쓰기를 뺀 두 글자보다 짧으면 보내지 않는다', () => {
    for (const short of ['', ' ', '김', ' 김 ', '1']) {
      expect(normalizeOrderSearchQuery(short)).toBeNull();
    }
    expect(normalizeOrderSearchQuery('김 린')).toBe('김 린');
    expect(normalizeOrderSearchQuery('  김그린 ')).toBe('김그린');
    expect(normalizeOrderSearchQuery('12')).toBe('12');
    expect(normalizeOrderSearchQuery('가'.repeat(51))).toBeNull();
  });

  it('검색어는 본문에만 싣고 주소에는 넣지 않는다', () => {
    const { path, init } = buildOrderSearchRequest('010-1234-5678');
    expect(path).toBe('/admin/orders/search');
    expect(init).toEqual({ method: 'POST', body: '{"query":"010-1234-5678"}' });
  });

  it('검색어를 저장소·콘솔·주소에 남기지 않고, 짧으면 요청 전에 멈춘다', () => {
    expect(hook).not.toMatch(/localStorage|sessionStorage|console\.|history\.|location/);
    expect(hook).toContain('if (!query || !token) return null;');
  });
});

describe('주문 검색 응답', () => {
  const row = {
    id: 'o1',
    orderNumber: '20261224-000001',
    storeId: 's1',
    storeName: null,
    status: 'ACCEPTED',
    totalAmount: 1000,
    deliveryMethod: null,
    createdAt: null,
    schemaVersion: null,
    roundId: null,
    requestNote: null,
    buyerName: null,
    productSummary: null,
    cancellationStatus: null,
  };

  it('목록 화면이 쓰는 주문 모양으로 맞춘다', () => {
    const result = readOrderSearchResult({
      orders: [row],
      moreMatches: true,
      searchedCount: 500,
      oldestSearchedAt: '2026-11-01T00:00:00.000Z',
      truncated: true,
    });
    expect(result.orders[0]).toMatchObject({ id: 'o1', deliveryMethod: '' });
    expect(result.orders[0].schemaVersion).toBeUndefined();
    expect(result).toMatchObject({ moreMatches: true, searchedCount: 500, truncated: true });
  });

  it('모양이 다른 응답은 "없음"이 아니라 실패다', () => {
    expect(() => readOrderSearchResult({})).toThrow();
    expect(() => readOrderSearchResult({ orders: [] })).toThrow();
    expect(() => readOrderSearchResult(null)).toThrow();
  });
});
