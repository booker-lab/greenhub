import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const load = createSourceLoader();
const { readSameItemOrders, SAME_ITEM_ORDER_EXISTS_CODE } = load('@/lib/same-item-order');
const { mergeAcknowledged } = load('@/lib/checkout-start');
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

// 아래 두 테스트는 API 원본에서 칸 이름과 값을 읽어, 서버가 바꾸면 여기서 깨지게 한다.
const readSource = (path) => readFile(new URL(path, import.meta.url), 'utf8');
/** `이름: 타입;` 줄에서 이름과 타입을 읽는다. 장식자·주석 줄은 건너뛴다. */
const fieldsOf = (block) =>
  Object.fromEntries(
    [...block.matchAll(/^ *(\w+)(\??): ([^;]+);$/gm)].map(([, name, optional, type]) => [
      name + optional,
      type,
    ]),
  );

test('같은 상품 주문 거절의 코드와 orders 칸은 API가 싣는 것과 같다', async () => {
  const api = await readSource('../../../api/src/orders/round-order-create.service.ts');
  const code = api.match(/export const SAME_ITEM_ORDER_EXISTS_CODE = '([A-Z_]+)';/)?.[1];
  assert.equal(SAME_ITEM_ORDER_EXISTS_CODE, code);

  const row = api.match(/const orders: Array<\{([\s\S]*?)\}> = \[\];/)?.[1];
  assert.ok(row, 'API에서 orders 한 줄의 모양을 찾지 못했다');
  assert.deepEqual(fieldsOf(row), {
    orderId: 'string',
    paymentState: "'paid' | 'pending'",
    roundItemIds: 'string[]',
  });
  // 409 본문의 맨 위 칸 이름. 상태·code·orders가 함께 있어야 앱이 읽는다.
  assert.match(
    api,
    /new ConflictException\(\{\s*statusCode: 409,[^}]*code: SAME_ITEM_ORDER_EXISTS_CODE,\s*orders,\s*\}\)/,
  );
});

test('확인한 주문(acknowledgedOrders)의 칸·값·최대 개수는 API가 받는 것과 같다', async () => {
  const [dto, start, payment] = await Promise.all([
    readSource('../../../api/src/orders/dto/create-order.dto.ts'),
    readSource('./checkout-start.ts'),
    readSource('../hooks/usePayment.ts'),
  ]);
  const accepted = dto.match(/export class AcknowledgedOrderDto \{([\s\S]*?)\n\}/)?.[1];
  const sent = start.match(/export interface AcknowledgedOrder \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(accepted && sent, '확인한 주문의 모양을 찾지 못했다');
  // API는 모르는 칸이 있어도 거절하므로 칸이 남거나 모자라면 안 된다.
  assert.deepEqual(fieldsOf(sent), fieldsOf(accepted));
  assert.deepEqual(fieldsOf(accepted), { orderId: 'string', paymentState: "'paid' | 'pending'" });
  assert.match(accepted, /@IsIn\(\['paid', 'pending'\]\)\s*paymentState:/);
  assert.match(dto, /^ {2}acknowledgedOrders\?: AcknowledgedOrderDto\[\];$/m);
  assert.match(payment, /^ +acknowledgedOrders: checkoutStart\.current\?\.acknowledgedOrders/m);

  assert.match(dto, /@ArrayMaxSize\(ACKNOWLEDGED_ORDERS_MAX\)/);
  const max = Number(dto.match(/export const ACKNOWLEDGED_ORDERS_MAX = (\d+);/)?.[1]);
  const known = Array.from({ length: max }, (_, i) => ({
    orderId: `o-${i}`,
    paymentState: 'paid',
  }));
  const merged = mergeAcknowledged(known, [{ orderId: 'latest', paymentState: 'pending' }]);
  assert.equal(merged.length, max);
  assert.equal(merged.at(-1).orderId, 'latest');
});
