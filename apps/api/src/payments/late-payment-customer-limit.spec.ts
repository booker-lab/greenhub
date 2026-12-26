// 시간이 지나 닫힌 주문의 결제가 늦게 확인됐을 때의 1인 상한.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';

describe('늦은 결제의 1인 상한', () => {
  let world: RoundPaymentWorld;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
    setLimit(1);
  });

  afterEach(() => jest.restoreAllMocks());

  const setLimit = (maxQuantityPerCustomer: unknown) =>
    world.occ.seed('saleRoundItems/i', {
      ...world.occ.getData('saleRoundItems/i'),
      maxQuantityPerCustomer,
    });
  const counters = () => world.occ.getData('saleRounds/r')?.['counters'];
  const notices = () => world.notifications.sendToUser.mock.calls.map((call) => call[4]);

  /** 결제하지 않은 채 15분이 지나 닫힌 주문. */
  async function placeExpired(attempt = 'attempt-late') {
    const orderId = await world.placeOrder(attempt);
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * 60 * 1000) });
    await world.payments.cleanupPendingOrders();
    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'timeout' });
    return orderId;
  }

  async function placeAnother(options: { userId?: string; paid: boolean }) {
    const orderId = await world.placeOrder('attempt-another', {
      sameItemAgain: true,
      userId: options.userId,
    });
    if (options.paid) await pay(orderId);
    return orderId;
  }

  async function pay(orderId: string) {
    world.provider.set(orderId, 'PAID');
    await world.webhook('Transaction.Paid', orderId);
  }

  it('이미 결제한 수량과 합쳐 상한을 넘으면 주문을 되살리지 않고 환불하고 한 번 알린다', async () => {
    const late = await placeExpired();
    const paid = await placeAnother({ paid: true });
    world.notifications.sendToUser.mockClear();

    await pay(late);
    await world.webhook('Transaction.Paid', late);
    await world.payments.reconcileCancelledOrderPayments();

    expect(world.order(late)).toMatchObject({
      status: 'CANCELLED',
      latePaymentRefundedAt: expect.anything(),
      finalizationRefund: { status: 'REFUNDED', reason: 'late_capacity_round' },
    });
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
    expect(notices()).toEqual([`refund-notice:LATE_PAYMENT:${late}`]);
    expect(world.order(paid)['status']).toBe('ACCEPTED');
    expect(counters()).toMatchObject({ orderedDeliveryAddresses: 1, orderedItemQuantity: 1 });
  });

  it('두 주문의 늦은 결제가 동시에 확인돼도 상한까지만 확정한다', async () => {
    const orders = [await placeExpired('attempt-1'), await placeExpired('attempt-2')];
    await Promise.all(orders.map(pay));

    expect(orders.map((id) => world.order(id)['status']).sort()).toEqual(['ACCEPTED', 'CANCELLED']);
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
    expect(counters()).toMatchObject({ orderedItemQuantity: 1 });
  });

  it.each([
    ['합쳐도 상한 이내면', async () => (setLimit(2), void (await placeAnother({ paid: true })))],
    ['결제하지 않은 다른 예약만 있으면', async () => void (await placeAnother({ paid: false }))],
    [
      '다른 손님이 결제한 수량이면',
      async () => void (await placeAnother({ paid: true, userId: 'other' })),
    ],
    [
      '결제한 다른 주문을 취소했으면',
      async () => {
        const orderId = await placeAnother({ paid: true });
        await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
        world.portone.refund.mockClear();
      },
    ],
  ])('%s 늦은 결제를 그대로 확정한다', async (_label, prepare) => {
    const late = await placeExpired();
    await prepare();

    await pay(late);

    expect(world.order(late)['status']).toBe('ACCEPTED');
    expect(world.portone.refund).not.toHaveBeenCalled();
  });
});
