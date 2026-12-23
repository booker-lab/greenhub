// 취소가 끝난 뒤 확정됐거나 필요 없어진 재배송비의 환불이 멈추면 10분 작업이 이어서 끝낸다.
// 실제 PaymentsService·OrderChargePaymentService·OperationIssueWriterService를 연결하고 Firestore(OCC fake)와
// PortOne·운영 알림만 가짜다. 정상 재배송비를 환불하지 않는 것이 가장 중요한 계약이다.

import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OperationsService } from '../operations/operations.service';
import { PostDeliveryRefundService } from '../orders/post-delivery-refund.service';
import { OrderChargePaymentService } from './order-charge-payment.service';
import { AUTO_REFUND_RETRY_LIMIT, PaymentsService } from './payments.service';

type Data = Record<string, any>;

const MINUTE = 60_000;
const FEE = 5000;
const HOLD_AT = '2026-12-01T00:00:00.000Z';
const ORDER = 'orders/order-1';
const CHARGE = 'orderCharges/charge-1';
const PAYMENT_ID = 'order-charge-charge-1';
const KEY = 'ghr-order-charge-refund-stored';
const CANCELLED = { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } };
const NEEDED_HOLD = {
  status: 'DELIVERY_HELD',
  redeliveryChargeId: 'charge-1',
  redeliveryChargeHoldAt: HOLD_AT,
  deliveryHold: {
    heldAt: HOLD_AT,
    customerResponsible: true,
    redeliveryFee: FEE,
    resolvedAt: null,
  },
};
const RESUMED = {
  ...NEEDED_HOLD,
  deliveryHold: { ...NEEDED_HOLD.deliveryHold, resolvedAt: '2026-12-02T00:00:00.000Z' },
};
// 다시 보류돼 다른 청구에 연결된 뒤 재개한 주문. charge-1은 필요 없어진 결제다.
const RESUMED_WITH_OTHER = {
  ...RESUMED,
  redeliveryChargeId: 'charge-2',
  redeliveryChargeHoldAt: '2026-12-03T00:00:00.000Z',
  deliveryHold: { ...RESUMED.deliveryHold, heldAt: '2026-12-03T00:00:00.000Z' },
};

let offset = 0;

function claim(overrides: Data = {}) {
  return {
    token: 'stopped',
    owner: 'order-charge-refund',
    status: 'UNKNOWN',
    providerKey: KEY,
    reason: '첫 사유',
    expiresAt: Date.now() - 1,
    ...overrides,
  };
}

function makeWorld(order: Data | null = CANCELLED, charge: Data = {}) {
  const occ = createOccFirestore();
  const seedOrder = (id: string, data: Data) =>
    occ.seed(`orders/${id}`, {
      id,
      storeId: 'store-1',
      userId: 'user-1',
      schemaVersion: 2,
      roundId: 'round-1',
      ...data,
    });
  const seedCharge = (id: string, orderId: string, data: Data) =>
    occ.seed(`orderCharges/${id}`, {
      id,
      orderId,
      storeId: 'store-1',
      userId: 'user-1',
      type: 'REDELIVERY_FEE',
      customerResponsible: true,
      holdAt: HOLD_AT,
      amount: FEE,
      portonePaymentId: `order-charge-${id}`,
      status: 'PAID',
      ...data,
    });
  if (order) seedOrder('order-1', order);
  seedCharge('charge-1', 'order-1', charge);

  const providerCancelled = new Set<string>();
  const portone = {
    getPayment: jest.fn(async (id: string) => ({
      id,
      status: providerCancelled.has(id) ? 'CANCELLED' : 'PAID',
      amount: { total: FEE },
      method: { type: 'CARD' },
      transactionId: 'tx-1',
    })),
    refund: jest.fn(async (id: string, ..._rest: unknown[]) => {
      providerCancelled.add(id);
    }),
  };
  const alerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const issueWriter = new OperationIssueWriterService(occ.firestore as never, alerts as never);
  const makeServer = () => {
    const charges = new OrderChargePaymentService(
      occ.firestore as never,
      portone as never,
      issueWriter,
    );
    const payments = new PaymentsService(
      occ.firestore as never,
      portone as never,
      {} as never,
      {} as never,
      charges,
      issueWriter,
    );
    return { charges, payments };
  };
  const server = makeServer();
  return {
    ...server,
    occ,
    portone,
    alerts,
    issueWriter,
    providerCancelled,
    makeServer,
    seedOrder,
    seedCharge,
    webhook: () => server.charges.handleWebhook('Transaction.Paid', PAYMENT_ID),
    run: () => server.payments.reconcileCancelledOrderPayments(),
    charge: () => occ.getData(CHARGE) as Data,
    // 멈춘 취소 알림(ORDER_CANCELLATION_STALLED)은 다른 단계의 기록이라 세지 않는다.
    issues: () =>
      (occ.listData('operationIssues/') as Data[]).filter(
        (issue) => issue['type'] === 'AUTO_REFUND_FAILED',
      ),
  };
}

type World = ReturnType<typeof makeWorld>;

/** 웹훅이 결제를 PAID로 기록한 뒤 환불 claim을 잡기 전에 서버가 멈춘다. */
async function crashBeforeClaim(world: World) {
  const refundCharge = jest
    .spyOn(world.charges as any, 'refundCharge')
    .mockImplementationOnce(() => new Promise(() => undefined));
  void world.webhook();
  for (let i = 0; i < 50 && refundCharge.mock.calls.length === 0; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  expect(refundCharge).toHaveBeenCalledTimes(1);
}

function seedIssue(world: World) {
  world.occ.seed('operationIssues/issue-1', {
    id: 'issue-1',
    storeId: 'store-1',
    orderId: 'order-1',
    paymentId: null,
    chargeId: 'charge-1',
    type: 'AUTO_REFUND_FAILED',
    status: 'OPEN',
    actions: [],
  });
  return 'issue-1';
}

/** 판매자 앱의 환불 재시도 버튼이 부르는 실제 경로. */
function retryByOperator(world: World, issueId: string) {
  return new OperationsService(
    world.occ.firestore as never,
    world.payments,
    {} as never,
  ).executeAction({ issueId, actorId: 'admin-1', actionType: 'RETRY_REFUND' });
}

beforeEach(() => {
  offset = 0;
  const realNow = Date.now.bind(Date);
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('10분 작업의 재배송비 환불 이어받기', () => {
  describe('대상', () => {
    it('취소 완료 직후 확정된 재배송비의 자동 환불이 실패하면 같은 키와 첫 사유로 끝낸다', async () => {
      const world = makeWorld(CANCELLED, { status: 'PENDING' });
      world.portone.refund.mockRejectedValueOnce(new Error('PortOne 응답 없음'));
      await expect(world.webhook()).rejects.toThrow('PortOne 응답 없음');
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { status: 'UNKNOWN' } });

      offset = MINUTE;
      await world.run();
      expect(world.portone.refund).toHaveBeenCalledTimes(1);

      offset = 6 * MINUTE;
      await world.run();
      const [first, second] = world.portone.refund.mock.calls;
      expect(second).toEqual(first);
      expect(world.charge()).toMatchObject({
        status: 'REFUNDED',
        refundReason: '주문 취소에 따른 재배송비 환불',
        refundClaim: null,
      });
    });

    it('확정 뒤 claim 전에 멈춰 기록이 없어도 5분 뒤 찾아 환불한다', async () => {
      const world = makeWorld(CANCELLED, { status: 'PENDING' });
      await crashBeforeClaim(world);
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { status: 'READY' } });
      expect(world.issues()).toHaveLength(0);
      const key = world.charge()['refundClaim'].providerKey;

      offset = MINUTE;
      await world.run();
      expect(world.portone.refund).not.toHaveBeenCalled();

      offset = 6 * MINUTE;
      world.portone.getPayment.mockClear();
      await world.run();
      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
      expect(world.portone.refund.mock.calls).toEqual([
        [PAYMENT_ID, FEE, '주문 취소에 따른 재배송비 환불', key],
      ]);
      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundClaim: null });
    });

    it.each(['CLAIMED', 'UNKNOWN'])('만료된 %s는 PortOne을 먼저 읽고 저장된 키와 첫 사유로 끝낸다', async (status) => {
      const world = makeWorld(CANCELLED, { refundClaim: claim({ status }) });

      await world.run();

      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
      expect(world.portone.refund.mock.calls).toEqual([[PAYMENT_ID, FEE, '첫 사유', KEY]]);
      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundReason: '첫 사유' });
    });

    it('콘솔에서 이미 환불했으면 요청 없이 기록만 맞춘다', async () => {
      const world = makeWorld(CANCELLED, { status: 'PENDING' });
      await crashBeforeClaim(world);
      world.providerCancelled.add(PAYMENT_ID);

      offset = 6 * MINUTE;
      await world.run();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundClaim: null });
      expect(world.issues()).toHaveLength(0);
    });

    it.each([
      ['다른 결제로 배송을 재개한 주문', { ...RESUMED_WITH_OTHER, status: 'DELIVERING' }],
      ['다른 결제를 기다리는 주문', { ...RESUMED_WITH_OTHER, status: 'DELIVERY_HELD', deliveryHold: { ...RESUMED_WITH_OTHER.deliveryHold, resolvedAt: null } }],
      ['고객 사유로 종결한 주문', { ...RESUMED, status: 'CLOSED_UNDELIVERED' }],
    ])('%s에 필요 없어진 결제로 기록된 재배송비를 환불한다', async (_name, order) => {
      const world = makeWorld(order, { status: 'PENDING' });
      await crashBeforeClaim(world);
      expect(world.charge()).toMatchObject({ unneededPaidAt: expect.anything() });

      offset = 6 * MINUTE;
      await world.run();

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.charge()).toMatchObject({
        status: 'REFUNDED',
        refundReason: '재배송이 필요 없어진 재배송비 결제 환불',
      });
      expect(world.occ.getData(ORDER)).toMatchObject({ status: order.status });
    });
  });

  it.each(['REFUNDING', 'LOCAL_PENDING', 'LOCAL_FAILED', 'REFUND_FAILED'])(
    '주문이 이미 CANCELLED면 취소 표시가 %s여도 이어받는다',
    async (status) => {
      const world = makeWorld(
        { status: 'CANCELLED', cancellation: { status } },
        { refundClaim: claim({ status: 'READY' }) },
      );

      await world.run();

      expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    },
  );

  describe('건드리지 않는 것', () => {
    const untouched = async (world: World) => {
      const before = world.charge();
      const version = world.occ.getVersion(CHARGE);
      world.portone.getPayment.mockClear();
      await world.run();
      offset += 60 * MINUTE;
      await world.run();
      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toEqual(before);
      expect(world.occ.getVersion(CHARGE)).toBe(version);
      expect(world.issues()).toHaveLength(0);
    };

    it('재배송에 필요한 결제는 환불 표시를 남기지 않아 조회에도 걸리지 않는다', async () => {
      const world = makeWorld(NEEDED_HOLD, { status: 'PENDING' });
      await world.webhook();
      expect(world.charge()['status']).toBe('PAID');
      expect(world.charge()['refundClaim'] ?? null).toBeNull();

      await untouched(world);
    });

    it.each([
      ['재배송 대기', NEEDED_HOLD],
      ['재배송 준비', { ...NEEDED_HOLD, status: 'PREPARING' }],
      ['배송 중', { ...RESUMED, status: 'DELIVERING' }],
      ['배송 완료', { ...RESUMED, status: 'DELIVERED' }],
      ['리뷰 완료', { ...RESUMED, status: 'REVIEWED' }],
      ['고객 사유 종결', { ...RESUMED, status: 'CLOSED_UNDELIVERED' }],
    ])('%s 주문의 정상 재배송비는 만료된 환불 표시가 있어도 환불하지 않는다', async (_name, order) => {
      await untouched(makeWorld(order, { refundClaim: claim() }));
    });

    it.each([
      ['REFUNDING', {}],
      ['LOCAL_PENDING', {}],
      ['LOCAL_FAILED', {}],
      ['REFUND_FAILED', {}],
      ['REFUNDING', { ...RESUMED, status: 'DELIVERED', postDeliveryRefund: { completedAt: null } }],
    ])('취소가 %s로 진행 중이면 그 취소 소유자에게 맡긴다 (%o)', async (status, order) => {
      const inProgress = { ...NEEDED_HOLD, ...order, cancellation: { status } };
      await untouched(makeWorld(inProgress, { refundClaim: claim() }));
      offset = 0;
      await untouched(
        makeWorld(inProgress, { refundClaim: claim(), unneededPaidAt: new Date(0) }),
      );
    });

    it('조회한 뒤 취소가 시작되면 소유권 트랜잭션이 최신 주문을 보고 쓰지 않는다', async () => {
      const world = makeWorld(
        { ...RESUMED_WITH_OTHER, status: 'DELIVERED' },
        { refundClaim: claim(), unneededPaidAt: new Date(0) },
      );
      const before = world.charge();
      world.occ.setBeforeCommit(() => {
        world.occ.updateOutsideTransaction(ORDER, { cancellation: { status: 'REFUNDING' } });
      });

      await world.run();

      expect(world.charge()).toEqual(before);
      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.portone.refund).not.toHaveBeenCalled();
    });
  });

  describe('겹친 실행', () => {
    it('두 서버의 10분 작업이 겹쳐도 한 번만 요청한다', async () => {
      for (const status of ['READY', 'CLAIMED', 'UNKNOWN']) {
        const world = makeWorld(CANCELLED, { refundClaim: claim({ status }) });
        const other = world.makeServer();

        await Promise.all([world.run(), other.payments.reconcileCancelledOrderPayments()]);

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      }
    });

    it('웹훅 재전송과 겹쳐도 같은 키로만 요청하고 한 번 환불된다', async () => {
      for (const status of ['READY', 'CLAIMED', 'UNKNOWN']) {
        const world = makeWorld(CANCELLED, { refundClaim: claim({ status }) });

        await Promise.allSettled([world.run(), world.webhook()]);

        expect(world.portone.refund).toHaveBeenCalledTimes(1);
        expect(world.portone.refund.mock.calls[0][3]).toBe(KEY);
        expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      }
    });
  });

  describe('이어받아 실행 중인 환불에 다른 호출이 끼어듦', () => {
    const DELIVERED = { ...RESUMED_WITH_OTHER, status: 'DELIVERED' };
    const rivals: Record<string, (world: World) => Promise<unknown>> = {
      웹훅: (world) => world.webhook(),
      RETRY_REFUND: (world) => retryByOperator(world, seedIssue(world)),
      '배송 후 환불': (world) => {
        world.occ.seed('payments/order-1', { id: 'order-1', orderId: 'order-1', status: 'PAID' });
        jest.spyOn(world.payments, 'processRefundByOrderId').mockImplementation(async () => {
          world.occ.updateOutsideTransaction('payments/order-1', { status: 'CANCELLED' });
          return 'handled';
        });
        return new PostDeliveryRefundService(world.occ.firestore as never, world.payments, {
          cancelSettlement: jest.fn().mockResolvedValue({}),
        } as never).refund({
          storeId: 'store-1',
          orderId: 'order-1',
          actorRole: 'admin',
          actorId: 'admin-1',
          reasonCode: 'OTHER',
          memo: '겹침',
        });
      },
    };

    it.each(
      ['CLAIMED', 'UNKNOWN'].flatMap((status) => Object.keys(rivals).map((name) => [status, name])),
    )('만료된 %s를 이어받은 요청의 응답이 늦어도 %s은 다시 요청하지 않는다', async (status, name) => {
      const world = makeWorld(DELIVERED, {
        refundClaim: claim({ status }),
        unneededPaidAt: new Date(0),
      });
      let respond!: () => void;
      let posted!: () => void;
      const reached = new Promise<void>((resolve) => {
        posted = resolve;
      });
      world.portone.refund.mockImplementationOnce(async (id: string) => {
        posted();
        await new Promise<void>((resolve) => {
          respond = resolve;
        });
        world.providerCancelled.add(id);
      });

      const job = world.run();
      await reached;
      await expect(rivals[name](world)).rejects.toThrow();
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      respond();
      await job;

      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundClaim: null });
    });

    it.each(['refund', 'getPayment'] as const)('%s가 실패한 뒤에는 기한을 기다리지 않고 바로 다시 할 수 있다', async (method) => {
      const world = makeWorld(CANCELLED, { refundClaim: claim({ status: 'CLAIMED' }) });
      world.portone[method].mockRejectedValueOnce(new Error('PortOne 장애'));
      await world.run();
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { status: 'UNKNOWN' } });

      await world.charges.refundByOrderId('order-1', '운영자 재시도');

      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundReason: '첫 사유' });
    });

    it.each([0, AUTO_REFUND_RETRY_LIMIT])('PortOne은 이미 취소인데 기록에 실패해도 바로 다시 할 수 있다 (이어받은 횟수 %i)', async (autoRetryCount) => {
      const world = makeWorld(CANCELLED, { refundClaim: claim({ autoRetryCount }) });
      world.providerCancelled.add(PAYMENT_ID);
      jest
        .spyOn(world.charges as any, 'completeRefund')
        .mockRejectedValueOnce(new Error('기록 실패'));
      await world.run();
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim: { status: 'UNKNOWN' } });

      await world.charges.refundByOrderId('order-1', '운영자 재시도');

      expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund).not.toHaveBeenCalled();
    });
  });

  describe('사람에게 넘김', () => {
    const runEveryTenMinutes = async (world: World, times: number) => {
      for (let i = 0; i < times; i += 1) {
        await world.run();
        offset += 10 * MINUTE;
      }
    };

    it('상한까지만 요청하고 운영 기록과 알림은 한 번이며 그 뒤 더 보지 않는다', async () => {
      const world = makeWorld(CANCELLED, { refundClaim: claim() });
      world.portone.refund.mockRejectedValue(new Error('PortOne 장애'));

      await runEveryTenMinutes(world, AUTO_REFUND_RETRY_LIMIT + 3);

      expect(world.portone.refund).toHaveBeenCalledTimes(AUTO_REFUND_RETRY_LIMIT);
      expect(new Set(world.portone.refund.mock.calls.map(([, , , key]) => key))).toEqual(
        new Set([KEY]),
      );
      expect(world.issues()).toEqual([
        expect.objectContaining({
          type: 'AUTO_REFUND_FAILED',
          status: 'OPEN',
          storeId: 'store-1',
          chargeId: 'charge-1',
          paymentId: null,
        }),
      ]);
      expect(world.alerts.send).toHaveBeenCalledTimes(1);
      expect(world.charge()).toMatchObject({
        status: 'PAID',
        refundClaim: {
          providerKey: KEY,
          reason: '첫 사유',
          autoRetryCount: AUTO_REFUND_RETRY_LIMIT,
          autoRetryExhaustedAt: expect.anything(),
          // 조회 조건(기한이 지난 숫자)에 걸리지 않게 비운다.
          expiresAt: null,
        },
      });

      // 넘긴 뒤에는 사람이 기록을 닫아도 작업이 다시 열지 않는다.
      const [issue] = world.issues();
      world.occ.updateOutsideTransaction(`operationIssues/${issue['id']}`, { status: 'DISMISSED' });
      world.portone.getPayment.mockClear();
      await runEveryTenMinutes(world, 3);
      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.issues()[0]).toMatchObject({ status: 'DISMISSED' });
      expect(world.alerts.send).toHaveBeenCalledTimes(1);

      // 사람이 다시 눌러 실패해도 조회에 다시 걸리지 않고, 또 누르면 같은 키로 끝낸다.
      await expect(
        world.payments.retryOrderChargeRefund('charge-1', '운영자 재시도'),
      ).rejects.toThrow('PortOne 장애');
      expect(world.charge()).toMatchObject({ refundClaim: { status: 'UNKNOWN', expiresAt: null } });
      world.portone.refund.mockResolvedValue(undefined);
      await world.payments.retryOrderChargeRefund('charge-1', '운영자 재시도');
      expect(world.portone.refund.mock.calls.at(-1)).toEqual([PAYMENT_ID, FEE, '첫 사유', KEY]);
      expect(world.charge()).toMatchObject({ status: 'REFUNDED', refundReason: '첫 사유' });
    });

    it('넘긴 뒤 사람의 재시도가 응답 전에 멈춰도 작업은 다시 환불하지 않고 조회에서 뺀다', async () => {
      const world = makeWorld(CANCELLED, {
        refundClaim: claim({ status: 'CLAIMED', autoRetryExhaustedAt: new Date(0) }),
      });

      await runEveryTenMinutes(world, 2);

      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({ refundClaim: { expiresAt: null } });
      expect(world.issues()).toHaveLength(0);
    });

    it.each([
      ['상한', CANCELLED, claim({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT })],
      ['읽을 수 없는 표시', CANCELLED, claim({ owner: 'future-owner' })],
      ['주문 없음', null, claim()],
    ])('넘기는 순간에는 닫힌 기록도 한 번 다시 열어 알리고, 그 뒤 닫으면 열지 않는다 (%s)', async (_name, order, refundClaim) => {
      const world = makeWorld(order, { refundClaim });
      world.portone.getPayment.mockRejectedValue(new Error('조회 실패'));
      const { id } = await world.issueWriter.createOrMergeIssue({
        type: 'AUTO_REFUND_FAILED',
        severity: 'critical',
        idempotencyKey: 'auto-charge-refund-failed:order-1:charge-1',
      });
      const path = `operationIssues/${id}`;
      world.occ.updateOutsideTransaction(path, { status: 'RESOLVED' });
      world.alerts.send.mockClear();

      // 두 서버가 겹쳐도 한 번이다.
      await Promise.all([
        world.run(),
        world.makeServer().payments.reconcileCancelledOrderPayments(),
      ]);
      expect(world.occ.getData(path)).toMatchObject({ status: 'OPEN' });
      expect(world.alerts.send).toHaveBeenCalledTimes(1);

      world.occ.updateOutsideTransaction(path, { status: 'DISMISSED' });
      await runEveryTenMinutes(world, 3);
      expect(world.occ.getData(path)).toMatchObject({ status: 'DISMISSED' });
      expect(world.alerts.send).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Data, Data]>([
      ['청구 문서 ID가 다름', CANCELLED, { id: 'charge-9' }],
      ['PortOne 결제 ID가 다름', CANCELLED, { portonePaymentId: 'order-charge-charge-9' }],
      ['본 결제 ID를 가리킴', CANCELLED, { portonePaymentId: 'order-1' }],
      ['가게가 다름', CANCELLED, { storeId: 'store-9' }],
      ['주문 ID가 다름', { ...CANCELLED, id: 'order-9' }, {}],
      ['지금 유료 보류에 연결된 결제', NEEDED_HOLD, { unneededPaidAt: new Date(0) }],
      [
        '재배송 준비 중인 주문의 결제',
        { ...NEEDED_HOLD, status: 'PREPARING' },
        { unneededPaidAt: new Date(0) },
      ],
      [
        '이 결제로 배송을 재개한 주문',
        { ...RESUMED, status: 'DELIVERING' },
        { unneededPaidAt: new Date(0) },
      ],
      [
        '이 결제로 배송을 마친 주문',
        { ...RESUMED, status: 'DELIVERED' },
        { unneededPaidAt: new Date(0) },
      ],
    ])('%s이면 작업·웹훅·RETRY_REFUND 모두 환불하지 않고 한 번 넘긴다', async (_name, order, charge) => {
      const world = makeWorld(order, { refundClaim: claim(), ...charge });

      await runEveryTenMinutes(world, 2);
      await world.webhook().catch(() => undefined);
      await expect(
        world.payments.retryOrderChargeRefund('charge-1', '운영자 재시도'),
      ).resolves.toBe('not_refundable');

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({
        status: 'PAID',
        refundClaim: { autoRetryExhaustedAt: expect.anything(), expiresAt: null },
      });
      expect(world.issues()).toHaveLength(1);
      expect(world.alerts.send).toHaveBeenCalledTimes(1);
    });

    it.each(['RESOLVED', 'DISMISSED'])('상한 전에 %s로 닫은 기록은 환불이 또 실패하면 다시 열린다', async (closed) => {
      const world = makeWorld(CANCELLED, { refundClaim: claim() });
      world.portone.refund.mockRejectedValue(new Error('PortOne 장애'));
      await runEveryTenMinutes(world, 1);
      const path = `operationIssues/${world.issues()[0]['id']}`;
      world.occ.updateOutsideTransaction(path, { status: closed });

      await runEveryTenMinutes(world, AUTO_REFUND_RETRY_LIMIT + 3);

      expect(world.issues()).toHaveLength(1);
      expect(world.issues()[0]).toMatchObject({ status: 'OPEN' });
      expect(world.alerts.send).toHaveBeenCalledTimes(2);
    });

    it('요청 전에 계속 멈춰 실패 기록이 없어도 상한에 닿으면 기록을 남긴다', async () => {
      const world = makeWorld(CANCELLED, {
        refundClaim: claim({ status: 'CLAIMED', autoRetryCount: AUTO_REFUND_RETRY_LIMIT }),
      });

      await runEveryTenMinutes(world, 2);

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues()).toHaveLength(1);
      expect(world.alerts.send).toHaveBeenCalledTimes(1);
    });

    it('마지막 요청의 응답만 잃었으면 넘기기 전에 다시 읽어 닫는다', async () => {
      const world = makeWorld(CANCELLED, {
        refundClaim: claim({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT }),
      });
      world.providerCancelled.add(PAYMENT_ID);

      await world.run();

      expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      expect(world.issues()).toHaveLength(0);
    });

    it.each([
      ['주문 문서가 없음', null, claim({ status: 'READY' })],
      ['주문 상태를 읽을 수 없음', { status: null }, claim({ status: 'READY' })],
      ['모르는 소유자', CANCELLED, claim({ owner: 'future-owner' })],
      ['모르는 상태', CANCELLED, claim({ status: 'FUTURE' })],
      ['토큰 없음', CANCELLED, claim({ token: null })],
    ])('%s이면 PortOne에 묻거나 환불하지 않고 한 번만 넘긴다', async (_name, order, refundClaim) => {
      const world = makeWorld(order, { refundClaim, unneededPaidAt: new Date(0) });

      await runEveryTenMinutes(world, 3);

      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({
        status: 'PAID',
        refundClaim: { ...refundClaim, expiresAt: null, autoRetryExhaustedAt: expect.anything() },
      });
      expect(world.issues()).toHaveLength(1);
      expect(world.alerts.send).toHaveBeenCalledTimes(1);
    });
  });

  describe('RETRY_REFUND(재배송비 한 건)', () => {
    it('가리킨 청구만 환불하고 같은 주문의 다른 재배송비는 그대로 둔다', async () => {
      const world = makeWorld(
        { ...RESUMED_WITH_OTHER, status: 'DELIVERING' },
        { refundClaim: claim(), unneededPaidAt: new Date(0) },
      );
      world.seedCharge('charge-2', 'order-1', { holdAt: '2026-12-03T00:00:00.000Z' });

      await expect(
        world.payments.retryOrderChargeRefund('charge-1', '운영자 재시도'),
      ).resolves.toBe('handled');

      expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      expect(world.occ.getData('orderCharges/charge-2')).toMatchObject({ status: 'PAID' });
      await expect(
        world.payments.retryOrderChargeRefund('charge-2', '운영자 재시도'),
      ).resolves.toBe('not_refundable');
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    });

    it('취소가 진행 중인 주문의 재배송비도 사람이 누르면 환불한다', async () => {
      const world = makeWorld(
        { ...NEEDED_HOLD, cancellation: { status: 'REFUND_FAILED' } },
        { refundClaim: claim() },
      );

      await world.payments.retryOrderChargeRefund('charge-1', '운영자 재시도');

      expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
    });
  });

  describe('읽을 수 없는 환불 표시', () => {
    const broken: Array<[string, unknown]> = [
      ['token이 빔', claim({ token: '' })],
      ['token이 문자열이 아님', claim({ token: 7 })],
      ['표시가 객체가 아님', 'broken'],
    ];
    const expectUntouched = (world: World, refundClaim: unknown) => {
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.charge()).toMatchObject({ status: 'PAID', refundClaim });
    };

    it.each(broken)('%s: RETRY_REFUND는 새 키로 요청하지 않고 이유를 남기며 기록을 열어 둔다', async (_name, refundClaim) => {
      const world = makeWorld(CANCELLED, { refundClaim });

      await expect(retryByOperator(world, seedIssue(world))).rejects.toThrow('환불 표시를 읽을 수 없어');

      expectUntouched(world, refundClaim);
      expect(world.occ.getData('operationIssues/issue-1')).toMatchObject({
        status: 'OPEN',
        actions: [
          expect.objectContaining({
            status: 'FAILED',
            failureCode: 'CHARGE_REFUND_CLAIM_UNREADABLE',
          }),
        ],
      });
    });

    it.each(broken)('%s: 취소는 미완료로 보고, 웹훅 재전송은 503이다', async (_name, refundClaim) => {
      const world = makeWorld(CANCELLED, { refundClaim });

      await expect(world.charges.refundByOrderId('order-1', '취소')).resolves.toEqual({
        unsettledCount: 1,
      });
      await expect(world.webhook()).rejects.toMatchObject({ status: 503 });

      expectUntouched(world, refundClaim);
    });

    it('다른 소유자의 표시면 RETRY_REFUND가 기록을 해결로 닫지 않는다', async () => {
      const refundClaim = claim({ owner: 'future-owner' });
      const world = makeWorld(CANCELLED, { refundClaim });

      await expect(retryByOperator(world, seedIssue(world))).rejects.toThrow('아직 끝나지 않았습니다');

      expectUntouched(world, refundClaim);
      expect(world.occ.getData('operationIssues/issue-1')).toMatchObject({ status: 'OPEN' });
    });
  });

  it('청구 문서의 내부 id가 다른 청구를 가리켜도 운영 기록은 실제 문서를 가리키고 재시도로 닫히지 않는다', async () => {
    const world = makeWorld(CANCELLED, { id: 'charge-2', refundClaim: claim() });
    world.seedCharge('charge-2', 'order-1', { status: 'REFUNDED', refundedAt: new Date(0) });

    await world.run();
    const [issue, ...rest] = world.issues();
    expect(rest).toHaveLength(0);
    expect(issue).toMatchObject({
      chargeId: 'charge-1',
      idempotencyKey: 'auto-charge-refund-failed:order-1:charge-1',
      latestSnapshot: { failureStage: 'charge_mismatch' },
    });

    await expect(retryByOperator(world, issue['id'])).rejects.toThrow('환불해야 하는 재배송비인지');
    expect(world.issues()[0]).toMatchObject({ status: 'OPEN' });
    expect(world.charge()).toMatchObject({ status: 'PAID' });
    expect(world.portone.refund).not.toHaveBeenCalled();
  });

  describe('여러 건', () => {
    it('한 건의 실패가 나머지를 막지 않는다', async () => {
      const world = makeWorld(CANCELLED, { refundClaim: claim({ expiresAt: Date.now() - 100 }) });
      for (const id of ['2', '3']) {
        world.seedOrder(`order-${id}`, CANCELLED);
        world.seedCharge(`charge-${id}`, `order-${id}`, { refundClaim: claim() });
      }
      world.portone.getPayment.mockRejectedValueOnce(new Error('조회 실패'));

      await world.run();

      expect(world.charge()).toMatchObject({ status: 'PAID' });
      for (const id of ['2', '3']) {
        expect(world.occ.getData(`orderCharges/charge-${id}`)).toMatchObject({ status: 'REFUNDED' });
      }
    });

    it('대상이 아닌 60건이 먼저 만료돼도 대상을 밀어내지 않는다', async () => {
      const world = makeWorld(CANCELLED, { refundClaim: claim() });
      for (let i = 0; i < 60; i += 1) {
        world.seedOrder(`normal-${i}`, { ...RESUMED, status: 'DELIVERING' });
        world.seedCharge(`normal-${i}`, `normal-${i}`, {
          refundClaim: claim({ expiresAt: Date.now() - 1000 - i }),
        });
      }

      await world.run();

      expect(world.charge()).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    });

    it('한 실행에 50건까지만 환불하고 나머지는 다음 실행이 끝낸다', async () => {
      const world = makeWorld(CANCELLED, { refundClaim: claim() });
      for (let i = 0; i < 54; i += 1) {
        world.seedOrder(`late-${i}`, CANCELLED);
        world.seedCharge(`late-${i}`, `late-${i}`, { refundClaim: claim() });
      }

      await world.run();
      expect(world.portone.refund).toHaveBeenCalledTimes(50);
      await world.run();
      expect(world.portone.refund).toHaveBeenCalledTimes(55);
    });
  });
});
