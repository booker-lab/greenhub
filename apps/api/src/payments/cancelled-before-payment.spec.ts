// 결제 전에 취소된 주문에 뒤늦게 결제가 확인되면 환불하고 손님에게 한 번 알린다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const LATE_PAYMENT_NOTICE = '결제 확인이 늦어 주문을 받을 수 없어 전액 환불했습니다';

describe('결제 전에 취소된 주문의 늦은 결제', () => {
  let world: RoundPaymentWorld;
  let offset = 0;

  beforeEach(() => {
    offset = 0;
    const realNow = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
  });

  afterEach(() => jest.restoreAllMocks());

  const cancelByConsumer = (orderId: string) =>
    world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
  const cancelForRound = (orderId: string) =>
    world.lifecycle.cancelForRound({
      storeId: 's',
      orderId,
      expectedStatus: 'PENDING',
      reason: '판매 회차 취소',
      customerNotice: 'ROUND_CANCELLED',
    });
  const cancelBySeller = (orderId: string) =>
    world.lifecycle.updateStatus({
      storeId: 's',
      orderId,
      expectedStatus: 'PENDING',
      dto: { status: 'CANCELLED', reason: '재고 부족' } as never,
      requesterId: 'seller',
      requesterRole: 'seller',
    });

  const expectRefundedOnceWithNotice = (orderId: string) => {
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
    expect(world.order(orderId)['status']).toBe('CANCELLED');
    expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({
      status: 'CANCELLED',
      refundClaim: null,
    });
    expect(world.notifications.sendToUser.mock.calls).toEqual([
      [
        'u',
        'ORDER_CANCELLED',
        expect.objectContaining({ reason: LATE_PAYMENT_NOTICE }),
        orderId,
        `refund-notice:LATE_PAYMENT:${orderId}`,
      ],
    ]);
  };

  it.each([
    ['손님', cancelByConsumer],
    ['가게', cancelBySeller],
    ['회차', cancelForRound],
  ])('%s 취소 뒤 결제되고 웹훅이 오지 않아도 10분 작업이 환불하고 안내한다', async (_label, cancel) => {
    const orderId = await world.placeOrder();
    await cancel(orderId);
    world.provider.set(orderId, 'PAID');

    await world.payments.reconcileCancelledOrderPayments();
    offset = 31 * MINUTE;
    await world.payments.reconcileCancelledOrderPayments();

    expectRefundedOnceWithNotice(orderId);
    expect(world.issues()).toEqual([]);
  });

  it('결제되지 않은 취소 주문은 30분 간격으로만 묻고 72시간이 지나면 묻지 않는다', async () => {
    const orderId = await world.placeOrder();
    await cancelByConsumer(orderId);

    await world.payments.reconcileCancelledOrderPayments();
    offset = 10 * MINUTE;
    await world.payments.reconcileCancelledOrderPayments();
    expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
    offset = 31 * MINUTE;
    await world.payments.reconcileCancelledOrderPayments();
    expect(world.portone.getPayment).toHaveBeenCalledTimes(2);

    // 다른 이유로 주문이 다시 저장돼도 기간이 늘지 않는다.
    offset = 73 * HOUR;
    world.patchOrder(orderId, { updatedAt: new Date(Date.now()) });
    await world.payments.reconcileCancelledOrderPayments();
    expect(world.portone.getPayment).toHaveBeenCalledTimes(2);
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();
  });

  it('결제한 뒤 취소해 환불이 끝난 주문은 확인 대상이 아니다', async () => {
    const orderId = await world.placePaidOrder();
    await cancelByConsumer(orderId);
    world.portone.getPayment.mockClear();

    await world.payments.reconcileCancelledOrderPayments();

    expect(world.portone.getPayment).not.toHaveBeenCalled();
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();
  });

  it('결제 실패로 닫힌 주문의 결제도 환불하고 안내한다', async () => {
    const orderId = await world.placeOrder();
    world.provider.set(orderId, 'FAILED');
    await world.webhook('Transaction.Failed', orderId);
    world.provider.set(orderId, 'PAID');

    await world.webhook('Transaction.Paid', orderId);
    await world.webhook('Transaction.Paid', orderId);

    expectRefundedOnceWithNotice(orderId);
  });

  it('완료 웹훅과 10분 작업이 겹쳐도 환불은 한 번이고 안내는 같은 키로 나간다', async () => {
    const orderId = await world.placeOrder();
    await cancelByConsumer(orderId);
    world.provider.set(orderId, 'PAID');

    await Promise.allSettled([
      world.webhook('Transaction.Paid', orderId),
      world.payments.reconcileCancelledOrderPayments(),
      world.webhook('Transaction.Paid', orderId),
    ]);

    expect(world.portone.refund).toHaveBeenCalledTimes(1);
    expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    const keys = world.notifications.sendToUser.mock.calls.map((call) => call[4]);
    expect(new Set(keys)).toEqual(new Set([`refund-notice:LATE_PAYMENT:${orderId}`]));
  });

  it('환불이 실패하면 안내하지 않고, 10분 작업이 끝낸 뒤 한 번 안내한다', async () => {
    const orderId = await world.placeOrder();
    await cancelByConsumer(orderId);
    world.provider.set(orderId, 'PAID');
    world.portone.refund.mockRejectedValueOnce(new Error('timeout'));

    await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('timeout');
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();

    offset = 6 * MINUTE;
    world.portone.refund.mockClear();
    await world.payments.reconcileCancelledOrderPayments();

    expectRefundedOnceWithNotice(orderId);
    expect(world.order(orderId)['cancellation']).toMatchObject({ status: 'COMPLETED' });
  });

  it('결제한 뒤 취소하던 주문의 환불을 완료 웹훅이 끝내도 늦은 결제로 안내하지 않는다', async () => {
    const orderId = await world.placePaidOrder();
    world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
    await expect(cancelByConsumer(orderId)).rejects.toThrow('timeout');

    await world.webhook('Transaction.Paid', orderId);

    expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();
  });
});
