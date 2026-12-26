// 재배송비를 낸 재배송이 다시 보류되면 운영 기록을 남기고, 손님에게 결제를 요청하지 않는다.
import { Logger } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  customerFaultHold,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';

describe('유료 재배송 뒤 다시 보류', () => {
  let world: RoundPaymentWorld;

  beforeEach(() => {
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
  });

  afterEach(() => jest.restoreAllMocks());

  /** 재배송비를 내고 다시 배송 중인 주문. */
  async function redelivering(): Promise<string> {
    const orderId = await world.placeHeldOrder();
    const charge = await world.requestRedeliveryFee(orderId);
    world.provider.set(charge['portonePaymentId'], 'PAID');
    await world.webhook('Transaction.Paid', charge['portonePaymentId']);
    await world.lifecycle.updateStatus({
      storeId: 's',
      orderId,
      expectedStatus: 'DELIVERY_HELD',
      dto: { status: 'DELIVERING' } as never,
      requesterId: 'admin',
      requesterRole: 'admin',
    });
    return orderId;
  }

  it('기록 없이 저장된 예전 보류는 손님이 결제를 요청할 때 기록하고 커밋 뒤에 한 번 알린다', async () => {
    const orderId = await redelivering();
    world.patchOrder(orderId, {
      status: 'DELIVERY_HELD',
      deliveryHold: customerFaultHold('2027-01-27T00:00:00.000Z'),
    });
    world.opsAlerts.send.mockClear();

    await world.requestRedeliveryFee(orderId);
    await world.requestRedeliveryFee(orderId);

    expect(world.issues('REDELIVERY_FAILED')).toEqual([
      expect.objectContaining({ status: 'OPEN', orderId, storeId: 's' }),
    ]);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
    expect(world.opsAlerts.send).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'warning', title: '운영 확인: 고객 사유 재배송 실패' }),
    );
  });

  const holdAgain = (orderId: string, hold: Record<string, unknown> = {}) =>
    world.lifecycle.updateStatus({
      storeId: 's',
      orderId,
      expectedStatus: 'DELIVERING',
      dto: { status: 'DELIVERY_HELD', deliveryHold: customerFaultHold('무시됨', hold) } as never,
      requesterId: 'seller',
      requesterRole: 'seller',
    });

  it('보류 저장과 함께 기록을 남기고 커밋 뒤 한 번 알리며, 손님이 결제를 요청해도 다시 만들지 않는다', async () => {
    const orderId = await redelivering();
    world.opsAlerts.send.mockClear();

    await holdAgain(orderId);

    const [issue] = world.issues('REDELIVERY_FAILED');
    expect(issue).toMatchObject({
      status: 'OPEN',
      orderId,
      latestSnapshot: { orderStatus: 'DELIVERY_HELD', failureStage: 'paid_redelivery_failed' },
    });
    const held = world.order(orderId);
    expect(held).toMatchObject({
      status: 'DELIVERY_HELD',
      requiresOperationalReview: true,
      redeliveryFailureIssueId: issue['id'],
      redeliveryFailureHoldAt: held['deliveryHold']['heldAt'],
    });
    expect(world.redeliveryPayment(orderId)).toMatchObject({ canPay: false });
    expect(world.occ.getData('saleRounds/r')).toMatchObject({ counters: { heldOrderCount: 1 } });

    // 사람이 닫은 뒤 같은 보류에서 손님이 다시 요청해도 열거나 알리지 않는다.
    world.occ.seed(`operationIssues/${issue['id']}`, { ...issue, status: 'RESOLVED' });
    await world.requestRedeliveryFee(orderId);
    expect(world.issues('REDELIVERY_FAILED')).toEqual([
      expect.objectContaining({ status: 'RESOLVED' }),
    ]);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
  });

  it('보류가 저장되지 않으면 기록도 알림도 남지 않는다', async () => {
    const orderId = await redelivering();
    world.opsAlerts.send.mockClear();
    world.occ.deleteOutsideTransaction('saleRounds/r');

    await expect(holdAgain(orderId)).rejects.toThrow('회차를 찾을 수 없습니다');

    expect(world.issues('REDELIVERY_FAILED')).toEqual([]);
    expect(world.opsAlerts.send).not.toHaveBeenCalled();
  });

  it('재배송비를 다시 받지 않는 날씨 보류는 기록하지 않는다', async () => {
    const orderId = await redelivering();
    await holdAgain(orderId, {
      reasonCode: 'WEATHER',
      customerResponsible: false,
      redeliveryFee: null,
      nextDeliveryAt: '2027-01-28T00:00:00.000Z',
    });
    expect(world.issues('REDELIVERY_FAILED')).toEqual([]);
  });

  it('첫 고객 책임 보류는 기록하지 않는다', async () => {
    const orderId = await world.placePaidOrder();
    world.patchOrder(orderId, { status: 'DELIVERING', driverId: 'driver' });
    await holdAgain(orderId);
    expect(world.issues('REDELIVERY_FAILED')).toEqual([]);
    expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'MISSING', canPay: true });
  });
});
