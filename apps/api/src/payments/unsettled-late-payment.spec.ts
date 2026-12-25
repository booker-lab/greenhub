// 닫힌 주문의 결제를 확인했는데 확정이나 환불을 끝내지 못하면, 조회 기한(72시간)이 지나도 이어받는지 본다.
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { retryableUnavailableBody } from '../common/filters/firestore-retryable-error.filter';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** 다음 확인(30분 뒤)이 72시간을 넘기는 마지막 때. */
const LAST_CHECK = 71 * HOUR + 50 * MINUTE;
const MARK = 'latePaymentUnsettledAt';

const waitLimit = () => new ServiceUnavailableException(retryableUnavailableBody());

describe('결제를 확인했지만 끝내지 못한 닫힌 주문', () => {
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

  const reconcile = () => world.payments.reconcileCancelledOrderPayments();
  const webhook = (orderId: string) => world.webhook('Transaction.Paid', orderId);
  const notices = () => world.notifications.sendToUser.mock.calls.map((call) => call[4]);
  /** 주문이 닫힌 시각. 시험 세계의 문서 시각은 실제 시각이라 지금을 0시간으로 본다. */
  async function placeExpired() {
    const orderId = await world.placeOrder();
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * MINUTE) });
    await world.payments.cleanupPendingOrders();
    expect(world.order(orderId)['cancelReason']).toBe('timeout');
    return orderId;
  }
  async function placeCancelled() {
    const orderId = await world.placeOrder();
    await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    return orderId;
  }
  /** 다음 확정 트랜잭션 한 번을 실패시킨다. */
  const failOnce = (error: Error) => jest.spyOn(world.queue, 'run').mockRejectedValueOnce(error);

  describe.each([
    ['줄의 기다림 상한(503)', waitLimit],
    ['다른 오류', () => new Error('저장 실패')],
  ])('확정이 실패하면(%s)', (_label, error) => {
    it('72시간이 지난 뒤에도 10분 작업이 확정하고 표시를 지운다', async () => {
      const orderId = await placeExpired();
      world.provider.set(orderId, 'PAID');
      offset = LAST_CHECK;
      failOnce(error());
      await reconcile();
      expect(world.order(orderId)['status']).toBe('CANCELLED');

      offset = LAST_CHECK + 30 * MINUTE;
      await reconcile();

      expect(world.order(orderId)).toMatchObject({ status: 'ACCEPTED', [MARK]: null });
      expect(notices()).toEqual([expect.stringContaining(orderId)]);
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues()).toEqual([]);
    });

    it('손님이 취소한 주문이면 72시간이 지난 뒤에도 한 번만 환불하고 알린다', async () => {
      const orderId = await placeCancelled();
      world.provider.set(orderId, 'PAID');
      offset = LAST_CHECK;
      failOnce(error());
      await reconcile();

      offset = LAST_CHECK + 30 * MINUTE;
      await reconcile();
      offset = LAST_CHECK + 60 * MINUTE;
      await reconcile();

      expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED', [MARK]: null });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(notices()).toEqual([`refund-notice:LATE_PAYMENT:${orderId}`]);
      expect(world.issues()).toEqual([]);
    });

    it('72시간이 지난 뒤에 온 늦은 웹훅이면 다음 10분 작업이 이어받는다', async () => {
      const orderId = await placeExpired();
      world.provider.set(orderId, 'PAID');
      offset = 80 * HOUR;
      failOnce(error());
      await expect(webhook(orderId)).rejects.toThrow();

      await reconcile();

      expect(world.order(orderId)).toMatchObject({ status: 'ACCEPTED', [MARK]: null });
    });
  });

  it('72시간이 지나도 계속 실패하면 운영 기록을 한 번만 남기고 계속 다시 시도한다', async () => {
    const orderId = await placeExpired();
    world.provider.set(orderId, 'PAID');
    const broken = jest.spyOn(world.queue, 'run').mockRejectedValue(new Error('저장 실패'));
    offset = LAST_CHECK;
    await reconcile();
    expect(world.issues()).toEqual([]);

    for (const minutes of [30, 60, 90]) {
      offset = LAST_CHECK + minutes * MINUTE;
      await reconcile();
    }
    expect(broken).toHaveBeenCalledTimes(4);
    expect(world.issues()).toEqual([
      expect.objectContaining({
        type: 'PAYMENT_LOOKUP_FAILED',
        severity: 'critical',
        status: 'OPEN',
        orderId,
      }),
    ]);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);

    broken.mockRestore();
    offset = LAST_CHECK + 120 * MINUTE;
    await reconcile();
    expect(world.order(orderId)).toMatchObject({ status: 'ACCEPTED', [MARK]: null });
  });

  it('결제 조회가 실패해도 이미 확인한 결제는 표시를 남겨 다음에 다시 본다', async () => {
    const orderId = await placeExpired();
    world.provider.set(orderId, 'PAID');
    offset = LAST_CHECK;
    failOnce(waitLimit());
    await reconcile();

    offset = LAST_CHECK + 30 * MINUTE;
    world.portone.getPayment.mockRejectedValueOnce(new Error('연결 실패'));
    await reconcile();
    offset = LAST_CHECK + 60 * MINUTE;
    await reconcile();

    expect(world.order(orderId)['status']).toBe('ACCEPTED');
  });

  it.each([
    [
      '환불을 시작해 환불 경로가 맡았으면',
      (orderId: string) => {
        world.portone.refund.mockRejectedValueOnce(new Error('응답 없음'));
        return webhook(orderId).catch(() => undefined);
      },
    ],
    [
      '콘솔에서 환불됐으면',
      async (orderId: string) => {
        failOnce(waitLimit());
        await reconcile();
        world.provider.set(orderId, 'CANCELLED');
        offset += 30 * MINUTE;
        await reconcile();
      },
    ],
    [
      '다른 곳이 주문을 끝냈으면',
      async (orderId: string) => {
        failOnce(waitLimit());
        await reconcile();
        world.patchOrder(orderId, { status: 'ACCEPTED' });
        await reconcile();
      },
    ],
  ])('%s 표시를 지우고 더 조회하지 않는다', async (_label, settle) => {
    const orderId = await placeCancelled();
    world.provider.set(orderId, 'PAID');
    offset = LAST_CHECK;
    await settle(orderId);
    expect(world.order(orderId)[MARK]).toBeNull();

    world.portone.getPayment.mockClear();
    offset += 31 * MINUTE;
    await reconcile();
    expect(world.portone.refund.mock.calls.length).toBeLessThanOrEqual(2);
    expect(world.order(orderId)[MARK]).toBeNull();
    offset += 31 * MINUTE;
    world.portone.getPayment.mockClear();
    await reconcile();
    expect(world.portone.getPayment).not.toHaveBeenCalled();
  });

  it('자동 재시도를 멈춘 환불은 표시를 남기지 않는다', async () => {
    const orderId = await placeCancelled();
    world.provider.set(orderId, 'PAID');
    world.portone.refund.mockRejectedValue(new Error('환불 거절'));
    for (let n = 0; n < 12; n += 1) {
      offset += 31 * MINUTE;
      await reconcile();
    }
    expect(world.order(orderId)[MARK]).toBeNull();
    const asked = world.portone.getPayment.mock.calls.length;
    offset += 31 * MINUTE;
    await reconcile();
    expect(world.portone.getPayment).toHaveBeenCalledTimes(asked);
  });

  it('결제되지 않은 닫힌 주문에는 표시를 남기지 않고 72시간 뒤에는 묻지 않는다', async () => {
    const orderId = await placeExpired();
    offset = LAST_CHECK;
    await reconcile();
    offset = LAST_CHECK + 30 * MINUTE;
    world.portone.getPayment.mockClear();
    await reconcile();
    expect(world.portone.getPayment).not.toHaveBeenCalled();
    expect(world.order(orderId)).not.toHaveProperty(MARK);
  });
});
