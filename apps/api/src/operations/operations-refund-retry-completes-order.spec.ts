// 운영 기록의 "환불 재시도"는 환불만 하지 않고 진행 중이던 주문 취소까지 끝낸 뒤에만 기록을 닫는다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  ROUND_PRICE,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { REFUND_NOTICE_REASONS } from '../notifications/refund-notice-reasons';

const ADMIN_NOTICE = '운영 확인 후 전액 환불했습니다';
const LATE_PAYMENT_NOTICE = '결제 확인이 늦어 주문을 받을 수 없어 전액 환불했습니다';

describe('환불 재시도와 주문 취소', () => {
  let world: RoundPaymentWorld;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
  });

  afterEach(() => jest.restoreAllMocks());

  const refundIssue = () => world.issues('AUTO_REFUND_FAILED')[0];
  const retry = (issueId = refundIssue()['id']) =>
    world.operations.executeAction({ issueId, actorId: 'seller', actionType: 'RETRY_REFUND' });
  const cancelByConsumer = (orderId: string) =>
    world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u', reason: '단순 변심' });
  const failRefundOnce = () => world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
  const notices = () =>
    world.notifications.sendToUser.mock.calls.map((call) => [call[1], call[2].reason]);

  it('취소 중 실패한 환불을 다시 시도하면 주문 취소·자리·안내까지 끝나고 기록이 닫힌다', async () => {
    const orderId = await world.placePaidOrder();
    failRefundOnce();
    await expect(cancelByConsumer(orderId)).rejects.toThrow('timeout');
    expect(world.order(orderId)).toMatchObject({
      status: 'ACCEPTED',
      cancellation: { status: 'REFUND_FAILED' },
    });

    await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

    expect(world.order(orderId)).toMatchObject({
      status: 'CANCELLED',
      cancelReason: '단순 변심',
      cancellation: { status: 'COMPLETED' },
    });
    expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    expect(world.occ.getData('saleRounds/r')).toMatchObject({
      counters: { orderedDeliveryAddresses: 0, orderedItemQuantity: 0 },
    });
    expect(notices()).toEqual([['ORDER_CANCELLED', ADMIN_NOTICE]]);
    const keys = world.portone.refund.mock.calls.map((call) => call[3]);
    expect(new Set(keys).size).toBe(1);

    // 닫힌 기록의 재시도는 아무것도 하지 않는다.
    const calls = world.portone.refund.mock.calls.length;
    await retry(world.issues('AUTO_REFUND_FAILED')[0]['id']);
    expect(world.portone.refund).toHaveBeenCalledTimes(calls);
  });

  it.each(['REFUND_FAILED', 'LOCAL_PENDING', 'LOCAL_FAILED'])(
    '환불은 이미 끝났고 취소만 %s에 멈췄으면 추가 환불 없이 취소를 끝낸 뒤 닫는다',
    async (status) => {
      const orderId = await world.placePaidOrder();
      failRefundOnce();
      await expect(cancelByConsumer(orderId)).rejects.toThrow('timeout');
      const payment = world.occ.getData(`payments/${orderId}`)!;
      world.occ.seed(`payments/${orderId}`, {
        ...payment,
        status: 'CANCELLED',
        refundedAt: new Date(),
        refundClaim: null,
      });
      world.patchOrder(orderId, {
        cancellation: { ...world.order(orderId)['cancellation'], status },
      });
      world.portone.refund.mockClear();

      await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order(orderId)['status']).toBe('CANCELLED');
    },
  );

  it('보류 주문이면 낸 재배송비도 함께 환불하고 끝낸다', async () => {
    const orderId = await world.placeHeldOrder();
    const charge = await world.requestRedeliveryFee(orderId);
    world.provider.set(charge['portonePaymentId'], 'PAID');
    await world.webhook('Transaction.Paid', charge['portonePaymentId']);
    failRefundOnce();
    await expect(
      world.lifecycle.cancelForRound({
        storeId: 's',
        orderId,
        expectedStatus: 'DELIVERY_HELD',
        reason: '판매자 취소',
      }),
    ).rejects.toThrow('timeout');

    await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

    expect(world.occ.getData(`orderCharges/${charge['id']}`)).toMatchObject({ status: 'REFUNDED' });
    expect(world.order(orderId)['status']).toBe('CANCELLED');
    expect(world.occ.getData('saleRounds/r')).toMatchObject({ counters: { heldOrderCount: 0 } });
  });

  it('재배송비 환불 기록을 다시 시도해도 진행 중인 취소를 끝낸 뒤 닫는다', async () => {
    const orderId = await world.placeHeldOrder();
    const charge = await world.requestRedeliveryFee(orderId);
    world.provider.set(charge['portonePaymentId'], 'PAID');
    await world.webhook('Transaction.Paid', charge['portonePaymentId']);
    world.portone.refund.mockImplementation(async (id: string) => {
      if (id === charge['portonePaymentId']) throw new Error('timeout');
      world.provider.set(id, 'CANCELLED');
    });
    await expect(
      world.lifecycle.cancelForRound({
        storeId: 's',
        orderId,
        expectedStatus: 'DELIVERY_HELD',
        reason: '판매자 취소',
      }),
    ).rejects.toThrow('timeout');
    expect(refundIssue()).toMatchObject({ chargeId: charge['id'] });
    world.portone.refund.mockImplementation(async (id: string) => {
      world.provider.set(id, 'CANCELLED');
    });

    await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

    expect(world.order(orderId)).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
  });

  it('배송 뒤 환불이 멈췄으면 처음 사유로 배송 후 환불을 끝낸다', async () => {
    const orderId = await world.placePaidOrder();
    world.patchOrder(orderId, { status: 'DELIVERED' });
    world.occ.seed(`settlements/${orderId}`, {
      id: orderId,
      orderId,
      storeId: 's',
      status: 'pending',
      netAmount: 28500,
      settledAt: new Date(),
    });
    failRefundOnce();
    await expect(
      world.postDeliveryRefunds.refund({
        storeId: 's',
        orderId,
        reasonCode: 'BROKEN',
        memo: '화분 깨짐',
        actorRole: 'seller',
        actorId: 'seller',
      }),
    ).rejects.toThrow('timeout');

    await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

    expect(world.order(orderId)).toMatchObject({
      status: 'CANCELLED',
      postDeliveryRefund: {
        reasonCode: 'BROKEN',
        memo: '화분 깨짐',
        completedAt: expect.any(String),
      },
    });
    expect(world.occ.getData(`settlements/${orderId}`)).toMatchObject({ status: 'cancelled' });
    expect(notices()).toEqual([['ORDER_CANCELLED', '상품 파손으로 전액 환불했습니다']]);
  });

  it('결제 전에 취소된 주문의 늦은 결제 환불을 다시 시도하면 늦은 결제로 안내한다', async () => {
    const orderId = await world.placeOrder();
    await cancelByConsumer(orderId);
    world.provider.set(orderId, 'PAID');
    failRefundOnce();
    await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('timeout');

    await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

    expect(world.order(orderId)).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
    expect(notices()).toEqual([['ORDER_CANCELLED', LATE_PAYMENT_NOTICE]]);
  });

  it('환불이 또 실패하면 기록과 취소를 열린 채로 둔다', async () => {
    const orderId = await world.placePaidOrder();
    failRefundOnce();
    await expect(cancelByConsumer(orderId)).rejects.toThrow('timeout');
    failRefundOnce();

    await expect(retry()).rejects.toThrow('timeout');

    expect(refundIssue()).toMatchObject({ status: 'OPEN', actionClaim: null });
    expect(world.order(orderId)).toMatchObject({
      status: 'ACCEPTED',
      cancellation: { status: 'REFUND_FAILED' },
    });
    expect(world.notifications.sendToUser).not.toHaveBeenCalled();
  });

  it('환불은 됐지만 주문이 취소되지 않았으면 기록을 닫지 않고 다음 할 일을 알린다', async () => {
    const orderId = await world.placePaidOrder();
    failRefundOnce();
    await expect(
      world.payments.processRefundByOrderId(orderId, '판매자 취소'),
    ).rejects.toThrow('timeout');

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(retry()).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining('주문 취소가 끝나지 않았습니다'),
      });
    }

    expect(world.portone.refund).toHaveBeenCalledTimes(2);
    expect(refundIssue()).toMatchObject({
      status: 'OPEN',
      actions: [
        expect.objectContaining({ failureCode: 'ORDER_CANCELLATION_INCOMPLETE' }),
        expect.objectContaining({ failureCode: 'ORDER_CANCELLATION_INCOMPLETE' }),
      ],
    });
  });

  describe('이 경로가 끝낼 수 없는 예전 방식 주문', () => {
    const seedLegacy = async (cancellation: Record<string, unknown>) => {
      world.occ.seed('orders/legacy', {
        id: 'legacy',
        storeId: 's',
        userId: 'u',
        status: 'ACCEPTED',
        totalAmount: ROUND_PRICE,
        cancellation,
      });
      world.occ.seed('payments/legacy', {
        id: 'legacy',
        orderId: 'legacy',
        storeId: 's',
        userId: 'u',
        portonePaymentId: 'legacy',
        amount: ROUND_PRICE,
        status: 'PAID',
        refundedAt: null,
      });
      world.provider.set('legacy', 'PAID');
      await world.issueWriter.createOrMergeIssue({
        storeId: 's',
        orderId: 'legacy',
        paymentId: 'legacy',
        type: 'AUTO_REFUND_FAILED',
        severity: 'critical',
        idempotencyKey: 'auto-refund-failed:legacy',
      });
    };

    it.each(['REFUNDING', 'REFUND_FAILED'])(
      '취소가 %s에 멈췄어도 돈은 환불하고, 주문이 남았다고 답한다',
      async (status) => {
        await seedLegacy({ status, reason: '판매자 취소', updatedAt: new Date().toISOString() });

        await expect(retry()).rejects.toMatchObject({
          status: 409,
          message: expect.stringContaining('주문 취소가 끝나지 않았습니다'),
        });

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.occ.getData('payments/legacy')).toMatchObject({ status: 'CANCELLED' });
        expect(refundIssue()).toMatchObject({
          status: 'OPEN',
          actions: [expect.objectContaining({ failureCode: 'ORDER_CANCELLATION_INCOMPLETE' })],
        });

        // 환불은 끝났으므로 다시 눌러도 결제사에 요청하지 않는다.
        await expect(retry()).rejects.toMatchObject({ status: 409 });
        expect(world.portone.refund).toHaveBeenCalledTimes(1);
      },
    );
  });

  describe('배송 후 환불에서 정산 취소만 남았을 때', () => {
    const refundAfterDelivery = (orderId: string) =>
      world.postDeliveryRefunds.refund({
        storeId: 's',
        orderId,
        reasonCode: 'BROKEN',
        memo: '화분 깨짐',
        actorRole: 'seller',
        actorId: 'seller',
      });

    /** 첫 환불이 실패해 기록이 열렸고, 다시 눌러 돈과 주문은 끝났지만 정산 취소가 실패했다. */
    const stopBeforeSettlement = async (settlement: Record<string, unknown>) => {
      const orderId = await world.placePaidOrder();
      world.patchOrder(orderId, { status: 'DELIVERED' });
      world.occ.seed(`settlements/${orderId}`, {
        id: orderId,
        orderId,
        storeId: 's',
        status: 'pending',
        netAmount: 28500,
        settledAt: new Date(),
      });
      failRefundOnce();
      await expect(refundAfterDelivery(orderId)).rejects.toThrow('timeout');
      jest
        .spyOn(world.settlements, 'cancelSettlement')
        .mockRejectedValueOnce(new Error('settlement down'));
      await expect(refundAfterDelivery(orderId)).rejects.toThrow('settlement down');
      world.occ.seed(`settlements/${orderId}`, {
        ...world.occ.getData(`settlements/${orderId}`),
        ...settlement,
      });
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      expect(world.notifications.sendToUser).not.toHaveBeenCalled();
      world.portone.refund.mockClear();
      return orderId;
    };

    it('환불 재시도가 추가 환불 없이 정산 취소와 안내까지 끝낸 뒤 닫는다', async () => {
      const orderId = await stopBeforeSettlement({ status: 'pending' });

      await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.occ.getData(`settlements/${orderId}`)).toMatchObject({ status: 'cancelled' });
      expect(notices()).toEqual([['ORDER_CANCELLED', '상품 파손으로 전액 환불했습니다']]);
    });

    it('이미 지급한 정산이면 회수 기록까지 남긴 뒤 닫는다', async () => {
      const orderId = await stopBeforeSettlement({ status: 'paid' });

      await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });

      expect(world.occ.getData(`settlements/${orderId}`)).toMatchObject({
        status: 'paid',
        recoveryRequired: true,
      });
      expect(world.issues('SETTLEMENT_RECOVERY_REQUIRED')).toHaveLength(1);
    });

    it('정산 취소가 또 실패하면 기록을 열어 둔다', async () => {
      await stopBeforeSettlement({ status: 'pending' });
      jest
        .spyOn(world.settlements, 'cancelSettlement')
        .mockRejectedValueOnce(new Error('settlement down'));

      await expect(retry()).rejects.toThrow('settlement down');

      expect(refundIssue()).toMatchObject({ status: 'OPEN', actionClaim: null });
      await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });
    });
  });

  it.each([
    ['취소됨', { status: 'CANCELLED' }],
    ['취소 중', { cancellation: { status: 'CANCELLING' } }],
    ['취소 실패', { cancellation: { status: 'LOCAL_FAILED' } }],
  ])('회차가 %s이면 회차 취소로 한 번만 안내한다', async (_label, round) => {
    const orderId = await world.placePaidOrder();
    const cancelForRound = () =>
      world.lifecycle.cancelForRound({
        storeId: 's',
        orderId,
        expectedStatus: 'ACCEPTED',
        reason: '판매 회차 취소',
        customerNotice: 'ROUND_CANCELLED',
      });
    failRefundOnce();
    await expect(cancelForRound()).rejects.toThrow('timeout');
    world.occ.seed('saleRounds/r', { ...world.occ.getData('saleRounds/r'), ...round });

    await expect(retry()).resolves.toMatchObject({ status: 'RESOLVED' });
    // 회차 취소를 다시 눌러도 같은 안내 키라 한 번만 간다.
    await cancelForRound();

    expect(notices()).toEqual([['ORDER_CANCELLED', REFUND_NOTICE_REASONS.ROUND_CANCELLED]]);
    expect(world.notifications.sendToUser.mock.calls[0][4]).toBe(
      `refund-notice:ROUND_CANCELLED:${orderId}`,
    );
  });
});
