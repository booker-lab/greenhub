// 이미 CANCELLED인 회차 주문에 본 결제가 늦게 확정된 경우. 취소 표시가 진행 중이면 본 결제 자동 작업이
// 환불하지 않으므로, 환불 전에 REFUNDING을 남겨 멈춘 취소 알림이 찾게 한다.
// 결제 확정·환불·취소·10분 작업·운영 기록은 실제 서비스를 쓰고 Firestore(OCC fake)·PortOne·알림만 가짜다.

import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OrderChargePaymentService } from '../payments/order-charge-payment.service';
import { PaymentFinalizationService } from '../payments/payment-finalization.service';
import { PaymentRefundService } from '../payments/payment-refund.service';
import { PaymentsService } from '../payments/payments.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

type Data = Record<string, any>;

const MINUTE = 60_000;
const TOTAL = 30000;
const ORDER = 'orders/order-1';
const PAYMENT = 'payments/order-1';
const REASON = '원래 취소 사유';

let offset = 0;

function makeWorld(cancellation: Data | null, options: { payment?: 'PAID'; charge?: 'PAID' } = {}) {
  const occ = createOccFirestore();
  occ.seed(ORDER, {
    id: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    schemaVersion: 2,
    roundId: 'round-1',
    status: 'CANCELLED',
    totalAmount: TOTAL,
    ...(cancellation ? { cancellation } : {}),
  });
  if (options.payment) {
    occ.seed(PAYMENT, {
      id: 'order-1',
      orderId: 'order-1',
      storeId: 'store-1',
      userId: 'user-1',
      status: 'PAID',
      amount: TOTAL,
      portonePaymentId: 'order-1',
      refundClaim: {
        token: 'ready',
        owner: 'payment-refund',
        status: 'READY',
        providerKey: 'ghr-payment-refund-ready',
        expiresAt: Date.now() - 1,
      },
    });
  }
  if (options.charge) {
    occ.seed('orderCharges/charge-1', {
      id: 'charge-1',
      orderId: 'order-1',
      storeId: 'store-1',
      type: 'REDELIVERY_FEE',
      status: 'PAID',
      amount: 3000,
      portonePaymentId: 'order-charge-charge-1',
    });
  }
  const amounts: Data = { 'order-1': TOTAL, 'order-charge-charge-1': 3000 };
  const cancelled = new Set<string>();
  const portone = {
    getPayment: jest.fn(async (id: string) => ({
      id,
      status: cancelled.has(id) ? 'CANCELLED' : 'PAID',
      amount: { total: amounts[id] },
      method: { type: 'CARD' },
      transactionId: 'tx-1',
    })),
    refund: jest.fn(async (id: string, ..._rest: unknown[]) => {
      cancelled.add(id);
    }),
  };
  const firestore = occ.firestore as never;
  const issueWriter = new OperationIssueWriterService(firestore);
  const retention = { saveRecord: jest.fn().mockResolvedValue({}) } as never;
  const capacity = {
    releaseForOrderCancellationInTransaction: jest.fn().mockResolvedValue({}),
  } as never;
  const refunds = new PaymentRefundService(firestore, portone as never, issueWriter, retention);
  const payments = new PaymentsService(
    firestore,
    portone as never,
    new PaymentFinalizationService(
      firestore,
      portone as never,
      { sendToUser: jest.fn().mockResolvedValue(undefined) } as never,
      { log: jest.fn().mockResolvedValue(undefined) } as never,
      capacity,
      issueWriter,
      retention,
      refunds,
    ),
    refunds,
    new OrderChargePaymentService(firestore, portone as never, issueWriter),
    issueWriter,
  );
  const settlements = { cancelSettlement: jest.fn().mockResolvedValue({}) };
  const lifecycle = new RoundOrderLifecycleService(
    firestore,
    payments,
    settlements as never,
    capacity,
  );
  return {
    occ,
    portone,
    refunds,
    payments,
    lifecycle,
    settlements,
    cancel: () =>
      lifecycle.cancelForRound({
        storeId: 'store-1',
        orderId: 'order-1',
        expectedStatus: 'CANCELLED',
        reason: '다시 시도한 사유',
      }),
    confirmPayment: () =>
      payments.handleWebhook({ type: 'Transaction.Paid', data: { paymentId: 'order-1' } } as never),
    job: () => payments.reconcileCancelledOrderPayments(),
    order: () => occ.getData(ORDER) as Data,
    payment: () => occ.getData(PAYMENT) as Data,
    stalledIssues: () =>
      (occ.listData('operationIssues/') as Data[]).filter(
        (issue) => issue['type'] === 'ORDER_CANCELLATION_STALLED',
      ),
  };
}

type World = ReturnType<typeof makeWorld>;

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setImmediate(resolve));
  expect(check()).toBe(true);
}

/** 본 결제 환불을 시작하려는 요청이 모두 그 자리에서 멈춘다. */
function crashOnRefund(world: World) {
  return jest
    .spyOn(world.refunds, 'refundByOrderId')
    .mockImplementation(() => new Promise(() => undefined));
}

async function expectAlertedOnce(world: World) {
  offset = 80 * MINUTE;
  await world.job();
  offset += 10 * MINUTE;
  await world.job();
  expect(world.stalledIssues()).toHaveLength(1);
  // 본 결제 자동 환불 대상은 넓히지 않는다. 사람이 확인하고 이어 간다.
  expect(world.portone.refund).not.toHaveBeenCalled();
}

beforeEach(() => {
  offset = 0;
  const realNow = Date.now.bind(Date);
  jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('이미 CANCELLED인 회차 주문에 늦게 확정된 본 결제', () => {
  const inProgress = ['LOCAL_FAILED', 'LOCAL_PENDING', 'REFUND_FAILED'];

  it.each(inProgress)('%s: 결제 확정과 취소 재시도가 함께 멈춰도 멈춘 취소로 한 번 알린다', async (status) => {
    const world = makeWorld({ status, reason: REASON, updatedAt: '2026-12-01T00:00:00.000Z' });
    const crash = crashOnRefund(world);
    // 취소 재시도가 주문을 읽은 뒤, 완료를 판단하기 전에 결제가 확정되고 그 요청은 환불 전에 멈춘다.
    const lifecycle = world.lifecycle as unknown as {
      applyLocalCancellation: (input: unknown) => Promise<unknown>;
    };
    const apply = lifecycle.applyLocalCancellation.bind(world.lifecycle);
    jest.spyOn(lifecycle, 'applyLocalCancellation').mockImplementationOnce(async (input) => {
      void world.confirmPayment();
      await waitFor(() => crash.mock.calls.length === 1);
      return apply(input);
    });
    void world.cancel();
    await waitFor(() => crash.mock.calls.length === 2);

    expect(world.payment()).toMatchObject({ status: 'PAID', refundClaim: { status: 'READY' } });
    expect(world.order()).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'REFUNDING', reason: REASON },
    });
    await expectAlertedOnce(world);

    crash.mockRestore();
    await world.cancel();
    expect(world.order()).toMatchObject({ cancellation: { status: 'COMPLETED' } });
    expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
    expect(world.settlements.cancelSettlement).toHaveBeenCalledTimes(1);
  });

  it.each(inProgress)('%s: 처음부터 본 결제가 PAID여도 환불 전에 표시를 남긴다', async (status) => {
    const world = makeWorld(
      { status, reason: REASON, updatedAt: '2026-12-01T00:00:00.000Z' },
      { payment: 'PAID' },
    );
    const crash = crashOnRefund(world);
    void world.cancel();
    await waitFor(() => crash.mock.calls.length === 1);

    expect(world.order()).toMatchObject({
      cancellation: { status: 'REFUNDING', reason: REASON },
    });
    await expectAlertedOnce(world);
  });

  it('환불이 실패하면 REFUNDING으로 남고, 다시 누르면 같은 시도로 이어서 완료한다', async () => {
    const world = makeWorld({ status: 'LOCAL_FAILED', reason: REASON }, { payment: 'PAID' });
    world.portone.refund.mockRejectedValue(new Error('PortOne 응답 없음'));

    await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
    const marked = world.order()['cancellation'];
    expect(marked).toMatchObject({ status: 'REFUNDING', reason: REASON });
    offset = 80 * MINUTE;
    await world.job();
    await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
    // 이미 REFUNDING이면 다시 쓰지 않아 같은 시도에 운영 기록이 또 생기지 않는다.
    expect(world.order()['cancellation']).toEqual(marked);
    offset += 80 * MINUTE;
    await world.job();
    expect(world.stalledIssues()).toHaveLength(1);

    world.portone.refund.mockResolvedValue(undefined);
    await world.cancel();
    expect(world.order()).toMatchObject({ cancellation: { status: 'COMPLETED' } });
    expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
  });

  it.each([
    ['COMPLETED', { status: 'COMPLETED', reason: REASON }],
    ['취소 표시 없음', null],
    ['확정 환불이 소유한 REFUND_FAILED', { status: 'REFUND_FAILED', owner: 'payment-finalization' }],
  ])('%s: 본 결제 자동 작업이 맡으므로 REFUNDING으로 바꾸지 않는다', async (_name, cancellation) => {
    const world = makeWorld(cancellation, { payment: 'PAID' });
    const crash = crashOnRefund(world);
    void world.cancel();
    await waitFor(() => crash.mock.calls.length === 1);
    expect(world.order()['cancellation'] ?? null).toEqual(cancellation);

    crash.mockRestore();
    await world.job();
    expect(world.payment()).toMatchObject({ status: 'CANCELLED' });
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
  });

  it('재배송비만 남았으면 취소 표시를 되돌리지 않고 10분 작업이 이어받는다', async () => {
    const cancellation = { status: 'LOCAL_FAILED', reason: REASON };
    const world = makeWorld(cancellation, { charge: 'PAID' });
    world.portone.refund.mockRejectedValueOnce(new Error('PortOne 응답 없음'));

    await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
    expect(world.order()['cancellation']).toEqual(cancellation);

    offset = 10 * MINUTE;
    await world.job();
    expect(world.occ.getData('orderCharges/charge-1')).toMatchObject({ status: 'REFUNDED' });
  });
});
