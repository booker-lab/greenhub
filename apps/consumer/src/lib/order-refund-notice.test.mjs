import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { orderRefundNotice } = createSourceLoader()('@/lib/order-refund-notice');

const cancelled = {
  status: 'CANCELLED',
  totalAmount: 30000,
  cancelReason: '고객 요청',
  cancellation: { status: 'COMPLETED' },
};
const REFUNDING = '30,000원을 결제한 수단으로 환불하고 있어요. 카드사에 따라 며칠 걸릴 수 있어요.';
const REFUNDED = '30,000원을 결제한 수단으로 환불했어요. 카드사에 따라 며칠 걸릴 수 있어요.';
const IF_PAID = '결제하셨다면 결제한 수단으로 환불돼요. 카드사에 따라 며칠 걸릴 수 있어요.';

test('결제한 주문의 취소가 진행 중이면 환불하고 있다고 말한다', () => {
  for (const status of ['ACCEPTED', 'PREPARING', 'DELIVERY_HELD']) {
    for (const progress of ['REFUNDING', 'REFUND_FAILED', 'LOCAL_PENDING', 'LOCAL_FAILED']) {
      const order = { ...cancelled, status, cancellation: { status: progress } };
      assert.equal(orderRefundNotice(order), REFUNDING, `${status} ${progress}`);
    }
  }
  // 결제 대기나 닫힌 주문도 서버가 환불을 시작했으면 결제를 확인한 것이다.
  for (const status of ['PENDING', 'CANCELLED']) {
    const order = { ...cancelled, status, cancellation: { status: 'REFUNDING' } };
    assert.equal(orderRefundNotice(order), REFUNDING, status);
  }
});

test('결제하지 않은 주문에는 아무 말도 하지 않는다', () => {
  for (const order of [
    { ...cancelled, status: 'PENDING', cancellation: null },
    { ...cancelled, status: 'PENDING', cancellation: { status: 'LOCAL_PENDING' } },
    // 결제하지 않아 서버가 닫은 주문에는 취소 기록이 없다.
    { ...cancelled, cancelReason: 'timeout', cancellation: undefined },
    { ...cancelled, cancelReason: 'payment_failed', cancellation: undefined },
    // 살아 있는 주문
    { ...cancelled, status: 'ACCEPTED', cancellation: undefined },
    null,
  ]) {
    assert.equal(orderRefundNotice(order), null, JSON.stringify(order));
  }
});

test('취소가 끝난 주문은 결제했던 것이 확실할 때만 환불했다고 말한다', () => {
  assert.equal(orderRefundNotice(cancelled), IF_PAID);
  // 배송을 시도했거나 배송 뒤 환불한 주문은 결제한 주문이다.
  assert.equal(orderRefundNotice({ ...cancelled, deliveryHold: { heldAt: 'x' } }), REFUNDED);
  assert.equal(
    orderRefundNotice({ ...cancelled, postDeliveryRefund: { amount: 30000, completedAt: 'x' } }),
    REFUNDED,
  );
});

test('취소 사유가 이미 환불을 말하면 되풀이하지 않는다', () => {
  for (const cancelReason of [
    '결제가 늦게 확인돼 주문을 받지 못했고 결제한 금액은 모두 환불했어요',
    'amount_mismatch',
  ]) {
    assert.equal(orderRefundNotice({ ...cancelled, cancelReason }), null, cancelReason);
  }
});
