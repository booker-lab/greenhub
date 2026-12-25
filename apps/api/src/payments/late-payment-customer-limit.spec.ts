// 시간이 지나 닫힌 주문의 결제가 늦게 확인됐을 때, 같은 손님이 이미 결제한 주문과 함께 보는 규칙.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';

describe('늦은 결제와 이미 결제한 주문', () => {
  let world: RoundPaymentWorld;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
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
    const orderId = await world.placeOrder(attempt, { sameItemAgain: true });
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * 60 * 1000) });
    await world.payments.cleanupPendingOrders();
    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'timeout' });
    return orderId;
  }

  /** 닫힌 주문보다 뒤에 다시 산 주문. */
  async function placeAnother(
    options: { userId?: string; roundItemId?: string; paid?: boolean } = {},
  ) {
    const { paid = true, ...order } = options;
    const orderId = await world.placeOrder('attempt-another', { sameItemAgain: true, ...order });
    if (paid) await pay(orderId);
    return orderId;
  }

  /** 닫힌 주문보다 먼저 결제한 주문. 닫힌 주문은 16분 전에 만든 것이라 그보다 앞선 시각으로 둔다. */
  async function placeEarlier() {
    const orderId = await world.placeOrder('attempt-earlier');
    await pay(orderId);
    const createdAt = new Date(Date.now() - 20 * 60 * 1000);
    world.patchOrder(orderId, { createdAt });
    const reservation = `checkoutReservations/${world.order(orderId)['reservationId']}`;
    world.occ.seed(reservation, {
      ...world.occ.getData(reservation),
      createdAt: createdAt.toISOString(),
    });
    return orderId;
  }

  async function pay(orderId: string) {
    world.provider.set(orderId, 'PAID');
    await world.webhook('Transaction.Paid', orderId);
  }

  const expectRefundedOnce = (late: string) => {
    expect(world.order(late)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'timeout',
      latePaymentRefundedAt: expect.anything(),
      finalizationRefund: { status: 'REFUNDED', reason: 'late_capacity_round' },
    });
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
    expect(world.portone.refund.mock.calls[0][0]).toBe(late);
    expect(notices()).toEqual([`refund-notice:LATE_PAYMENT:${late}`]);
  };
  const expectConfirmed = (late: string) => {
    expect(world.order(late)['status']).toBe('ACCEPTED');
    expect(world.portone.refund).not.toHaveBeenCalled();
  };

  describe('1인 상한', () => {
    it('먼저 결제한 수량과 합쳐 상한을 넘으면 되살리지 않고 환불하고 한 번 알린다', async () => {
      const earlier = await placeEarlier();
      const late = await placeExpired();
      setLimit(1);
      world.notifications.sendToUser.mockClear();

      await pay(late);
      await world.webhook('Transaction.Paid', late);
      await world.payments.reconcileCancelledOrderPayments();

      expectRefundedOnce(late);
      expect(world.order(earlier)['status']).toBe('ACCEPTED');
      expect(counters()).toMatchObject({ orderedDeliveryAddresses: 1, orderedItemQuantity: 1 });
    });

    it('먼저 결제한 주문이 있어도 합쳐서 상한 이내면 그대로 확정한다', async () => {
      await placeEarlier();
      const late = await placeExpired();
      setLimit(2);

      await pay(late);

      expectConfirmed(late);
      expect(counters()).toMatchObject({ orderedDeliveryAddresses: 2, orderedItemQuantity: 2 });
    });
  });

  describe('닫힌 뒤 같은 상품을 다시 샀으면', () => {
    it.each([
      ['결제 완료 웹훅', (orderId: string) => world.webhook('Transaction.Paid', orderId)],
      ['10분 작업', () => world.payments.reconcileCancelledOrderPayments()],
    ])('상한이 남아도 처음 주문을 되살리지 않고 한 번만 환불하고 알린다(%s)', async (_label, confirm) => {
      const late = await placeExpired();
      const replacement = await placeAnother();
      const before = counters();
      world.notifications.sendToUser.mockClear();
      world.provider.set(late, 'PAID');

      await confirm(late);
      await confirm(late);

      expectRefundedOnce(late);
      expect(world.order(replacement)['status']).toBe('ACCEPTED');
      expect(counters()).toEqual(before);
    });

    it('두 주문의 결제가 모두 늦게 확인되면 하나만 확정한다', async () => {
      for (const order of [[0, 1], [1, 0]]) {
        world = createRoundPaymentWorld();
        const ids = [await placeExpired('attempt-1'), await placeExpired('attempt-2')];
        await pay(ids[order[0]]);
        await pay(ids[order[1]]);

        expect(world.order(ids[order[0]])['status']).toBe('ACCEPTED');
        expect(world.order(ids[order[1]])['status']).toBe('CANCELLED');
        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(counters()).toMatchObject({ orderedDeliveryAddresses: 1, orderedItemQuantity: 1 });
      }
    });

    it('두 주문의 결제가 동시에 확인돼도 하나만 확정한다', async () => {
      const ids = [await placeExpired('attempt-1'), await placeExpired('attempt-2')];
      await Promise.all(ids.map(pay));

      expect(ids.map((id) => world.order(id)['status']).sort()).toEqual(['ACCEPTED', 'CANCELLED']);
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(counters()).toMatchObject({ orderedItemQuantity: 1 });
    });

    it('닫힌 주문의 만든 시각을 읽을 수 없으면 그대로 확정한다', async () => {
      const late = await placeExpired();
      await placeAnother();
      world.patchOrder(late, { createdAt: null });

      await pay(late);

      expectConfirmed(late);
    });
  });

  it.each([
    ['다시 산 주문을 아직 결제하지 않았으면', { paid: false }],
    ['다른 상품을 샀으면', { roundItemId: 'i2' }],
    ['다른 손님이 산 것이면', { userId: 'other' }],
  ])('%s 늦은 결제를 그대로 확정한다', async (_label, another) => {
    world.occ.seed('products/p2', { id: 'p2', storeId: 's' });
    world.occ.seed('saleRoundItems/i2', {
      ...world.occ.getData('saleRoundItems/i'),
      id: 'i2',
      productId: 'p2',
    });
    const late = await placeExpired();
    await placeAnother(another);

    await pay(late);

    expectConfirmed(late);
  });

  it('다시 산 주문을 취소했으면 늦은 결제를 그대로 확정한다', async () => {
    const late = await placeExpired();
    const orderId = await placeAnother();
    await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    world.portone.refund.mockClear();

    await pay(late);

    expectConfirmed(late);
  });
});
