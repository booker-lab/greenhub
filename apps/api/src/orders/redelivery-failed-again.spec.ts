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
});
