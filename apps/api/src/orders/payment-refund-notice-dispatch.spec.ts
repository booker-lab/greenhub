import { Logger } from '@nestjs/common';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { PaymentFinalizationService } from '../payments/payment-finalization.service';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';
import { OrdersLifecycleService } from './orders-lifecycle.service';
import { PostDeliveryRefundService } from './post-delivery-refund.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

// 결제 확정·환불·취소가 끝난 뒤의 고객 안내는 응답과 분리해 보내고, 일시 오류면 같은 멱등 키로 다시 시도한다.
class InstantDispatcher extends OrderNoticeDispatcher {
  protected override sleep(): Promise<void> {
    return Promise.resolve();
  }
}

const ORDER = {
  id: 'order-1',
  storeId: 'store-1',
  userId: 'user-1',
  status: 'ACCEPTED',
  schemaVersion: 2,
  roundId: 'round-1',
  orderNumber: '20270117-000001',
};

/** 환불까지 끝낸 취소. 언제 알릴지는 refund-notice.spec.ts와 cancel-refund-notice.spec.ts가 본다. */
async function cancelledWithRefund(input: any) {
  await input.notice.send(ORDER);
  return { orderId: 'order-1', status: 'CANCELLED' };
}

function setup() {
  const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const notices = new InstantDispatcher(alerts as never);
  const sendToUser = jest
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error('14 UNAVAILABLE'), { code: 14 }))
    .mockResolvedValue(undefined);
  const memory = createInMemoryFirestore({ 'orders/order-1': ORDER });
  return { alerts, notices, sendToUser, notifications: { sendToUser }, memory };
}

describe('결제·환불 안내의 재시도', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const keysOf = (sendToUser: jest.Mock) => sendToUser.mock.calls.map((call) => call[4]);

  it('주문 접수 안내', async () => {
    const h = setup();
    await h.memory.firestore.doc('orders/order-1').update({
      status: 'PENDING',
      schemaVersion: 1,
      roundId: null,
      saleType: 'normal',
      totalAmount: 10000,
    });
    const service = new PaymentFinalizationService(
      h.memory.firestore as never,
      {} as never,
      h.notifications as never,
      { log: jest.fn() } as never,
      {} as never,
      { createOrMergeIssue: jest.fn() } as never,
      { saveRecord: jest.fn().mockResolvedValue({}) } as never,
      {} as never,
      undefined,
      h.notices,
    );
    await expect(
      service.finalizePaidOrder('order-1', {
        amount: { total: 10000 },
        status: 'PAID',
        method: { type: 'CARD' },
        transactionId: 'tx-1',
      } as never),
    ).resolves.toEqual({ ok: true, status: 'ACCEPTED' });
    await h.notices.drain();
    expect(h.sendToUser.mock.calls[0][1]).toBe('ORDER_ACCEPTED');
    expect(keysOf(h.sendToUser)).toEqual(['payment-confirmed:order-1', 'payment-confirmed:order-1']);
    expect(h.alerts.send).not.toHaveBeenCalled();
  });

  it('회차 취소·관리자 환불 안내', async () => {
    const h = setup();
    const service = new RoundOrderLifecycleService(
      h.memory.firestore as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      h.notifications as never,
      h.notices,
    );
    jest.spyOn(service as any, 'cancel').mockImplementation(cancelledWithRefund);
    await service.cancelForRound({
      storeId: 'store-1',
      orderId: 'order-1',
      expectedStatus: 'ACCEPTED',
      reason: '회차 취소',
      customerNotice: 'ROUND_CANCELLED',
    });
    await h.notices.drain();
    expect(keysOf(h.sendToUser)).toEqual(
      Array(2).fill('refund-notice:ROUND_CANCELLED:order-1'),
    );
  });

  it('배송 후 환불 안내는 주문을 읽는 단계부터 다시 시도한다', async () => {
    const h = setup();
    h.sendToUser.mockReset().mockResolvedValue(undefined);
    const service = new PostDeliveryRefundService(
      h.memory.firestore as never,
      {} as never,
      {} as never,
      h.notifications as never,
      h.notices,
    );
    const doc = h.memory.firestore.doc;
    jest.spyOn(h.memory.firestore, 'doc').mockImplementationOnce(() => {
      throw new Error('14 UNAVAILABLE');
    });
    await (service as any).sendNotice('order-1', 'BROKEN');
    await h.notices.drain();
    expect(doc).toBeDefined();
    expect(keysOf(h.sendToUser)).toEqual(['refund-notice:POST_DELIVERY_BROKEN:order-1']);
  });

  it('고객이 취소하면 안내 오류와 상관없이 취소 결과를 돌려준다', async () => {
    const h = setup();
    const service = new OrdersLifecycleService(
      h.memory.firestore as never,
      h.notifications as never,
      {} as never,
      {} as never,
      {} as never,
      {
        cancelByConsumer: jest.fn(async (input: any) => {
          await input.onRefunded(ORDER);
          return { status: 'CANCELLED' };
        }),
      } as never,
      undefined,
      h.notices,
    );
    await expect(service.cancelOrder('store-1', 'order-1', 'user-1')).resolves.toEqual({
      status: 'CANCELLED',
    });
    await h.notices.drain();
    expect(keysOf(h.sendToUser)).toEqual(Array(2).fill('round-consumer-cancel:order-1'));
  });

  it('끝까지 예외면 운영 알림을 남긴다', async () => {
    const h = setup();
    h.sendToUser.mockReset().mockRejectedValue(new Error('down'));
    const service = new RoundOrderLifecycleService(
      h.memory.firestore as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      h.notifications as never,
      h.notices,
    );
    jest.spyOn(service as any, 'cancel').mockImplementation(cancelledWithRefund);
    await expect(
      service.cancelForRound({
        storeId: 'store-1',
        orderId: 'order-1',
        expectedStatus: 'ACCEPTED',
        reason: '회차 취소',
        customerNotice: 'ADMIN_REFUND',
      }),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    await h.notices.drain();
    expect(h.sendToUser).toHaveBeenCalledTimes(3);
    expect(h.alerts.send).toHaveBeenCalledTimes(1);
  });
});
