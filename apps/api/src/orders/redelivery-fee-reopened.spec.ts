// 만든 지 오래된 재배송비를 손님이 다시 결제하려고 열면, 24시간은 마지막으로 결제 정보를 받아 간 때부터 센다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  customerFaultHold,
  HELD_AT,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { decideCustomerFaultClosure } from './customer-fault-closure.service';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

describe('오래된 재배송비를 다시 결제할 때', () => {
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

  /** 만든 지 30시간 된 청구를 손님이 방금 다시 열었다. */
  async function reopen(status: 'PENDING' | 'FAILED') {
    const orderId = await world.placeHeldOrder();
    const created = await world.requestRedeliveryFee(orderId);
    const chargePath = `orderCharges/${created['id']}`;
    const old = new Date(Date.now() - 30 * HOUR);
    const stored = { ...world.occ.getData(chargePath), status, createdAt: old };
    delete (stored as Record<string, unknown>)['paymentRequestedAt'];
    world.occ.seed(chargePath, stored);
    const again = await world.requestRedeliveryFee(orderId);
    expect(again).toMatchObject({ id: created['id'], status: 'PENDING' });
    const paymentId = created['portonePaymentId'] as string;
    return { orderId, paymentId, charge: () => world.occ.getData(chargePath)! };
  }

  const cancelOrder = (orderId: string) =>
    world.lifecycle.cancelForRound({
      storeId: 's',
      orderId,
      expectedStatus: 'DELIVERY_HELD',
      reason: '판매자 취소',
    });

  it.each(['PENDING', 'FAILED'] as const)(
    '%s 청구를 다시 연 뒤 주문이 취소돼도 닫지 않고, 웹훅 없이 승인되면 환불한다',
    async (status) => {
      const { orderId, paymentId, charge } = await reopen(status);
      world.provider.set(paymentId, 'READY');
      await cancelOrder(orderId);

      await world.chargePayments.reconcilePendingCharges();
      expect(charge()).toMatchObject({ status: 'PENDING' });

      // 막 다시 열린 청구라 한 시간이 아니라 5분 간격으로 다시 본다.
      world.portone.refund.mockClear();
      world.provider.set(paymentId, 'PAID');
      offset = 6 * MINUTE;
      await world.chargePayments.reconcilePendingCharges();

      expect(charge()).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.portone.refund.mock.calls[0][0]).toBe(paymentId);
    },
  );

  it('다시 연 때부터도 24시간이 지나면 필요 없는 청구를 닫는다', async () => {
    const { orderId, paymentId, charge } = await reopen('FAILED');
    world.provider.set(paymentId, 'READY');
    world.patchOrder(orderId, {
      deliveryHold: customerFaultHold(HELD_AT, { resolvedAt: '2027-01-27T00:00:00.000Z' }),
    });

    offset = 23 * HOUR;
    await world.chargePayments.reconcilePendingCharges();
    expect(charge()).toMatchObject({ status: 'PENDING' });
    offset = 25 * HOUR;
    await world.chargePayments.reconcilePendingCharges();
    expect(charge()).toMatchObject({ status: 'FAILED' });
  });

  it('환불 없는 종결도 마지막으로 결제를 연 때부터 24시간 동안 막는다', async () => {
    const { orderId, charge } = await reopen('PENDING');
    const heldAtMs = Date.parse(HELD_AT);
    const decide = (requestedAgo: number) => {
      const nowMs = heldAtMs + 10 * 24 * HOUR;
      return decideCustomerFaultClosure(
        { ...world.order(orderId), id: orderId, deliveryMethod: 'direct' },
        {
          chargeId: String(charge()['id']),
          exists: true,
          data: {
            ...charge(),
            createdAt: new Date(nowMs - 48 * HOUR),
            paymentRequestedAt: new Date(nowMs - requestedAgo),
          },
        },
        nowMs,
      ).reason;
    };

    expect(decide(23 * HOUR)).toBe('REDELIVERY_PAYMENT_IN_PROGRESS');
    expect(decide(24 * HOUR)).toBe('OK');
  });

  it('이미 결제된 청구를 다시 물어도 결제 시각을 바꾸지 않는다', async () => {
    const { orderId, paymentId, charge } = await reopen('PENDING');
    world.provider.set(paymentId, 'PAID');
    await world.webhook('Transaction.Paid', paymentId);
    const before = charge()['paymentRequestedAt'];

    offset = HOUR;
    await expect(world.requestRedeliveryFee(orderId)).resolves.toMatchObject({ status: 'PAID' });

    expect(charge()['paymentRequestedAt']).toEqual(before);
  });
});
