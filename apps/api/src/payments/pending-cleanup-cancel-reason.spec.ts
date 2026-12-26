// 15분 정리가 닫는 사유(결제 실패·시간 초과)와, 닫은 뒤 늦게 확인된 결제의 처리.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';

const LATE_PAYMENT_NOTICE = '결제 확인이 늦어 주문을 받을 수 없어 전액 환불했습니다';

describe('15분 정리가 닫는 사유', () => {
  let world: RoundPaymentWorld;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
  });

  afterEach(() => jest.restoreAllMocks());

  /** 웹훅 없이 15분이 지나 정리가 닫은 주문. providerStatus가 없으면 결제를 시도한 적이 없다. */
  async function closeByCleanup(providerStatus?: string): Promise<string> {
    const orderId = await world.placeOrder();
    if (providerStatus) world.provider.set(orderId, providerStatus);
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * 60 * 1000) });
    await world.payments.cleanupPendingOrders();
    return orderId;
  }

  const reservationStatus = (orderId: string) =>
    world.occ.getData(`checkoutReservations/${world.order(orderId)['reservationId']}`)?.['status'];

  it.each([
    ['FAILED', 'payment_failed', 'RELEASED'],
    ['CANCELLED', 'payment_failed', 'RELEASED'],
    ['READY', 'timeout', 'EXPIRED'],
    ['PAY_PENDING', 'timeout', 'EXPIRED'],
    [undefined, 'timeout', 'EXPIRED'],
  ])('PortOne 결제 상태가 %s면 %s로 닫고 자리를 돌려준다', async (status, reason, reservation) => {
    const orderId = await closeByCleanup(status);

    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', cancelReason: reason });
    expect(reservationStatus(orderId)).toBe(reservation);
    expect(world.occ.getData('saleRounds/r')).toMatchObject({
      counters: { reservedDeliveryAddresses: 0, reservedItemQuantity: 0 },
    });
    expect(world.issues()).toEqual([]);
  });

  it('일부만 환불된 결제는 닫지 않고 한 번 알리며, 나머지까지 환불하면 닫는다', async () => {
    const orderId = await closeByCleanup('PARTIAL_CANCELLED');
    await world.payments.cleanupPendingOrders();

    expect(world.order(orderId)['status']).toBe('PENDING');
    expect(world.issues()).toEqual([
      expect.objectContaining({
        type: 'PROVIDER_REVERSAL_DETECTED',
        status: 'OPEN',
        orderId,
        severity: 'critical',
      }),
    ]);

    world.provider.set(orderId, 'CANCELLED');
    await world.payments.cleanupPendingOrders();
    expect(world.order(orderId)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'payment_failed',
    });
    expect(world.issues()).toHaveLength(1);
  });

  it('서버가 모르는 결제 상태는 결제가 없다고 보지 않고 조회하지 못한 것처럼 둔다', async () => {
    const orderId = await closeByCleanup('SOMETHING_NEW');

    expect(world.order(orderId)['status']).toBe('PENDING');
    expect(world.issues()).toEqual([
      expect.objectContaining({
        type: 'PAYMENT_LOOKUP_FAILED',
        status: 'OPEN',
        latestSnapshot: expect.objectContaining({ providerType: 'UNKNOWN_PAYMENT_STATUS' }),
      }),
    ]);

    world.provider.delete(orderId);
    await world.payments.cleanupPendingOrders();
    await world.payments.reconcileCancelledOrderPayments();
    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'timeout' });
    expect(world.issues()).toEqual([expect.objectContaining({ status: 'RESOLVED' })]);
  });

  it.each<[string, () => Promise<string>]>([
    ['시간이 지나 닫힌', () => closeByCleanup('PAY_PENDING')],
    [
      '손님이 결제 전에 취소한',
      async () => {
        const orderId = await world.placeOrder();
        await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
        return orderId;
      },
    ],
  ])('%s 주문의 결제가 일부만 환불돼 있으면 한 번 알린다', async (_label, close) => {
    const orderId = await close();
    expect(world.order(orderId)['status']).toBe('CANCELLED');
    world.provider.set(orderId, 'PARTIAL_CANCELLED');

    await expect(world.payments.reconcileCancelledOrderPayment(orderId)).resolves.toBe('not_paid');
    world.patchOrder(orderId, { latePaymentCheckedAtMs: null });
    await world.payments.reconcileCancelledOrderPayment(orderId);

    expect(world.issues()).toEqual([
      expect.objectContaining({ type: 'PROVIDER_REVERSAL_DETECTED', status: 'OPEN', orderId }),
    ]);
    expect(world.portone.refund).not.toHaveBeenCalled();
  });

  describe.each([
    ['결제 완료 웹훅', (orderId: string) => world.webhook('Transaction.Paid', orderId)],
    ['10분 작업', () => world.payments.reconcileCancelledOrderPayments()],
  ])('닫은 뒤 %s로 결제가 확인되면', (_label, confirm) => {
    const confirmTwice = async (orderId: string) => {
      world.provider.set(orderId, 'PAID');
      await confirm(orderId);
      await confirm(orderId);
    };

    const expectRefundedOnceWithNotice = (orderId: string) => {
      expect(world.order(orderId)['status']).toBe('CANCELLED');
      expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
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

    it('timeout 주문은 자리가 있으면 다시 확정한다', async () => {
      const orderId = await closeByCleanup();
      await confirmTwice(orderId);

      expect(world.order(orderId)['status']).toBe('ACCEPTED');
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.occ.getData('saleRounds/r')).toMatchObject({
        counters: { orderedDeliveryAddresses: 1, orderedItemQuantity: 1 },
      });
    });

    it('timeout 주문은 자리가 없으면 한 번 환불하고 안내한다', async () => {
      const orderId = await closeByCleanup();
      const item = world.occ.getData('saleRoundItems/i') as Record<string, unknown>;
      world.occ.seed('saleRoundItems/i', { ...item, orderedQuantity: item['saleLimitQuantity'] });
      await confirmTwice(orderId);

      expectRefundedOnceWithNotice(orderId);
    });

    it('payment_failed 주문은 자리가 있어도 한 번 환불하고 안내한다', async () => {
      const orderId = await closeByCleanup('FAILED');
      await confirmTwice(orderId);

      expectRefundedOnceWithNotice(orderId);
      expect(world.occ.getData('saleRounds/r')).toMatchObject({
        counters: { orderedDeliveryAddresses: 0, reservedDeliveryAddresses: 0 },
      });
    });
  });
});
