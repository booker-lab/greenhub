// 결제 실패·취소 웹훅은 PortOne을 다시 읽어 실패·취소로 끝난 결제만 닫는다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  customerFaultHold,
  HELD_AT,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { PortoneError } from './portone.client';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('결제 실패 웹훅의 PortOne 확인', () => {
  let world: RoundPaymentWorld;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
  });

  afterEach(() => jest.restoreAllMocks());

  describe('본 결제', () => {
    it('PortOne에서도 실패로 끝났으면 주문을 payment_failed로 닫고 자리를 돌려준다', async () => {
      const orderId = await world.placeOrder();
      world.provider.set(orderId, 'FAILED');

      await world.webhook('Transaction.Failed', orderId);
      await world.webhook('Transaction.Failed', orderId);

      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_failed',
      });
      expect(world.occ.getData('saleRounds/r')).toMatchObject({
        counters: { reservedDeliveryAddresses: 0, reservedItemQuantity: 0 },
      });
      // 닫힌 주문의 재전송은 다시 조회하지 않는다.
      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
    });

    it.each(['READY', 'PAY_PENDING', 'VIRTUAL_ACCOUNT_ISSUED', 'PARTIAL_CANCELLED'])(
      '다시 결제하는 중(%s)이면 닫지 않고, 이어서 결제되면 확정한다',
      async (status) => {
        const orderId = await world.placeOrder();
        world.provider.set(orderId, status);

        await expect(world.webhook('Transaction.Failed', orderId)).resolves.toMatchObject({
          ok: true,
        });
        expect(world.order(orderId)['status']).toBe('PENDING');

        world.provider.set(orderId, 'PAID');
        await world.webhook('Transaction.Paid', orderId);
        expect(world.order(orderId)['status']).toBe('ACCEPTED');
        expect(world.portone.refund).not.toHaveBeenCalled();
      },
    );

    it('이미 결제됐으면 웹훅 종류와 상관없이 확정하고, 뒤이은 완료 웹훅은 아무것도 더하지 않는다', async () => {
      const orderId = await world.placeOrder();
      world.provider.set(orderId, 'PAID');

      await Promise.all([
        world.webhook('Transaction.Failed', orderId),
        world.webhook('Transaction.Paid', orderId),
      ]);
      await world.webhook('Transaction.Failed', orderId);

      expect(world.order(orderId)['status']).toBe('ACCEPTED');
      expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'PAID' });
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.notifications.sendToUser).toHaveBeenCalledTimes(1);
      expect(world.occ.getData('saleRounds/r')).toMatchObject({
        counters: { orderedDeliveryAddresses: 1, reservedDeliveryAddresses: 0 },
      });
    });

    it.each([
      ['조회 실패', () => new PortoneError(503, 'TEMPORARY', '일시 오류')],
      ['결제 없음', () => new PortoneError(404, 'PAYMENT_NOT_FOUND', '없음')],
    ])('%s면 닫지 않고 15분 정리에 맡긴다', async (_label, makeError) => {
      const orderId = await world.placeOrder();
      world.portone.getPayment.mockRejectedValueOnce(makeError());

      await expect(world.webhook('Transaction.Failed', orderId)).resolves.toMatchObject({
        ok: true,
      });
      expect(world.order(orderId)['status']).toBe('PENDING');

      world.provider.set(orderId, 'FAILED');
      world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * 60 * 1000) });
      await world.payments.cleanupPendingOrders();
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_failed',
      });
    });
  });

  describe('재배송비', () => {
    it('결제에 실패해도 지금 보류에 필요한 청구는 다시 결제할 수 있다', async () => {
      const orderId = await world.placeHeldOrder();
      const charge = await world.requestRedeliveryFee(orderId);
      world.provider.set(charge['portonePaymentId'], 'FAILED');

      await world.webhook('Transaction.Failed', charge['portonePaymentId']);

      expect(world.redeliveryPayment(orderId)).toMatchObject({
        status: 'PENDING',
        canPay: true,
        requiresRecovery: false,
      });
      const again = await world.requestRedeliveryFee(orderId);
      expect(again).toMatchObject({ id: charge['id'], status: 'PENDING' });

      world.provider.set(charge['portonePaymentId'], 'PAID');
      await world.webhook('Transaction.Paid', charge['portonePaymentId']);
      expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'PAID', paid: true });
      expect(world.portone.refund).not.toHaveBeenCalled();
    });

    it('이미 결제됐으면 실패 웹훅에서도 확정한다', async () => {
      const orderId = await world.placeHeldOrder();
      const charge = await world.requestRedeliveryFee(orderId);
      world.provider.set(charge['portonePaymentId'], 'PAID');

      await world.webhook('Transaction.Failed', charge['portonePaymentId']);

      expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'PAID', paid: true });
    });

    it('조회하지 못하면 청구를 바꾸지 않는다', async () => {
      const orderId = await world.placeHeldOrder();
      const charge = await world.requestRedeliveryFee(orderId);
      world.portone.getPayment.mockRejectedValueOnce(new PortoneError(503, 'TEMPORARY', '오류'));

      await expect(
        world.webhook('Transaction.Failed', charge['portonePaymentId']),
      ).resolves.toMatchObject({ ok: true });

      expect(world.occ.getData(`orderCharges/${charge['id']}`)).toMatchObject({
        status: 'PENDING',
      });
    });

    it('더는 필요 없는 청구는 매분 작업과 같이 24시간이 지난 뒤에만 닫는다', async () => {
      const orderId = await world.placeHeldOrder();
      const charge = await world.requestRedeliveryFee(orderId);
      const chargePath = `orderCharges/${charge['id']}`;
      world.provider.set(charge['portonePaymentId'], 'FAILED');
      world.patchOrder(orderId, {
        deliveryHold: customerFaultHold(HELD_AT, { resolvedAt: '2027-01-27T00:00:00.000Z' }),
      });

      await world.webhook('Transaction.Failed', charge['portonePaymentId']);
      expect(world.occ.getData(chargePath)).toMatchObject({ status: 'PENDING' });

      world.occ.seed(chargePath, {
        ...world.occ.getData(chargePath),
        createdAt: new Date(Date.now() - DAY_MS - 1000),
      });
      await world.webhook('Transaction.Failed', charge['portonePaymentId']);
      expect(world.occ.getData(chargePath)).toMatchObject({ status: 'FAILED' });
    });

    it('예전 서버가 FAILED로 닫은 필요한 청구도 다시 결제할 수 있고, 요청하면 PENDING으로 돌아온다', async () => {
      const orderId = await world.placeHeldOrder();
      const charge = await world.requestRedeliveryFee(orderId);
      const chargePath = `orderCharges/${charge['id']}`;
      world.occ.seed(chargePath, {
        ...world.occ.getData(chargePath),
        status: 'FAILED',
        failedAt: new Date(),
      });

      // 배포된 손님 앱은 status FAILED와 canPay를 함께 받으면 주문을 읽지 못한다.
      expect(world.redeliveryPayment(orderId)).toMatchObject({
        status: 'PENDING',
        canPay: true,
        paid: false,
        requiresRecovery: false,
      });
      const again = await world.requestRedeliveryFee(orderId);

      expect(again).toMatchObject({ id: charge['id'], status: 'PENDING', failedAt: null });
      expect(world.occ.getData(chargePath)).toMatchObject({ status: 'PENDING', failedAt: null });
    });
  });
});
