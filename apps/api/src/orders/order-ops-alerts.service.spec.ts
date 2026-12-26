import { ConfigService } from '@nestjs/config';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { DELIVERY_HOLD_REASONS } from './dto/update-status.dto';
import { OrderOpsAlertsService } from './order-ops-alerts.service';

// 요청부터 문구까지의 흐름은 test/order-ops-alerts.e2e-spec.ts가 본다. 여기서는 그 흐름으로 만들기 어려운 경우만 본다.
describe('OrderOpsAlertsService', () => {
  const order = {
    orderNumber: '20261224-000007',
    status: 'ACCEPTED',
    orderItems: [{ productName: '호접란', quantity: 1 }],
  };
  const refunded = { status: 'CANCELLED', refundAmount: 57_000 };

  function setup(records: Record<string, Record<string, unknown>> = {}, token = 'fake-token') {
    const memory = createInMemoryFirestore({ 'payments/order-1': refunded, ...records });
    const telegram = jest.fn(
      async (_url: string, _init: { body: string }) => new Response('{}', { status: 200 }),
    );
    const alerts = new OpsAlertService(
      new ConfigService({ OPS_TELEGRAM_BOT_TOKEN: token, OPS_TELEGRAM_CHAT_ID: '1' }),
      telegram as never,
    );
    const service = new OrderOpsAlertsService(memory.firestore as never, alerts);
    const texts = () => telegram.mock.calls.map(([, init]) => JSON.parse(init.body).text as string);
    return { memory, service, texts };
  }

  it('겹친 두 취소 요청이 모두 성공해도 한 번만 알린다', async () => {
    const { service, texts } = setup();
    await Promise.all([
      service.customerCancelled(order, 'order-1'),
      service.customerCancelled(order, 'order-1'),
    ]);
    expect(texts()).toHaveLength(1);
  });

  it('환불된 재배송비를 환불 금액에 더하고, 환불되지 않은 것은 더하지 않는다', async () => {
    const { service, texts } = setup({
      'orderCharges/a': { orderId: 'order-1', status: 'REFUNDED', amount: 5_000 },
      'orderCharges/b': { orderId: 'order-1', status: 'PENDING', amount: 9_000 },
      'orderCharges/c': { orderId: 'order-2', status: 'REFUNDED', amount: 7_000 },
    });
    await service.customerCancelled(order, 'order-1');
    expect(texts()[0]).toContain('환불 금액: 62,000원');
  });

  it('이미 끝난 취소와 환불되지 않은 결제는 알리지 않는다', async () => {
    const done = setup();
    await done.service.customerCancelled({ ...order, status: 'CANCELLED' }, 'order-1');
    await done.service.customerCancelled(
      { ...order, status: 'CANCELLED', cancellation: { status: 'COMPLETED' } },
      'order-1',
    );
    expect(done.texts()).toEqual([]);

    const paid = setup({ 'payments/order-1': { status: 'PAID', refundAmount: null } });
    await paid.service.customerCancelled(order, 'order-1');
    expect(paid.texts()).toEqual([]);
  });

  it('결제를 읽지 못해도 throw하지 않는다', async () => {
    const { memory, service, texts } = setup();
    jest.spyOn(memory.firestore, 'doc').mockImplementation(() => {
      throw new Error('UNAVAILABLE');
    });
    await expect(service.customerCancelled(order, 'order-1')).resolves.toBeUndefined();
    expect(texts()).toEqual([]);
  });

  it('운영 알림이 꺼져 있으면 결제도 읽지 않는다', async () => {
    const { memory, service } = setup({}, '');
    const doc = jest.spyOn(memory.firestore, 'doc');
    await service.customerCancelled(order, 'order-1');
    expect(doc).not.toHaveBeenCalled();
  });

  it('모든 보류 사유를 서로 다른 이름으로 적는다', async () => {
    const { service, texts } = setup();
    for (const [index, reasonCode] of DELIVERY_HOLD_REASONS.entries()) {
      await service.deliveryHeldByDriver(order, `order-${index}`, reasonCode);
    }
    const reasons = texts().map((text) => text.split('\n')[2]);
    expect(new Set(reasons).size).toBe(DELIVERY_HOLD_REASONS.length);
    for (const reason of reasons) expect(reason).toMatch(/^사유: [가-힣 ]+$/);
  });

  describe('결제 전 예약이 섞인 회차 마감', () => {
    const round = (counters: Record<string, number>) => ({
      name: '1월 26일 배송 회차',
      limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
        ...counters,
      },
    });
    const MIXED = {
      orderedDeliveryAddresses: 9,
      orderedItemQuantity: 12,
      reservedDeliveryAddresses: 6,
      reservedItemQuantity: 8,
    };

    it('결제 완료·결제 전 예약·남은 자리를 알리고 같은 회차는 30분에 한 번만 보낸다', async () => {
      const { service, texts } = setup({
        'saleRounds/round-1': round(MIXED),
        'saleRounds/round-2': round(MIXED),
      });
      await service.roundFilledWithUnpaidHolds('round-1');
      await service.roundFilledWithUnpaidHolds('round-1');
      expect(texts()).toHaveLength(1);
      expect(texts()[0]).toContain('결제 전 예약이 섞인 회차 마감');
      expect(texts()[0]).toContain('회차: 1월 26일 배송 회차');
      expect(texts()[0]).toContain('결제 완료: 9건');
      expect(texts()[0]).toContain('결제 전 예약: 6건');
      expect(texts()[0]).toContain('남은 자리: 배송지 0곳, 상품 10개');

      await service.roundFilledWithUnpaidHolds('round-2');
      expect(texts()).toHaveLength(2);
    });

    it.each([
      ['17분보다 더 남았으면 다시 열린다고', 20, '마감 전에 풀리면 주문이 다시 열려요'],
      [
        '예약이 풀리고 1분 뒤 마감이면 마감 뒤에는 다시 열리지 않는다고',
        16,
        '마감 뒤에 풀리는 예약 자리는 다시 열리지 않아요',
      ],
      [
        '15분 안이면 마감 뒤에는 다시 열리지 않는다고',
        10,
        '마감 뒤에 풀리는 예약 자리는 다시 열리지 않아요',
      ],
    ])('주문 마감이 %s 알린다', async (_label, minutes, line) => {
      const orderCloseAt = new Date(Date.now() + minutes * 60_000).toISOString();
      const { service, texts } = setup({
        'saleRounds/round-1': { ...round(MIXED), schedule: { orderCloseAt } },
      });
      await service.roundFilledWithUnpaidHolds('round-1');
      expect(texts()).toHaveLength(1);
      expect(texts()[0]).toContain(line);
      expect(texts()[0].match(/다시 열/g)).toHaveLength(1);
    });

    it.each([
      ['자리가 남았으면', { ...MIXED, reservedDeliveryAddresses: 5 }],
      ['모두 결제했으면', { orderedDeliveryAddresses: 15, orderedItemQuantity: 20 }],
    ])('%s 알리지 않는다', async (_label, counters) => {
      const { service, texts } = setup({ 'saleRounds/round-1': round(counters) });
      await service.roundFilledWithUnpaidHolds('round-1');
      expect(texts()).toEqual([]);
    });

    it('회차를 읽지 못해도 throw하지 않는다', async () => {
      const { memory, service, texts } = setup();
      jest.spyOn(memory.firestore, 'doc').mockImplementation(() => {
        throw new Error('UNAVAILABLE');
      });
      await expect(service.roundFilledWithUnpaidHolds('round-1')).resolves.toBeUndefined();
      expect(texts()).toEqual([]);
    });
  });
});
