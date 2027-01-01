import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { findPendingRoundOrder, pendingRoundOrderCandidates } =
  createSourceLoader()('@/lib/pending-round-order');

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const item = (roundItemId, choiceIds = []) => ({
  roundItemId,
  quantity: 1,
  selectedOptions: choiceIds.map((choiceId) => ({ choiceId })),
});
const pending = (id, extra = {}) => ({
  id,
  storeId: 'store-1',
  roundId: 'round-1',
  status: 'PENDING',
  orderItems: [item('item-1')],
  ...extra,
});
const target = { roundId: 'round-1', lines: [{ roundItemId: 'item-1', optionChoiceIds: [] }] };
const ids = (orders) => pendingRoundOrderCandidates(orders, target).map((order) => order.id);

test('같은 회차·같은 상품(옵션까지)의 결제 대기 주문만 고른다', () => {
  assert.deepEqual(
    ids([
      pending('mine'),
      pending('other-round', { roundId: 'round-2' }),
      pending('other-item', { orderItems: [item('item-2')] }),
      pending('other-option', { orderItems: [item('item-1', ['pot'])] }),
      pending('cancelled', { status: 'CANCELLED' }),
      pending('cancelling', { cancellation: { status: 'LOCAL_PENDING' } }),
      pending('on-hold', { paymentOnHold: true }),
      null,
    ]),
    ['mine'],
  );
  assert.deepEqual(ids(null), []);
});

test('같은 상품을 다른 주문에서 이미 결제했으면 이어서 결제를 권하지 않는다', () => {
  assert.deepEqual(ids([pending('mine'), pending('paid', { status: 'ACCEPTED' })]), []);
  // 다른 상품을 결제한 주문이나 취소된 주문은 상관없다.
  assert.deepEqual(
    ids([
      pending('mine'),
      pending('paid', { status: 'ACCEPTED', orderItems: [item('item-2')] }),
      pending('refunded', { status: 'CANCELLED' }),
    ]),
    ['mine'],
  );
});

function serve(orders, resume) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(`${init.method ?? 'GET'} ${new URL(url).pathname}`);
    if (!url.includes('/payment-resume')) {
      return orders === null
        ? { ok: false, json: async () => ({}) }
        : { ok: true, json: async () => orders };
    }
    const id = url.split('/').at(-2);
    return resume[id]
      ? {
          ok: true,
          json: async () => ({ orderId: id, portonePaymentParams: { name: '난', amount: resume[id] } }),
        }
      : { ok: false, status: 409, json: async () => ({ code: 'CHECKOUT_ATTEMPT_ENDED' }) };
  };
  return calls;
}
const find = () => findPendingRoundOrder({ ...target, userId: 'u', accessToken: 't' });

test('예약이 살아 있는지는 서버에 물어, 이어서 결제할 수 있는 주문만 돌려준다', async () => {
  const calls = serve([pending('ended'), pending('alive')], { alive: 23000 });
  assert.deepEqual(await find(), {
    orderId: 'alive',
    amount: 23000,
    lines: [{ roundItemId: 'item-1', optionChoiceIds: [], quantity: 1 }],
  });
  assert.deepEqual(calls, [
    'GET /orders',
    'POST /stores/store-1/orders/ended/payment-resume',
    'POST /stores/store-1/orders/alive/payment-resume',
  ]);
});

test('주문을 읽지 못하거나 이어서 결제할 수 있는 주문이 없으면 null이다', async () => {
  serve([pending('ended')], {});
  assert.equal(await find(), null);
  serve(null, {});
  assert.equal(await find(), null);
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  assert.equal(await find(), null);
});
