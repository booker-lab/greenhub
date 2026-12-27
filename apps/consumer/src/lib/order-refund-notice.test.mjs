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

test('서버가 환불을 끝낸 금액을 주면 그 금액으로 환불했다고 말한다', () => {
  for (const order of [
    cancelled,
    // 돈은 돌려줬고 주문 정리만 남은 취소
    { ...cancelled, status: 'ACCEPTED', cancellation: { status: 'LOCAL_PENDING' } },
    { ...cancelled, cancelReason: 'payment_failed', cancellation: undefined },
    // 주문 금액과 다르게 결제된 주문은 실제로 돌려준 금액을 말한다. 사유는 환불될 것이라고만 한다.
    { ...cancelled, totalAmount: 50000, cancelReason: 'amount_mismatch' },
  ]) {
    assert.equal(orderRefundNotice({ ...order, refundedAmount: 30000 }), REFUNDED);
  }
});

test('환불 금액이 양의 정수가 아니면 칸이 없는 것으로 본다', () => {
  const unpaid = { ...cancelled, cancelReason: 'timeout', cancellation: undefined };
  for (const refundedAmount of [undefined, null, 0, -30000, 0.5, NaN, Infinity, '30000', {}]) {
    assert.equal(orderRefundNotice({ ...cancelled, refundedAmount }), IF_PAID, String(refundedAmount));
    assert.equal(orderRefundNotice({ ...unpaid, refundedAmount }), null, String(refundedAmount));
  }
});

test('사유가 이미 환불했다고 하면 금액을 알아도 되풀이하지 않는다', () => {
  const cancelReason = '결제가 늦게 확인돼 주문을 받지 못했고 결제한 금액은 모두 환불했어요';
  assert.equal(orderRefundNotice({ ...cancelled, cancelReason, refundedAmount: 30000 }), null);
});

test('취소 사유가 이미 환불을 말하면 되풀이하지 않는다', () => {
  for (const cancelReason of [
    '결제가 늦게 확인돼 주문을 받지 못했고 결제한 금액은 모두 환불했어요',
    'amount_mismatch',
  ]) {
    assert.equal(orderRefundNotice({ ...cancelled, cancelReason }), null, cancelReason);
  }
});
