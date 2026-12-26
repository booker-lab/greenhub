import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { reorderUnavailableLabel } = createSourceLoader()('@/lib/reorder-notice');

const NOW = Date.parse('2027-01-10T00:00:00.000Z');
const round = (status, items, schedule = {}, closeReason = null) => ({
  status,
  closeReason,
  schedule: {
    orderOpenAt: '2027-01-17T01:00:00.000Z',
    orderCloseAt: '2027-01-24T15:00:00.000Z',
    ...schedule,
  },
  items: Object.entries(items).map(([productId, itemStatus]) => ({
    productId,
    status: itemStatus,
  })),
});
const label = (rounds, ids = ['a']) => reorderUnavailableLabel(rounds, ids, NOW);

test('예정 회차에 같은 상품이 있으면 가장 먼저 열리는 회차의 주문 시작 시각을 말한다', () => {
  const later = round('SCHEDULED', { a: 'ACTIVE' }, { orderOpenAt: '2027-01-31T01:00:00.000Z' });
  const sooner = round('SCHEDULED', { a: 'ACTIVE' });
  assert.equal(label([later, sooner]), '1월 17일(일) 오전 10시부터 다시 주문할 수 있어요');
  // 먼저 열리는 회차에 없으면 있는 회차를 말한다.
  assert.equal(
    label([later, round('SCHEDULED', { b: 'ACTIVE' })]),
    '1월 31일(일) 오전 10시부터 다시 주문할 수 있어요',
  );
  // 이번 회차에 없거나 품절이어도 다음 회차에 있으면 그 시각을 말한다.
  for (const items of [{ b: 'ACTIVE' }, { a: 'SOLD_OUT' }]) {
    assert.match(label([round('OPEN', items), sooner]), /^1월 17일\(일\) 오전 10시부터/);
  }
  assert.equal(
    label([sooner], ['a', 'b']),
    '1월 17일(일) 오전 10시부터 다시 주문할 수 있어요 (1개\u00a0상품)',
  );
});

test('주문 시작 시각이 지났는데 아직 열리지 않은 회차는 지난 시각 대신 곧이라고 한다', () => {
  const late = round('SCHEDULED', { a: 'ACTIVE' }, { orderOpenAt: '2027-01-09T01:00:00.000Z' });
  assert.equal(label([late]), '곧 다시 주문할 수 있어요');
});

test('주문받는 회차도 예정 회차도 없으면 다음 회차를 준비한다고 한다', () => {
  for (const rounds of [
    [],
    [round('COMPLETED', { a: 'ACTIVE' })],
    [round('CLOSED', { a: 'ACTIVE' }, {}, 'SCHEDULE_ENDED')],
  ]) {
    assert.equal(label(rounds), '다음 회차를 준비하고 있어요');
  }
});

test('회차에 정말 없을 때만 없다고 하고, 품절과 자리가 찬 것은 따로 말한다', () => {
  assert.equal(label([round('OPEN', { b: 'ACTIVE' })]), '이번 회차에는 같은 상품이 없어요');
  assert.equal(label([round('SCHEDULED', { b: 'ACTIVE' })]), '다음 회차에는 같은 상품이 없어요');
  assert.equal(label([round('OPEN', { a: 'SOLD_OUT' })]), '이번 회차에는 품절이에요');
  assert.equal(
    label([round('CLOSED', { a: 'ACTIVE' }, {}, 'CAPACITY')]),
    '지금은 자리가 모두 찼어요',
  );
});
