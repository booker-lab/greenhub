// 본 결제의 "확정 환불"과 "주문 확정"의 배타성, 환불 키 하나, 중단된 확정 환불의 자동 마무리 계약.
// 확정·환불·웹훅·주기 작업을 실제 서비스로 연결하고 PortOne만 가짜로 둔다. 실제 PortOne 호출 없음.

import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { AdminService } from '../admin/admin.service';
import { LatePaymentCapacityError } from '../orders/order-capacity.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentRefundService } from './payment-refund.service';
import { AUTO_REFUND_RETRY_LIMIT, PaymentsService } from './payments.service';

type Data = Record<string, any>;

const ORDER = 'orders/order-1';
const PAYMENT = 'payments/order-1';
const TOTAL = 100000;
const MINUTE = 60 * 1000;
const FINALIZATION_KEY = 'ghr-finalization-refund-11111111-2222-3333-4444-555555555555';
const PAYMENT_KEY = 'ghr-payment-refund-11111111-2222-3333-4444-555555555555';

function tick() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

async function waitFor(condition: () => boolean) {
  for (let i = 0; i < 200 && !condition(); i += 1) await tick();
  if (!condition()) throw new Error('기다리던 지점에 도달하지 못했습니다.');
}

function makeWorld(orderOverrides: Data = {}, total = TOTAL) {
  const occ = createOccFirestore();
  occ.seed(ORDER, {
    id: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    status: 'PENDING',
    saleType: 'normal',
    schemaVersion: 2,
    roundId: 'round-1',
    reservationId: 'reservation-1',
    deliveryAddress: { address: '경기도 이천시 중리천로 1' },
    orderItems: [{ roundItemId: 'round-item-1', quantity: 2 }],
    totalAmount: TOTAL,
    createdAt: new Date(Date.now() - 20 * MINUTE),
    updatedAt: new Date(),
    ...orderOverrides,
  });
  const provider = { status: 'PAID', total };
  const paid = () =>
    ({
      id: 'order-1',
      transactionId: 'tx-1',
      status: provider.status,
      amount: { total: provider.total },
      method: { type: 'CARD' },
    }) as never;
  const portone = {
    getPayment: jest.fn(async (_id: string) => paid()),
    refund: jest.fn(
      async (_id: string, _amount: number, _reason: string, _key?: string): Promise<void> => {
        provider.status = 'CANCELLED';
      },
    ),
  };
  const capacity = {
    consumeReservationInTransaction: jest.fn().mockResolvedValue({ status: 'CONSUMED' }),
    releaseReservationInTransaction: jest.fn().mockResolvedValue({ status: 'RELEASED' }),
    releaseForOrderCancellationInTransaction: jest.fn().mockResolvedValue({}),
    reacquireAndConsumeLatePaymentInTransaction: jest
      .fn()
      .mockResolvedValue({ id: 'late-reservation-1', status: 'CONSUMED' }),
  };
  const notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  const issueWriter = { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) };
  const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
  const refunds = new PaymentRefundService(
    occ.firestore as never,
    portone as never,
    issueWriter as never,
    retention as never,
  );
  // 서버마다 회차 쓰기 줄이 따로다.
  const server = () =>
    new PaymentFinalizationService(
      occ.firestore as never,
      portone as never,
      notifications as never,
      { log: jest.fn().mockResolvedValue(undefined) } as never,
      capacity as never,
      issueWriter as never,
      retention as never,
      refunds,
    );
  const finalization = server();
  const payments = new PaymentsService(
    occ.firestore as never,
    portone as never,
    finalization,
    refunds,
    { isOrderChargePaymentId: () => false } as never,
    issueWriter as never,
  );
  return {
    occ,
    provider,
    paid,
    portone,
    capacity,
    notifications,
    issueWriter,
    refunds,
    finalization,
    otherServer: server(),
    payments,
    order: () => occ.getData(ORDER) as Data,
    payment: () => occ.getData(PAYMENT),
    marker: () => occ.getData(ORDER)?.['finalizationRefund'] as Data,
    keys: () => portone.refund.mock.calls.map((call) => call[3]),
    notices: (template: string) =>
      notifications.sendToUser.mock.calls.filter((call) => call[1] === template),
    issues: (type: string) =>
      issueWriter.createOrMergeIssue.mock.calls.filter(([input]) => input.type === type),
    webhook: (type = 'Transaction.Paid') =>
      payments.handleWebhook({ type, data: { paymentId: 'order-1' } } as never),
  };
}

type World = ReturnType<typeof makeWorld>;

const LATE = { status: 'CANCELLED', cancelReason: 'timeout' };

function marker(overrides: Data = {}) {
  return {
    token: 'prior-token',
    owner: 'payment-finalization',
    reason: 'amount_mismatch',
    status: 'UNKNOWN',
    providerKey: FINALIZATION_KEY,
    claimedAt: new Date('2026-09-01T00:00:00.000Z'),
    expiresAt: Date.now() - 1,
    updatedAt: new Date('2026-09-01T00:00:00.000Z'),
    ...overrides,
  };
}

/** 취소가 끝난 주문에 늦은 결제가 PAID로 기록되고 환불 소유 표시까지 남은 결제 문서. */
function paidPayment(refundClaim: Data | null, overrides: Data = {}) {
  return {
    id: 'order-1',
    orderId: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    status: 'PAID',
    amount: TOTAL,
    portonePaymentId: 'order-1',
    refundClaim,
    ...overrides,
  };
}

function refundClaim(overrides: Data = {}) {
  return {
    token: 'payment-token',
    owner: 'payment-refund',
    status: 'UNKNOWN',
    providerKey: PAYMENT_KEY,
    expiresAt: 1,
    ...overrides,
  };
}

const CUSTOMER_CANCELLED = {
  status: 'CANCELLED',
  cancelReason: '소비자 취소',
  cancellation: { status: 'COMPLETED', reason: '소비자 취소' },
};

/** 결제 문서에 환불 소유 표시를 쓰는 다음 트랜잭션의 커밋 직전에 한 번 끼어든다. */
function beforeRefundClaimCommit(world: World, action: () => void) {
  world.occ.setBeforeCommit(function hook({ writes }) {
    const claims = writes.some(
      (write) => write.kind === 'update' && write.path === PAYMENT && write.data['refundClaim'],
    );
    if (claims) action();
    else world.occ.setBeforeCommit(hook);
  });
}

function rejectCapacityOnce(world: World) {
  world.capacity.reacquireAndConsumeLatePaymentInTransaction.mockRejectedValueOnce(
    new LatePaymentCapacityError('결제 만료 후 회차 한도 마감'),
  );
}

/** 환불 소유 표시를 커밋한 뒤 PortOne 요청이 나가기 전에 프로세스가 죽은 상태를 만든다. */
async function crashAfterClaim(world: World) {
  world.portone.refund.mockImplementationOnce(() => new Promise<void>(() => undefined));
  void world.webhook();
  await waitFor(() => world.portone.refund.mock.calls.length === 1);
  expect(world.marker()).toMatchObject({ status: 'CLAIMED' });
}

function expectRefundedOnly(world: World) {
  expect(world.order()['status']).toBe('CANCELLED');
  expect(world.marker()).toMatchObject({ status: 'REFUNDED' });
  expect(world.payment()?.['status']).not.toBe('PAID');
  expect(world.notices('ORDER_ACCEPTED')).toHaveLength(0);
  expect(new Set(world.keys()).size).toBe(1);
}

describe('확정 환불과 주문 확정의 배타성', () => {
  let offset = 0;

  beforeEach(() => {
    offset = 0;
    const realNow = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('결함 1: 환불했는데 주문이 확정된다', () => {
    it('확정이 먼저 커밋되면 한도 부족으로 환불하려던 시도는 환불하지 않는다', async () => {
      const world = makeWorld(LATE);
      rejectCapacityOnce(world);
      // 첫 시도의 환불 소유권 커밋 직전에 다른 시도가 풀린 한도로 확정한다.
      world.occ.setBeforeCommit(async () => {
        await world.finalization.finalizePaidOrder('order-1', world.paid());
      });

      await expect(
        world.finalization.finalizePaidOrder('order-1', world.paid()),
      ).resolves.toEqual({ ok: true, reason: 'already_processed' });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order()).toMatchObject({ status: 'ACCEPTED' });
      expect(world.order()['finalizationRefund']).toBeUndefined();
      expect(world.payment()).toMatchObject({ status: 'PAID' });
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(0);
    });

    it('환불 소유권이 먼저 커밋되면 겹친 확정은 주문을 확정하지 않는다', async () => {
      const world = makeWorld(LATE);
      let release!: () => void;
      let refunding: Promise<unknown> | undefined;
      world.portone.refund.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = () => {
              world.provider.status = 'CANCELLED';
              resolve();
            };
          }),
      );
      const paid = world.paid();
      // 확정 시도가 커밋하기 직전에 다른 서버의 시도가 환불 소유권을 커밋하고 PortOne 응답을 기다린다.
      world.occ.setBeforeCommit(async () => {
        rejectCapacityOnce(world);
        refunding = world.otherServer.finalizePaidOrder('order-1', paid);
        await waitFor(() => world.portone.refund.mock.calls.length === 1);
      });

      await expect(world.finalization.finalizePaidOrder('order-1', paid)).rejects.toMatchObject({
        status: 503,
      });
      expect(world.order()['status']).toBe('CANCELLED');
      expect(world.payment()).toBeUndefined();

      release();
      await expect(refunding).resolves.toEqual({ ok: false, reason: 'late_payment_refunded' });
      expectRefundedOnly(world);
      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundAmount: TOTAL });
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(1);
    });

    it('UNKNOWN으로 남은 늦은 결제 환불 뒤에 한도가 풀려도 확정하지 않고 같은 키로 환불한다', async () => {
      const world = makeWorld(LATE);
      rejectCapacityOnce(world);
      world.portone.refund.mockRejectedValueOnce(new Error('provider timeout'));
      await expect(world.webhook()).rejects.toThrow('provider timeout');
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(0);

      await expect(world.webhook()).resolves.toEqual({
        ok: false,
        reason: 'late_payment_refunded',
      });

      expectRefundedOnly(world);
      expect(world.keys()).toHaveLength(2);
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(1);
    });

    it('UNKNOWN 금액 불일치 환불 뒤에 같은 결제가 정상 금액으로 판정돼도 확정하지 않는다', async () => {
      const world = makeWorld({ finalizationRefund: marker() });

      await expect(world.webhook()).resolves.toEqual({ ok: false, reason: 'amount_mismatch' });

      expectRefundedOnly(world);
      expect(world.keys()).toEqual([FINALIZATION_KEY]);
      expect(world.order()['cancelReason']).toBe('amount_mismatch');
    });
  });

  describe('결함 2: 같은 결제에 다른 환불 키가 나간다', () => {
    it('취소 주문이라도 확정 환불이 시작된 결제는 PAID로 기록하지 않고 그 키로 끝낸다', async () => {
      const world = makeWorld({
        status: 'CANCELLED',
        cancelReason: '소비자 취소',
        finalizationRefund: marker(),
      });

      await world.webhook();

      expectRefundedOnly(world);
      expect(world.keys()).toEqual([FINALIZATION_KEY]);
      expect(world.payment()).toBeUndefined();
    });

    it.each([
      ['만료된 CLAIMED', { status: 'CLAIMED', expiresAt: 0 }],
      ['UNKNOWN', { status: 'UNKNOWN', expiresAt: 0 }],
    ])('결제 문서의 %s refundClaim을 지나쳐 새 확정 환불 키를 만들지 않는다', async (_n, claim) => {
      // 결제 기록과 PortOne 금액은 같고 주문 금액만 다르다(금액 불일치 경로로 들어온다).
      const world = makeWorld(
        {
          status: 'CANCELLED',
          cancelReason: '소비자 취소',
          cancellation: { status: 'REFUND_FAILED', reason: '소비자 취소' },
        },
        99999,
      );
      world.occ.seed(PAYMENT, {
        id: 'order-1',
        orderId: 'order-1',
        storeId: 'store-1',
        userId: 'user-1',
        status: 'PAID',
        amount: 99999,
        portonePaymentId: 'order-1',
        refundClaim: {
          token: 'payment-token',
          owner: 'payment-refund',
          providerKey: PAYMENT_KEY,
          ...claim,
        },
      });

      await world.webhook();

      expect(world.keys()).toEqual([PAYMENT_KEY]);
      expect(world.order()['finalizationRefund']).toBeUndefined();
      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundClaim: null });
    });

    it('확정 환불 소유권 커밋 직전에 결제 환불이 먼저 시작되면 그 키만 쓴다', async () => {
      const world = makeWorld({ status: 'CANCELLED', cancelReason: '소비자 취소' }, 99999);
      world.occ.setBeforeCommit(async () => {
        await world.occ.firestore.doc(PAYMENT).set({
          id: 'order-1',
          orderId: 'order-1',
          status: 'PAID',
          amount: 99999,
          portonePaymentId: 'order-1',
          refundClaim: {
            token: 'payment-token',
            owner: 'payment-refund',
            status: 'UNKNOWN',
            providerKey: PAYMENT_KEY,
            expiresAt: 0,
          },
        });
      });

      await world.webhook();

      expect(world.keys()).toEqual([PAYMENT_KEY]);
      expect(world.order()['finalizationRefund']).toBeUndefined();
    });

    it('본 결제 환불도 주문에 남은 확정 환불 키를 이어 쓰고 PortOne을 먼저 확인한다', async () => {
      const world = makeWorld({ status: 'ACCEPTED', finalizationRefund: marker() });
      world.occ.seed(PAYMENT, {
        id: 'order-1',
        orderId: 'order-1',
        storeId: 'store-1',
        userId: 'user-1',
        status: 'PAID',
        amount: TOTAL,
        portonePaymentId: 'order-1',
        refundClaim: null,
      });

      await world.refunds.refundByOrderId('order-1', '판매자 취소');

      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
      expect(world.keys()).toEqual([FINALIZATION_KEY]);
      expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
    });

    it('취소 주문 결제 환불을 다른 시도가 처리 중이면 환불 완료로 답하지 않는다', async () => {
      const world = makeWorld({ status: 'CANCELLED', cancelReason: 'payment_failed' });
      await expect(
        (async () => {
          world.portone.refund.mockImplementationOnce(() => new Promise<void>(() => undefined));
          void world.webhook();
          await waitFor(() => world.portone.refund.mock.calls.length === 1);
          return world.webhook();
        })(),
      ).rejects.toMatchObject({ status: 503 });
      expect(world.order()['cancellation']).toBeUndefined();

      offset = 31 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
      expect(new Set(world.keys()).size).toBe(1);
    });

    it('이 버전이 모르는 소유 표시는 덮어쓰지도 새 키로 환불하지도 않고 운영 기록을 남긴다', async () => {
      const unknown = marker({ reason: 'future_reason' });
      const world = makeWorld({ finalizationRefund: unknown }, 99999);

      await expect(world.webhook()).rejects.toMatchObject({ status: 503 });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.marker()).toEqual(unknown);
      expect(world.order()['status']).toBe('PENDING');
      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(1);
    });
  });

  describe('결함 3: 환불 전에 멈추면 주문만 취소되고 돈이 남는다', () => {
    it('금액 불일치: 중단 뒤 5분 안 재전송은 503, 만료 뒤 주기 작업이 같은 키로 끝낸다', async () => {
      const world = makeWorld({}, 99999);
      await crashAfterClaim(world);

      offset = MINUTE;
      await expect(world.webhook()).rejects.toMatchObject({ status: 503 });
      expect(world.order()['status']).toBe('PENDING');
      await world.payments.cleanupPendingOrders();
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.order()['status']).toBe('PENDING');
      expect(world.portone.refund).toHaveBeenCalledTimes(1);

      offset = 6 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expectRefundedOnly(world);
      expect(world.order()['cancelReason']).toBe('amount_mismatch');
      expect(world.keys()).toHaveLength(2);
      expect(world.capacity.releaseReservationInTransaction).toHaveBeenCalledTimes(1);
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(0);
    });

    it('늦은 결제: 중단 뒤 재전송은 안내하지 않고, 자동 마무리 때 손님 안내를 한 번만 보낸다', async () => {
      const world = makeWorld(LATE);
      rejectCapacityOnce(world);
      await crashAfterClaim(world);

      offset = MINUTE;
      await expect(world.webhook()).rejects.toMatchObject({ status: 503 });
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(0);

      offset = 6 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
      offset = 20 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expectRefundedOnly(world);
      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundAmount: TOTAL });
      expect(world.keys()).toHaveLength(2);
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(1);
    });

    it('PortOne 환불은 됐는데 기록 전에 멈춘 경우 다시 요청하지 않고 끝낸다', async () => {
      const world = makeWorld({ ...LATE, finalizationRefund: marker({ status: 'CLAIMED', reason: 'late_capacity_round' }) });
      world.provider.status = 'CANCELLED';

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.marker()).toMatchObject({ status: 'REFUNDED' });
      expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
      expect(world.notices('ORDER_CANCELLED')).toHaveLength(1);
    });

    it.each(['amount_mismatch', 'timeout', 'payment_failed', '소비자 취소'])(
      '이미 %s로 취소된 주문에 남은 만료 확정 환불도 주기 작업이 찾는다',
      async (cancelReason) => {
        const world = makeWorld({
          status: 'CANCELLED',
          cancelReason,
          updatedAt: new Date(Date.now() - 30 * 24 * 60 * MINUTE),
          finalizationRefund: marker({ status: 'CLAIMED' }),
        });

        await world.payments.reconcileCancelledOrderPayments();

        expectRefundedOnly(world);
        expect(world.keys()).toEqual([FINALIZATION_KEY]);
        expect(world.order()['cancelReason']).toBe(cancelReason);
      },
    );

    it('자동 재시도는 상한까지만 하고 운영 기록을 남기며, 그 뒤 결제사 취소 웹훅으로 닫힌다', async () => {
      const world = makeWorld({ finalizationRefund: marker() }, 99999);
      world.portone.refund.mockRejectedValue(new Error('provider down'));

      for (let i = 0; i < AUTO_REFUND_RETRY_LIMIT + 4; i += 1) {
        offset = i * 10 * MINUTE;
        await world.payments.reconcileCancelledOrderPayments();
      }

      expect(world.portone.refund).toHaveBeenCalledTimes(AUTO_REFUND_RETRY_LIMIT);
      expect(new Set(world.keys())).toEqual(new Set([FINALIZATION_KEY]));
      // 실패마다 한 번, 상한에 닿았을 때 한 번. 모두 같은 키라 기록은 하나로 합쳐진다.
      const issues = world.issues('FINALIZATION_REFUND_FAILED');
      expect(issues).toHaveLength(AUTO_REFUND_RETRY_LIMIT + 1);
      expect(new Set(issues.map(([input]) => input.idempotencyKey)).size).toBe(1);
      await world.payments.cleanupPendingOrders();
      expect(world.order()['status']).toBe('PENDING');

      // 사람이 PortOne 콘솔에서 환불하면 결제사 취소 웹훅이 온다.
      world.provider.status = 'CANCELLED';
      await expect(world.webhook('Transaction.Cancelled')).resolves.toEqual({ ok: true });
      expect(world.order()).toMatchObject({ status: 'CANCELLED', cancelReason: 'amount_mismatch' });
      expect(world.marker()).toMatchObject({ status: 'REFUNDED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(AUTO_REFUND_RETRY_LIMIT);
    });

    it('요청 전에 계속 멈춰 실패 기록이 없어도 상한에 닿으면 운영 기록을 한 번 남긴다', async () => {
      const world = makeWorld({
        finalizationRefund: marker({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT }),
      });

      await world.payments.reconcileCancelledOrderPayments();
      offset = 10 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(1);
    });

    it('환불을 끝낸 뒤 주문을 닫기 전에 멈춰도 15분 정리가 환불 없이 주문을 닫는다', async () => {
      const world = makeWorld({ finalizationRefund: marker({ status: 'REFUNDED' }) }, 99999);
      world.provider.status = 'CANCELLED';

      await world.payments.cleanupPendingOrders();

      expect(world.order()['status']).toBe('CANCELLED');
      expect(world.portone.refund).not.toHaveBeenCalled();
    });

    it('한 건의 마무리 실패가 다른 건을 막지 않는다', async () => {
      const world = makeWorld({ ...LATE, finalizationRefund: marker() });
      world.occ.seed('orders/order-0', {
        ...world.order(),
        id: 'order-0',
        finalizationRefund: marker({ expiresAt: 1 }),
      });
      world.portone.getPayment.mockImplementation(async (id) => {
        if (id === 'order-0') throw new Error('조회 실패');
        return world.paid();
      });

      await expect(world.payments.reconcileCancelledOrderPayments()).resolves.toBeUndefined();

      expect(world.marker()).toMatchObject({ status: 'REFUNDED' });
      expect(world.occ.getData('orders/order-0')?.['finalizationRefund']).toMatchObject({
        status: 'UNKNOWN',
      });
    });
  });

  describe('취소가 끝난 주문의 본 결제 환불이 멈춘 경우', () => {
    it('환불 요청 전에 멈추면 재전송이 없어도 10분 작업이 같은 키로 끝낸다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.portone.refund.mockImplementationOnce(() => new Promise<void>(() => undefined));
      void world.webhook();
      await waitFor(() => world.portone.refund.mock.calls.length === 1);
      expect(world.payment()).toMatchObject({ status: 'PAID', refundClaim: { status: 'CLAIMED' } });

      offset = MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.keys()).toHaveLength(1);

      offset = 6 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundClaim: null });
      expect(world.keys()).toHaveLength(2);
      expect(new Set(world.keys()).size).toBe(1);
      expect(world.order()).toMatchObject(CUSTOMER_CANCELLED);
    });

    it('PAID만 기록하고 환불 소유 표시를 남기기 전에 멈춰도 10분 작업이 끝낸다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      const crash = jest
        .spyOn(world.refunds, 'refundByOrderId')
        .mockImplementationOnce(() => new Promise(() => undefined));
      void world.webhook();
      await waitFor(() => crash.mock.calls.length === 1);
      expect(world.payment()).toMatchObject({ status: 'PAID' });

      offset = 6 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundClaim: null });
      expect(world.keys()).toHaveLength(1);
    });

    it('상한까지만 다시 요청하고 운영 기록을 남긴 뒤 더 보지 않는다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(PAYMENT, paidPayment(refundClaim()));
      world.portone.refund.mockRejectedValue(new Error('provider down'));

      for (let i = 0; i < AUTO_REFUND_RETRY_LIMIT + 2; i += 1) {
        offset = i * 10 * MINUTE;
        await world.payments.reconcileCancelledOrderPayments();
      }

      expect(world.keys()).toEqual(Array(AUTO_REFUND_RETRY_LIMIT).fill(PAYMENT_KEY));
      const issues = world.issues('AUTO_REFUND_FAILED');
      expect(issues).toHaveLength(AUTO_REFUND_RETRY_LIMIT + 1);
      expect(new Set(issues.map(([input]) => input.idempotencyKey)).size).toBe(1);

      const reads = world.portone.getPayment.mock.calls.length;
      offset = 200 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.portone.getPayment).toHaveBeenCalledTimes(reads);
    });

    it('요청 전에 계속 멈춰 실패 기록이 없어도 상한에 닿으면 운영 기록을 한 번 남긴다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(
        PAYMENT,
        paidPayment(refundClaim({ status: 'CLAIMED', autoRetryCount: AUTO_REFUND_RETRY_LIMIT })),
      );

      await world.payments.reconcileCancelledOrderPayments();
      offset = 10 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues('AUTO_REFUND_FAILED')).toHaveLength(1);
      expect(world.payment()).toMatchObject({ refundClaim: { providerKey: PAYMENT_KEY } });
    });

    it('마지막 요청이 성공했는데 응답을 잃었으면 넘기기 전에 다시 읽어 닫는다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(PAYMENT, paidPayment(refundClaim({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT })));
      world.provider.status = 'CANCELLED';

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundClaim: null });
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issues('AUTO_REFUND_FAILED')).toHaveLength(0);
    });

    it.each([
      ['취소 소유자가 환불 중', { status: 'CANCELLED', cancellation: { status: 'REFUNDING' } }],
      ['확정된 주문', { status: 'ACCEPTED' }],
    ])('%s이면 10분 작업이 건드리지 않는다', async (_name, order) => {
      const world = makeWorld(order);
      const payment = paidPayment(refundClaim());
      world.occ.seed(PAYMENT, payment);

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.getPayment).not.toHaveBeenCalled();
      expect(world.payment()).toEqual(payment);
    });
  });

  describe('두 환불 표시가 함께 있을 때', () => {
    it.each([
      ['웹훅', (world: World) => world.webhook()],
      ['취소 소유자', (world: World) => world.refunds.refundByOrderId('order-1', '소비자 취소')],
    ])('%s: 유효한 두 키가 다르면 요청하지 않고 운영 기록을 남긴다', async (_name, run) => {
      const world = makeWorld({ ...CUSTOMER_CANCELLED, finalizationRefund: marker() });
      world.occ.seed(PAYMENT, paidPayment(refundClaim()));

      await expect(run(world)).rejects.toMatchObject({ status: 503 });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.payment()).toMatchObject({ refundClaim: { providerKey: PAYMENT_KEY } });
      expect(world.marker()).toMatchObject({ providerKey: FINALIZATION_KEY, status: 'UNKNOWN' });
      expect(world.issues('AUTO_REFUND_FAILED')).toHaveLength(1);
    });

    it('10분 작업도 키가 다르면 요청하지 않고 한 번만 넘긴다', async () => {
      const world = makeWorld({ ...CUSTOMER_CANCELLED, finalizationRefund: marker() });
      world.occ.seed(PAYMENT, paidPayment(refundClaim()));

      await world.payments.reconcileCancelledOrderPayments();
      const issues = world.issueWriter.createOrMergeIssue.mock.calls.length;
      expect(issues).toBeGreaterThan(0);
      offset = 20 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.issueWriter.createOrMergeIssue).toHaveBeenCalledTimes(issues);
    });

    it.each([
      ['웹훅', null, (world: World) => world.webhook()],
      ['웹훅, 결제 환불 표시 있음', refundClaim(), (world: World) => world.webhook()],
      [
        '취소 소유자',
        null,
        (world: World) => world.refunds.refundByOrderId('order-1', '소비자 취소'),
      ],
    ])('%s: 모르는 확정 환불 표시가 있으면 PAID 결제도 환불하지 않는다', async (_name, claim, run) => {
      const unknown = marker({ reason: 'future_reason' });
      const world = makeWorld({ ...CUSTOMER_CANCELLED, finalizationRefund: unknown });
      world.occ.seed(PAYMENT, paidPayment(claim));

      await expect(run(world)).rejects.toMatchObject({ status: 503 });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.marker()).toEqual(unknown);
      expect(world.payment()).toMatchObject({ status: 'PAID', refundClaim: claim });
      expect(world.issueWriter.createOrMergeIssue).toHaveBeenCalledTimes(1);
    });

    it('읽을 수 없는 결제 환불 표시는 새 키로 덮지 않는다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      const claim = { owner: 'payment-refund', providerKey: PAYMENT_KEY };
      world.occ.seed(PAYMENT, paidPayment(claim));

      await expect(world.webhook()).rejects.toMatchObject({ status: 503 });

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.payment()).toMatchObject({ refundClaim: claim });
    });

    it('확정 환불 키를 이어 쓰면 처음 요청의 사유·금액을 그대로 보낸다', async () => {
      const world = makeWorld({
        ...CUSTOMER_CANCELLED,
        finalizationRefund: marker({ reason: 'late_capacity_round' }),
      });
      world.occ.seed(PAYMENT, paidPayment(null));
      world.portone.refund.mockRejectedValueOnce(new Error('provider timeout'));

      await expect(world.refunds.refundByOrderId('order-1', '소비자 취소')).rejects.toThrow(
        'provider timeout',
      );
      await world.refunds.refundByOrderId('order-1', '운영 재시도');

      const body = ['order-1', TOTAL, '결제 만료 후 회차 한도 마감', FINALIZATION_KEY];
      expect(world.portone.refund.mock.calls).toEqual([body, body]);
    });

    it('본 결제 환불을 다른 호출자가 이어받아도 같은 키에는 처음 사유를 보낸다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(PAYMENT, paidPayment(null));
      world.portone.refund.mockRejectedValueOnce(new Error('provider timeout'));

      await expect(world.refunds.refundByOrderId('order-1', '소비자 취소')).rejects.toThrow();
      await world.refunds.refundByOrderId('order-1', '운영 재시도');

      expect(world.portone.refund.mock.calls.map((call) => call[2])).toEqual([
        '소비자 취소',
        '소비자 취소',
      ]);
      expect(new Set(world.keys()).size).toBe(1);
    });
  });

  describe('읽을 수 없는 확정 환불 표시', () => {
    it('만료된 50건이 정상 건을 밀어내지 않고, 원본을 지킨 채 한 번만 넘긴다', async () => {
      const world = makeWorld({ ...LATE, finalizationRefund: marker() });
      const unknown = marker({ reason: 'future_reason', expiresAt: 1 });
      for (let i = 0; i < 50; i += 1) {
        world.occ.seed(`orders/old-${i}`, {
          ...world.order(),
          id: `old-${i}`,
          finalizationRefund: unknown,
        });
      }

      await world.payments.reconcileCancelledOrderPayments();
      offset = 10 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
      offset = 20 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.marker()).toMatchObject({ status: 'REFUNDED' });
      expect(world.occ.getData('orders/old-0')?.['finalizationRefund']).toMatchObject(unknown);
      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(50);
    });

    it.each([
      ['다른 status', { status: 'PROCESSING' }],
      ['status 없음', { status: null }],
    ])('%s 표시가 있는 PENDING 주문도 정리나 10분 작업이 한 번 넘긴다', async (_name, old) => {
      const world = makeWorld({ finalizationRefund: marker(old) });

      for (let i = 0; i < 2; i += 1) {
        offset = i * 10 * MINUTE;
        await world.payments.cleanupPendingOrders();
        await world.payments.reconcileCancelledOrderPayments();
      }

      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(1);
      expect(world.marker()).toMatchObject(marker({ ...old, expiresAt: expect.any(Number) }));
      expect(world.order()['status']).toBe('PENDING');
      expect(world.portone.refund).not.toHaveBeenCalled();
    });
  });

  describe('응답을 잃은 완료', () => {
    it('마지막 자동 요청이 성공했는데 응답을 잃으면 넘기기 전에 다시 읽어 주문을 닫는다', async () => {
      const world = makeWorld(
        { finalizationRefund: marker({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT - 1 }) },
        99999,
      );
      world.portone.refund.mockImplementationOnce(async () => {
        world.provider.status = 'CANCELLED';
        throw new Error('response lost');
      });
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.order()['status']).toBe('PENDING');

      offset = 10 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expectRefundedOnly(world);
      expect(world.order()['cancelReason']).toBe('amount_mismatch');
      expect(world.keys()).toHaveLength(1);
    });

    it('상한 뒤 마지막 조회가 실패하면 운영 기록으로 넘긴다', async () => {
      const world = makeWorld({
        finalizationRefund: marker({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT }),
      });
      world.portone.getPayment.mockRejectedValue(new Error('조회 실패'));

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(1);
      expect(world.marker()['autoRetryExhaustedAt']).toBeDefined();
    });

    it('금액 불일치 환불 완료 커밋의 응답을 잃어도 취소 사유는 amount_mismatch다', async () => {
      const world = makeWorld({}, 99999);
      const run = world.occ.firestore.runTransaction;
      jest.spyOn(world.occ.firestore, 'runTransaction').mockImplementation(async (callback) => {
        const result = await run(callback);
        if (world.marker()?.['status'] === 'REFUNDED' && world.order()['status'] === 'PENDING') {
          throw new Error('commit response lost');
        }
        return result;
      });
      await expect(world.webhook()).rejects.toThrow('commit response lost');
      jest.mocked(world.occ.firestore.runTransaction).mockImplementation(run);

      await world.payments.cleanupPendingOrders();

      expectRefundedOnly(world);
      expect(world.order()['cancelReason']).toBe('amount_mismatch');
    });

    it.each([
      ['끝내지 않았으면 처리 중', { 'refundClaim.token': 'other-token' }, 'claim_in_flight'],
      ['이미 끝냈으면 완료', { status: 'CANCELLED', refundClaim: null }, 'handled'],
    ])('본 결제 환불 중 소유권을 잃었을 때 새 소유자가 %s로 답한다', async (_name, patch, expected) => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(PAYMENT, paidPayment(null));
      world.portone.refund.mockImplementationOnce(async () => {
        world.occ.updateOutsideTransaction(PAYMENT, patch);
      });

      await expect(world.refunds.refundByOrderId('order-1', '소비자 취소')).resolves.toBe(expected);
    });
  });

  describe('자동 환불 여부는 소유권 트랜잭션에서 최신 주문으로 정한다', () => {
    const REFUNDING = { status: 'REFUNDING', reason: '관리자 환불' };

    it('10분 이어받기: 그 사이 취소 소유자가 REFUNDING을 잡으면 아무것도 쓰지 않는다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      const payment = paidPayment(refundClaim());
      world.occ.seed(PAYMENT, payment);
      beforeRefundClaimCommit(world, () =>
        world.occ.updateOutsideTransaction(ORDER, { cancellation: REFUNDING }),
      );

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.payment()).toEqual(payment);
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order()['cancellation']).toEqual(REFUNDING);
    });

    it('늦은 결제 확인: 그 사이 취소 소유자가 REFUNDING을 잡으면 환불하지 않는다', async () => {
      const world = makeWorld({ status: 'CANCELLED', cancelReason: 'payment_failed' });
      beforeRefundClaimCommit(world, () =>
        world.occ.updateOutsideTransaction(ORDER, { cancellation: REFUNDING }),
      );

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.payment()).toMatchObject({ status: 'PAID', refundClaim: { status: 'READY' } });
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order()['cancellation']).toEqual(REFUNDING);
    });

    it('관리자 환불: 다른 시도가 환불을 처리 중이면 취소를 끝내지 않고 기존 처리 중 응답을 준다', async () => {
      const world = makeWorld({ status: 'ACCEPTED', schemaVersion: 1, roundId: null });
      world.occ.seed(
        PAYMENT,
        paidPayment(refundClaim({ status: 'CLAIMED', expiresAt: Date.now() + MINUTE })),
      );
      const admin = new AdminService(
        world.occ.firestore as never,
        world.payments,
        { cancelSettlement: jest.fn() } as never,
        {} as never,
        { logAdmin: jest.fn() } as never,
      );

      await expect(admin.forceRefund('order-1', {}, 'admin-1')).rejects.toMatchObject({
        status: 409,
        message: '주문 환불이 이미 처리 중입니다.',
      });
      expect(world.order()).toMatchObject({
        status: 'ACCEPTED',
        cancellation: { status: 'REFUND_FAILED' },
      });

      offset = 6 * MINUTE;
      await admin.forceRefund('order-1', {}, 'admin-1');
      expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
      expect(world.order()).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      expect(world.keys()).toEqual([PAYMENT_KEY]);
    });

    it('READY를 넘겨받으면 호출자 옵션과 상관없이 PortOne을 먼저 읽는다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(PAYMENT, paidPayment(refundClaim({ status: 'READY' })));
      world.provider.status = 'CANCELLED';

      await expect(world.refunds.refundByOrderId('order-1', '취소')).resolves.toBe('handled');

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.payment()).toMatchObject({ status: 'CANCELLED', refundClaim: null });
    });

    it.each(['payment_failed', 'timeout'])(
      '%s 취소 주문: 사람에게 넘긴 환불을 같은 실행의 늦은 결제 확인이 다시 요청하지 않는다',
      async (cancelReason) => {
        const world = makeWorld({ status: 'CANCELLED', cancelReason });
        world.capacity.reacquireAndConsumeLatePaymentInTransaction.mockRejectedValue(
          new LatePaymentCapacityError('결제 만료 후 회차 한도 마감'),
        );
        world.occ.seed(
          PAYMENT,
          paidPayment(refundClaim({ autoRetryCount: AUTO_REFUND_RETRY_LIMIT })),
        );

        for (const at of [0, 40, 80]) {
          offset = at * MINUTE;
          await world.payments.reconcileCancelledOrderPayments();
        }

        expect(world.portone.refund).not.toHaveBeenCalled();
        expect(world.issues('AUTO_REFUND_FAILED')).toHaveLength(1);

        // 웹훅은 명시적 호출이라 계속 환불할 수 있다.
        await world.webhook();
        expect(world.keys()).toEqual([PAYMENT_KEY]);
        expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
      },
    );

    it('한 번 실행에 정확히 50건까지만 처리한다', async () => {
      const world = makeWorld();
      for (let i = 0; i < 60; i += 1) {
        const id = `many-${i}`;
        world.occ.seed(`orders/${id}`, { ...CUSTOMER_CANCELLED, id });
        world.occ.seed(
          `payments/${id}`,
          paidPayment(refundClaim(), { id, orderId: id, portonePaymentId: id }),
        );
      }
      world.portone.getPayment.mockImplementation(
        async (id) => ({ id, status: 'PAID', amount: { total: TOTAL } }) as never,
      );

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.refund).toHaveBeenCalledTimes(50);
    });
  });

  // docs/specs/api/payments.md §9 표의 직접 증거.
  describe('본 결제 환불 표시 상태별 처리', () => {
    const LIVE = Number.MAX_SAFE_INTEGER;
    const auto = { verifyProviderFirst: true, autoRetryLimit: AUTO_REFUND_RETRY_LIMIT };
    const claimed = { status: 'CLAIMED' };
    const sameKey = { reads: 1, keys: [PAYMENT_KEY] };
    const untouched = { reads: 0, keys: [], issues: 0 };
    it.each([
      ['없음', '명시', null, {}, { result: 'handled', reads: 0, keys: [expect.any(String)] }],
      ['없음', '자동', null, {}, { result: 'handled', reads: 1, keys: [expect.any(String)] }],
      ['READY', '명시', { status: 'READY', expiresAt: LIVE }, {}, { result: 'handled', ...sameKey }],
      ['READY', '자동', { status: 'READY', expiresAt: LIVE }, {}, { result: 'handled', ...sameKey }],
      ['CLAIMED 유효', '명시', { ...claimed, expiresAt: LIVE }, {}, { result: 'claim_in_flight', ...untouched }],
      ['CLAIMED 유효', '자동', { ...claimed, expiresAt: LIVE }, {}, { result: 'claim_in_flight', ...untouched }],
      ['CLAIMED 만료', '명시', claimed, {}, { result: 'handled', ...sameKey }],
      ['CLAIMED 만료', '자동', claimed, {}, { result: 'handled', ...sameKey }],
      ['UNKNOWN 5분 안', '명시', { expiresAt: LIVE }, {}, { result: 'handled', ...sameKey }],
      ['UNKNOWN 5분 안', '자동', { expiresAt: LIVE }, {}, { result: 'claim_in_flight', ...untouched }],
      ['UNKNOWN', '명시', {}, {}, { result: 'handled', ...sameKey }],
      ['UNKNOWN', '자동', {}, {}, { result: 'handled', ...sameKey }],
      ['중단됨', '명시', { autoRetryExhaustedAt: 1 }, {}, { result: 'handled', ...sameKey }],
      ['중단됨', '자동', { autoRetryExhaustedAt: 1 }, {}, { result: 'auto_retry_stopped', ...untouched }],
      ['모름 5분 안', '명시', { status: 'NEW', expiresAt: LIVE }, {}, { result: 'claim_in_flight', ...untouched }],
      ['모름 5분 안', '자동', { status: 'NEW', expiresAt: LIVE }, {}, { result: 'claim_in_flight', ...untouched }],
      ['모름', '명시', { status: 'NEW' }, {}, { result: 503, reads: 0, keys: [], issues: 1 }],
      ['모름', '자동', { status: 'NEW' }, {}, { result: 'auto_retry_stopped', reads: 0, keys: [], issues: 1 }],
      ['키 충돌', '명시', {}, { finalizationRefund: marker() }, { result: 503, reads: 0, keys: [], issues: 1 }],
      ['키 충돌', '자동', {}, { finalizationRefund: marker() }, { result: 'auto_retry_stopped', reads: 0, keys: [], issues: 1 }],
    ] as Array<[string, string, Data | null, Data, Data]>)(
      '%s · %s 호출',
      async (_state, mode, claim, order, expected) => {
        const world = makeWorld({ ...CUSTOMER_CANCELLED, ...order });
        world.occ.seed(PAYMENT, paidPayment(claim && refundClaim(claim)));

        const result = await world.refunds
          .refundByOrderId('order-1', '취소', mode === '자동' ? auto : {})
          .catch((error: { status: number }) => error.status);

        expect({
          result,
          reads: world.portone.getPayment.mock.calls.length,
          keys: world.keys(),
          issues: world.issues('AUTO_REFUND_FAILED').length,
        }).toEqual({ issues: 0, ...expected });
      },
    );

    it('옛 형식(status·owner 없음)은 CLAIMED로 읽는다', async () => {
      const world = makeWorld(CUSTOMER_CANCELLED);
      world.occ.seed(PAYMENT, paidPayment({ token: 'old', expiresAt: 1 }));

      await expect(world.refunds.refundByOrderId('order-1', '취소')).resolves.toBe('handled');
      expect(world.portone.getPayment).toHaveBeenCalledTimes(1);
    });

    it('범위 조회는 null·없는 필드·다른 형식의 값을 찾지 않는다', async () => {
      const { firestore, seed } = createOccFirestore();
      [null, undefined, '1', new Date(1), 1].forEach((value, i) => seed(`t/${i}`, { value }));

      const at = async (operator: string, value: unknown) =>
        (await firestore.collection('t').where('value', operator, value).get()).docs.map(
          (doc: { id: string }) => doc.id,
        );
      expect(await at('<=', 5)).toEqual(['4']);
      expect(await at('>=', 0)).toEqual(['4']);
      expect(await at('<=', new Date(5))).toEqual(['3']);
    });
  });

  describe('호출자별 처리 중 응답', () => {
    it('손님 결제 확인은 처리 중인 환불을 오류로 드러내지 않는다', async () => {
      const world = makeWorld({}, 99999);
      await crashAfterClaim(world);

      await expect(world.payments.checkOrderPayment('order-1', 'user-1')).resolves.toEqual({
        status: 'PENDING',
        result: 'finalized',
      });
      expect(world.order()['status']).toBe('PENDING');
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    });

    it.each(['Transaction.Failed', 'Transaction.Cancelled'])(
      '환불 요청이 진행 중일 때 온 %s 웹훅은 주문을 먼저 취소하지 않는다',
      async (type) => {
        const world = makeWorld({}, 99999);
        await crashAfterClaim(world);

        await expect(world.webhook(type)).resolves.toEqual({ ok: true });

        expect(world.order()['status']).toBe('PENDING');
        expect(world.marker()).toMatchObject({ status: 'CLAIMED' });
      },
    );

    it('예전에 확정과 겹쳐 확정 주문에 남은 UNKNOWN 표시는 환불하지 않고 사람에게 한 번 넘긴다', async () => {
      const world = makeWorld({ status: 'ACCEPTED', finalizationRefund: marker() });

      await world.payments.reconcileCancelledOrderPayments();
      offset = 10 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();

      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.order()['status']).toBe('ACCEPTED');
      expect(world.issues('FINALIZATION_REFUND_FAILED')).toHaveLength(1);
    });
  });
});
