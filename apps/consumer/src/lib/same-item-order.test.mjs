import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const load = createSourceLoader();
const { readSameItemOrders } = load('@/lib/same-item-order');
const { isClosedOrder, isPaidOrder } = load('@/lib/checkout-purchase');

const order = (extra = {}) => ({
  orderId: 'order-1',
  paymentState: 'paid',
  roundItemIds: ['item-1'],
  ...extra,
});

test('같은 상품 주문 거절은 409와 SAME_ITEM_ORDER_EXISTS 코드가 함께일 때만 읽는다', () => {
  const body = {
    code: 'SAME_ITEM_ORDER_EXISTS',
    orders: [order(), order({ orderId: 'order-2', paymentState: 'pending' })],
  };
  assert.deepEqual(readSameItemOrders(409, body), [
    { orderId: 'order-1', paid: true, roundItemIds: ['item-1'] },
    { orderId: 'order-2', paid: false, roundItemIds: ['item-1'] },
  ]);
  assert.equal(readSameItemOrders(400, body), null);
  assert.equal(readSameItemOrders(409, { ...body, code: 'CHECKOUT_ATTEMPT_PAID' }), null);
  assert.equal(readSameItemOrders(409, null), null);
});

test('주문 목록을 하나라도 읽을 수 없으면 빈 목록이라 확인하지 못한 것으로 본다. 모르는 상태는 결제 대기로 보고 확인한다', () => {
  const read = (orders) => readSameItemOrders(409, { code: 'SAME_ITEM_ORDER_EXISTS', orders });
  for (const orders of [
    undefined,
    [],
    [null],
    [order(), order({ orderId: '' })],
    [order({ roundItemIds: 'item-1' })],
  ]) {
    assert.deepEqual(read(orders), []);
  }
  assert.equal(read([order({ paymentState: 'later' })])[0].paid, false);
});

test('결제한 주문과 다시 사도 되는 주문을 가른다', () => {
  for (const [value, paid, closed] of [
    [{ status: 'ACCEPTED' }, true, false],
    [{ status: 'DELIVERY_HELD', cancellation: { status: 'COMPLETED' } }, true, false],
    [{ status: 'PENDING' }, false, false],
    [{ status: 'CANCELLED' }, false, true],
    [{ status: 'CLOSED_UNDELIVERED' }, false, true],
    [{ status: 'PREPARING', cancellation: { status: 'REFUNDING' } }, false, true],
    // 돈은 잡혔는데 확정이 멈췄다. 결제한 것으로도, 다시 사도 되는 것으로도 보지 않는다.
    [{ status: 'PENDING', paymentOnHold: true }, false, false],
    [{ status: 'CANCELLED', paymentOnHold: true }, false, false],
    [null, false, false],
    [{ status: 'NEW_STATUS' }, false, false],
  ]) {
    assert.equal(isPaidOrder(value), paid, JSON.stringify(value));
    assert.equal(isClosedOrder(value), closed, JSON.stringify(value));
  }
});
