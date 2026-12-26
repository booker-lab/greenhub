import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { createRoundPaymentWorld } from '../../test/helpers/round-payment-world';
import { closeFinishedRefundIssue } from './_lib/finished-refund-issue';
import { PaymentsService } from './payments.service';

// 환불이 끝나면 그 결제의 열린 환불 실패 기록(AUTO_REFUND_FAILED)을 까닭과 함께 닫는다.

type Data = Record<string, any>;

const ISSUE = 'operationIssues/issue-1';

function seedFinished(overrides: { issue?: Data; order?: Data; payment?: Data } = {}) {
  const occ = createOccFirestore();
  occ.seed(ISSUE, {
    id: 'issue-1',
    type: 'AUTO_REFUND_FAILED',
    status: 'OPEN',
    orderId: 'order-1',
    paymentId: 'order-1',
    actions: [],
    ...overrides.issue,
  });
  occ.seed('orders/order-1', {
    id: 'order-1',
    status: 'CANCELLED',
    cancellation: { status: 'COMPLETED' },
    ...overrides.order,
  });
  occ.seed('payments/order-1', {
    id: 'order-1',
    orderId: 'order-1',
    status: 'CANCELLED',
    refundedAt: new Date(),
    ...overrides.payment,
  });
  const close = () => closeFinishedRefundIssue(occ.firestore as never, 'issue-1');
  return { occ, close };
}

describe('끝난 환불의 기록 닫기', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('본 결제가 환불되고 주문 취소가 끝났으면 까닭을 남기고 닫는다', async () => {
    const earlier = { method: 'MANUAL', memo: '확인함' };
    const { occ, close } = seedFinished({ issue: { resolutionHistory: [earlier] } });
    await expect(close()).resolves.toBe(true);
    const resolution = {
      method: 'AUTO',
      reason: '환불이 끝난 것을 확인해 자동으로 닫음',
      resolvedAt: expect.anything(),
    };
    expect(occ.getData(ISSUE)).toMatchObject({
      status: 'RESOLVED',
      resolvedAt: expect.anything(),
      resolution,
      resolutionHistory: [earlier, resolution],
    });
    await expect(close()).resolves.toBe(false);
  });

  it.each<[string, Parameters<typeof seedFinished>[0]]>([
    ['다른 종류의 기록', { issue: { type: 'FINALIZATION_REFUND_FAILED' } }],
    ['사람이 닫은 기록', { issue: { status: 'RESOLVED', resolution: { method: 'MANUAL' } } }],
    ['운영자가 조치하는 중인 기록', { issue: { actionClaim: { expiresAt: Date.now() + 60_000 } } }],
    ['다른 주문의 결제를 가리키는 기록', { payment: { orderId: 'order-2' } }],
    ['아직 환불되지 않은 결제', { payment: { status: 'PAID', refundedAt: null } }],
    ['취소가 끝나지 않은 주문', { order: { cancellation: { status: 'LOCAL_FAILED' } } }],
    ['취소되지 않은 주문', { order: { status: 'ACCEPTED', cancellation: null } }],
  ])('%s이면 그대로 둔다', async (_label, overrides) => {
    const { occ, close } = seedFinished(overrides);
    const before = occ.getData(ISSUE);
    await expect(close()).resolves.toBe(false);
    expect(occ.getData(ISSUE)).toEqual(before);
  });

  it('정산 정리가 남았으면 두고, 끝나면 닫는다', async () => {
    const { occ, close } = seedFinished();
    occ.seed('settlements/order-1', { id: 'order-1', status: 'pending' });
    await expect(close()).resolves.toBe(false);
    occ.seed('settlements/order-1', { id: 'order-1', status: 'cancelled' });
    await expect(close()).resolves.toBe(true);
  });

  it('재배송비 기록은 그 재배송비가 환불됐는지로 정한다', async () => {
    const { occ, close } = seedFinished({
      issue: { paymentId: null, chargeId: 'charge-1' },
      order: { status: 'DELIVERED', cancellation: null },
    });
    occ.seed('orderCharges/charge-1', { id: 'charge-1', orderId: 'order-1', status: 'PAID' });
    await expect(close()).resolves.toBe(false);
    occ.seed('orderCharges/charge-1', { id: 'charge-1', orderId: 'order-1', status: 'REFUNDED' });
    await expect(close()).resolves.toBe(true);
  });

  it('10분 작업은 환불을 끝낸 요청이 닫지 못한 기록을 닫는다', async () => {
    const { occ } = seedFinished();
    const payments = new PaymentsService(
      occ.firestore as never,
      { getPayment: jest.fn(), refund: jest.fn() } as never,
      {} as never,
      {} as never,
      { isOrderChargePaymentId: () => false } as never,
      {} as never,
    );
    await payments.reconcileCancelledOrderPayments();
    expect(occ.getData(ISSUE)).toMatchObject({
      status: 'RESOLVED',
      resolution: { method: 'AUTO' },
    });
  });

  it('실패한 취소를 다시 시도해 환불을 끝낸 요청이 기록을 바로 닫는다', async () => {
    const world = createRoundPaymentWorld();
    const orderId = await world.placePaidOrder();
    const cancel = () => world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
    await expect(cancel()).rejects.toThrow('timeout');
    expect(world.issues('AUTO_REFUND_FAILED')).toMatchObject([{ status: 'OPEN' }]);

    await cancel();

    expect(world.order(orderId)).toMatchObject({ status: 'CANCELLED' });
    expect(world.issues('AUTO_REFUND_FAILED')).toMatchObject([
      { status: 'RESOLVED', resolution: { method: 'AUTO' } },
    ]);
  });

  it('다른 시도가 환불을 끝낸 뒤 도착한 실패는 닫힌 기록을 다시 열지 않는다', async () => {
    const world = createRoundPaymentWorld();
    const orderId = await world.placePaidOrder();
    const cancel = () => world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
    await expect(cancel()).rejects.toThrow('timeout');

    let failLate: (error: Error) => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      world.portone.refund.mockImplementationOnce(() => {
        resolve();
        return new Promise((_resolve, reject) => {
          failLate = reject;
        });
      });
    });
    const late = cancel().catch((error: Error) => error);
    await started;
    // 앞 시도의 소유 기한이 지나 다른 요청이 이어받아 끝낸다.
    const realNow = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + 6 * 60_000);
    await cancel();
    const closed = world.issues('AUTO_REFUND_FAILED');
    expect(closed).toMatchObject([{ status: 'RESOLVED', resolution: { method: 'AUTO' } }]);
    world.opsAlerts.send.mockClear();

    failLate(new Error('late timeout'));
    await late;

    expect(world.issues('AUTO_REFUND_FAILED')).toEqual(closed);
    expect(world.opsAlerts.send).not.toHaveBeenCalled();
  });

  it('닫힌 뒤에도 환불되지 않은 결제가 다시 실패하면 기록을 다시 연다', async () => {
    const world = createRoundPaymentWorld();
    const orderId = await world.placePaidOrder();
    const cancel = () => world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
    await expect(cancel()).rejects.toThrow('timeout');
    const [issue] = world.issues('AUTO_REFUND_FAILED');
    world.occ.seed(`operationIssues/${issue['id']}`, { ...issue, status: 'RESOLVED' });

    world.portone.refund.mockRejectedValueOnce(new Error('timeout'));
    await expect(cancel()).rejects.toThrow('timeout');
    expect(world.issues('AUTO_REFUND_FAILED')).toMatchObject([{ status: 'OPEN' }]);
  });
});
