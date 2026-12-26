// 결제 상점·통화·채널 판정이 회차 주문의 닫기·늦은 결제·취소·재배송비 변경과 만나는 자리.
// 결제·취소·환불·회차 한도·쓰기 줄은 실제 서비스를 쓰고 Firestore(OCC fake)와 PortOne·알림만 가짜다.
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  HELD_AT,
  REDELIVERY_FEE,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { AuditService } from '../common/audit/audit.service';
import { retryableUnavailableBody } from '../common/filters/firestore-retryable-error.filter';
import {
  CLOSURE_CHARGE_CHECK_FAILED_MESSAGE,
  decideCustomerFaultClosure,
} from '../orders/customer-fault-closure.service';
import {
  FEE_NOT_ADJUSTABLE_MESSAGE,
  RedeliveryFeeAdjustmentService,
} from '../orders/redelivery-fee-adjustment.service';
import { projectSellerOrder } from '../orders/seller-order-read-model';

type Data = Record<string, any>;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const MARK = 'latePaymentUnsettledAt';
const PRODUCTION = { RAILWAY_ENVIRONMENT_NAME: 'production', PORTONE_STORE_ID: 'portone-store' };
const OTHER_STORE = { storeId: 'store-other' };
const TEST_CHANNEL = { channel: { type: 'TEST' } };

describe('결제 상점·통화·채널 판정과 회차 주문 흐름', () => {
  let world: RoundPaymentWorld;
  let offset = 0;

  beforeEach(() => {
    offset = 0;
    const realNow = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld({ config: PRODUCTION });
  });

  afterEach(() => jest.restoreAllMocks());

  const cleanup = () => world.payments.cleanupPendingOrders();
  const tenMinuteJob = () => world.payments.reconcileCancelledOrderPayments();
  const reserved = () =>
    (world.occ.getData('saleRounds/r') as Data)['counters']['reservedItemQuantity'] as number;
  const ordered = () =>
    (world.occ.getData('saleRounds/r') as Data)['counters']['orderedItemQuantity'] as number;
  const notices = () => world.notifications.sendToUser.mock.calls.map((call) => call[4]);
  const makeOld = (orderId: string) =>
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * MINUTE) });
  const pay = (paymentId: string, context: Data = {}) => {
    world.provider.set(paymentId, 'PAID');
    world.contexts.set(paymentId, context);
  };
  async function placeExpired() {
    const orderId = await world.placeOrder();
    makeOld(orderId);
    await cleanup();
    expect(world.order(orderId)['cancelReason']).toBe('timeout');
    return orderId;
  }

  describe('결제 확인이 멈춘 대기 주문', () => {
    async function placeHeldPayment() {
      const orderId = await world.placeOrder();
      pay(orderId, OTHER_STORE);
      await world.webhook('Transaction.Paid', orderId);
      expect(world.order(orderId)).toMatchObject({
        status: 'PENDING',
        paymentContextHold: { status: 'HELD' },
      });
      makeOld(orderId);
      return orderId;
    }

    it.each(['FAILED', 'READY', 'PARTIAL_CANCELLED', null])(
      '실패 웹훅과 15분 정리가 PortOne에서 %p를 읽어도 닫지 않고 자리를 지킨다',
      async (status) => {
        const orderId = await placeHeldPayment();
        if (status) world.provider.set(orderId, status);
        else world.provider.delete(orderId);

        await world.webhook('Transaction.Failed', orderId);
        await cleanup();

        expect(world.order(orderId)).toMatchObject({
          status: 'PENDING',
          paymentContextHold: { status: 'HELD' },
        });
        expect(reserved()).toBe(1);
      },
    );

    it('PortOne이 전액 취소됐다고 하면 15분 정리가 payment_failed로 닫고 자리를 돌려준다', async () => {
      const orderId = await placeHeldPayment();
      world.provider.set(orderId, 'CANCELLED');

      await cleanup();

      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_failed',
        providerCancelledAt: expect.anything(),
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(reserved()).toBe(0);
    });

    it('손님이 취소해도 돈이 잡힌 채 멈춰 있고, 확인되면 한 번만 환불하고 알린다', async () => {
      const orderId = await placeHeldPayment();
      await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
      await tenMinuteJob();
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        paymentContextHold: { status: 'HELD' },
        cancelledBeforePaymentAt: expect.anything(),
      });
      expect(world.portone.refund).not.toHaveBeenCalled();

      world.contexts.set(orderId, {});
      offset = 80 * HOUR;
      await tenMinuteJob();
      offset = 81 * HOUR;
      await tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.order(orderId)).toMatchObject({ paymentContextHold: { status: 'RELEASED' } });
      expect(notices().filter((key) => key === `refund-notice:LATE_PAYMENT:${orderId}`)).toHaveLength(1);
    });
  });

  describe('닫힌 주문에 늦게 온 결제', () => {
    it('멈추면 끝내지 못한 표시를 남기지 않고, 72시간 뒤에도 30분마다 다시 확인해 확정한다', async () => {
      const orderId = await placeExpired();
      pay(orderId, OTHER_STORE);
      await world.webhook('Transaction.Paid', orderId);
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        paymentContextHold: { status: 'HELD' },
        [MARK]: null,
      });

      offset = 100 * HOUR;
      world.portone.getPayment.mockClear();
      await tenMinuteJob();
      offset += 10 * MINUTE;
      await tenMinuteJob();
      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
      expect(world.issues('PAYMENT_LOOKUP_FAILED')).toEqual([]);

      world.contexts.set(orderId, {});
      offset += 20 * MINUTE;
      await tenMinuteJob();

      expect(world.order(orderId)).toMatchObject({
        status: 'ACCEPTED',
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.order(orderId)[MARK] ?? null).toBeNull();
      expect(ordered()).toBe(1);
      expect(world.portone.refund).not.toHaveBeenCalled();
    });

    it('표시를 지우기 전에 멈춘 채 끊겼어도 표시만 지우고 멈춤 확인을 이어 간다', async () => {
      const orderId = await placeExpired();
      pay(orderId, OTHER_STORE);
      await world.webhook('Transaction.Paid', orderId);
      world.patchOrder(orderId, { [MARK]: new Date() });

      await tenMinuteJob();
      expect(world.order(orderId)).toMatchObject({
        paymentContextHold: { status: 'HELD' },
        [MARK]: null,
      });

      world.contexts.set(orderId, {});
      await tenMinuteJob();
      expect(world.order(orderId)).toMatchObject({ status: 'ACCEPTED' });
    });

    it('TEST 채널이면 자리를 다시 잡지 않고 한 번 환불하며, 닫은 사유와 표시가 어긋나지 않는다', async () => {
      const orderId = await placeExpired();
      pay(orderId, TEST_CHANNEL);

      await tenMinuteJob();
      offset = HOUR;
      await tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'timeout',
        finalizationRefund: { reason: 'payment_context_mismatch', status: 'REFUNDED' },
        [MARK]: null,
      });
      expect(ordered()).toBe(0);
      expect(reserved()).toBe(0);
    });
  });

  describe('받을 수 없는 결제의 자동 환불', () => {
    it('PortOne이 취소를 아직 끝내지 않았으면 완료로 적지 않고, 다음 실행이 확인해 끝낸다', async () => {
      const orderId = await world.placeOrder();
      pay(orderId, TEST_CHANNEL);
      world.cancellationStatuses.push('REQUESTED');

      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow();
      expect(world.order(orderId)).toMatchObject({
        status: 'PENDING',
        finalizationRefund: { status: 'UNKNOWN' },
      });
      expect(world.issues('PAYMENT_CONTEXT_REFUNDED')).toHaveLength(1);
      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(1);

      // 그사이 PortOne이 취소를 끝냈다.
      world.provider.set(orderId, 'CANCELLED');
      offset = 6 * MINUTE;
      await tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
        finalizationRefund: { status: 'REFUNDED' },
      });
      expect(reserved()).toBe(0);
    });
  });

  describe('결제사에서 전액 취소된 결제', () => {
    /** 취소가 끝나기 전에 결제가 확인됐고, 그 환불이 실패해 멈춘 대기 주문. */
    async function placeStoppedCancellation() {
      const orderId = await world.placeOrder();
      world.patchOrder(orderId, { cancellation: { status: 'LOCAL_PENDING', reason: '고객 요청' } });
      pay(orderId);
      world.portone.refund.mockRejectedValueOnce(new Error('PortOne timeout'));
      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('PortOne timeout');
      expect(world.order(orderId)).toMatchObject({
        status: 'PENDING',
        cancellation: { status: 'REFUND_FAILED' },
      });
      world.portone.refund.mockClear();
      world.provider.set(orderId, 'CANCELLED');
      return orderId;
    }

    it.each([
      ['취소 웹훅', (orderId: string) => world.webhook('Transaction.Cancelled', orderId)],
      [
        '15분 정리',
        async (orderId: string) => {
          makeOld(orderId);
          await cleanup();
        },
      ],
    ])('%s: 취소 중이던 주문은 결제 기록을 먼저 환불로 맞추고 그 취소의 사유로 닫는다', async (_label, run) => {
      const orderId = await placeStoppedCancellation();

      await run(orderId);

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.occ.getData(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: '고객 요청',
        cancellation: { status: 'COMPLETED' },
        providerCancelledAt: expect.anything(),
      });
      expect(reserved()).toBe(0);
    });

    it('결제 기록을 맞추지 못하면 주문을 닫지 않고, 다시 온 웹훅이 이어서 끝낸다', async () => {
      const orderId = await placeStoppedCancellation();
      world.portone.getPayment.mockRejectedValueOnce(new Error('PortOne timeout'));

      await expect(world.webhook('Transaction.Cancelled', orderId)).rejects.toThrow();
      expect(world.order(orderId)).toMatchObject({
        status: 'PENDING',
        providerCancelledAt: expect.anything(),
      });
      expect(reserved()).toBe(1);

      await world.webhook('Transaction.Cancelled', orderId);
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      expect(reserved()).toBe(0);
    });

    it('회차 쓰기 줄에서 차례를 얻지 못하면 오류로 답하고, 다시 온 웹훅이 닫는다', async () => {
      const orderId = await world.placeOrder();
      world.provider.set(orderId, 'CANCELLED');
      jest
        .spyOn(world.queue, 'run')
        .mockRejectedValueOnce(new ServiceUnavailableException(retryableUnavailableBody()));

      await expect(world.webhook('Transaction.Cancelled', orderId)).rejects.toThrow();
      expect(world.order(orderId)['status']).toBe('PENDING');

      await world.webhook('Transaction.Cancelled', orderId);
      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_failed',
      });
      expect(reserved()).toBe(0);
    });
  });

  it('PortOne은 회차 쓰기 줄 밖에서만 부른다', async () => {
    let inQueue = false;
    const run = world.queue.run.bind(world.queue);
    jest.spyOn(world.queue, 'run').mockImplementation(async (task: any, options: any) =>
      run(async () => {
        inQueue = true;
        try {
          return await task();
        } finally {
          inQueue = false;
        }
      }, options),
    );
    const calls: boolean[] = [];
    for (const method of ['getPayment', 'refund'] as const) {
      const original = world.portone[method].getMockImplementation() as any;
      (world.portone[method] as jest.Mock).mockImplementation(async (...args: unknown[]) => {
        calls.push(inQueue);
        return original(...args);
      });
    }

    const held = await world.placeOrder('attempt-0001');
    pay(held, OTHER_STORE);
    await world.webhook('Transaction.Paid', held);
    world.provider.set(held, 'CANCELLED');
    await world.webhook('Transaction.Failed', held);
    const refunded = await world.placeOrder('attempt-0002');
    pay(refunded, TEST_CHANNEL);
    await world.webhook('Transaction.Paid', refunded);
    const confirmed = await world.placeOrder('attempt-0003');
    pay(confirmed);
    await world.webhook('Transaction.Paid', confirmed);

    expect([held, refunded, confirmed].map((id) => world.order(id)['status'])).toEqual([
      'CANCELLED',
      'CANCELLED',
      'ACCEPTED',
    ]);
    expect(calls.length).toBeGreaterThan(3);
    expect(calls).not.toContain(true);
  });

  describe('재배송비', () => {
    let fees: RedeliveryFeeAdjustmentService;

    beforeEach(() => {
      fees = new RedeliveryFeeAdjustmentService(
        world.firestore,
        world.chargePayments,
        world.capacity,
        new AuditService(world.firestore, { get: () => 'secret' } as never),
        world.notifications as never,
        { dispatch: (_id: string, _label: string, task: () => Promise<void>) => task() } as never,
      );
    });

    const command = (orderId: string) => ({
      storeId: 's',
      orderId,
      actorId: 'seller',
      heldAt: HELD_AT,
    });
    const chargeOf = (created: Data) => world.occ.getData(`orderCharges/${created['id']}`) as Data;
    const feeActions = (orderId: string) =>
      projectSellerOrder(
        { ...world.order(orderId), id: orderId, redeliveryPayment: world.redeliveryPayment(orderId) },
        'detail',
        Date.now(),
      )['redeliveryFeeActions'];

    async function withOpenedCharge() {
      const orderId = await world.placeHeldOrder();
      const charge = await world.requestRedeliveryFee(orderId);
      return { orderId, charge, paymentId: charge['portonePaymentId'] as string };
    }

    it.each([
      ['금액 고치기', (orderId: string) => fees.changeAmount({ ...command(orderId), amount: 3000 })],
      ['받지 않기', (orderId: string) => fees.waive(command(orderId))],
      ['다시 요청', (orderId: string) => fees.requestPayment(command(orderId))],
    ])('결제 확인이 멈췄으면 %s를 할 수 없다', async (_label, act) => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      pay(paymentId, OTHER_STORE);

      // 확인하는 순간 처음 멈춘 때, 이미 멈춘 때, 멈춘 뒤 PortOne이 비결제로 답한 때 모두 바꾸지 않는다.
      await expect(act(orderId)).rejects.toThrow(CLOSURE_CHARGE_CHECK_FAILED_MESSAGE);
      await expect(act(orderId)).rejects.toThrow(CLOSURE_CHARGE_CHECK_FAILED_MESSAGE);
      world.provider.set(paymentId, 'FAILED');
      await expect(act(orderId)).rejects.toThrow(CLOSURE_CHARGE_CHECK_FAILED_MESSAGE);

      expect(chargeOf(charge)).toMatchObject({ paymentContextHold: { status: 'HELD' } });
      expect(chargeOf(charge)).not.toHaveProperty('supersededAt');
      expect(world.order(orderId)['redeliveryChargeId']).toBe(charge['id']);
      expect(world.redeliveryPayment(orderId)).toMatchObject({ canPay: false, onHold: true });
      expect(feeActions(orderId)).toMatchObject({
        canChangeAmount: false,
        canWaive: false,
        canRequestPayment: false,
      });
    });

    it('TEST 채널로 결제한 재배송비는 환불하고 판매자가 바꾸지 못한다', async () => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      pay(paymentId, TEST_CHANNEL);

      await expect(fees.waive(command(orderId))).rejects.toThrow(
        CLOSURE_CHARGE_CHECK_FAILED_MESSAGE,
      );

      expect(chargeOf(charge)).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['TEST 채널', TEST_CHANNEL],
      ['KRW가 아닌 통화', { currency: 'USD' }],
      ['정상', {}],
    ])('물러난 청구에 늦게 온 %s 결제는 환불까지 간다', async (_name, context) => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      await fees.changeAmount({ ...command(orderId), amount: 3000 });
      pay(paymentId, context);

      await world.webhook('Transaction.Paid', paymentId);

      expect(chargeOf(charge)).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund.mock.calls.map((call) => call.slice(0, 2))).toEqual([
        [paymentId, REDELIVERY_FEE],
      ]);
      expect(world.redeliveryPayment(orderId)).toMatchObject({ status: 'MISSING', canPay: true });
    });

    it('물러난 청구의 늦은 결제가 멈추면 매분 작업이 계속 보고, 확인되면 환불한다', async () => {
      const { orderId, charge, paymentId } = await withOpenedCharge();
      await fees.waive(command(orderId));
      pay(paymentId, OTHER_STORE);
      await world.webhook('Transaction.Paid', paymentId);
      expect(chargeOf(charge)).toMatchObject({ paymentContextHold: { status: 'HELD' } });
      offset = 30 * HOUR;
      await world.chargePayments.reconcilePendingCharges();
      expect(chargeOf(charge)).toMatchObject({ status: 'PENDING' });
      expect(world.portone.refund).not.toHaveBeenCalled();

      world.contexts.set(paymentId, {});
      offset = 32 * HOUR;
      await world.chargePayments.reconcilePendingCharges();

      expect(chargeOf(charge)).toMatchObject({
        status: 'REFUNDED',
        paymentContextHold: { status: 'RELEASED' },
      });
    });

    describe('결제되기 전에 결제사에서 취소된 청구', () => {
      async function withCancelledCharge() {
        const opened = await withOpenedCharge();
        world.provider.set(opened.paymentId, 'CANCELLED');
        await world.webhook('Transaction.Cancelled', opened.paymentId);
        expect(chargeOf(opened.charge)).toMatchObject({ status: 'FAILED' });
        return opened;
      }

      it('같은 결제 ID로는 결제를 열지 않고, 판매자는 금액을 정하거나 받지 않을 수 있다', async () => {
        const { orderId } = await withCancelledCharge();

        expect(world.redeliveryPayment(orderId)).toMatchObject({
          status: 'FAILED',
          canPay: false,
          requiresRecovery: true,
        });
        await expect(world.requestRedeliveryFee(orderId)).rejects.toMatchObject({ status: 409 });
        expect(feeActions(orderId)).toMatchObject({
          canChangeAmount: true,
          canWaive: true,
          canRequestPayment: false,
        });
        await expect(fees.requestPayment(command(orderId))).rejects.toThrow(
          FEE_NOT_ADJUSTABLE_MESSAGE,
        );
      });

      it('같은 금액으로 다시 정해도 새 결제 ID로 결제할 수 있다', async () => {
        const { orderId, charge, paymentId } = await withCancelledCharge();

        await fees.changeAmount({ ...command(orderId), amount: REDELIVERY_FEE });

        expect(chargeOf(charge)).toMatchObject({ supersededAt: expect.anything() });
        const next = await world.requestRedeliveryFee(orderId);
        expect(next['portonePaymentId']).not.toBe(paymentId);
        pay(next['portonePaymentId']);
        await world.webhook('Transaction.Paid', next['portonePaymentId']);
        expect(world.redeliveryPayment(orderId)).toMatchObject({ paid: true });
      });

      it('환불 없는 종결을 진행 중인 결제로 막지 않는다', async () => {
        const { orderId, charge } = await withCancelledCharge();
        const order = { ...world.order(orderId), id: orderId };
        const read = { chargeId: charge['id'], exists: true, data: chargeOf(charge) };
        const afterWindow = Date.now() + 365 * 24 * HOUR;

        expect(decideCustomerFaultClosure(order, read, afterWindow)).toMatchObject({
          reason: 'OK',
        });
      });
    });
  });
});
