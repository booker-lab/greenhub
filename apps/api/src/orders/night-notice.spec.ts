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
    const openIssue = jest.fn();
    const alert = jest.fn(async (..._args: unknown[]) => true);
    const notifications = new NotificationsService(
      memory.firestore as never,
      aligo as never,
      {} as never,
      { createOrMergeIssue: openIssue } as never,
      { enabled: true, send: alert } as never,
    );
    // 서버가 다시 켜진 것처럼 매번 새로 만든다.
    const change = async (
      status: OrderStatus,
      hold: Record<string, unknown> = { reasonCode: 'WEATHER', reasonMessage: '눈' },
      later: Record<string, unknown> = {},
    ) => {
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
              ...(status === 'DELIVERY_HELD'
                ? { deliveryHold: { ...hold, resolvedAt: null }, deliveryHoldCount: 1 }
                : {}),
              ...later,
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
            ? { deliveryHold: hold }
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
    // 밤사이 끝난 배송 여러 건. 보낸 순서는 주문번호로 본다.
    const deliverAtNight = async (count: number) => {
      const deliveredAt = at('2027-01-26T03:00:00');
      const base = memory.read('orders/order-1');
      for (let n = 1; n <= count; n += 1) {
        const id = `order-${n}`;
        await memory.firestore.doc(`orders/${id}`).set({
          ...base,
          id,
          orderNumber: id,
          status: 'DELIVERED',
          deliveredAt,
          updatedAt: deliveredAt,
        });
      }
    };
    const sentOrders = () =>
      aligo.sendAlimtalk.mock.calls.map((call) => (call[2] as { orderId: string }).orderId);
    const issueOrders = () =>
      openIssue.mock.calls.map(([issue]) => (issue as { orderId: string }).orderId);
    return {
      memory,
      aligo,
      alert,
      change,
      morning,
      sent,
      deliverAtNight,
      sentOrders,
      issueOrders,
    };
  }

  const unreachable = {
    success: false,
    outcome: 'REJECTED',
    channel: null,
    providerUnreachable: true,
  } as never;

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
    await h.deliverAtNight(3);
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

    await h.morning('2027-01-26T07:00:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-2']);
    await h.morning('2027-01-26T07:10:00');
    await h.morning('2027-01-26T07:20:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-2', 'order-3']);
    expect(together).toBe(1);
  });

  it('알리고에 닿지 않으면 그 건에서 멈추고, 다음 실행이 그 건부터 모두 한 번씩 보낸다', async () => {
    const h = setup();
    await h.deliverAtNight(3);
    h.aligo.sendAlimtalk.mockResolvedValueOnce(unreachable).mockResolvedValueOnce(unreachable);
    await h.morning('2027-01-26T07:00:00');
    await h.morning('2027-01-26T07:10:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-1']);
    // 손님 알림 목록에 실패한 시도가 쌓이지 않고, 사람이 또 보내지 않게 운영 기록도 아직 열지 않는다.
    const notices = async () => (await h.memory.firestore.collection('notifications').get()).docs;
    expect(await notices()).toHaveLength(0);
    expect(h.alert).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '알림톡 발송 막힘: 알리고 연결 실패',
        lines: expect.arrayContaining([
          '이 안내는 10분마다 다시 보내요. 계속 안 되면 운영 확인에 올려요.',
        ]),
      }),
    );

    await h.morning('2027-01-26T07:20:00');
    await h.morning('2027-01-26T07:30:00');
    expect(h.sentOrders().slice(2)).toEqual(['order-1', 'order-2', 'order-3']);
    expect(await notices()).toHaveLength(3);
    expect(h.issueOrders()).toEqual([]);
  });

  it('오전 9시에도 닿지 않으면 건마다 운영 기록을 열고 더 보내지 않는다', async () => {
    const h = setup();
    await h.deliverAtNight(3);
    h.aligo.sendAlimtalk.mockResolvedValue(unreachable);
    await h.morning('2027-01-26T07:00:00');
    await h.morning('2027-01-26T08:50:00');
    expect(h.issueOrders()).toEqual([]);
    await h.morning('2027-01-26T09:00:00');
    await h.morning('2027-01-26T09:10:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-1', 'order-1', 'order-2', 'order-3']);
    expect(h.issueOrders()).toEqual(['order-1', 'order-2', 'order-3']);
  });

  it('알리고가 답으로 거절한 안내는 그 건만 실패로 끝내고 다음 건을 보낸다', async () => {
    const h = setup();
    await h.deliverAtNight(2);
    h.aligo.sendAlimtalk.mockResolvedValueOnce({
      success: false,
      outcome: 'REJECTED',
      channel: null,
    } as never);
    await h.morning('2027-01-26T07:00:00');
    await h.morning('2027-01-26T07:10:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-2']);
    expect(h.issueOrders()).toEqual(['order-1']);
  });

  it('25초가 지나면 멈추고 다음 실행이 이어서 보낸다', async () => {
    const h = setup();
    await h.deliverAtNight(4);
    const accept = h.aligo.sendAlimtalk.getMockImplementation()!;
    h.aligo.sendAlimtalk.mockImplementation(async (...args) => {
      jest.setSystemTime(Date.now() + 10_000);
      return accept(...args);
    });
    await h.morning('2027-01-26T07:00:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-2', 'order-3']);
    await h.morning('2027-01-26T07:10:00');
    expect(h.sentOrders()).toEqual(['order-1', 'order-2', 'order-3', 'order-4']);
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

  describe('재배송비가 있는 보류', () => {
    const paidHold = {
      reasonCode: 'CUSTOMER_UNREACHABLE',
      reasonMessage: '부재',
      customerResponsible: true,
      redeliveryFee: 10_000,
    };
    const heldAt = '2027-01-25T18:00:00.000Z';

    it('밤에도 보류 안내에 이어 결제 안내를 한 번 보내고, 재배송 준비로 돌려도 다시 보내지 않는다', async () => {
      const h = setup();
      await h.change('DELIVERY_HELD', { ...paidHold, heldAt });
      expect(h.sent()).toEqual(['ORDER_DELIVERY_HELD', 'ORDER_REDELIVERY_PAYMENT_REQUESTED']);
      expect(h.aligo.sendAlimtalk.mock.calls[1][2]).toEqual({ orderId: '20270117-000001' });
      await h.change('PREPARING');
      expect(h.sent()).toHaveLength(2);
    });

    it('판매자가 이 보류에서 결제를 다시 요청했으면 재배송 준비로 돌릴 때 보내지 않는다', async () => {
      const h = setup();
      await h.memory.firestore.doc('orders/order-1').update({
        status: 'DELIVERY_HELD',
        deliveryHold: { ...paidHold, heldAt, resolvedAt: null },
        deliveryHoldCount: 1,
        redeliveryFeeRequest: { holdAt: heldAt, date: '2027-01-26', count: 1 },
      });
      await h.change('PREPARING');
      expect(h.sent()).toEqual([]);
    });

    it('재배송비가 없거나 손님이 이미 재배송비를 낸 뒤 다시 보류했으면 보류 안내만 보낸다', async () => {
      const free = setup();
      await free.change('DELIVERY_HELD', { reasonCode: 'WEATHER', reasonMessage: '눈', heldAt });
      expect(free.sent()).toEqual(['ORDER_DELIVERY_HELD']);

      const again = setup();
      await again.memory.firestore.doc('orders/order-1').update({
        redeliveryChargeId: 'charge-1',
        redeliveryChargeHoldAt: '2027-01-24T18:00:00.000Z',
      });
      await again.change('DELIVERY_HELD', { ...paidHold, heldAt });
      expect(again.sent()).toEqual(['ORDER_DELIVERY_HELD']);
    });

    it('안내를 보내기 전에 주문이 취소됐으면 결제 안내를 보내지 않는다', async () => {
      const h = setup();
      await h.change('DELIVERY_HELD', { ...paidHold, heldAt }, { status: 'CANCELLED' });
      expect(h.sent()).toEqual(['ORDER_DELIVERY_HELD']);
    });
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
