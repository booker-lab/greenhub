import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { closeFinishedLookupIssue } from './_lib/finished-lookup-issue';
import { PaymentsService } from './payments.service';

// 결제사가 멈춘 동안 열린 조회 실패 기록(PAYMENT_LOOKUP_FAILED)을 그 뒤 결제사 확인이 끝났으면 닫는다.

type Data = Record<string, any>;

const ISSUE = 'operationIssues/issue-1';

function seed(overrides: { issue?: Data; order?: Data; payment?: Data } = {}) {
  const occ = createOccFirestore();
  occ.seed(ISSUE, {
    id: 'issue-1',
    type: 'PAYMENT_LOOKUP_FAILED',
    status: 'OPEN',
    orderId: 'order-1',
    paymentId: 'order-1',
    idempotencyKey: 'payment-lookup-failed:order-1',
    actions: [],
    ...overrides.issue,
  });
  occ.seed('orders/order-1', { id: 'order-1', status: 'ACCEPTED', ...overrides.order });
  if (overrides.payment) {
    occ.seed('payments/order-1', { id: 'order-1', orderId: 'order-1', ...overrides.payment });
  }
  return { occ, close: () => closeFinishedLookupIssue(occ.firestore as never, 'issue-1') };
}

const customerCancelled = {
  status: 'CANCELLED',
  cancelReason: '고객 요청',
  cancelledBeforePaymentAt: new Date(),
};

const amountMismatch = (status: string) => ({
  status: 'CANCELLED',
  cancelReason: 'amount_mismatch',
  finalizationRefund: {
    owner: 'payment-finalization',
    reason: 'amount_mismatch',
    token: 'token-1',
    status,
    expiresAt: 0,
  },
});

describe('끝난 결제 조회의 기록 닫기', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it.each<[string, Parameters<typeof seed>[0]]>([
    ['결제가 확정된 주문', {}],
    [
      '결제 없이 시간이 지나 닫힌 주문',
      { order: { status: 'CANCELLED', cancelReason: 'timeout' } },
    ],
    [
      '손님이 취소했고 늦은 결제를 환불한 주문',
      { order: customerCancelled, payment: { status: 'CANCELLED', refundedAt: new Date() } },
    ],
    ['금액이 달라 확정하지 않고 환불을 끝낸 주문', { order: amountMismatch('REFUNDED') }],
  ])('%s이면 까닭을 남기고 닫는다', async (_label, overrides) => {
    const { occ, close } = seed(overrides);
    await expect(close()).resolves.toBe(true);
    expect(occ.getData(ISSUE)).toMatchObject({
      status: 'RESOLVED',
      resolution: { method: 'AUTO', reason: '결제사 확인이 끝난 것을 보고 자동으로 닫음' },
    });
    await expect(close()).resolves.toBe(false);
  });

  it.each<[string, Parameters<typeof seed>[0]]>([
    ['아직 결제를 확인하는 주문', { order: { status: 'PENDING' } }],
    ['손님이 취소했고 결제 기록이 없는 주문', { order: customerCancelled }],
    [
      '손님이 취소했지만 환불되지 않은 결제',
      { order: customerCancelled, payment: { status: 'PAID' } },
    ],
    ['취소가 끝나지 않은 주문', { order: { cancellation: { status: 'LOCAL_FAILED' } } }],
    ['금액이 달라 환불하는 중인 주문', { order: amountMismatch('CLAIMED') }],
    ['금액이 달라 환불했는지 모르는 주문', { order: amountMismatch('UNKNOWN') }],
    ['사람이 닫은 기록', { issue: { status: 'RESOLVED', resolution: { method: 'MANUAL' } } }],
    ['다른 종류의 기록', { issue: { type: 'AUTO_REFUND_FAILED' } }],
    [
      '재배송비 조회 기록',
      { issue: { chargeId: 'c-1', idempotencyKey: 'charge-payment-lookup-failed:c-1' } },
    ],
    ['닫힌 주문의 늦은 결제 기록', { issue: { idempotencyKey: 'late-payment-unsettled:order-1' } }],
  ])('%s이면 그대로 둔다', async (_label, overrides) => {
    const { occ, close } = seed(overrides);
    const before = occ.getData(ISSUE);
    await expect(close()).resolves.toBe(false);
    expect(occ.getData(ISSUE)).toEqual(before);
  });

  it('10분 작업이 닫는다', async () => {
    const { occ } = seed();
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
});
