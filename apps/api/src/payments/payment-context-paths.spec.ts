// 결제 확정 경로별 PortOne 상점·통화·채널 계약(#829, 2026-12-23 사용자 결정).
// - 환불: 우리 상점 결제인데 TEST 채널이거나 KRW가 아니다. 한 번 자동 환불하고 운영 기록을 남긴다.
// - 멈춤: 상점이 다르거나 필요한 값이 없다. 확정도 환불도 하지 않고 한 번 알리며, 설정을 고치면 확정된다.
// 결제 확정·환불·웹훅·주기 작업·운영 기록·취소는 실제 서비스를 쓰고 Firestore(OCC fake)·PortOne·알림만 가짜다.
// 판정 함수 자체는 portone-payment-context.spec.ts가 소유한다.

import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { AdminService } from '../admin/admin.service';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OperationsService } from '../operations/operations.service';
import { LatePaymentCapacityError } from '../orders/order-capacity.service';
import { OrderChargesService } from '../orders/order-charges.service';
import {
  assertPaidRedeliveryResume,
  resolveRedeliveryPaymentActionability,
} from '../orders/redelivery-resume-gate';
import { PostDeliveryRefundService } from '../orders/post-delivery-refund.service';
import { RoundOrderLifecycleService } from '../orders/round-order-lifecycle.service';
import { OrderChargePaymentService } from './order-charge-payment.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentRefundService } from './payment-refund.service';
import { AUTO_REFUND_RETRY_LIMIT, PaymentsService } from './payments.service';
import { PortoneError } from './portone.client';

type Data = Record<string, any>;

const START = Date.parse('2026-12-23T03:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const AMOUNT = 30000;
const FEE = 5000;
const HOLD_AT = '2026-12-20T00:00:00.000Z';
const STORE = 'store-portone-live';
const REFUND_REASON = '결제 상점·통화·채널 불일치';
const ORDER = 'orders/order-1';
const PAYMENT = 'payments/order-1';
const CHARGE = 'orderCharges/charge-1';
const CHARGE_PAYMENT_ID = 'order-charge-charge-1';

const PRODUCTION = { RAILWAY_ENVIRONMENT_NAME: 'production', PORTONE_STORE_ID: STORE };
const STAGING = { ...PRODUCTION, RAILWAY_ENVIRONMENT_NAME: 'staging' };
const WRONG_STORE_SETTING = { ...PRODUCTION, PORTONE_STORE_ID: 'store-typo' };

const TEST_CHANNEL = { channel: { type: 'TEST' } };
// 우리 상점 결제가 분명하지만 받을 수 없다.
const REFUNDED: Array<[string, Data]> = [
  ['TEST 채널', TEST_CHANNEL],
  ['KRW가 아닌 통화', { currency: 'USD' }],
  ['TEST 채널이면서 KRW가 아닌 통화', { ...TEST_CHANNEL, currency: 'USD' }],
  ['TEST 채널이면서 금액도 다름', { ...TEST_CHANNEL, amount: { total: 1234 } }],
];
// 얼마가 결제됐는지 알 수 없다.
const NO_AMOUNT: Array<[string, Data]> = [
  ['금액 값 없음', { amount: {} }],
  ['금액 자체가 없음', { amount: undefined }],
  ['숫자가 아닌 금액', { amount: { total: '30000' } }],
  ['TEST 채널이면서 금액 값 없음', { ...TEST_CHANNEL, amount: {} }],
];
// 우리 결제인지 알 수 없다. 환불 조건·금액 불일치와 겹쳐도 멈춤이 먼저다.
const HELD: Array<[string, Data]> = [
  ['다른 상점', { storeId: 'store-other' }],
  ['상점 값 없음', { storeId: undefined }],
  ['통화 값 없음', { currency: undefined }],
  ['채널 값 없음', { channel: undefined }],
  ['LIVE도 TEST도 아닌 채널', { channel: { type: 'SANDBOX' } }],
  ['다른 상점이면서 TEST 채널', { storeId: 'store-other', ...TEST_CHANNEL }],
  ['TEST 채널이면서 통화 값 없음', { ...TEST_CHANNEL, currency: undefined }],
  ['KRW가 아니면서 채널 값 없음', { currency: 'USD', channel: undefined }],
  ['다른 상점이면서 금액도 다름', { storeId: 'store-other', amount: { total: 1234 } }],
  ...NO_AMOUNT,
];

let nowMs = START;

function makeWorld(configValues: Record<string, string>, override: Data = {}) {
  const occ = createOccFirestore();
  // 결제 ID별 PortOne 상태. 환불하면 CANCELLED가 된다.
  const provider: { override: Data; status: string; error: Error | null } = {
    override,
    status: 'PAID',
    error: null,
  };
  const portone = {
    getPayment: jest.fn(async (id: string) => {
      if (provider.error) throw provider.error;
      return {
        id,
        transactionId: 'tx-1',
        amount: { total: id === 'order-1' ? AMOUNT : FEE },
        method: { type: 'CARD' },
        storeId: STORE,
        currency: 'KRW',
        channel: { type: 'LIVE' },
        ...provider.override,
        status: provider.status,
      };
    }),
    refund: jest.fn(
      async (_id: string, _amount: number, _reason: string, _key?: string): Promise<void> => {
        provider.status = 'CANCELLED';
      },
    ),
  };
  const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const firestore = occ.firestore as never;
  const issueWriter = new OperationIssueWriterService(firestore, alerts as never);
  const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
  const notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const capacity = {
    consumeReservationInTransaction: jest.fn().mockResolvedValue({ status: 'CONSUMED' }),
    releaseReservationInTransaction: jest.fn().mockResolvedValue({ status: 'RELEASED' }),
    releaseForOrderCancellationInTransaction: jest.fn().mockResolvedValue({}),
    reacquireAndConsumeLatePaymentInTransaction: jest
      .fn()
      .mockResolvedValue({ id: 'late-reservation-1', status: 'CONSUMED' }),
  };
  /** 같은 DB를 쓰는 서버를 이 설정으로 새로 띄운다. */
  const deploy = (values: Record<string, string>) => {
    const config = { get: (key: string) => values[key] } as never;
    const refunds = new PaymentRefundService(
      firestore,
      portone as never,
      issueWriter,
      retention as never,
    );
    const finalization = new PaymentFinalizationService(
      firestore,
      portone as never,
      notifications as never,
      audit as never,
      capacity as never,
      issueWriter,
      retention as never,
      refunds,
      undefined,
      undefined,
      undefined,
      config,
    );
    const charges = new OrderChargePaymentService(
      firestore,
      portone as never,
      issueWriter,
      alerts as never,
      config,
    );
    const payments = new PaymentsService(
      firestore,
      portone as never,
      finalization,
      refunds,
      charges,
      issueWriter,
    );
    const settlements = { cancelSettlement: jest.fn().mockResolvedValue({}) } as never;
    const lifecycle = new RoundOrderLifecycleService(
      firestore,
      payments,
      settlements,
      capacity as never,
    );
    const postDelivery = new PostDeliveryRefundService(firestore, payments, settlements);
    const admin = new AdminService(firestore, payments, settlements, lifecycle, {
      logAdmin: jest.fn().mockResolvedValue(undefined),
    } as never);
    return { charges, payments, lifecycle, postDelivery, admin };
  };
  const world = {
    occ,
    provider,
    portone,
    alerts,
    issueWriter,
    notifications,
    audit,
    capacity,
    server: deploy(configValues),
    fixSettings: () => {
      world.server = deploy(PRODUCTION);
    },
    order: () => occ.getData(ORDER) as Data,
    payment: () => occ.getData(PAYMENT),
    charge: () => occ.getData(CHARGE) as Data,
    issues: (type: string) =>
      (occ.listData('operationIssues/') as Data[]).filter((issue) => issue['type'] === type),
    alertsFor: (type: string) =>
      alerts.send.mock.calls.filter(([alert]) =>
        (alert.lines as string[]).includes(`유형 ${type}`),
      ),
    /** 재배송비를 받았다는 운영 알림의 수. */
    feePaidAlerts: () =>
      alerts.send.mock.calls.filter(([alert]) => alert.title === '재배송비 결제').length,
    webhook: (type = 'Transaction.Paid', paymentId = 'order-1') =>
      world.server.payments.handleWebhook({ type, data: { paymentId } } as never),
    cleanup: () => world.server.payments.cleanupPendingOrders(),
    tenMinuteJob: () => world.server.payments.reconcileCancelledOrderPayments(),
    customerCheck: () => world.server.payments.checkOrderPayment('order-1', 'user-1'),
    chargeWebhook: (type = 'Transaction.Paid') => world.webhook(type, CHARGE_PAYMENT_ID),
    chargeJob: () => world.server.charges.reconcilePendingCharges(),
    chargeCustomerCheck: () => world.server.payments.checkOrderChargePayment('order-1', 'user-1'),
    chargeClosureCheck: () => world.server.charges.checkPendingChargeBeforeClosure('charge-1'),
  };
  return world;
}

type World = ReturnType<typeof makeWorld>;

function seedOrder(world: World, overrides: Data = {}) {
  world.occ.seed(ORDER, {
    id: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    status: 'PENDING',
    saleType: 'normal',
    schemaVersion: 2,
    roundId: 'round-1',
    reservationId: 'reservation-1',
    deliveryAddress: { address: '경기도 이천시 중리천로 1' },
    orderItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
    totalAmount: AMOUNT,
    createdAt: new Date(START - 20 * MINUTE),
    updatedAt: new Date(START - 20 * MINUTE),
    ...overrides,
  });
}

function seedPaidPayment(world: World, overrides: Data = {}) {
  world.occ.seed(PAYMENT, {
    id: 'order-1',
    orderId: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    status: 'PAID',
    amount: AMOUNT,
    portonePaymentId: 'order-1',
    refundedAt: null,
    refundClaim: null,
    ...overrides,
  });
}

const HELD_DELIVERY = {
  status: 'DELIVERY_HELD',
  deliveryHold: {
    heldAt: HOLD_AT,
    reasonCode: 'ACCESS_UNAVAILABLE',
    customerResponsible: true,
    redeliveryFee: FEE,
    resolvedAt: null,
  },
  redeliveryChargeId: 'charge-1',
  redeliveryChargeHoldAt: HOLD_AT,
};

function seedCharge(world: World, order: Data = {}, charge: Data = {}) {
  seedOrder(world, { ...HELD_DELIVERY, ...order });
  world.occ.seed(CHARGE, {
    id: 'charge-1',
    orderId: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    type: 'REDELIVERY_FEE',
    status: 'PENDING',
    amount: FEE,
    customerResponsible: true,
    holdAt: HOLD_AT,
    portonePaymentId: CHARGE_PAYMENT_ID,
    paidAt: null,
    failedAt: null,
    refundedAt: null,
    createdAt: new Date(START - 20 * MINUTE),
    updatedAt: new Date(START - 20 * MINUTE),
    ...charge,
  });
}

function resumeRedelivery(world: World) {
  return world.occ.firestore.runTransaction((tx: unknown) =>
    assertPaidRedeliveryResume({
      tx,
      firestore: world.occ.firestore,
      order: world.order(),
      orderId: 'order-1',
    }),
  );
}

async function until(condition: () => boolean) {
  for (let i = 0; i < 200 && !condition(); i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect(condition()).toBe(true);
}

/** `run`의 PortOne 조회가 지금 응답을 읽은 채 멈춰 있다가, 돌려준 함수를 부르면 이어진다. */
async function startWithLateLookup(world: World, run: (world: World) => Promise<unknown>) {
  const lookup = world.portone.getPayment.getMockImplementation()!;
  let release = () => undefined as void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const before = world.portone.getPayment.mock.calls.length;
  world.portone.getPayment.mockImplementationOnce(async (id: string) => {
    const response = await lookup(id);
    await released;
    return response;
  });
  const running = run(world);
  await until(() => world.portone.getPayment.mock.calls.length > before);
  return async () => {
    release();
    return running;
  };
}

function requestRedeliveryPayment(world: World) {
  return new OrderChargesService(
    world.occ.firestore as never,
    world.issueWriter,
  ).createRedeliveryFeeCharge({
    storeId: 'store-1',
    orderId: 'order-1',
    requesterId: 'user-1',
    idempotencyKey: 'redelivery:order-1:first',
  });
}

type Path = [name: string, order: Data, run: (world: World) => Promise<unknown>];

const PENDING_PATHS: Path[] = [
  ['웹훅', {}, (w) => w.webhook()],
  ['15분 정리', {}, (w) => w.cleanup()],
  ['손님 결제 확인', {}, (w) => w.customerCheck()],
];
const TIMEOUT = { status: 'CANCELLED', cancelReason: 'timeout' };
const PAYMENT_FAILED = { status: 'CANCELLED', cancelReason: 'payment_failed' };
const CUSTOMER_CANCELLED = {
  status: 'CANCELLED',
  cancelReason: '고객 요청',
  cancellation: { status: 'COMPLETED', reason: '고객 요청' },
};
const LATE_PATHS: Path[] = [
  ['시간 초과 취소 뒤 웹훅', TIMEOUT, (w) => w.webhook()],
  ['시간 초과 취소 뒤 10분 확인', TIMEOUT, (w) => w.tenMinuteJob()],
];
const CANCELLED_PATHS: Path[] = [
  ['결제 실패 취소 뒤 10분 확인', PAYMENT_FAILED, (w) => w.tenMinuteJob()],
  ['손님 취소가 끝난 뒤 웹훅', CUSTOMER_CANCELLED, (w) => w.webhook()],
];
const CANCELLING_PATH: Path = [
  '취소가 진행 중일 때 웹훅',
  { cancellation: { status: 'LOCAL_PENDING', reason: '고객 요청' } },
  (w) => w.webhook(),
];
const ORDER_PATHS = [...PENDING_PATHS, ...LATE_PATHS, ...CANCELLED_PATHS, CANCELLING_PATH];

const CHARGE_PATHS: Array<[string, (world: World) => Promise<unknown>]> = [
  ['웹훅', (w) => w.chargeWebhook()],
  ['주기 확인', (w) => w.chargeJob()],
  ['손님 확인', (w) => w.chargeCustomerCheck()],
  ['고객 사유 종결 전 확인', (w) => w.chargeClosureCheck()],
];

describe('결제 확정 경로별 PortOne 상점·통화·채널 확인', () => {
  beforeEach(() => {
    nowMs = START;
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('본 결제: 받을 수 없는 결제는 환불한다', () => {
    describe.each(ORDER_PATHS)('운영 %s', (_path, order, run) => {
      it.each(REFUNDED)('%s 결제는 한 번 환불하고 운영 기록을 남긴다', async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        seedOrder(world, order);

        await run(world);

        expect(world.portone.refund.mock.calls).toEqual([
          [
            'order-1',
            override['amount']?.total ?? AMOUNT,
            REFUND_REASON,
            expect.stringMatching(/^ghr-finalization-refund-[0-9a-f-]{36}$/),
          ],
        ]);
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          cancelReason: order['cancelReason'] ?? 'payment_context_mismatch',
          finalizationRefund: { reason: 'payment_context_mismatch', status: 'REFUNDED' },
        });
        // 늦은 결제 환불로 기록하거나 안내하지 않는다.
        expect(world.order()['latePaymentRefundedAt']).toBeUndefined();
        expect(world.payment()).toBeUndefined();
        expect(world.notifications.sendToUser).not.toHaveBeenCalled();
        expect(world.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
        expect(world.capacity.reacquireAndConsumeLatePaymentInTransaction).not.toHaveBeenCalled();
        expect(world.issues('PAYMENT_CONTEXT_REFUNDED')).toEqual([
          expect.objectContaining({ status: 'OPEN', severity: 'critical', orderId: 'order-1' }),
        ]);
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(0);
        expect(world.audit.log.mock.calls.map(([action]) => action)).toEqual([
          'payment.context_mismatch',
        ]);

        // 재전송이 다시 와도 환불·기록·감사가 늘지 않는다.
        world.provider.status = 'PAID';
        nowMs += HOUR;
        await world.webhook();
        await world.tenMinuteJob();
        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.issues('PAYMENT_CONTEXT_REFUNDED')).toHaveLength(1);
        expect(world.alertsFor('PAYMENT_CONTEXT_REFUNDED')).toHaveLength(1);
        expect(world.audit.log).toHaveBeenCalledTimes(1);
      });
    });

    it('알림은 할 일을 담고, 결제가 되풀이돼도 묶이도록 같은 키로 보낸다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      await world.webhook();

      const [[alert]] = world.alertsFor('PAYMENT_CONTEXT_REFUNDED');
      expect(alert).toMatchObject({ level: 'critical', dedupeKey: 'payment-context-refunded' });
      const text = [alert.title, ...alert.lines].join('\n');
      expect(text).toContain('시험용(TEST) 채널로 결제돼 주문을 받지 않고 전액 환불합니다.');
      expect(text).toContain('손님 앱의 결제 채널 키를 확인');
      expect(text).toContain('새 주문을 멈춘');
      expect(text).toContain('런북 §6.1');
      expect(text).not.toMatch(/order-1|user-1|store-1|tx-1/);
    });

    it('기록을 남기는 트랜잭션이 다시 돌아도 커밋된 뒤 한 번만 알린다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      const stage = world.issueWriter.stageIssue.bind(world.issueWriter);
      const staging = jest
        .spyOn(world.issueWriter, 'stageIssue')
        .mockImplementation(async (...args) => {
          const staged = await stage(...args);
          if (staging.mock.calls.length === 1) {
            // 읽은 주문이 커밋 전에 바뀌어 첫 시도는 버려진다.
            world.occ.updateOutsideTransaction(ORDER, { touched: true });
          }
          expect(world.alerts.send).not.toHaveBeenCalled();
          return staged;
        });

      await world.webhook();

      expect(staging).toHaveBeenCalledTimes(2);
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.alertsFor('PAYMENT_CONTEXT_REFUNDED')).toHaveLength(1);
    });

    it('기록이 커밋되지 않으면 알리지 않는다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      const stage = world.issueWriter.stageIssue.bind(world.issueWriter);
      jest.spyOn(world.issueWriter, 'stageIssue').mockImplementation(async (...args) => {
        await stage(...args);
        throw new Error('commit failed');
      });

      await expect(world.webhook()).rejects.toThrow('commit failed');

      expect(world.issues('PAYMENT_CONTEXT_REFUNDED')).toHaveLength(0);
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.alerts.send).not.toHaveBeenCalled();
    });

    it('환불 요청 전에 멈추면 10분 작업이 같은 키로 한 번만 환불하고 주문을 닫는다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      // 소유 표시를 커밋한 뒤 요청이 나가기 전에 프로세스가 죽었다.
      world.portone.refund.mockImplementationOnce(() => new Promise<void>(() => undefined));
      void world.webhook();
      for (let i = 0; i < 50 && world.portone.refund.mock.calls.length === 0; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(world.order()['finalizationRefund']).toMatchObject({ status: 'CLAIMED' });
      expect(world.issues('PAYMENT_CONTEXT_REFUNDED')).toHaveLength(1);

      await world.cleanup();
      expect(world.order()['status']).toBe('PENDING');

      nowMs += 6 * MINUTE;
      await world.tenMinuteJob();

      const keys = world.portone.refund.mock.calls.map((call) => call[3]);
      expect(keys).toHaveLength(2);
      expect(new Set(keys).size).toBe(1);
      expect(world.order()).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
        finalizationRefund: { status: 'REFUNDED' },
      });
    });

    it('환불됐는데 응답을 잃으면 PortOne을 다시 읽어 요청 없이 닫는다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      world.portone.refund.mockImplementationOnce(async () => {
        world.provider.status = 'CANCELLED';
        throw new Error('PortOne timeout');
      });
      await expect(world.webhook()).rejects.toThrow('PortOne timeout');
      expect(world.order()).toMatchObject({
        status: 'PENDING',
        finalizationRefund: { reason: 'payment_context_mismatch', status: 'UNKNOWN' },
      });

      nowMs += 6 * MINUTE;
      await world.tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.order()).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
      });
    });

    it('환불 뒤 주문을 닫기 전에 멈춰도 정리 작업이 저장된 환불 사유로 닫는다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world, {
        finalizationRefund: {
          token: 'done',
          owner: 'payment-finalization',
          reason: 'payment_context_mismatch',
          status: 'REFUNDED',
        },
      });
      world.provider.status = 'CANCELLED';

      await world.cleanup();

      expect(world.order()).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
      });
      expect(world.portone.refund).not.toHaveBeenCalled();
    });
  });

  describe('본 결제: 우리 결제인지 모르면 멈춘다', () => {
    describe.each(ORDER_PATHS)('운영 %s', (_path, order, run) => {
      it.each(HELD)('%s 결제는 확정도 환불도 하지 않는다', async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        seedOrder(world, order);
        const before = world.order();

        await run(world);

        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.order()).toMatchObject({
          status: before['status'],
          paymentContextHold: { status: 'HELD' },
        });
        expect(world.order()['cancelReason']).toBe(before['cancelReason']);
        expect(world.order()['finalizationRefund']).toBeUndefined();
        expect(world.payment()).toBeUndefined();
        for (const change of Object.values(world.capacity)) expect(change).not.toHaveBeenCalled();
        expect(world.notifications.sendToUser).not.toHaveBeenCalled();
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toEqual([
          expect.objectContaining({ status: 'OPEN', severity: 'critical', orderId: 'order-1' }),
        ]);
        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      });
    });

    it('멈춘 PENDING 주문은 하루 동안 다시 확인해도 기록·알림·감사가 하나이고 자리를 지킨다', async () => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedOrder(world);

      await expect(world.webhook()).resolves.toEqual({
        ok: false,
        reason: 'payment_context_on_hold',
      });
      const held = world.order();
      for (let i = 0; i < 24; i += 1) {
        nowMs += HOUR;
        await world.cleanup();
        await world.tenMinuteJob();
      }

      expect(world.order()).toEqual(held);
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.audit.log).toHaveBeenCalledTimes(1);
      expect(world.capacity.releaseReservationInTransaction).not.toHaveBeenCalled();
    });

    it('겹친 확인도 기록·알림·감사를 한 번만 남긴다', async () => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedOrder(world);

      await Promise.all([world.webhook(), world.webhook(), world.cleanup(), world.customerCheck()]);

      expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.audit.log).toHaveBeenCalledTimes(1);
    });

    it('표시만 남기고 운영 기록 전에 멈추면 다음 확인이 기록하고 알린다', async () => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedOrder(world);
      jest
        .spyOn(world.issueWriter, 'createOrMergeIssue')
        .mockRejectedValueOnce(new Error('Firestore 일시 오류'));

      await expect(world.webhook()).rejects.toThrow('Firestore 일시 오류');
      expect(world.order()).toMatchObject({ status: 'PENDING', paymentContextHold: { status: 'HELD' } });
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(0);

      await world.cleanup();
      await world.cleanup();
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
    });

    it('운영 기록을 남기기 직전에 다른 서버가 확정하면 끝난 멈춤의 기록을 열지 않는다', async () => {
      const world = makeWorld(WRONG_STORE_SETTING);
      seedOrder(world);
      const create = world.issueWriter.createOrMergeIssue.bind(world.issueWriter);
      jest
        .spyOn(world.issueWriter, 'createOrMergeIssue')
        .mockImplementationOnce(async (...args: Parameters<typeof create>) => {
          world.fixSettings();
          await world.webhook();
          return create(...args);
        });

      await world.webhook();

      expect(world.order()).toMatchObject({
        status: 'ACCEPTED',
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(0);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(0);
    });

    it('사람이 먼저 닫은 기록은 다시 열거나 알리지 않고, 주문은 계속 멈춰 있다', async () => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedOrder(world);
      await world.webhook();
      const [issue] = world.issues('PAYMENT_CONTEXT_HELD');
      world.occ.updateOutsideTransaction(`operationIssues/${issue['id']}`, { status: 'RESOLVED' });

      nowMs += HOUR;
      await world.webhook();
      await world.cleanup();

      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.order()['status']).toBe('PENDING');
    });

    describe('멈춘 PENDING 주문이 자리를 잃지 않는다', () => {
      it.each([
        'Transaction.Failed',
        'Transaction.PartialCancelled',
        'Transaction.CancelPending',
        'Transaction.PayPending',
      ])('늦게 온 %s 웹훅은 주문을 취소하지 않는다', async (type) => {
        const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
        seedOrder(world);
        await world.webhook();

        await world.webhook(type);

        expect(world.order()['status']).toBe('PENDING');
        expect(world.capacity.releaseReservationInTransaction).not.toHaveBeenCalled();
      });

      it.each([
        ['404', { error: new PortoneError(404, 'PAYMENT_NOT_FOUND', '없음') }],
        ['READY', { status: 'READY' }],
        ['PARTIAL_CANCELLED', { status: 'PARTIAL_CANCELLED' }],
      ])('정리 작업의 조회가 %s여도 시간 초과로 취소하지 않는다', async (_name, state) => {
        const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
        seedOrder(world);
        await world.webhook();
        Object.assign(world.provider, state);

        await world.cleanup();

        expect(world.order()['status']).toBe('PENDING');
        expect(world.capacity.releaseReservationInTransaction).not.toHaveBeenCalled();
      });
    });

    describe('PortOne 콘솔에서 환불하면 멈춤을 끝낸다', () => {
      it.each<[string, Data, (world: World) => Promise<unknown>]>([
        ['PENDING 주문의 취소 웹훅', {}, (w) => w.webhook('Transaction.Cancelled')],
        ['PENDING 주문의 15분 정리', {}, (w) => w.cleanup()],
        ['취소 주문의 취소 웹훅', TIMEOUT, (w) => w.webhook('Transaction.Cancelled')],
        ['취소 주문의 10분 확인', TIMEOUT, (w) => w.tenMinuteJob()],
      ])('%s', async (_name, order, run) => {
        const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
        seedOrder(world, order);
        await world.webhook();

        world.provider.status = 'CANCELLED';
        nowMs += HOUR;
        await run(world);

        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
        expect(world.portone.refund).not.toHaveBeenCalled();
      });
    });

    describe('설정을 고치면', () => {
      it.each<[string, (world: World) => Promise<unknown>]>([
        ['다음 웹훅', (w) => w.webhook()],
        ['다음 정리 작업', (w) => w.cleanup()],
        ['다음 손님 확인', (w) => w.customerCheck()],
      ])('%s이 멈춘 주문을 원래 자리로 확정하고 기록을 닫는다', async (_name, run) => {
        const world = makeWorld(WRONG_STORE_SETTING);
        seedOrder(world);
        await world.webhook();
        nowMs += 3 * HOUR;
        await world.cleanup();
        expect(world.order()['status']).toBe('PENDING');

        world.fixSettings();
        await run(world);

        expect(world.order()).toMatchObject({
          status: 'ACCEPTED',
          reservationId: 'reservation-1',
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.payment()).toMatchObject({ status: 'PAID', amount: AMOUNT });
        expect(world.capacity.consumeReservationInTransaction).toHaveBeenCalledTimes(1);
        expect(world.capacity.releaseReservationInTransaction).not.toHaveBeenCalled();
        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toEqual([
          expect.objectContaining({ status: 'RESOLVED', resolvedAt: expect.anything() }),
        ]);
        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
        expect(world.notifications.sendToUser.mock.calls.map((call) => call[1])).toEqual([
          'ORDER_ACCEPTED',
        ]);
      });

      it('설정을 고친 뒤 보니 TEST 채널이면 환불하고 멈춤 기록을 닫는다', async () => {
        const world = makeWorld(WRONG_STORE_SETTING, TEST_CHANNEL);
        seedOrder(world);
        await world.webhook();

        world.fixSettings();
        await world.cleanup();

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          cancelReason: 'payment_context_mismatch',
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
        expect(world.issues('PAYMENT_CONTEXT_REFUNDED')[0]['status']).toBe('OPEN');
      });

      it('설정을 고친 뒤 보니 금액이 다르면 금액 불일치로 환불하고 멈춤 기록을 닫는다', async () => {
        const world = makeWorld(WRONG_STORE_SETTING, { amount: { total: 1234 } });
        seedOrder(world);
        await world.webhook();

        world.fixSettings();
        await world.cleanup();

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          cancelReason: 'amount_mismatch',
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      });

      it('시간 초과로 취소된 주문은 72시간이 지나도 자리를 다시 잡아 확정한다', async () => {
        const world = makeWorld(WRONG_STORE_SETTING);
        seedOrder(world, TIMEOUT);
        await world.webhook();
        nowMs += 100 * HOUR;
        await world.tenMinuteJob();
        expect(world.order()['status']).toBe('CANCELLED');

        world.fixSettings();
        nowMs += HOUR;
        await world.tenMinuteJob();

        expect(world.order()).toMatchObject({
          status: 'ACCEPTED',
          reservationId: 'late-reservation-1',
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      });

      it('시간 초과로 취소된 주문의 자리가 없으면 늦은 결제로 환불하고 멈춤 기록을 닫는다', async () => {
        const world = makeWorld(WRONG_STORE_SETTING);
        seedOrder(world, TIMEOUT);
        await world.webhook();
        world.capacity.reacquireAndConsumeLatePaymentInTransaction.mockRejectedValueOnce(
          new LatePaymentCapacityError('결제 만료 후 회차 한도 마감'),
        );

        world.fixSettings();
        nowMs += HOUR;
        await world.tenMinuteJob();

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          finalizationRefund: { reason: 'late_capacity_round', status: 'REFUNDED' },
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      });

      it('멈춘 동안 손님이 취소하면 돈은 그대로 두고, 설정을 고친 뒤 10분 작업이 환불한다', async () => {
        const world = makeWorld(WRONG_STORE_SETTING);
        seedOrder(world);
        world.occ.seed('saleRounds/round-1', {
          id: 'round-1',
          storeId: 'store-1',
          schedule: { orderCloseAt: new Date(START + HOUR).toISOString() },
        });
        await world.webhook();

        await world.server.lifecycle.cancelByConsumer({
          storeId: 'store-1',
          orderId: 'order-1',
          userId: 'user-1',
        });
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          cancelReason: '소비자 취소',
          paymentContextHold: { status: 'HELD' },
        });
        nowMs += HOUR;
        await world.tenMinuteJob();
        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('OPEN');

        world.fixSettings();
        nowMs += HOUR;
        await world.tenMinuteJob();

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          cancelReason: '소비자 취소',
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      });
    });
  });

  describe('본 결제: 먼저 시작된 처리를 따른다', () => {
    const KEY = 'ghr-finalization-refund-11111111-2222-3333-4444-555555555555';

    it.each([...REFUNDED, ...HELD.filter((state) => !NO_AMOUNT.includes(state))])(
      '이미 시작된 확정 환불은 %s 결제여도 원래 키로 끝낸다',
      async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        const amount = override['amount']?.total ?? AMOUNT;
        seedOrder(world, {
          finalizationRefund: {
            token: 'prior',
            owner: 'payment-finalization',
            reason: 'amount_mismatch',
            status: 'UNKNOWN',
            providerKey: KEY,
            expiresAt: START - 1,
          },
        });

        await world.webhook();

        expect(world.portone.refund.mock.calls).toEqual([
          ['order-1', amount, '금액 위변조 감지', KEY],
        ]);
        expect(world.order()).toMatchObject({ status: 'CANCELLED', cancelReason: 'amount_mismatch' });
        expect(world.order()['paymentContextHold']).toBeUndefined();
      },
    );

    it.each(NO_AMOUNT)(
      '이미 시작된 확정 환불도 %s이면 요청하지 않고 키를 남긴다',
      async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        seedOrder(world, {
          finalizationRefund: {
            token: 'prior',
            owner: 'payment-finalization',
            reason: 'amount_mismatch',
            status: 'UNKNOWN',
            providerKey: KEY,
            expiresAt: START - 1,
          },
        });

        await expect(world.webhook()).rejects.toThrow('환불을 중단합니다');

        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.order()['finalizationRefund']).toMatchObject({
          status: 'UNKNOWN',
          providerKey: KEY,
        });
      },
    );

    const refundClaim = {
      token: 'refund-token-1',
      owner: 'payment-refund',
      status: 'UNKNOWN',
      providerKey: 'ghr-payment-refund-existing-key',
      expiresAt: START - MINUTE,
    };

    describe.each<[string, (world: World) => Promise<unknown>]>([
      ['웹훅', (w) => w.webhook()],
      ['15분 정리', (w) => w.cleanup()],
    ])('PAID로 기록된 취소 주문은 %s에서', (_path, run) => {
      it.each([...REFUNDED.slice(0, 2), ...HELD.slice(0, 2)])(
        '%s 결제여도 기존 환불 표시와 같은 키로 마무리한다',
        async (_name, override) => {
          const world = makeWorld(PRODUCTION, override);
          seedOrder(world, { cancellation: { status: 'REFUND_FAILED', reason: '회차 취소' } });
          seedPaidPayment(world, { refundClaim });

          await run(world);

          expect(world.portone.refund.mock.calls).toEqual([
            ['order-1', AMOUNT, '회차 취소', refundClaim.providerKey],
          ]);
          expect(world.payment()?.['status']).toBe('CANCELLED');
          expect(world.order()).toMatchObject({
            status: 'CANCELLED',
            cancelReason: '회차 취소',
            cancellation: { status: 'COMPLETED' },
          });
          expect(world.order()['finalizationRefund']).toBeUndefined();
          expect(world.order()['paymentContextHold']).toBeUndefined();
          expect(world.audit.log).not.toHaveBeenCalled();
        },
      );
    });

    describe.each<[string, (world: World) => Promise<unknown>]>([
      ['웹훅 재전송', (w) => w.webhook()],
      ['15분 정리', (w) => w.cleanup()],
      ['손님 결제 확인', (w) => w.customerCheck()],
      ['10분 확인', (w) => w.tenMinuteJob()],
    ])('확인이 생기기 전에 확정된 주문은 운영 %s가', (_path, run) => {
      it.each([REFUNDED[0], HELD[0]])('%s 결제여도 건드리지 않는다', async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        seedOrder(world, { status: 'ACCEPTED' });
        seedPaidPayment(world);
        const before = world.order();

        await run(world);

        expect(world.order()).toEqual(before);
        expect(world.payment()?.['status']).toBe('PAID');
        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.audit.log).not.toHaveBeenCalled();
      });
    });
  });

  it.each([...PENDING_PATHS, ...LATE_PATHS])(
    '스테이징 %s에서는 TEST 채널과 값이 없는 결제를 그대로 확정한다',
    async (_path, order, run) => {
      for (const override of [
        TEST_CHANNEL,
        { storeId: undefined, currency: undefined, channel: undefined },
      ]) {
        const world = makeWorld(STAGING, override);
        seedOrder(world, order);

        await run(world);

        expect(world.order()['status']).toBe('ACCEPTED');
        expect(world.payment()?.['status']).toBe('PAID');
        expect(world.portone.refund).not.toHaveBeenCalled();
      }
    },
  );

  describe('재배송비: 받을 수 없는 결제는 환불한다', () => {
    describe.each(CHARGE_PATHS)('운영 %s', (_path, run) => {
      it.each(REFUNDED)('%s 결제는 한 번 환불하고 운영 기록을 남긴다', async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        seedCharge(world);

        await run(world);

        expect(world.portone.refund.mock.calls).toEqual([
          [
            CHARGE_PAYMENT_ID,
            override['amount']?.total ?? FEE,
            REFUND_REASON,
            expect.stringMatching(/^ghr-order-charge-refund-[0-9a-f-]{36}$/),
          ],
        ]);
        expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundReason: REFUND_REASON });
        expect(world.order()['status']).toBe('DELIVERY_HELD');
        expect(world.issues('PAYMENT_CONTEXT_REFUNDED')).toEqual([
          expect.objectContaining({ status: 'OPEN', orderId: 'order-1', chargeId: 'charge-1' }),
        ]);

        await world.chargeWebhook();
        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.alertsFor('PAYMENT_CONTEXT_REFUNDED')).toEqual([
          [expect.objectContaining({ level: 'critical', dedupeKey: 'payment-context-refunded' })],
        ]);
        expect(world.feePaidAlerts()).toBe(0);
      });
    });

    it('종결 전 확인은 환불한 재배송비를 결제된 것으로 답하지 않는다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world);

      await expect(world.chargeClosureCheck()).resolves.toBe('not_pending');
    });

    /** 환불할 결제로 기록하고 PortOne 요청 전에 프로세스가 죽은 상태를 만든다. */
    async function stopBeforeRefund(override: Data = TEST_CHANNEL) {
      const world = makeWorld(PRODUCTION, override);
      seedCharge(world);
      const service = world.server.charges as unknown as { refundCharge: () => Promise<string> };
      const original = service.refundCharge;
      service.refundCharge = () => Promise.resolve('handled');
      await world.chargeWebhook();
      service.refundCharge = original;
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { status: 'READY' } });
      return world;
    }

    it('환불 전에 멈춘 동안에도 재배송을 재개하거나 결제 완료로 보이지 않는다', async () => {
      const world = await stopBeforeRefund();

      await expect(resumeRedelivery(world)).rejects.toThrow();
      expect(
        resolveRedeliveryPaymentActionability({
          order: world.order(),
          chargeExists: true,
          charge: world.charge(),
        }),
      ).toMatchObject({ paid: false, canPay: false });
    });

    it.each([
      ['금액이 같은 결제', TEST_CHANNEL, FEE],
      ['금액이 다른 결제', { ...TEST_CHANNEL, amount: { total: 1234 } }, 1234],
    ])('환불 전에 멈추면 10분 작업이 이어받아 환불한다: %s', async (_name, override, amount) => {
      const world = await stopBeforeRefund(override);
      const key = world.charge()['refundClaim']['providerKey'];

      nowMs += 6 * MINUTE;
      await world.tenMinuteJob();

      expect(world.portone.refund.mock.calls).toEqual([
        [CHARGE_PAYMENT_ID, amount, REFUND_REASON, key],
      ]);
      expect(world.charge()['status']).toBe('REFUNDED');
      expect(world.issues('AUTO_REFUND_FAILED')).toHaveLength(0);
    });

    it('환불됐는데 응답을 잃으면 10분 작업이 요청 없이 기록만 맞춘다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world);
      world.portone.refund.mockImplementationOnce(async () => {
        world.provider.status = 'CANCELLED';
        throw new Error('PortOne timeout');
      });
      await expect(world.chargeWebhook()).rejects.toThrow('PortOne timeout');
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { status: 'UNKNOWN' } });

      nowMs += 6 * MINUTE;
      await world.tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.charge()['status']).toBe('REFUNDED');
    });

    it('계속 실패하면 상한에서 사람에게 넘기고 운영 조치로 같은 키를 이어 쓴다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world);
      world.portone.refund.mockRejectedValue(new Error('PortOne 오류'));
      await expect(world.chargeWebhook()).rejects.toThrow('PortOne 오류');
      for (let i = 0; i <= AUTO_REFUND_RETRY_LIMIT; i += 1) {
        nowMs += 10 * MINUTE;
        await world.tenMinuteJob();
      }
      expect(world.charge()['refundClaim']['autoRetryExhaustedAt']).toBeDefined();
      const [issue] = world.issues('AUTO_REFUND_FAILED');

      world.portone.refund.mockImplementation(async () => {
        world.provider.status = 'CANCELLED';
      });
      await new OperationsService(
        world.occ.firestore as never,
        world.server.payments,
        world.notifications as never,
        world.issueWriter,
      ).executeAction({ issueId: issue['id'], actorId: 'admin-1', actionType: 'RETRY_REFUND' });

      expect(world.charge()['status']).toBe('REFUNDED');
      expect(new Set(world.portone.refund.mock.calls.map((call) => call[3])).size).toBe(1);
    });

    it('취소된 주문의 재배송비도 같은 사유로 한 번 환불한다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world, CUSTOMER_CANCELLED);

      await world.chargeWebhook();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.charge()['status']).toBe('REFUNDED');
    });

    // 현재 동작의 기록이다. 막힌 채로 두고 #829 보고에 적는다.
    it('환불된 뒤에는 같은 보류의 재배송비를 다시 결제할 수 없다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world);
      await world.chargeWebhook();

      await expect(
        new OrderChargesService(
          world.occ.firestore as never,
          world.issueWriter,
        ).createRedeliveryFeeCharge({
          storeId: 'store-1',
          orderId: 'order-1',
          requesterId: 'user-1',
          idempotencyKey: 'redelivery:order-1:first',
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
  });

  describe('재배송비: 우리 결제인지 모르면 멈춘다', () => {
    describe.each(CHARGE_PATHS)('운영 %s', (_path, run) => {
      it.each(HELD)('%s 결제는 확정도 환불도 하지 않는다', async (_name, override) => {
        const world = makeWorld(PRODUCTION, override);
        seedCharge(world);

        await run(world);

        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.charge()).toMatchObject({
          status: 'PENDING',
          paidAt: null,
          paymentContextHold: { status: 'HELD' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toEqual([
          expect.objectContaining({ status: 'OPEN', orderId: 'order-1', chargeId: 'charge-1' }),
        ]);
        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
        await expect(resumeRedelivery(world)).rejects.toThrow();
      });
    });

    it('웹훅에는 200 본문으로 답하고 다시 확인해도 기록·알림이 하나다', async () => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedCharge(world);

      await expect(world.chargeWebhook()).resolves.toEqual({
        ok: false,
        reason: 'payment_context_on_hold',
      });
      for (let i = 0; i < 30; i += 1) {
        nowMs += HOUR;
        await world.chargeJob();
      }

      expect(world.portone.getPayment.mock.calls.length).toBeGreaterThan(20);
      expect(world.charge()['status']).toBe('PENDING');
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
    });

    it.each([
      ['PENDING', {}, []],
      ['실패 웹훅이 먼저 와 FAILED', { status: 'FAILED' }, []],
      ['실패 웹훅이 나중에 온', {}, ['Transaction.Failed']],
    ])('%s 청구도 설정을 고치면 주기 확인이 확정하고 기록을 닫는다', async (_name, charge, late) => {
      const world = makeWorld(WRONG_STORE_SETTING);
      seedCharge(world, {}, charge);
      await world.chargeWebhook();
      for (const type of late) await world.chargeWebhook(type);
      expect(world.feePaidAlerts()).toBe(0);

      world.fixSettings();
      nowMs += 2 * HOUR;
      await world.chargeJob();
      expect(world.feePaidAlerts()).toBe(1);

      expect(world.charge()).toMatchObject({
        status: 'PAID',
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      await expect(resumeRedelivery(world)).resolves.toMatchObject({ status: 'PAID' });
    });

    it('멈춘 동안 주문이 취소되면 설정을 고친 뒤 환불한다', async () => {
      const world = makeWorld(WRONG_STORE_SETTING);
      seedCharge(world);
      await world.chargeWebhook();
      world.occ.updateOutsideTransaction(ORDER, CUSTOMER_CANCELLED);

      nowMs += 48 * HOUR;
      await world.chargeJob();
      expect(world.charge()['status']).toBe('PENDING');

      world.fixSettings();
      nowMs += 2 * HOUR;
      await world.chargeJob();
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.charge()).toMatchObject({
        status: 'REFUNDED',
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
    });

    it.each([
      ['PAID', {}],
      ['404', { error: new PortoneError(404, 'PAYMENT_NOT_FOUND', '없음') }],
      ['READY', { status: 'READY' }],
    ])('멈춘 FAILED 청구는 조회가 %s여도 환불 없는 종결을 막는다', async (_name, state) => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedCharge(world, {}, { status: 'FAILED' });
      await world.chargeWebhook();
      Object.assign(world.provider, state);

      await expect(world.chargeClosureCheck()).resolves.toBe('inconclusive');
    });

    it.each<[string, (world: World) => Promise<unknown>]>([
      ['취소 웹훅', (w) => w.chargeWebhook('Transaction.Cancelled')],
      ['주기 확인', (w) => w.chargeJob()],
    ])('PortOne 콘솔에서 환불하면 %s이 멈춤을 끝낸다', async (_name, run) => {
      const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
      seedCharge(world);
      await world.chargeWebhook();

      world.provider.status = 'CANCELLED';
      nowMs += HOUR;
      await run(world);

      expect(world.charge()).toMatchObject({
        status: 'FAILED',
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
    });
  });

  describe('재배송비: 바뀌지 않는 동작', () => {
    it.each(CHARGE_PATHS)(
      '스테이징 %s에서는 TEST 채널 결제를 그대로 확정한다',
      async (_path, run) => {
        const world = makeWorld(STAGING, TEST_CHANNEL);
        seedCharge(world);

        await run(world);

        expect(world.charge()['status']).toBe('PAID');
      },
    );

    it.each<[string, Record<string, string>, Data]>([
      ['운영 금액 불일치', PRODUCTION, { amount: { total: 1234 } }],
      ['스테이징 다른 상점', STAGING, { storeId: 'store-other' }],
    ])('%s는 400이고 청구를 바꾸지 않는다', async (_name, config, override) => {
      const world = makeWorld(config, override);
      seedCharge(world);

      await expect(world.chargeWebhook()).rejects.toMatchObject({ status: 400 });
      expect(world.charge()['status']).toBe('PENDING');
      expect(world.portone.refund).not.toHaveBeenCalled();
    });
  });

  // 결제사가 전액 취소한 사실은 지워지지 않는다. 그 전에 읽은 PAID 응답이 늦게 와도 확정·환불하지 않는다.
  describe('결제사에서 취소된 결제는 늦은 PAID 응답으로 되살아나지 않는다', () => {
    const CLOSERS: Path[] = [
      ['취소 웹훅', {}, (w) => w.webhook('Transaction.Cancelled')],
      ['15분 정리', {}, (w) => w.cleanup()],
      ['시간 초과로 취소된 뒤 10분 확인', TIMEOUT, (w) => w.tenMinuteJob()],
      ['시간 초과로 취소된 뒤 취소 웹훅', TIMEOUT, (w) => w.webhook('Transaction.Cancelled')],
      ['손님 결제 확인', {}, (w) => w.customerCheck()],
      ['결제 완료 웹훅의 재조회', {}, (w) => w.webhook()],
      ['시간 초과로 취소된 뒤 결제 완료 웹훅의 재조회', TIMEOUT, (w) => w.webhook()],
      [
        '시간 초과로 취소된 뒤 분쟁 웹훅의 재조회',
        TIMEOUT,
        (w) => w.webhook('Transaction.DisputeCreated'),
      ],
    ];

    it.each(
      CLOSERS.flatMap((path) => [
        [...path, true] as const,
        [...path, false] as const,
      ]),
    )('본 결제: %s(멈춘 주문 %4$s)', async (_name, order, run, held) => {
      const world = makeWorld(held ? WRONG_STORE_SETTING : PRODUCTION);
      seedOrder(world, order);
      if (held) {
        await world.webhook();
        world.fixSettings();
      }
      const finishLate = await startWithLateLookup(world, (w) => w.webhook());

      world.provider.status = 'CANCELLED';
      nowMs += HOUR;
      await run(world);
      const closed = world.order();
      expect(closed['status']).toBe('CANCELLED');
      if (held) {
        expect(closed['paymentContextHold']['status']).toBe('RELEASED');
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      }

      await finishLate();

      expect(world.order()).toEqual(closed);
      expect(world.payment()).toBeUndefined();
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
      expect(world.capacity.reacquireAndConsumeLatePaymentInTransaction).not.toHaveBeenCalled();
      expect(world.notifications.sendToUser).not.toHaveBeenCalled();

      // 끝난 결제라 10분 작업이 PortOne을 더 부르지 않는다.
      const lookups = world.portone.getPayment.mock.calls.length;
      nowMs += HOUR;
      await world.tenMinuteJob();
      expect(world.portone.getPayment).toHaveBeenCalledTimes(lookups);
    });

    it.each<[string, Data, Data]>([
      ['TEST 채널', {}, TEST_CHANNEL],
      ['금액 불일치', {}, { amount: { total: 1234 } }],
      ['다른 상점', {}, { storeId: 'store-other' }],
      ['손님이 취소한 주문', CUSTOMER_CANCELLED, {}],
      ['결제 실패로 취소된 주문', PAYMENT_FAILED, {}],
    ])('본 결제: 늦은 응답이 %s여도 새로 환불하거나 멈추지 않는다', async (_name, order, override) => {
      const world = makeWorld(PRODUCTION, override);
      seedOrder(world, order);
      const finishLate = await startWithLateLookup(world, (w) => w.webhook());
      world.provider.status = 'CANCELLED';
      await world.webhook('Transaction.Cancelled');
      const closed = world.order();

      await finishLate();

      expect(world.order()).toEqual(closed);
      expect(world.payment()).toBeUndefined();
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(0);
    });

    it('부분 취소는 전액 취소로 기록하지 않는다', async () => {
      const world = makeWorld(PRODUCTION);
      seedOrder(world);
      seedCharge(world);
      world.provider.status = 'PARTIAL_CANCELLED';

      await world.webhook('Transaction.PartialCancelled');
      await world.chargeWebhook('Transaction.PartialCancelled');
      nowMs += HOUR;
      await world.tenMinuteJob();
      await world.chargeJob();

      expect(world.order()['providerCancelledAt']).toBeUndefined();
      expect(world.charge()['providerCancelledAt']).toBeUndefined();
    });

    it('취소 웹훅을 처리하는 사이 확정된 주문은 결제사 취소로 운영에 알린다', async () => {
      const world = makeWorld(PRODUCTION);
      seedOrder(world);
      world.occ.setBeforeAttempt(() => {
        world.occ.updateOutsideTransaction(ORDER, { status: 'ACCEPTED' });
        seedPaidPayment(world);
      });

      await world.webhook('Transaction.Cancelled');

      expect(world.order()['status']).toBe('ACCEPTED');
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
    });

    describe.each([
      ['멈춘 청구', true],
      ['멈춤이 없던 청구', false],
    ])('재배송비: %s', (_state, held) => {
      it.each<[string, (world: World) => Promise<unknown>]>([
        ['취소 웹훅', (w) => w.chargeWebhook('Transaction.Cancelled')],
        ['주기 확인', (w) => w.chargeJob()],
        ['손님 확인', (w) => w.chargeCustomerCheck()],
        ['종결 전 확인', (w) => w.chargeClosureCheck()],
        ['결제 완료 웹훅의 재조회', (w) => w.chargeWebhook()],
      ])('%s', async (_name, run) => {
        const world = makeWorld(held ? WRONG_STORE_SETTING : PRODUCTION);
        seedCharge(world);
        if (held) {
          await world.chargeWebhook();
          world.fixSettings();
        }
        const finishLate = await startWithLateLookup(world, (w) => w.chargeWebhook());

        world.provider.status = 'CANCELLED';
        nowMs += HOUR;
        await run(world);
        const closed = world.charge();
        expect(closed['status']).toBe('FAILED');
        if (held) {
          expect(closed['paymentContextHold']['status']).toBe('RELEASED');
          expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
        }

        await finishLate();

        expect(world.charge()).toEqual(closed);
        expect(world.portone.refund).not.toHaveBeenCalled();
        await expect(resumeRedelivery(world)).rejects.toThrow();
      });
    });

    it('재배송비: 종결 전 확인이 읽은 늦은 PAID도 결제된 것으로 답하지 않는다', async () => {
      const world = makeWorld(PRODUCTION);
      seedCharge(world);
      const finishLate = await startWithLateLookup(world, (w) => w.chargeClosureCheck());
      world.provider.status = 'CANCELLED';
      await world.chargeWebhook('Transaction.Cancelled');

      await expect(finishLate()).resolves.toBe('not_paid');
    });
  });

  describe('결제사 취소를 확인했으면 되돌림을 운영에 남긴다', () => {
    /** `run`이 PortOne에서 CANCELLED를 읽은 뒤 기록하기 전에 주문이 확정된다. */
    async function acceptWhileReading(world: World, run: (world: World) => Promise<unknown>) {
      const lookup = world.portone.getPayment.getMockImplementation()!;
      world.portone.getPayment.mockImplementationOnce(async (id: string) => {
        const response = await lookup(id);
        world.occ.updateOutsideTransaction(ORDER, { status: 'ACCEPTED' });
        seedPaidPayment(world);
        return response;
      });
      await run(world);
    }

    /** `run`이 PortOne에서 CANCELLED를 읽은 뒤 기록하기 전에 재배송비가 결제로 확정된다. */
    async function payChargeWhileReading(
      world: World,
      run: (world: World) => Promise<unknown>,
      charge: Data = {},
    ) {
      const lookup = world.portone.getPayment.getMockImplementation()!;
      world.portone.getPayment.mockImplementationOnce(async (id: string) => {
        const response = await lookup(id);
        world.occ.updateOutsideTransaction(CHARGE, {
          status: 'PAID',
          paidAt: new Date(START),
          ...charge,
        });
        return response;
      });
      return run(world);
    }

    it.each<Path>([
      ['15분 정리', {}, (w) => w.cleanup()],
      ['10분 확인', TIMEOUT, (w) => w.tenMinuteJob()],
      ['손님 결제 확인', {}, (w) => w.customerCheck()],
      ['결제 완료 웹훅의 재조회', {}, (w) => w.webhook()],
    ])('%s 도중 확정된 주문은 한 번 기록하고 취소 웹훅과 합친다', async (_name, order, run) => {
      const world = makeWorld(PRODUCTION, {
        cancellations: [{ id: 'cancel-1', cancelledAt: '2026-12-23T03:00:00Z' }],
      });
      seedOrder(world, order);
      world.provider.status = 'CANCELLED';

      await acceptWhileReading(world, run);

      expect(world.order()).toMatchObject({
        status: 'ACCEPTED',
        providerCancelledAt: expect.anything(),
      });
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toEqual([
        expect.objectContaining({ status: 'OPEN', severity: 'critical', orderId: 'order-1' }),
      ]);

      await world.server.payments.handleWebhook({
        type: 'Transaction.Cancelled',
        data: { paymentId: 'order-1', cancellationId: 'cancel-1' },
      } as never);
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
      expect(world.alertsFor('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
    });

    it('취소 웹훅 없이 분쟁 웹훅의 조회로 취소를 알아도 취소 사실과 기록을 함께 남긴다', async () => {
      const world = makeWorld(PRODUCTION, { cancellations: [{ id: 'cancel-1' }] });
      seedOrder(world, { status: 'ACCEPTED' });
      seedPaidPayment(world);
      world.provider.status = 'CANCELLED';

      await world.webhook('Transaction.DisputeCreated');
      expect(world.order()['providerCancelledAt']).toBeDefined();
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(2);

      await world.server.payments.handleWebhook({
        type: 'Transaction.Cancelled',
        data: { paymentId: 'order-1', cancellationId: 'cancel-1' },
      } as never);
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(2);
    });

    it('정상 결제된 재배송비가 취소되면 기록하고 그 결제로 재배송을 재개하지 않는다', async () => {
      const world = makeWorld(PRODUCTION);
      seedCharge(world);
      await world.chargeWebhook();
      await expect(resumeRedelivery(world)).resolves.toMatchObject({ status: 'PAID' });

      world.provider.status = 'CANCELLED';
      await world.chargeWebhook('Transaction.Cancelled');
      await world.chargeWebhook('Transaction.Cancelled');

      expect(world.charge()).toMatchObject({
        status: 'PAID',
        providerCancelledAt: expect.anything(),
      });
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toEqual([
        expect.objectContaining({
          status: 'OPEN',
          severity: 'critical',
          orderId: 'order-1',
          paymentId: null,
          chargeId: 'charge-1',
        }),
      ]);
      expect(world.alertsFor('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
      await expect(resumeRedelivery(world)).rejects.toThrow();
      expect(
        resolveRedeliveryPaymentActionability({
          order: world.order(),
          chargeExists: true,
          charge: world.charge(),
        }),
      ).toMatchObject({ paid: false, canPay: false, requiresRecovery: true });

      // 그 뒤 주문을 취소하면 이미 돌아간 돈을 다시 요청하지 않고 끝낸다.
      await expect(
        world.server.payments.refundOrderChargesByOrderId('order-1', '판매자 취소'),
      ).resolves.toEqual({ unsettledCount: 0 });
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()['status']).toBe('REFUNDED');
    });

    // 되돌림 기록 저장이 실패한 순간. 취소 사실만 남으면 정산이 보류되지 않는다.
    describe('되돌림 기록을 저장하지 못하면 취소 사실도 남기지 않고, 다시 온 웹훅이 둘 다 남긴다', () => {
      function failReversalWrite(world: World) {
        const write = world.issueWriter.stageIssue.bind(world.issueWriter) as (
          ...args: unknown[]
        ) => Promise<never>;
        const spy = jest.spyOn(world.issueWriter, 'stageIssue');
        spy.mockImplementation((async (...args: unknown[]) => {
          if ((args[0] as Data)['type'] === 'PROVIDER_REVERSAL_DETECTED') {
            throw new Error('운영 기록 저장 실패');
          }
          return write(...args);
        }));
        return () => spy.mockRestore();
      }

      it.each<[string, Data, (w: World) => Promise<unknown>, unknown]>([
        ['15분 정리', {}, (w) => w.cleanup(), undefined],
        [
          '10분 확인',
          TIMEOUT,
          (w) => w.server.payments.reconcileCancelledOrderPayment('order-1'),
          'finalize_failed',
        ],
        [
          '손님 결제 확인',
          {},
          (w) => w.customerCheck(),
          { status: 'ACCEPTED', result: 'not_paid' },
        ],
      ])('본 결제: %s', async (_name, order, run, expected) => {
        const world = makeWorld(PRODUCTION);
        seedOrder(world, order);
        world.provider.status = 'CANCELLED';
        const restore = failReversalWrite(world);

        let result: unknown;
        await acceptWhileReading(world, async (w) => {
          result = await run(w);
        });

        expect(result).toEqual(expected);
        expect(world.issues('PAYMENT_LOOKUP_FAILED')).toHaveLength(0);
        expect(world.order()['providerCancelledAt']).toBeUndefined();
        // 웹훅도 저장하지 못하면 오류로 답해 결제사가 다시 보낸다.
        await expect(world.webhook('Transaction.Cancelled')).rejects.toThrow();
        expect(world.order()['providerCancelledAt']).toBeUndefined();

        restore();
        await world.webhook('Transaction.Cancelled');
        expect(world.order()['providerCancelledAt']).toBeDefined();
        expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
        expect(world.alertsFor('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
      });

      it.each<[string, (w: World) => Promise<unknown>, unknown]>([
        [
          '매분 확인',
          (w) => w.server.charges.reconcilePendingCharge('charge-1'),
          'finalize_failed',
        ],
        ['손님 확인', (w) => w.chargeCustomerCheck(), { status: 'PAID', result: 'not_paid' }],
        ['종결 전 확인', (w) => w.chargeClosureCheck(), 'inconclusive'],
      ])('재배송비: %s', async (_name, run, expected) => {
        const world = makeWorld(PRODUCTION);
        seedCharge(world);
        world.provider.status = 'CANCELLED';
        const restore = failReversalWrite(world);

        await expect(payChargeWhileReading(world, run)).resolves.toEqual(expected);

        expect(world.issues('PAYMENT_LOOKUP_FAILED')).toHaveLength(0);
        expect(world.charge()['providerCancelledAt']).toBeUndefined();
        await expect(world.chargeWebhook('Transaction.Cancelled')).rejects.toThrow();
        expect(world.charge()['providerCancelledAt']).toBeUndefined();

        restore();
        await world.chargeWebhook('Transaction.Cancelled');
        expect(world.charge()['providerCancelledAt']).toBeDefined();
        expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
        expect(world.alertsFor('PROVIDER_REVERSAL_DETECTED')).toHaveLength(1);
      });
    });

    it.each<[string, Data, string, number]>([
      ['정상 결제로 확정됐으면 reversed', {}, 'reversed', 1],
      [
        '우리가 환불하는 결제면 already_processed',
        { refundClaim: { owner: 'order-charge-refund', status: 'READY' } },
        'already_processed',
        0,
      ],
      [
        '이미 환불했으면 already_processed',
        { status: 'REFUNDED', refundedAt: new Date(START) },
        'already_processed',
        0,
      ],
    ])('매분 확인이 읽는 사이 %s로 센다', async (_name, charge, expected, issues) => {
      const world = makeWorld(PRODUCTION);
      seedCharge(world);
      world.provider.status = 'CANCELLED';

      await expect(
        payChargeWhileReading(
          world,
          (w) => w.server.charges.reconcilePendingCharge('charge-1'),
          charge,
        ),
      ).resolves.toBe(expected);
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(issues);
    });

    // 확정된 주문의 취소 표시는 늦은 PAID를 막는 용도다. 사람이 하는 환불·취소의 결과를 바꾸면 안 된다.
    it.each<[string, string, (w: World) => Promise<unknown>]>([
      [
        '관리자 환불',
        'PREPARING',
        (w) => w.server.admin.forceRefund('order-1', { reason: '관리자 환불' }, 'admin-1'),
      ],
      [
        '배송 후 환불',
        'DELIVERED',
        (w) =>
          w.server.postDelivery.refund({
            storeId: 'store-1',
            orderId: 'order-1',
            reasonCode: 'QUALITY_DAMAGED',
            memo: '꽃이 상함',
            actorRole: 'admin',
            actorId: 'admin-1',
          } as never),
      ],
      [
        '회차 취소',
        'ACCEPTED',
        (w) =>
          w.server.lifecycle.cancelForRound({
            storeId: 'store-1',
            orderId: 'order-1',
            expectedStatus: 'ACCEPTED',
            reason: '회차 취소',
          } as never),
      ],
    ])('취소 표시가 있어도 %s의 결과가 같다', async (_name, status, refund) => {
      for (const providerStatus of ['PAID', 'CANCELLED']) {
        const outcomes: Array<{ attempts: string[]; order: Data; payment: Data; posts: number }> =
          [];
        for (const marker of [{}, { providerCancelledAt: new Date(START) }]) {
          const world = makeWorld(PRODUCTION);
          seedOrder(world, { status, ...marker });
          seedPaidPayment(world);
          world.provider.status = providerStatus;
          if (providerStatus === 'CANCELLED') {
            world.portone.refund.mockRejectedValue(
              new PortoneError(409, 'PAYMENT_ALREADY_CANCELLED', '이미 취소됨'),
            );
          }
          const attempts: string[] = [];
          // 이미 취소된 결제는 첫 요청이 거절되고, 다시 누르면 PortOne을 읽어 끝낸다.
          for (let attempt = 0; attempt < 2; attempt += 1) {
            attempts.push(
              await refund(world).then(
                () => 'ok',
                (error: Error) => error.message,
              ),
            );
          }
          await world.webhook('Transaction.Cancelled');
          const { providerCancelledAt: _marker, ...order } = world.order();
          const { refundClaim: _claim, ...payment } = world.payment() as Data;
          outcomes.push({ attempts, order, payment, posts: world.portone.refund.mock.calls.length });
        }
        // 두 실행의 실제 시각만 다르다.
        const comparable = (value: unknown) =>
          JSON.stringify(value).replace(/"\d{4}-\d{2}-\d{2}T[\d:.]+Z"/g, '"<시각>"');
        expect(comparable(outcomes[1])).toEqual(comparable(outcomes[0]));
        expect(outcomes[1].order['status']).toBe('CANCELLED');
        expect(outcomes[1].payment['status']).toBe('CANCELLED');
      }
    });

    it('우리가 요청한 재배송비 환불의 취소 웹훅은 되돌림으로 기록하지 않는다', async () => {
      for (const overrides of [{}, CUSTOMER_CANCELLED]) {
        const world = makeWorld(PRODUCTION);
        seedCharge(world);
        await world.chargeWebhook();
        world.occ.updateOutsideTransaction(ORDER, overrides);
        world.portone.refund.mockImplementationOnce(async () => {
          world.provider.status = 'CANCELLED';
          await world.chargeWebhook('Transaction.Cancelled');
        });

        await world.server.payments.refundOrderChargesByOrderId('order-1', '판매자 취소');
        await world.chargeWebhook('Transaction.Cancelled');

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.charge()['status']).toBe('REFUNDED');
        expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(0);
      }
    });
  });

  // 소유 표시를 남기고 요청을 허가하기 전에 취소 웹훅이 오면 요청하지 않는다.
  describe('환불을 시작한 뒤 취소 웹훅이 오면 PortOne에 요청하지 않고 끝낸다', () => {
    it.each<[string, Data, Data, string]>([
      ['금액 불일치', {}, { amount: { total: 1234 } }, 'amount_mismatch'],
      ['상점·통화·채널 불일치', {}, TEST_CHANNEL, 'payment_context_mismatch'],
      ['늦은 결제', TIMEOUT, {}, 'late_capacity_round'],
    ])('본 결제: %s', async (_name, order, override, reason) => {
      const world = makeWorld(PRODUCTION, override);
      seedOrder(world, order);
      if (reason === 'late_capacity_round') {
        world.capacity.reacquireAndConsumeLatePaymentInTransaction.mockRejectedValue(
          new LatePaymentCapacityError('결제 만료 후 회차 한도 마감'),
        );
      }
      // 소유 표시가 커밋된 바로 다음 트랜잭션(요청 허가) 앞에 취소 웹훅을 끼운다.
      const waitForClaim = async () => {
        if (world.order()['finalizationRefund']?.['status'] !== 'CLAIMED') {
          world.occ.setBeforeAttempt(waitForClaim);
          return;
        }
        world.provider.status = 'CANCELLED';
        await world.webhook('Transaction.Cancelled');
      };
      world.occ.setBeforeAttempt(waitForClaim);

      await world.webhook();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order()).toMatchObject({
        status: 'CANCELLED',
        providerCancelledAt: expect.anything(),
        finalizationRefund: { reason, status: 'REFUNDED' },
      });
      expect(world.notifications.sendToUser).toHaveBeenCalledTimes(
        reason === 'late_capacity_round' ? 1 : 0,
      );
    });

    it.each<[string, Data, Data]>([
      ['필요 없어진 결제', { redeliveryChargeId: 'charge-2' }, {}],
      ['상점·통화·채널 불일치', {}, TEST_CHANNEL],
      ['취소된 주문', CUSTOMER_CANCELLED, {}],
    ])('재배송비: %s', async (_name, order, override) => {
      const world = makeWorld(PRODUCTION, override);
      seedCharge(world, order);
      const waitForClaim = async () => {
        if (world.charge()['refundClaim']?.['status'] !== 'CLAIMED') {
          world.occ.setBeforeAttempt(waitForClaim);
          return;
        }
        world.provider.status = 'CANCELLED';
        await world.chargeWebhook('Transaction.Cancelled');
      };
      world.occ.setBeforeAttempt(waitForClaim);

      await world.chargeWebhook();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundClaim: null });
      expect(world.issues('PROVIDER_REVERSAL_DETECTED')).toHaveLength(0);
    });
  });

  describe('내부 기록을 응답에 싣지 않는다', () => {
    const INTERNAL = {
      refundClaim: { providerKey: 'internal-key' },
      paymentContextHold: { status: 'RELEASED', field: 'storeId' },
      providerCheckedAtMs: 1,
      internalMemo: 'internal-memo',
    };
    const INTERNAL_TEXT = /refundClaim|paymentContext|provider|internal-/i;

    it('결제 조회 두 곳은 결제 정보만 돌려준다', async () => {
      const world = makeWorld(PRODUCTION);
      seedOrder(world);
      seedPaidPayment(world, { ...INTERNAL, payMethod: 'CARD' });
      world.occ.seed('users/user-1', { role: 'consumer' });
      world.occ.seed('users/seller-1', { role: 'seller', storeId: 'store-1' });

      for (const response of [
        await world.server.payments.getPayment('order-1', 'user-1'),
        await world.server.payments.getPaymentByOrder('store-1', 'order-1', 'seller-1'),
      ]) {
        expect(response).toMatchObject({
          id: 'order-1',
          orderId: 'order-1',
          status: 'PAID',
          amount: AMOUNT,
          payMethod: 'CARD',
        });
        expect(JSON.stringify(response)).not.toMatch(INTERNAL_TEXT);
      }
    });

    it('재배송비 결제 만들기는 청구 정보와 결제창 값만 돌려준다', async () => {
      const world = makeWorld(PRODUCTION);
      seedCharge(world, {}, { ...INTERNAL, reason: '고객 사유 재배송비' });

      const response = await requestRedeliveryPayment(world);

      expect(response).toMatchObject({
        id: 'charge-1',
        orderId: 'order-1',
        storeId: 'store-1',
        type: 'REDELIVERY_FEE',
        status: 'PENDING',
        customerResponsible: true,
        amount: FEE,
        portonePaymentId: CHARGE_PAYMENT_ID,
        portonePaymentParams: { paymentId: CHARGE_PAYMENT_ID, amount: FEE },
      });
      expect(JSON.stringify(response)).not.toMatch(INTERNAL_TEXT);
    });
  });

  describe('멈췄거나 결제사에서 취소된 재배송비는 결제 정보를 다시 주지 않는다', () => {
    const HELD_CHARGE = { paymentContextHold: { status: 'HELD', field: 'storeId' } };

    it.each<[string, Data, Data]>([
      ['멈춘 PENDING', {}, HELD_CHARGE],
      ['멈춘 FAILED', {}, { ...HELD_CHARGE, status: 'FAILED' }],
      [
        '환불 중에 멈춘 불일치 결제',
        {},
        { ...HELD_CHARGE, status: 'PAID', paymentContextMismatch: { field: 'currency' } },
      ],
    ])('%s 청구는 승인된 문장으로 409', async (_name, order, charge) => {
      const world = makeWorld(PRODUCTION);
      seedCharge(world, order, charge);

      await expect(requestRedeliveryPayment(world)).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'PAYMENT_ON_HOLD',
          message: '결제를 확인하고 있어요. 다시 결제하지 마세요.',
        },
      });
    });

    it.each(['PAID', 'FAILED'])('결제사에서 취소된 청구는 %s여도 409', async (status) => {
      const world = makeWorld(PRODUCTION);
      seedCharge(world, {}, { status, providerCancelledAt: new Date(START) });
      await expect(requestRedeliveryPayment(world)).rejects.toMatchObject({ status: 409 });
    });
  });

  // 불일치로 시작한 환불은 소유 표시가 있어도 요청 직전에 읽은 결과가 멈춤이면 요청하지 않는다.
  describe('환불 요청 직전에 우리 결제인지 모르게 되면 요청하지 않는다', () => {
    const OTHER_STORE = { storeId: 'store-other', ...TEST_CHANNEL };

    function expectHeldRefund(world: World, record: Data) {
      expect(record).toMatchObject({ paymentContextHold: { status: 'HELD' } });
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toEqual([
        expect.objectContaining({ status: 'OPEN', severity: 'critical' }),
      ]);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
    }

    it('본 결제: 환불 소유권을 잡기 전에 다른 조회가 멈추면 멈춤을 풀지 않는다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      world.audit.log.mockImplementationOnce(async () => {
        world.provider.override = OTHER_STORE;
        await world.webhook();
        expect(world.order()['paymentContextHold']['status']).toBe('HELD');
      });

      await expect(world.webhook()).resolves.toEqual({
        ok: false,
        reason: 'payment_context_on_hold',
      });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order()).toMatchObject({
        status: 'PENDING',
        finalizationRefund: { reason: 'payment_context_mismatch', status: 'UNKNOWN' },
      });
      expectHeldRefund(world, world.order());
    });

    it.each<[string, Data]>([
      ['PENDING 주문', {}],
      ['시간 초과로 취소된 주문', TIMEOUT],
    ])(
      '본 결제: 환불 실패 뒤 다시 읽은 %s의 상점이 다르면 멈추고, 설정을 고치면 같은 키로 끝낸다',
      async (_name, order) => {
        const world = makeWorld(PRODUCTION, TEST_CHANNEL);
        seedOrder(world, order);
        world.portone.refund.mockRejectedValueOnce(new Error('PortOne 오류'));
        await expect(world.webhook()).rejects.toThrow('PortOne 오류');
        const { providerKey } = world.order()['finalizationRefund'];

        world.provider.override = OTHER_STORE;
        for (let i = 0; i <= AUTO_REFUND_RETRY_LIMIT + 1; i += 1) {
          nowMs += 10 * MINUTE;
          await world.cleanup();
          await world.tenMinuteJob();
        }

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.order()).toMatchObject({
          status: order['status'] ?? 'PENDING',
          finalizationRefund: { reason: 'payment_context_mismatch', status: 'UNKNOWN', providerKey },
        });
        // 요청하지 않은 확인은 자동 재시도 횟수를 쓰지 않는다. 설정을 늦게 고쳐도 이어진다.
        expect(world.order()['finalizationRefund']['autoRetryExhaustedAt']).toBeUndefined();
        expectHeldRefund(world, world.order());

        world.provider.override = TEST_CHANNEL;
        nowMs += 10 * MINUTE;
        await world.tenMinuteJob();

        expect(world.portone.refund.mock.calls.map((call) => call[3])).toEqual([
          providerKey,
          providerKey,
        ]);
        expect(world.order()).toMatchObject({
          status: 'CANCELLED',
          finalizationRefund: { status: 'REFUNDED' },
          paymentContextHold: { status: 'RELEASED' },
        });
        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
      },
    );

    it.each<[string, (world: World) => Promise<unknown>]>([
      ['10분 작업', (w) => w.tenMinuteJob()],
      ['취소 웹훅', (w) => w.webhook('Transaction.Cancelled')],
    ])('본 결제: 멈춘 환불이 콘솔에서 취소되면 %s이 요청 없이 끝낸다', async (_name, run) => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedOrder(world);
      world.portone.refund.mockRejectedValueOnce(new Error('PortOne 오류'));
      await expect(world.webhook()).rejects.toThrow('PortOne 오류');
      world.provider.override = OTHER_STORE;
      nowMs += 10 * MINUTE;
      await world.tenMinuteJob();

      world.provider.status = 'CANCELLED';
      nowMs += 10 * MINUTE;
      await run(world);

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.order()).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
        finalizationRefund: { status: 'REFUNDED' },
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
    });

    it('재배송비: 기록한 뒤 다시 읽은 상점이 다르면 멈추고, 설정을 고치면 같은 키로 끝낸다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world);
      const lookup = world.portone.getPayment.getMockImplementation()!;
      world.portone.getPayment.mockImplementationOnce(async (id: string) => {
        const response = await lookup(id);
        world.provider.override = OTHER_STORE;
        return response;
      });

      await expect(world.chargeWebhook()).resolves.toEqual({
        ok: false,
        reason: 'payment_context_on_hold',
      });
      const { providerKey } = world.charge()['refundClaim'];
      for (let i = 0; i <= AUTO_REFUND_RETRY_LIMIT + 1; i += 1) {
        nowMs += 10 * MINUTE;
        await world.chargeJob();
        await world.tenMinuteJob();
      }

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { providerKey } });
      expect(world.charge()['refundClaim']['autoRetryExhaustedAt']).toBeUndefined();
      expectHeldRefund(world, world.charge());
      await expect(resumeRedelivery(world)).rejects.toThrow();

      world.provider.override = TEST_CHANNEL;
      nowMs += 10 * MINUTE;
      await world.tenMinuteJob();

      expect(world.portone.refund.mock.calls).toEqual([
        [CHARGE_PAYMENT_ID, FEE, REFUND_REASON, providerKey],
      ]);
      expect(world.charge()).toMatchObject({
        status: 'REFUNDED',
        paymentContextHold: { status: 'RELEASED' },
      });
      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
    });

    it('본 결제: 멈춤이 끝난 뒤 다시 멈추면 닫힌 기록을 다시 열어 새로 알린다', async () => {
      const world = makeWorld(PRODUCTION, OTHER_STORE);
      seedOrder(world);
      await world.webhook();
      world.provider.override = TEST_CHANNEL;
      world.portone.refund.mockRejectedValueOnce(new Error('PortOne 오류'));
      await expect(world.webhook()).rejects.toThrow('PortOne 오류');
      expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');

      world.provider.override = OTHER_STORE;
      nowMs += 10 * MINUTE;
      await world.tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.issues('PAYMENT_CONTEXT_HELD')).toEqual([
        expect.objectContaining({ status: 'OPEN' }),
      ]);
      expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(2);
    });

    it('재배송비: 멈춘 환불이 콘솔에서 취소되면 요청 없이 끝낸다', async () => {
      const world = makeWorld(PRODUCTION, TEST_CHANNEL);
      seedCharge(world);
      world.portone.refund.mockRejectedValueOnce(new Error('PortOne 오류'));
      await expect(world.chargeWebhook()).rejects.toThrow('PortOne 오류');
      world.provider.override = OTHER_STORE;
      nowMs += 10 * MINUTE;
      await world.tenMinuteJob();
      expectHeldRefund(world, world.charge());

      world.provider.status = 'CANCELLED';
      nowMs += 10 * MINUTE;
      await world.tenMinuteJob();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.charge()).toMatchObject({
        status: 'REFUNDED',
        paymentContextHold: { status: 'RELEASED' },
      });
    });
  });

  it('멈춘 취소 주문이 많아도 기한이 있는 취소 주문 50건을 모두 확인한다', async () => {
    const world = makeWorld(PRODUCTION);
    world.provider.status = 'READY';
    const seedCancelled = (id: string, overrides: Data) =>
      world.occ.seed(`orders/${id}`, {
        id,
        storeId: 'store-1',
        userId: 'user-1',
        status: 'CANCELLED',
        totalAmount: AMOUNT,
        updatedAt: new Date(START - HOUR),
        ...overrides,
      });
    for (let i = 0; i < 60; i += 1) {
      seedCancelled(`held-${i}`, {
        cancelReason: '고객 요청',
        paymentContextHold: { status: 'HELD', field: 'storeId' },
      });
    }
    for (let i = 0; i < 50; i += 1) {
      seedCancelled(`recent-${i}`, {
        cancelReason: 'timeout',
        latePaymentCheckedAtMs: START - 31 * MINUTE,
      });
    }
    const looked = (prefix: string) =>
      new Set(world.portone.getPayment.mock.calls.map(([id]) => id).filter((id) => id.startsWith(prefix)))
        .size;

    await world.tenMinuteJob();

    expect(looked('recent-')).toBe(50);
    expect(looked('held-')).toBe(20);
    // 멈춘 주문도 30분 간격 안에 모두 돌아온다.
    for (let i = 0; i < 2; i += 1) {
      nowMs += 10 * MINUTE;
      await world.tenMinuteJob();
    }
    expect(looked('held-')).toBe(60);
    expect(world.portone.getPayment).toHaveBeenCalledTimes(110);
  });

  describe('멈춤 알림은 나갔는지까지 확인한다', () => {
    const PATHS: Array<[string, (w: World) => void, (w: World) => Promise<unknown>, string]> = [
      ['본 결제', (w) => seedOrder(w), (w) => w.webhook(), ORDER],
      ['재배송비', (w) => seedCharge(w), (w) => w.chargeWebhook(), CHARGE],
    ];

    describe.each(PATHS)('%s', (_name, seed, check, path) => {
      const heldWorld = () => {
        const world = makeWorld(PRODUCTION, { storeId: 'store-other' });
        seed(world);
        return world;
      };

      it('전송에 실패하면 10분 뒤 다시 보내고, 보낸 뒤에는 그만둔다', async () => {
        const world = heldWorld();
        world.alerts.send.mockResolvedValueOnce(false);
        await check(world);
        for (let i = 0; i < 9; i += 1) {
          nowMs += MINUTE;
          await check(world);
        }
        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);

        for (let i = 0; i < 60; i += 1) {
          nowMs += MINUTE;
          await check(world);
        }
        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(2);
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      });

      it('운영 기록을 만든 뒤 알림 전에 프로세스가 죽어도 다음 확인이 알린다', async () => {
        const world = heldWorld();
        world.alerts.send.mockImplementationOnce(() => new Promise(() => undefined));
        void check(world);
        await until(() => world.alerts.send.mock.calls.length > 0);
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);

        nowMs += 10 * MINUTE;
        await check(world);
        nowMs += HOUR;
        await check(world);

        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(2);
      });

      it('알림이 설정되지 않은 환경에서는 한 번 기록하고 다시 쓰지 않는다', async () => {
        const world = heldWorld();
        world.alerts.enabled = false;
        await check(world);
        const recorded = world.occ.getVersion(path);

        for (let i = 0; i < 30; i += 1) {
          nowMs += 10 * MINUTE;
          await check(world);
        }

        expect(world.occ.getVersion(path)).toBe(recorded);
        expect(world.issues('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
        expect(world.alerts.send).not.toHaveBeenCalled();
      });

      it('알림을 다시 보내기 전에 사람이 닫은 기록은 열거나 알리지 않는다', async () => {
        const world = heldWorld();
        world.alerts.send.mockResolvedValueOnce(false);
        await check(world);
        const [issue] = world.issues('PAYMENT_CONTEXT_HELD');
        world.occ.updateOutsideTransaction(`operationIssues/${issue['id']}`, { status: 'RESOLVED' });

        nowMs += HOUR;
        await check(world);

        expect(world.issues('PAYMENT_CONTEXT_HELD')[0]['status']).toBe('RESOLVED');
        expect(world.alertsFor('PAYMENT_CONTEXT_HELD')).toHaveLength(1);
      });
    });
  });
});
