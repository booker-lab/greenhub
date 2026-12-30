import { describe, expect, it } from 'vitest';
import {
  canSayNoOrders,
  filterOrdersBySearch,
  matchesOrderSearch,
  readArchiveSearch,
  serverSearchQuery,
} from './order-search';

const order = (id: string, buyerName?: string, orderNumber?: string) => ({
  id,
  buyerName,
  orderNumber,
});

describe('serverSearchQuery', () => {
  it('두 글자부터 앞뒤 빈칸을 뺀 검색어를 서버에 보낸다', () => {
    expect(serverSearchQuery(' 302호 ')).toBe('302호');
    expect(serverSearchQuery('010-1234-5678')).toBe('010-1234-5678');
    expect(serverSearchQuery('김난')).toBe('김난');
  });

  it('한 글자이거나 너무 길면 보내지 않는다', () => {
    expect(serverSearchQuery('')).toBeNull();
    expect(serverSearchQuery(' 3 ')).toBeNull();
    expect(serverSearchQuery(', 3')).toBeNull();
    expect(serverSearchQuery('가'.repeat(51))).toBeNull();
  });
});

describe('matchesOrderSearch', () => {
  it('검색어가 비면 항상 통과한다', () => {
    expect(matchesOrderSearch(order('a'), '')).toBe(true);
    expect(matchesOrderSearch(order('a'), '   ')).toBe(true);
  });

  it('손님 이름 일부를 공백·대소문자 무시로 찾는다', () => {
    expect(matchesOrderSearch(order('a', '김 난초'), '김난')).toBe(true);
    expect(matchesOrderSearch(order('a', 'Orchid Kim'), 'kim')).toBe(true);
    expect(matchesOrderSearch(order('a', '김난초'), '박')).toBe(false);
    expect(matchesOrderSearch(order('a'), '김')).toBe(false);
  });

  it('주문번호 일부로 찾고, 주문번호가 없으면 카드에 보이는 id 끝 8자리로 찾는다', () => {
    expect(matchesOrderSearch(order('a', undefined, '20261004-000123'), '000123')).toBe(true);
    expect(matchesOrderSearch(order('order-abcdef12'), '#abcdef12')).toBe(true);
  });

  it('전화번호와 주소는 서버가 찾아 준 주문 id에 들어 있을 때만 맞다', () => {
    const ids = new Set(['b']);
    expect(matchesOrderSearch(order('b', '이손님', '20261004-000001'), '5678', ids)).toBe(true);
    expect(matchesOrderSearch(order('c', '박손님', '20261004-000002'), '5678', ids)).toBe(false);
    expect(matchesOrderSearch(order('b', '이손님', '20261004-000001'), '5678', null)).toBe(false);
  });
});

describe('filterOrdersBySearch', () => {
  it('검색어가 비면 같은 배열을 그대로 돌려주고, 있으면 순서를 유지해 거른다', () => {
    const list = [order('a', '김손님'), order('b', '이손님'), order('c', '김철수')];
    expect(filterOrdersBySearch(list, '')).toBe(list);
    expect(filterOrdersBySearch(list, '김').map((o) => o.id)).toEqual(['a', 'c']);
  });
});

describe('맞는 주문이 없다고 말하기', () => {
  const read = {
    found: 0,
    loading: false,
    readFailed: false,
    archiveSearch: 'off',
    search: null,
  } as const;

  it('모두 읽고도 찾지 못했을 때만 말한다', () => {
    expect(canSayNoOrders(read)).toBe(true);
    expect(canSayNoOrders({ ...read, search: { searching: false, error: false } })).toBe(true);
    expect(canSayNoOrders({ ...read, found: 1 })).toBe(false);
  });

  it('끝난 주문을 끝까지 받아 찾아본 뒤에만 말한다', () => {
    expect(canSayNoOrders({ ...read, archiveSearch: 'done' })).toBe(true);
    expect(canSayNoOrders({ ...read, archiveSearch: 'searching' })).toBe(false);
    expect(canSayNoOrders({ ...read, archiveSearch: 'failed' })).toBe(false);

    const archive = { loaded: true, hasMore: false, loading: false, error: null };
    expect(readArchiveSearch(false, archive)).toBe('off');
    expect(readArchiveSearch(true, archive)).toBe('done');
    expect(readArchiveSearch(true, { ...archive, loaded: false })).toBe('searching');
    expect(readArchiveSearch(true, { ...archive, hasMore: true })).toBe('searching');
    expect(readArchiveSearch(true, { ...archive, loading: true })).toBe('searching');
    expect(readArchiveSearch(true, { ...archive, error: '서버 오류' })).toBe('failed');
  });

  it('읽는 중이거나 읽기에 실패했으면 말하지 않는다', () => {
    expect(canSayNoOrders({ ...read, loading: true })).toBe(false);
    expect(canSayNoOrders({ ...read, readFailed: true })).toBe(false);
    expect(canSayNoOrders({ ...read, search: { searching: true, error: false } })).toBe(false);
    expect(canSayNoOrders({ ...read, search: { searching: false, error: true } })).toBe(false);
  });
});
