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

  it.each(['Transaction.Paid', 'Transaction.Cancelled'])(
    '환불을 저장한 답을 잃은 뒤 결제사 웹훅(%s)이 오면 같은 키로 안내한다',
    async (type) => {
      const orderId = await world.placeOrder();
      await cancelByConsumer(orderId);
      world.provider.set(orderId, 'PAID');
      const run = world.occ.firestore.runTransaction;
      let lost = false;
      const spy = jest
        .spyOn(world.occ.firestore, 'runTransaction')
        .mockImplementation(async (callback: any) => {
          const result = await run(callback);
          if (!lost && world.order(orderId)['refundNoticeKind']) {
            lost = true;
            throw new Error('응답 없음');
          }
          return result;
        });
      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('응답 없음');
      expect(world.notifications.sendToUser).not.toHaveBeenCalled();
      spy.mockRestore();

      await world.webhook(type, orderId);
      expectRefundedOnceWithNotice(orderId);
    },
  );

  it('자리가 없어 환불한 늦은 결제도 답을 잃은 뒤 웹훅이 오면 같은 키로 안내한다', async () => {
    const orderId = await world.placeOrder();
    offset = 16 * MINUTE;
    await world.payments.cleanupPendingOrders();
    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'timeout' });
    world.occ.seed('saleRounds/r', { ...world.occ.getData('saleRounds/r'), status: 'CLOSED', closeReason: 'MANUAL' });
    world.provider.set(orderId, 'PAID');
    const run = world.occ.firestore.runTransaction;
    let lost = false;
    const spy = jest
      .spyOn(world.occ.firestore, 'runTransaction')
      .mockImplementation(async (callback: any) => {
        const result = await run(callback);
        if (!lost && world.order(orderId)['latePaymentRefundedAt']) {
          lost = true;
          throw new Error('응답 없음');
        }
        return result;
      });
    await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('응답 없음');
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();
    spy.mockRestore();

    await world.webhook('Transaction.Paid', orderId);
    expectRefundedOnceWithNotice(orderId);
  });

  it('손님 취소로 환불한 주문에는 결제사 취소 웹훅이 와도 늦은 결제로 알리지 않는다', async () => {
    const orderId = await world.placePaidOrder();
    await cancelByConsumer(orderId);
    await world.webhook('Transaction.Cancelled', orderId);
    await world.webhook('Transaction.Paid', orderId);
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();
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

  describe.each(['timeout', 'payment_failed'])('손님이 적은 사유가 %s여도', (reason) => {
    const cancelWithReason = (orderId: string) =>
      world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u', reason });

    it.each([
      ['완료 웹훅', (orderId: string) => world.webhook('Transaction.Paid', orderId)],
      ['10분 작업', () => world.payments.reconcileCancelledOrderPayments()],
    ])('%s로 확인된 늦은 결제는 주문을 되살리지 않고 환불한다', async (_label, confirm) => {
      const orderId = await world.placeOrder();
      await cancelWithReason(orderId);
      world.provider.set(orderId, 'PAID');

      await confirm(orderId);
      await confirm(orderId);

      expectRefundedOnceWithNotice(orderId);
      expect(world.occ.getData('saleRounds/r')).toMatchObject({
        counters: { orderedDeliveryAddresses: 0, reservedDeliveryAddresses: 0 },
      });
    });

    it('결제한 주문의 취소는 늦은 결제로 보지 않는다', async () => {
      const orderId = await world.placePaidOrder();
      await cancelWithReason(orderId);
      world.portone.getPayment.mockClear();
      world.portone.refund.mockClear();

      await world.payments.reconcileCancelledOrderPayments();
      await world.webhook('Transaction.Paid', orderId);

      expect(world.order(orderId)['status']).toBe('CANCELLED');
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.notifications.sendToUser).not.toHaveBeenCalled();
    });
  });

  it('시간이 지나 닫힌 주문을 손님이 취소하면 그 뒤 결제는 되살리지 않고 환불한다', async () => {
    const orderId = await world.placeOrder();
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * MINUTE) });
    await world.payments.cleanupPendingOrders();
    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'timeout' });
    await cancelByConsumer(orderId);
    world.provider.set(orderId, 'PAID');

    await world.payments.reconcileCancelledOrderPayments();

    expectRefundedOnceWithNotice(orderId);
  });

  describe('취소가 진행 중일 때 다른 길이 먼저 주문을 닫으면', () => {
    const roundCounters = () => world.occ.getData('saleRounds/r')?.['counters'];
    const closers: Array<[string, (orderId: string) => Promise<unknown>]> = [
      ['실패 웹훅', (orderId) => world.webhook('Transaction.Failed', orderId)],
      [
        '15분 정리',
        async (orderId) => {
          world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * MINUTE) });
          await world.payments.cleanupPendingOrders();
        },
      ],
    ];

    it.each(closers)('%s: 취소 사유와 표시를 남기고 자리는 한 번만 돌려준다', async (_label, close) => {
      const other = await world.placeOrder('attempt-other');
      const orderId = await world.placeOrder('attempt-0001', { sameItemAgain: true });
      world.provider.set(orderId, 'FAILED');
      // 취소를 시작한 뒤 마무리하기 전에 다른 길이 끼어든다.
      const finishLocally = world.lifecycle['applyLocalCancellation'].bind(world.lifecycle);
      jest
        .spyOn(world.lifecycle as never, 'applyLocalCancellation')
        .mockImplementationOnce((async (...args: Parameters<typeof finishLocally>) => {
          await close(orderId);
          return finishLocally(...args);
        }) as never);

      await expect(cancelByConsumer(orderId)).resolves.toMatchObject({ status: 'CANCELLED' });

      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: '소비자 취소',
        cancellation: { status: 'COMPLETED', reason: '소비자 취소' },
        cancelledBeforePaymentAt: expect.anything(),
      });
      expect(world.order(other)['status']).toBe('PENDING');
      expect(roundCounters()).toMatchObject({
        reservedDeliveryAddresses: 1,
        reservedItemQuantity: 1,
        orderedDeliveryAddresses: 0,
      });

      world.provider.set(orderId, 'PAID');
      await world.payments.reconcileCancelledOrderPayments();
      expectRefundedOnceWithNotice(orderId);
    });

    it('취소가 마무리 전에 멈춘 채 실패 웹훅이 닫아도 늦은 결제를 찾아 환불한다', async () => {
      const orderId = await world.placeOrder();
      world.patchOrder(orderId, {
        cancellation: {
          status: 'LOCAL_PENDING',
          reason: '소비자 취소',
          updatedAt: new Date().toISOString(),
        },
      });
      world.provider.set(orderId, 'FAILED');
      await world.webhook('Transaction.Failed', orderId);
      world.provider.set(orderId, 'PAID');

      await world.payments.reconcileCancelledOrderPayments();

      expectRefundedOnceWithNotice(orderId);
      expect(world.issues()).toEqual([]);
    });

    it('예전 서버가 표시 없이 닫아 둔 취소를 끝낼 때도 표시를 남긴다', async () => {
      const orderId = await world.placeOrder();
      world.patchOrder(orderId, {
        status: 'CANCELLED',
        cancelReason: 'payment_failed',
        cancellation: {
          status: 'LOCAL_PENDING',
          reason: '소비자 취소',
          updatedAt: new Date().toISOString(),
        },
      });

      await cancelByConsumer(orderId);

      expect(world.order(orderId)).toMatchObject({
        cancellation: { status: 'COMPLETED' },
        cancelledBeforePaymentAt: expect.anything(),
      });
    });

    it('이미 확인된 결제가 결제사에서 취소됐으면 결제 기록까지 맞춘 뒤 닫는다', async () => {
      const orderId = await world.placeOrder();
      world.patchOrder(orderId, {
        cancellation: {
          status: 'LOCAL_PENDING',
          reason: '소비자 취소',
          updatedAt: new Date().toISOString(),
        },
      });
      world.provider.set(orderId, 'PAID');
      world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('timeout');
      // 결제사 화면에서 직접 환불했다.
      world.provider.set(orderId, 'CANCELLED');
      world.portone.refund.mockClear();
      await world.webhook('Transaction.Cancelled', orderId);

      expect(world.portone.refund).not.toHaveBeenCalled();

      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
      expect(roundCounters()).toMatchObject({ reservedDeliveryAddresses: 0 });
    });
  });

  it('환불이 끝난 뒤 늦게 도착한 실패 기록은 끝난 취소를 되돌리지 않는다', async () => {
    const orderId = await world.placeOrder();
    await cancelByConsumer(orderId);
    world.provider.set(orderId, 'PAID');
    // 앞 시도의 환불 요청이 시간 초과로 끝나기 전에 다른 시도가 환불을 끝낸다.
    const refunds = world.payments['finalization']['refunds'];
    const refundByOrderId = refunds.refundByOrderId.bind(refunds);
    jest.spyOn(refunds, 'refundByOrderId').mockImplementationOnce(async (...args) => {
      await refundByOrderId(...args);
      throw new Error('timeout');
    });

    await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('timeout');

    expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    expect(world.order(orderId)).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
    expect(world.order(orderId)['cancellation']).not.toHaveProperty('autoRefundFailures');
  });
});
