import { createQueryFirestore, timestamp } from '../common/testing/query-firestore';
import { toAdminOrderRow } from './admin-lists';
import {
  ADMIN_ORDER_SEARCH_RESULT_LIMIT,
  ADMIN_ORDER_SEARCH_SCAN_LIMIT,
  AdminOrderSearchService,
} from './admin-order-search.service';

type Row = Record<string, any>;

const BASE = Date.parse('2026-12-24T00:00:00.000Z');
/** index가 클수록 오래된 주문 */
const createdAt = (index: number) => timestamp(new Date(BASE - index * 60_000).toISOString());

function order(index: number, fields: Row = {}): Row {
  return {
    storeId: 'store-1',
    orderNumber: `20261224-${String(900_000 - index).padStart(6, '0')}`,
    status: 'ACCEPTED',
    totalAmount: 30_000,
    deliveryMethod: 'direct',
    buyerName: '박다른',
    buyerPhone: '010-0000-0000',
    deliveryPhone: '010-0000-0000',
    deliveryAddress: { address: '비밀시 비밀로 1' },
    createdAt: createdAt(index),
    ...fields,
  };
}

function setup(orders: Record<string, Row>) {
  const records: Record<string, Row> = { 'stores/store-1': { name: '디어 오키드' } };
  for (const [id, data] of Object.entries(orders)) records[`orders/${id}`] = data;
  const memory = createQueryFirestore(records);
  const service = new AdminOrderSearchService(memory.firestore as never);
  return {
    ...memory,
    search: (query: string) => service.search(query),
    ids: async (query: string) => (await service.search(query)).orders.map((row) => row.id),
  };
}

/** 최근 주문을 훑는 범위 밖으로 밀어내는 채우기 주문 */
function filler(count: number): Record<string, Row> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`f-${i}`, order(i)]));
}

describe('AdminOrderSearchService', () => {
  const orders = {
    a: order(1, {
      orderNumber: '20261224-000123',
      buyerName: '김 난초',
      deliveryPhone: '010-1234-5678',
    }),
    b: order(2, { orderNumber: '20261223-004567', buyerName: '이난초' }),
    c: order(3, { buyerName: null, deliveryPhone: undefined, buyerPhone: '01099994567' }),
    // 수령 연락처가 있으면 판매자 조회처럼 가입 전화로는 찾지 않는다.
    d: order(4, { buyerPhone: '010-1234-5678', deliveryPhone: '010-2222-3333' }),
  };

  it.each([
    ['주문번호 전체', '20261224-000123', ['a']],
    ['하이픈 없는 주문번호', '20261224000123', ['a']],
    ['주문번호 끝자리', '0123', ['a']],
    ['이름 일부', '난초', ['a', 'b']],
    ['띄어쓰기가 여러 칸인 이름', ' 김  난초 ', ['a']],
    ['전화번호 전체', '010-1234-5678', ['a']],
    ['하이픈 없는 전화번호', '01012345678', ['a']],
    ['국가번호를 붙인 전화번호', '+82 10-1234-5678', ['a']],
    ['전화 가운데 숫자', '1234', ['a']],
    ['네 자리는 주문번호 끝자리와 전화 모두에서 찾는다', '4567', ['a', 'b', 'c']],
    ['세 자리 숫자는 전화에서 찾지 않는다', '678', []],
    ['없는 주문번호', '20261224-999999', []],
  ])('%s: %s', async (_name, query, expected) => {
    expect(await setup(orders).ids(query)).toEqual(expected);
  });

  it('결과 줄은 어드민 주문 목록과 같고 전화·주소를 싣지 않는다', async () => {
    const { search } = setup(orders);

    const result = await search('5678');

    const listRow = toAdminOrderRow(
      { ...orders.a, id: 'a' },
      new Map([['store-1', '디어 오키드']]),
    );
    expect(result.orders).toEqual([
      { ...listRow, createdAt: new Date(BASE - 60_000).toISOString() },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/010|5678|비밀|phone|address/i);
  });

  it('최근 주문을 다 훑었으면 truncated가 false라 "없음"으로 볼 수 있다', async () => {
    expect(await setup(orders).search('없는사람')).toEqual({
      orders: [],
      moreMatches: false,
      searchedCount: 4,
      oldestSearchedAt: new Date(BASE - 4 * 60_000).toISOString(),
      truncated: false,
    });
  });

  it('훑는 범위 밖의 주문은 정확히 맞을 때만 찾고 더 오래된 주문이 있음을 알린다', async () => {
    const { ids, search } = setup({
      ...filler(ADMIN_ORDER_SEARCH_SCAN_LIMIT),
      old: order(9_000, {
        orderNumber: '20250101-000777',
        buyerName: '최오래',
        deliveryPhone: '010-8888-7777',
      }),
    });

    expect(await ids('최오래')).toEqual(['old']);
    expect(await ids('010-8888-7777')).toEqual(['old']);
    expect(await ids('20250101-000777')).toEqual(['old']);
    expect(await search('오래')).toEqual({
      orders: [],
      moreMatches: false,
      searchedCount: ADMIN_ORDER_SEARCH_SCAN_LIMIT,
      oldestSearchedAt: new Date(BASE - (ADMIN_ORDER_SEARCH_SCAN_LIMIT - 1) * 60_000).toISOString(),
      truncated: true,
    });
  });

  it('온전한 주문번호는 최근 주문을 훑지 않고 있는지 없는지 정한다', async () => {
    const { search, queries } = setup(orders);

    expect(await search('20261224-999999')).toEqual({
      orders: [],
      moreMatches: false,
      searchedCount: 0,
      oldestSearchedAt: null,
      truncated: false,
    });
    expect(queries).toHaveLength(1);
  });

  it('맞는 주문이 50건을 넘으면 최신 50건과 moreMatches를 준다', async () => {
    const { search } = setup(filler(ADMIN_ORDER_SEARCH_RESULT_LIMIT + 1));

    const result = await search('다른');

    expect(result.orders).toHaveLength(ADMIN_ORDER_SEARCH_RESULT_LIMIT);
    expect(result.orders[0].id).toBe('f-0');
    expect(result.moreMatches).toBe(true);
  });

  it('조건 하나 또는 정렬 하나만 써서 복합 색인이 필요 없다', async () => {
    const { search, queries } = setup(orders);

    await search('난초');
    await search('010-1234-5678');

    expect(
      queries.every(({ filters, order: field }) => filters.length + (field === null ? 0 : 1) === 1),
    ).toBe(true);
  });
});
