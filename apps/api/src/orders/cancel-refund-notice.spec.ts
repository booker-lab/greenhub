import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { NOTIFICATION_VARIABLE_MAX_LENGTH } from '../notifications/notification-templates';
import { NotificationsService } from '../notifications/notifications.service';
import {
  REFUND_NOTICE_REASONS,
  type RefundNoticeKind,
} from '../notifications/refund-notice-reasons';
import { PaymentFinalizationService } from '../payments/payment-finalization.service';
import { OrderCapacityService } from './order-capacity.service';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';
import { OrdersLifecycleService } from './orders-lifecycle.service';
import { refundedCancelReason } from './refund-notice-claim';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

// 취소 안내는 취소를 끝낼 때의 결제 문서로 정한다. 환불됐으면 주문마다 한 번 알리고, 결제하지 않았으면 알리지 않는다.
// 취소·결제 확정 서비스는 실제 것을 쓰고, 결제 환불은 결제 문서를 CANCELLED로 바꾸는 것으로 대신한다.

type Data = Record<string, any>;

const PAYMENT = { id: 'order-1', orderId: 'order-1', storeId: 'store-1', userId: 'user-1' };

class InstantDispatcher extends OrderNoticeDispatcher {
  protected override sleep(): Promise<void> {
    return Promise.resolve();
  }
}

function setup({
  order = {},
  payment = 'PAID',
  aligo,
}: {
  order?: Data;
  payment?: 'PAID' | null;
  /** 있으면 실제 알림 서비스가 발송 기록을 남기며 이 발송사로 보낸다. */
  aligo?: { sendAlimtalk: jest.Mock; sendSms?: jest.Mock };
} = {}) {
  const memory = createInMemoryFirestore({
    'orders/order-1': {
      id: 'order-1',
      orderNumber: '20270117-000001',
      storeId: 'store-1',
      userId: 'user-1',
      schemaVersion: 2,
      roundId: 'round-1',
      status: 'ACCEPTED',
      totalAmount: 30000,
      deliveryPhone: '01012345678',
      ...order,
    },
    'saleRounds/round-1': {
      id: 'round-1',
      storeId: 'store-1',
      status: 'OPEN',
      schedule: { orderCloseAt: '2099-01-01T00:00:00.000Z' },
    },
    ...(payment ? { 'payments/order-1': { ...PAYMENT, status: payment } } : {}),
  });
  const firestore = memory.firestore as never;
  const read = (path: string) => memory.firestore.doc(path).get();
  const pay = (status: string) =>
    memory.firestore.doc('payments/order-1').set({ ...PAYMENT, status, refundedAt: null });
  const refund = async () => {
    if ((await read('payments/order-1')).data()?.['status'] !== 'PAID') return 'handled';
    await memory.firestore
      .doc('payments/order-1')
      .update({ status: 'CANCELLED', refundedAt: new Date() });
    return 'handled';
  };
  const payments = {
    processRefundByOrderId: jest.fn(refund),
    refundOrderChargesByOrderId: jest.fn().mockResolvedValue({ unsettledCount: 0 }),
  };
  const settlements = { cancelSettlement: jest.fn().mockResolvedValue({}) };
  const notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  let resendSms: NotificationsService['resendSms'] | undefined;
  if (aligo) {
    const real = new NotificationsService(
      firestore,
      aligo as never,
      {} as never,
      { createOrMergeIssue: jest.fn().mockResolvedValue({}) } as never,
    );
    notifications.sendToUser.mockImplementation((...args: Parameters<typeof real.sendToUser>) =>
      real.sendToUser(...args),
    );
    resendSms = (issue) => real.resendSms(issue);
  }
  const notices = new InstantDispatcher();
  const capacity = new OrderCapacityService(firestore);
  const round = new RoundOrderLifecycleService(
    firestore,
    payments as never,
    settlements as never,
    capacity,
    undefined,
    notifications as never,
    notices,
  );
  const orders = new OrdersLifecycleService(
    firestore,
    notifications as never,
    payments as never,
    settlements as never,
    capacity,
    round,
    undefined,
    notices,
  );
  const finalization = new PaymentFinalizationService(
    firestore,
    { getPayment: jest.fn(), refund: jest.fn() } as never,
    notifications as never,
    { log: jest.fn() } as never,
    capacity,
    { createOrMergeIssue: jest.fn() } as never,
    { saveRecord: jest.fn().mockResolvedValue({}) } as never,
    { refundByOrderId: jest.fn(refund) } as never,
    undefined,
    notices,
  );
  const actors = {
    consumer: () => orders.cancelOrder('store-1', 'order-1', 'user-1', '변심'),
    seller: () =>
      orders.updateStatus(
        'store-1',
        'order-1',
        'seller-1',
        { status: 'CANCELLED', reason: '재고 부족' } as never,
        'admin',
      ),
    by: (customerNotice: RefundNoticeKind) =>
      round.cancelForRound({
        storeId: 'store-1',
        orderId: 'order-1',
        expectedStatus: 'ACCEPTED',
        reason: '메모',
        customerNotice,
      }),
  };
  /** 보낸 안내의 [사유, 멱등 키]. */
  const sent = async () => {
    await notices.drain();
    return notifications.sendToUser.mock.calls.map((call) => [call[2].reason, call[4]]);
  };
  /** 취소·환불을 끝내는 저장이 커밋된 뒤 답을 한 번 잃는다. */
  const loseFinishReply = () => {
    const run = memory.firestore.runTransaction;
    let lost = false;
    jest.spyOn(memory.firestore, 'runTransaction').mockImplementation(async (callback: any) => {
      const result = await run(callback);
      if (!lost && memory.read('orders/order-1')?.['refundNoticeKind']) {
        lost = true;
        throw new Error('응답 없음');
      }
      return result;
    });
  };
  const confirmPaid = () =>
    finalization.finalizePaidOrder('order-1', {
      id: 'order-1',
      status: 'PAID',
      amount: { total: 30000 },
    } as never);
  return {
    resendSms,
    loseFinishReply,
    confirmPaid,
    memory,
    read,
    pay,
    payments,
    settlements,
    notifications,
    round,
    finalization,
    actors,
    sent,
  };
}

const CONSUMER = ['고객 요청 (전액 환불했습니다)', 'round-consumer-cancel:order-1'];
const SELLER = ['재고 부족 (전액 환불했습니다)', 'order-transition:order-1:CANCELLED'];
const fixed = (kind: RefundNoticeKind) => [
  REFUND_NOTICE_REASONS[kind],
  `refund-notice:${kind}:order-1`,
];

describe('취소 뒤 환불 안내', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('누가 취소하든 환불된 주문은 환불했다고 한 번 알린다', async () => {
    const consumer = setup();
    await consumer.actors.consumer();
    expect(await consumer.sent()).toEqual([CONSUMER]);
    // 본문에는 고객이 보는 주문번호를 쓴다.
    expect(consumer.notifications.sendToUser.mock.calls[0].slice(0, 4)).toEqual([
      'user-1',
      'ORDER_CANCELLED',
      { orderId: '20270117-000001', reason: CONSUMER[0] },
      'order-1',
    ]);

    const seller = setup();
    await seller.actors.seller();
    expect(await seller.sent()).toEqual([SELLER]);

    for (const kind of ['ADMIN_REFUND', 'ROUND_CANCELLED'] as const) {
      const other = setup();
      await other.actors.by(kind);
      expect(await other.sent()).toEqual([fixed(kind)]);
    }
  });

  it('결제하지 않은 주문의 취소는 알리지 않는다', async () => {
    for (const kind of ['consumer', 'ROUND_CANCELLED'] as const) {
      const world = setup({ order: { status: 'PENDING' }, payment: null });
      await (kind === 'consumer' ? world.actors.consumer() : world.actors.by(kind));
      expect((await world.read('orders/order-1')).data()?.['status']).toBe('CANCELLED');
      expect(await world.sent()).toEqual([]);
    }
  });

  it.each(['consumer', 'ROUND_CANCELLED'] as const)(
    '취소를 누른 뒤 끝나기 전에 결제가 확정돼 환불됐으면 알린다(%s)',
    async (actor) => {
      const world = setup({ order: { status: 'PENDING' }, payment: null });
      const run = world.memory.firestore.runTransaction;
      jest
        .spyOn(world.memory.firestore, 'runTransaction')
        .mockImplementationOnce(async (callback: any) => {
          await world.pay('PAID');
          await world.memory.firestore.doc('orders/order-1').update({ status: 'ACCEPTED' });
          return run(callback);
        });
      await (actor === 'consumer' ? world.actors.consumer() : world.actors.by(actor));
      expect(await world.sent()).toEqual([actor === 'consumer' ? CONSUMER : fixed(actor)]);
    },
  );

  it('종류가 다른 취소가 겹쳐도 먼저 끝낸 쪽만 알린다', async () => {
    const world = setup();
    await Promise.allSettled([
      world.actors.consumer(),
      world.actors.by('ROUND_CANCELLED'),
      world.actors.by('ADMIN_REFUND'),
    ]);
    expect(world.payments.processRefundByOrderId.mock.calls.length).toBeGreaterThan(1);
    expect(await world.sent()).toHaveLength(1);
    // 끝난 뒤 다시 불러도 같은 안내를 같은 키로만 맡긴다.
    await world.actors.consumer();
    await world.actors.by('ADMIN_REFUND');
    expect(new Set((await world.sent()).map(([, key]) => key)).size).toBe(1);
  });

  it('정산 정리가 실패해도 안내는 빠지지 않고, 이어서 끝낸 요청이 또 알리지 않는다', async () => {
    const world = setup();
    const settlement = world.memory.firestore.doc('settlements/order-1');
    await settlement.set({ id: 'order-1', orderId: 'order-1', status: 'pending' });
    world.settlements.cancelSettlement
      .mockRejectedValueOnce(new Error('정산 실패'))
      .mockImplementationOnce(() => settlement.update({ status: 'cancelled' }));
    await expect(world.actors.consumer()).rejects.toThrow('정산 실패');
    expect(world.memory.read('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'LOCAL_FAILED' },
      refundNoticeKind: 'CUSTOMER_CANCEL',
    });

    await world.actors.by('ADMIN_REFUND');

    expect(world.memory.read('settlements/order-1')).toMatchObject({ status: 'cancelled' });
    expect(world.memory.read('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
      refundNoticeKind: 'CUSTOMER_CANCEL',
    });
    expect(await world.sent()).toEqual([CONSUMER]);
  });

  it('환불이 실패하면 알리지 않고, 다시 끝낸 요청이 알린다', async () => {
    const world = setup();
    world.payments.processRefundByOrderId.mockRejectedValueOnce(new Error('refund failed'));
    await expect(world.actors.by('ROUND_CANCELLED')).rejects.toThrow('refund failed');
    expect(await world.sent()).toEqual([]);
    await world.actors.by('ROUND_CANCELLED');
    expect(await world.sent()).toEqual([fixed('ROUND_CANCELLED')]);
  });

  it('안내가 실패해도 취소 결과는 그대로다', async () => {
    const world = setup();
    world.notifications.sendToUser.mockRejectedValue(new Error('down'));
    await expect(world.actors.by('ADMIN_REFUND')).resolves.toEqual({
      orderId: 'order-1',
      status: 'CANCELLED',
    });
  });

  describe('끝낸 뒤 답을 잃고 요청이 다시 올 때', () => {
    const accepted = { success: true, outcome: 'ACCEPTED', attemptId: 'a-1' };
    const provider = (reply: object = accepted) => ({
      sendAlimtalk: jest.fn().mockResolvedValue(reply),
    });
    const lateOrder = {
      status: 'CANCELLED',
      cancelReason: '고객 요청',
      cancelledBeforePaymentAt: new Date(),
      cancellation: { status: 'COMPLETED' },
    };
    type World = ReturnType<typeof setup>;
    const CASES: Array<[string, Data | undefined, (world: World) => Promise<unknown>, string[]]> = [
      ['손님 취소', undefined, (world) => world.actors.consumer(), CONSUMER],
      ['관리자 환불', undefined, (world) => world.actors.by('ADMIN_REFUND'), fixed('ADMIN_REFUND')],
      ['늦은 결제 확인', lateOrder, (world) => world.confirmPaid(), fixed('LATE_PAYMENT')],
    ];

    it.each(CASES)('%s: 같은 키로 한 번 보낸다', async (_label, order, act, notice) => {
      const aligo = provider();
      const world = setup({ order, aligo });
      world.loseFinishReply();
      await expect(act(world)).rejects.toThrow('응답 없음');
      expect(await world.sent()).toEqual([]);

      await act(world);
      expect(await world.sent()).toEqual([notice]);
      await act(world);
      await world.sent();
      expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    });

    it.each(CASES)('%s: 보냈는지 모르면 다시 보내지 않는다', async (_label, order, act) => {
      const aligo = provider({ success: false, outcome: 'UNKNOWN', needsVerify: true });
      const world = setup({ order, aligo });
      await act(world);
      await world.sent();
      await act(world);
      await world.sent();
      expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    });

    it.each(CASES)('%s: 다른 서버가 보내는 중이면 보내지 않는다', async (_label, order, act, notice) => {
      const aligo = provider();
      const world = setup({ order, aligo });
      world.loseFinishReply();
      await expect(act(world)).rejects.toThrow('응답 없음');
      const id = createHash('sha256').update(notice[1]).digest('hex');
      await world.memory.firestore.doc(`notificationDeliveries/${id}`).set({
        status: 'PROCESSING',
        leaseId: 'other',
        leaseExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
      await act(world);
      await world.sent();
      expect(aligo.sendAlimtalk).not.toHaveBeenCalled();
    });

    it.each(CASES)('%s: 보내다 멈춘 기록이 있으면 기한이 지나도 보내지 않는다', async (_label, order, act, notice) => {
      const aligo = provider();
      const world = setup({ order, aligo });
      world.loseFinishReply();
      await expect(act(world)).rejects.toThrow('응답 없음');
      const id = createHash('sha256').update(notice[1]).digest('hex');
      await world.memory.firestore.doc(`notificationDeliveries/${id}`).set({
        status: 'PROCESSING',
        leaseId: 'stopped',
        leaseExpiresAt: new Date(Date.now() - 1).toISOString(),
      });
      await act(world);
      await world.sent();
      expect(aligo.sendAlimtalk).not.toHaveBeenCalled();
    });

    it.each(CASES)('%s: 실패로 끝난 안내는 문자로 다시 보냈든 아니든 보내지 않는다', async (_label, order, act) => {
      const aligo = {
        ...provider({ success: false, outcome: 'REJECTED' }),
        sendSms: jest.fn().mockResolvedValue(accepted),
      };
      const world = setup({ order, aligo });
      await act(world);
      await world.sent();
      await act(world);
      await world.sent();
      expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);

      const notificationId = [...world.memory.records.keys()]
        .find((path) => path.startsWith('notifications/'))!
        .split('/')[1];
      await world.resendSms!({ latestSnapshot: { notificationId } });
      await act(world);
      await world.sent();
      expect(aligo.sendSms).toHaveBeenCalledTimes(1);
      expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    });

    it('정산이 남아 이어서 끝낸 같은 취소도 실패로 끝난 안내를 다시 보내지 않는다', async () => {
      const aligo = provider({ success: false, outcome: 'REJECTED' });
      const world = setup({ aligo });
      await world.memory.firestore
        .doc('settlements/order-1')
        .set({ id: 'order-1', orderId: 'order-1', status: 'pending' });
      world.settlements.cancelSettlement.mockRejectedValueOnce(new Error('정산 실패'));
      await expect(world.actors.consumer()).rejects.toThrow('정산 실패');
      await world.sent();
      await world.actors.consumer();
      await world.sent();
      expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    });

    it.each(CASES)('%s: 보내는 처리의 일시 오류는 전처럼 이어서 다시 보낸다', async (_label, order, act) => {
      const aligo = provider();
      aligo.sendAlimtalk.mockRejectedValueOnce(new Error('일시 오류'));
      const world = setup({ order, aligo });
      await act(world);
      await world.sent();
      expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(2);
    });

    it('다른 종류로 알리기로 한 주문은 다시 불러도 보내지 않는다', async () => {
      const world = setup();
      world.loseFinishReply();
      await expect(world.actors.by('ROUND_CANCELLED')).rejects.toThrow('응답 없음');
      await world.actors.consumer();
      await world.actors.by('ADMIN_REFUND');
      await world.confirmPaid();
      expect(await world.sent()).toEqual([]);
      await world.actors.by('ROUND_CANCELLED');
      expect(await world.sent()).toEqual([fixed('ROUND_CANCELLED')]);
    });

    it('결제하지 않은 취소는 다시 불러도 알리지 않는다', async () => {
      const world = setup({ order: { status: 'PENDING' }, payment: null });
      await world.actors.consumer();
      await world.actors.consumer();
      expect(await world.sent()).toEqual([]);
    });
  });

  describe('늦은 결제 환불과 겹칠 때', () => {
    const late = {
      status: 'CANCELLED',
      cancelReason: '고객 요청',
      cancelledBeforePaymentAt: new Date(),
      cancellation: { status: 'COMPLETED' },
    };

    it('늦은 결제로 알린 주문은 뒤이은 취소가 또 알리지 않는다', async () => {
      const world = setup({ order: late });
      await world.finalization.retryCancelledOrderRefund('order-1');
      await world.actors.by('ADMIN_REFUND');
      expect(await world.sent()).toEqual([fixed('LATE_PAYMENT')]);
    });

    it('환불을 저장한 답을 잃고 다시 돌아도 안내가 빠지지 않고 같은 키로 간다', async () => {
      const world = setup({ order: { status: 'CANCELLED', cancelReason: 'payment_failed' } });
      await world.memory.firestore.doc('orders/order-1').update({
        cancellation: { owner: 'payment-finalization', status: 'REFUND_FAILED' },
      });
      const run = world.memory.firestore.runTransaction;
      jest
        .spyOn(world.memory.firestore, 'runTransaction')
        .mockImplementationOnce(async (callback: any) => {
          await run(callback);
          return run(callback);
        });
      await world.finalization.retryCancelledOrderRefund('order-1');
      expect(await world.sent()).toEqual([fixed('LATE_PAYMENT')]);
    });

    it('취소가 환불을 먼저 끝내면 그 안내가 가고 늦은 결제 안내는 가지 않는다', async () => {
      const world = setup({ order: late });
      await world.actors.by('ADMIN_REFUND');
      await (world.finalization as any).completeCancellationAfterRefund('order-1', false);
      await world.finalization.retryCancelledOrderRefund('order-1');
      expect(await world.sent()).toEqual([fixed('ADMIN_REFUND')]);
    });

    it('시간이 지나 닫혔다가 확정 경로가 바로 환불한 주문은 취소해도 또 알리지 않는다', async () => {
      const world = setup({
        order: { status: 'CANCELLED', cancelReason: 'timeout', latePaymentRefundedAt: new Date() },
        payment: null,
      });
      await world.pay('CANCELLED');
      await world.actors.by('ADMIN_REFUND');
      expect(await world.sent()).toEqual([]);
    });

    it('취소 기록 없이 닫힌 주문이 이미 환불돼 있었으면 뒤이은 취소가 알리지 않는다', async () => {
      const world = setup({
        order: { status: 'CANCELLED', cancelReason: 'payment_failed' },
        payment: null,
      });
      await world.pay('CANCELLED');
      await world.actors.by('ADMIN_REFUND');
      expect(await world.sent()).toEqual([]);
    });
  });
});

describe('환불을 알리는 취소 사유', () => {
  it('사유 뒤에 붙이고, 사유가 길면 사유를 줄여 사유 칸 한도를 지킨다', () => {
    expect(refundedCancelReason('재고 부족')).toBe('재고 부족 (전액 환불했습니다)');
    const long = refundedCancelReason('가'.repeat(100));
    expect(Array.from(long)).toHaveLength(NOTIFICATION_VARIABLE_MAX_LENGTH['reason']);
    expect(long.endsWith('… (전액 환불했습니다)')).toBe(true);
  });

  it('사유가 고정 문구로 바뀌어도 환불했다는 말은 남는다', () => {
    expect(refundedCancelReason('문의 example.com')).toBe('판매자 사정 (전액 환불했습니다)');
  });
});
