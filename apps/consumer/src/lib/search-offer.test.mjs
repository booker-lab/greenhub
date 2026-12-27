import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { roundSearchOffer } = createSourceLoader()('@/lib/search-offer');

const NOW = Date.parse('2027-01-20T00:00:00.000Z');
const product = { id: 'p-1', storeId: 's-1' };
const item = { id: 'i-1', roundId: 'r-1', productId: 'p-1', roundPrice: 12000, status: 'ACTIVE' };
const round = (changes = {}) => ({
  id: 'r-1',
  storeId: 's-1',
  status: 'OPEN',
  schedule: {
    orderOpenAt: '2027-01-17T01:00:00.000Z',
    orderCloseAt: '2027-01-24T15:00:00.000Z',
  },
  items: [item],
  ...changes,
});
const label = (current) => roundSearchOffer(product, current, NOW).label;

test('이번 회차에 있는 상품은 회차 가격과 그 회차의 상품 화면으로 보인다', () => {
  assert.deepEqual(roundSearchOffer(product, round(), NOW), {
    kind: 'listed',
    price: 12000,
    label: null,
    href: '/products/p-1?round=r-1',
  });
});

test('지금 살 수 없으면 까닭을 붙인다', () => {
  assert.equal(label(round({ items: [{ ...item, status: 'SOLD_OUT' }] })), '품절');
  assert.equal(label(round({ items: [{ ...item, status: 'CLOSED' }] })), '판매 마감');
  assert.equal(label(round({ status: 'CLOSED' })), '판매 마감');
  assert.equal(label(round({ status: 'SCHEDULED' })), '판매 예정');
  // 마감 시각이 지났는데 회차 상태가 아직 바뀌지 않은 틈.
  const late = round();
  late.schedule.orderCloseAt = '2027-01-19T00:00:00.000Z';
  assert.equal(label(late), '판매 마감');
});

test('이번 회차에 없거나 숨긴 상품, 다른 매장의 회차는 없는 것으로 본다', () => {
  for (const current of [
    null,
    round({ items: [] }),
    round({ items: [{ ...item, status: 'HIDDEN' }] }),
    round({ storeId: 's-2' }),
  ]) {
    assert.deepEqual(roundSearchOffer(product, current, NOW), { kind: 'absent' });
  }
});
