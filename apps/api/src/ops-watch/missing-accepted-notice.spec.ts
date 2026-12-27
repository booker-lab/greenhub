import { Logger } from '@nestjs/common';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { NotificationsService } from '../notifications/notifications.service';
import { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';
import { MissingAcceptedNoticeService } from './missing-accepted-notice.service';

const MINUTE = 60_000;
const NOW = Date.parse('2027-01-17T10:30:00+09:00');
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

const order = (extra: Record<string, unknown> = {}) => ({
  storeId: 'store-1',
  userId: 'user-1',
  buyerName: '홍길동',
  orderNumber: '20270117-000001',
  status: 'ACCEPTED',
  schemaVersion: 2,
  roundId: 'round-1',
  deliveryPhone: '01012345678',
  updatedAt: ago(20),
  ...extra,
});
const paid = (minutes: number) => ({ status: 'PAID', createdAt: ago(minutes) });

describe('접수 안내가 빠진 주문 찾기', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function setup(records: Record<string, Record<string, unknown>>) {
    const memory = createInMemoryFirestore({
      'users/user-1': { id: 'user-1', phone: '01011112222' },
      ...records,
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
    const notifications = new NotificationsService(
      memory.firestore as never,
      aligo as never,
      {} as never,
      { createOrMergeIssue: openIssue } as never,
    );
    // 서버가 다시 켜진 것처럼 매번 새로 만든다.
    const run = () =>
      new MissingAcceptedNoticeService(
        memory.firestore as never,
        notifications,
        new OrderNoticeDispatcher(),
      ).run();
    return { memory, aligo, notifications, openIssue, run };
  }

  it('확정된 지 10분이 지났는데 기록이 없으면 평소와 같은 안내를 한 번 보낸다', async () => {
    const h = setup({ 'orders/order-1': order(), 'payments/order-1': paid(20) });
    await h.run();
    await h.run();
    expect(h.aligo.sendAlimtalk.mock.calls).toEqual([
      ['01012345678', 'ORDER_ACCEPTED', { orderId: '20270117-000001', name: '홍길동' }],
    ]);
    await expect(h.notifications.readDeliveryState('payment-confirmed:order-1')).resolves.toBe(
      'CLOSED',
    );
  });

  it.each<[string, Record<string, Record<string, unknown>>]>([
    ['확정된 지 10분이 안 됨', { 'orders/order-1': order(), 'payments/order-1': paid(9) }],
    [
      '확정된 지 하루가 지남(주문은 방금 고침)',
      { 'orders/order-1': order({ updatedAt: ago(1) }), 'payments/order-1': paid(25 * 60) },
    ],
    [
      '예전 서버가 보낸 접수 알림 기록이 있음',
      {
        'orders/order-1': order(),
        'payments/order-1': paid(20),
        'notifications/n-1': { orderId: 'order-1', templateCode: 'ORDER_ACCEPTED', status: 'sent' },
      },
    ],
    ['결제 기록이 없음', { 'orders/order-1': order() }],
    [
      '이미 준비를 시작함',
      { 'orders/order-1': order({ status: 'PREPARING' }), 'payments/order-1': paid(20) },
    ],
    [
      '취소가 진행 중',
      {
        'orders/order-1': order({ cancellation: { status: 'REFUNDING' } }),
        'payments/order-1': paid(20),
      },
    ],
    [
      '회차 주문이 아님',
      {
        'orders/order-1': order({ schemaVersion: 1, roundId: null }),
        'payments/order-1': paid(20),
      },
    ],
  ])('보내지 않는다: %s', async (_label, records) => {
    const h = setup(records);
    await h.run();
    expect(h.aligo.sendAlimtalk).not.toHaveBeenCalled();
  });

  it('다른 알림 기록만 있으면 접수 안내는 빠진 것으로 본다', async () => {
    const h = setup({
      'orders/order-1': order(),
      'payments/order-1': paid(20),
      'notifications/n-1': { orderId: 'order-1', templateCode: 'ORDER_DELIVERY_HELD' },
    });
    await h.run();
    expect(h.aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
  });

  it('보내다 실패했거나 확인이 필요한 발송 기록이 있으면 다시 보내지 않는다', async () => {
    const h = setup({ 'orders/order-1': order(), 'payments/order-1': paid(20) });
    h.aligo.sendAlimtalk.mockResolvedValue({
      success: false,
      outcome: 'UNKNOWN',
      channel: null,
    } as never);
    await h.run();
    await h.run();
    expect(h.aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
  });

  it('알리고에 닿지 않으면 멈췄다가 다시 보내고, 확정된 지 두 시간이 지나면 사람에게 넘긴다', async () => {
    const h = setup({
      'orders/order-1': order(),
      'payments/order-1': paid(20),
      'orders/order-2': order({ orderNumber: '20270117-000002' }),
      'payments/order-2': paid(20),
    });
    const sentOrders = () =>
      h.aligo.sendAlimtalk.mock.calls.map((call) => (call[2] as { orderId: string }).orderId);
    const unreachable = {
      success: false,
      outcome: 'REJECTED',
      channel: null,
      providerUnreachable: true,
    } as never;
    h.aligo.sendAlimtalk.mockResolvedValueOnce(unreachable);
    await h.run();
    expect(sentOrders()).toEqual(['20270117-000001']);
    await h.run();
    expect(sentOrders().slice(1)).toEqual(['20270117-000001', '20270117-000002']);
    expect(h.openIssue).not.toHaveBeenCalled();

    const late = setup({ 'orders/order-1': order(), 'payments/order-1': paid(120) });
    late.aligo.sendAlimtalk.mockResolvedValue(unreachable);
    await late.run();
    await late.run();
    expect(late.aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    expect(late.openIssue).toHaveBeenCalledTimes(1);
  });
});
