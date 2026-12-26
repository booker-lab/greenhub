import { Logger } from '@nestjs/common';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { NotificationsService } from '../notifications/notifications.service';
import { MorningDeliveryNoticeService } from '../ops-watch/morning-delivery-notice.service';
import type { OrderStatus } from './dto/update-status.dto';
import { isNightNoticeTime, nightNoticeDecision } from './night-notice';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';
import { OrdersLifecycleService } from './orders-lifecycle.service';

const at = (kst: string) => Date.parse(`${kst}+09:00`);

describe('밤 시간 고객 알림 판단', () => {
  it.each([
    ['2027-01-25T20:59:59', false],
    ['2027-01-25T21:00:00', true],
    ['2027-01-26T00:00:00', true],
    ['2027-01-26T06:59:59', true],
    ['2027-01-26T07:00:00', false],
  ])('%s', (time, night) => {
    expect(isNightNoticeTime(at(time))).toBe(night);
  });

  it.each<[string, OrderStatus, string]>([
    ['배송 시작', 'DELIVERING', 'skip'],
    ['배송 완료', 'DELIVERED', 'morning'],
    ['배송 보류', 'DELIVERY_HELD', 'send'],
    ['준비 시작', 'PREPARING', 'send'],
    ['취소', 'CANCELLED', 'send'],
  ])('밤의 %s 알림', (_label, to, expected) => {
    const order = { deliveryMethod: 'direct' };
    expect(nightNoticeDecision(order, to, Number.NaN, at('2027-01-26T03:00:00'))).toBe(expected);
    expect(nightNoticeDecision(order, to, Number.NaN, at('2027-01-26T07:00:00'))).toBe('send');
  });

  it('낮에 끝난 배송을 밤에 다시 처리하면 아침 작업이 찾지 못하므로 바로 보낸다', () => {
    const decide = (deliveredAt: string) =>
      nightNoticeDecision({}, 'DELIVERED', at(deliveredAt), at('2027-01-25T23:00:00'));
    expect(decide('2027-01-25T15:00:00')).toBe('send');
    expect(decide('2027-01-25T20:59:59')).toBe('morning');
  });

  it('공동구매와 거점 수령 주문에는 적용하지 않는다', () => {
    const night = at('2027-01-26T03:00:00');
    expect(nightNoticeDecision({ saleType: 'group' }, 'DELIVERING', Number.NaN, night)).toBe('send');
    expect(nightNoticeDecision({ deliveryMethod: 'hub' }, 'DELIVERED', Number.NaN, night)).toBe(
      'send',
    );
  });
});

describe('새벽 배송의 완료 알림은 아침 7시부터 한 번만 나간다', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: at('2027-01-26T03:00:00'),
      doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
    });
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function setup() {
    const memory = createInMemoryFirestore({
      'users/user-1': { id: 'user-1', phone: '01011112222' },
      'orders/order-1': {
        id: 'order-1',
        orderNumber: '20270117-000001',
        storeId: 'store-1',
        userId: 'user-1',
        status: 'DELIVERING',
        schemaVersion: 2,
        roundId: 'round-1',
        saleType: 'normal',
        deliveryMethod: 'direct',
        deliveryPhone: '01012345678',
      },
    });
    const aligo = {
      sendAlimtalk: jest.fn(async (..._args: unknown[]) => ({
        success: true,
        outcome: 'ACCEPTED',
        channel: 'alimtalk',
        message: '본문',
        alimtalkAttempts: 1,
        smsAttempts: 0,
        providerReceipt: '1',
        attemptId: 'a',
        needsVerify: false,
      })),
    };
    const notifications = new NotificationsService(
      memory.firestore as never,
      aligo as never,
      {} as never,
      { createOrMergeIssue: jest.fn() } as never,
    );
    // 서버가 다시 켜진 것처럼 매번 새로 만든다.
    const change = async (status: OrderStatus) => {
      const notices = new OrderNoticeDispatcher();
      const lifecycle = new OrdersLifecycleService(
        memory.firestore as never,
        notifications,
        {} as never,
        { createSettlement: jest.fn().mockResolvedValue(undefined) } as never,
        {} as never,
        {
          updateStatus: jest.fn(async () => {
            const now = new Date();
            await memory.firestore.doc('orders/order-1').update({
              status,
              updatedAt: now,
              ...(status === 'DELIVERED' ? { deliveredAt: now } : {}),
            });
            return { orderId: 'order-1', status };
          }),
        } as never,
        undefined,
        notices,
      );
      await lifecycle.updateStatus(
        'store-1',
        'order-1',
        'admin-1',
        {
          status,
          ...(status === 'DELIVERY_HELD'
            ? { deliveryHold: { reasonCode: 'WEATHER', reasonMessage: '눈' } }
            : {}),
        } as never,
        'admin',
      );
      await notices.drain();
    };
    const morning = async (time: string) => {
      jest.setSystemTime(at(time));
      await new MorningDeliveryNoticeService(
        memory.firestore as never,
        notifications,
        new OrderNoticeDispatcher(),
      ).run();
    };
    const sent = () => aligo.sendAlimtalk.mock.calls.map((call) => call[1]);
    return { memory, aligo, change, morning, sent };
  }

  it('03:00에 완료하면 그때는 보내지 않고 07:00 작업이 고객 주문번호로 한 번 보낸다', async () => {
    const h = setup();
    await h.change('DELIVERED');
    await h.morning('2027-01-26T06:50:00');
    expect(h.sent()).toEqual([]);
    await h.morning('2027-01-26T07:00:00');
    await h.morning('2027-01-26T07:10:00');
    await h.morning('2027-01-26T20:50:00');
    expect(h.sent()).toEqual(['ORDER_DELIVERED']);
    expect(h.aligo.sendAlimtalk.mock.calls[0][2]).toEqual({ orderId: '20270117-000001' });
  });

  it('보냈는지 모르는 안내가 나오면 나머지는 다음 실행이 한 건씩 이어서 보낸다', async () => {
    const h = setup();
    const deliveredAt = at('2027-01-26T03:00:00');
    const base = h.memory.read('orders/order-1');
    for (const id of ['order-1', 'order-2', 'order-3']) {
      await h.memory.firestore.doc(`orders/${id}`).set({
        ...base,
        id,
        orderNumber: id,
        status: 'DELIVERED',
        deliveredAt,
        updatedAt: deliveredAt,
      });
    }
    let sending = 0;
    let together = 0;
    h.aligo.sendAlimtalk.mockImplementation(async () => {
      sending += 1;
      together = Math.max(together, sending);
      await new Promise((resolve) => setImmediate(resolve));
      sending -= 1;
      const unknown = h.aligo.sendAlimtalk.mock.calls.length === 2;
      return (
        unknown
          ? { success: false, outcome: 'UNKNOWN', channel: null, needsVerify: true }
          : { success: true, outcome: 'ACCEPTED', channel: 'alimtalk', providerReceipt: '1' }
      ) as never;
    });
    const sentOrders = () =>
      h.aligo.sendAlimtalk.mock.calls.map((call) => (call[2] as { orderId: string }).orderId);

    await h.morning('2027-01-26T07:00:00');
    expect(sentOrders()).toEqual(['order-1', 'order-2']);
    await h.morning('2027-01-26T07:10:00');
    await h.morning('2027-01-26T07:20:00');
    expect(sentOrders()).toEqual(['order-1', 'order-2', 'order-3']);
    expect(together).toBe(1);
  });

  it('새벽 배송 시작은 나중에도 보내지 않고, 보류는 바로 보낸다', async () => {
    const h = setup();
    await h.memory.firestore.doc('orders/order-1').update({ status: 'PREPARING' });
    await h.change('DELIVERING');
    await h.morning('2027-01-26T07:00:00');
    expect(h.sent()).toEqual([]);
    jest.setSystemTime(at('2027-01-26T04:00:00'));
    await h.change('DELIVERY_HELD');
    expect(h.sent()).toEqual(['ORDER_DELIVERY_HELD']);
  });

  it('낮에 끝난 배송은 바로 보내고 아침 작업이 다시 보내지 않는다', async () => {
    const h = setup();
    jest.setSystemTime(at('2027-01-26T08:00:00'));
    await h.change('DELIVERED');
    expect(h.sent()).toEqual(['ORDER_DELIVERED']);
    await h.morning('2027-01-26T08:10:00');
    await h.morning('2027-01-27T07:00:00');
    expect(h.sent()).toEqual(['ORDER_DELIVERED']);
  });

  it('밤사이 취소됐거나 후기를 남긴 주문, 이미 실패로 기록된 알림은 보내지 않는다', async () => {
    const h = setup();
    await h.change('DELIVERED');
    for (const status of ['CANCELLED', 'REVIEWED']) {
      await h.memory.firestore.doc('orders/order-1').update({ status });
      await h.morning('2027-01-26T07:00:00');
    }
    expect(h.sent()).toEqual([]);

    const failed = setup();
    jest.setSystemTime(at('2027-01-26T03:00:00'));
    failed.aligo.sendAlimtalk.mockResolvedValue({
      success: false,
      outcome: 'REJECTED',
      channel: null,
    } as never);
    await failed.change('DELIVERED');
    await failed.morning('2027-01-26T07:00:00');
    await failed.morning('2027-01-26T07:10:00');
    expect(failed.sent()).toEqual(['ORDER_DELIVERED']);
  });
});
