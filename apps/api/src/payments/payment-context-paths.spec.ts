// 결제 확정 경로별 PortOne 상점·통화·채널 확인 계약(#829).
// PortOne을 다시 조회해 PAID를 근거로 주문·결제·재배송비를 확정하는 모든 진입점이 같은 정책을 거치는지 본다.
// 정책 함수 자체는 portone-payment-context.spec.ts가 소유한다. 실제 PortOne 호출 없음.

import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { OrderChargePaymentService } from './order-charge-payment.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentRefundService } from './payment-refund.service';
import { PaymentsService } from './payments.service';

type Data = Record<string, any>;

const NOW = Date.parse('2026-12-23T03:00:00.000Z');
const MINUTE = 60 * 1000;
const AMOUNT = 30000;
const FEE = 5000;
const HOLD_AT = '2026-12-20T00:00:00.000Z';
const CONTEXT_REFUND_REASON = '결제 상점·통화·채널 불일치';

const PRODUCTION = {
  RAILWAY_ENVIRONMENT_NAME: 'production',
  PORTONE_STORE_ID: 'store-portone-live',
};
const STAGING = { ...PRODUCTION, RAILWAY_ENVIRONMENT_NAME: 'staging' };

const TEST_CHANNEL = { channel: { type: 'TEST' } };
const MISMATCHES: Array<[string, Data]> = [
  ['TEST 채널', TEST_CHANNEL],
  ['다른 상점', { storeId: 'store-other' }],
  ['KRW가 아닌 통화', { currency: 'USD' }],
  ['필드 없음', { storeId: undefined, currency: undefined, channel: undefined }],
];

function paid(id: string, amount: number, overrides: Data = {}) {
  return {
    id,
    transactionId: 'tx-1',
    status: 'PAID',
    amount: { total: amount },
    method: { type: 'CARD' },
    storeId: 'store-portone-live',
    currency: 'KRW',
    channel: { type: 'LIVE' },
    ...overrides,
  };
}

function makeFixture(configValues: Record<string, string>, payment: Data) {
  const occ = createOccFirestore();
  const portone = {
    getPayment: jest.fn().mockResolvedValue(payment),
    refund: jest.fn().mockResolvedValue(undefined),
  };
  const config = { get: (key: string) => configValues[key] };
  const issueWriter = { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) };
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
  const refunds = new PaymentRefundService(
    occ.firestore as never,
    portone as never,
    issueWriter as never,
    retention as never,
  );
  const finalization = new PaymentFinalizationService(
    occ.firestore as never,
    portone as never,
    notifications as never,
    audit as never,
    capacity as never,
    issueWriter as never,
    retention as never,
    refunds,
    undefined,
    config as never,
  );
  const charges = new OrderChargePaymentService(
    occ.firestore as never,
    portone as never,
    issueWriter as never,
    config as never,
  );
  const payments = new PaymentsService(
    occ.firestore as never,
    portone as never,
    finalization,
    refunds,
    charges,
    issueWriter as never,
  );
  return { occ, portone, payments, charges, capacity, notifications, audit };
}

type Fixture = ReturnType<typeof makeFixture>;

function seedOrder(fixture: Fixture, overrides: Data = {}) {
  fixture.occ.seed('orders/order-1', {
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
    createdAt: new Date(NOW - 20 * MINUTE),
    updatedAt: new Date(NOW - 20 * MINUTE),
    ...overrides,
  });
}

function seedPaidPayment(fixture: Fixture, overrides: Data = {}) {
  fixture.occ.seed('payments/order-1', {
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

const paidWebhook = (paymentId: string) =>
  ({ type: 'Transaction.Paid', data: { paymentId } }) as never;

type OrderPath = [string, Data, (fixture: Fixture) => Promise<unknown>];

const viaWebhook = (f: Fixture) => f.payments.handleWebhook(paidWebhook('order-1'));
const viaLateReconcile = (f: Fixture) => f.payments.reconcileCancelledOrderPayments();

const PENDING_PATHS: OrderPath[] = [
  ['웹훅', {}, viaWebhook],
  ['15분 정리', {}, (f) => f.payments.cleanupPendingOrders()],
  ['손님 결제 확인', {}, (f) => f.payments.checkOrderPayment('order-1', 'user-1')],
];
const TIMEOUT = { status: 'CANCELLED', cancelReason: 'timeout' };
const LATE_PATHS: OrderPath[] = [
  ['timeout 뒤 웹훅', TIMEOUT, viaWebhook],
  ['timeout 뒤 10분 확인', TIMEOUT, viaLateReconcile],
];
const CANCELLED_PATHS: OrderPath[] = [
  [
    'payment_failed 뒤 10분 확인',
    { status: 'CANCELLED', cancelReason: 'payment_failed' },
    viaLateReconcile,
  ],
  [
    '손님 취소가 끝난 뒤 웹훅',
    {
      status: 'CANCELLED',
      cancelReason: '고객 요청',
      cancellation: { status: 'COMPLETED', reason: '고객 요청' },
    },
    viaWebhook,
  ],
  [
    '취소가 진행 중일 때 웹훅',
    { cancellation: { status: 'LOCAL_PENDING', reason: '고객 요청' } },
    viaWebhook,
  ],
];

describe('결제 확정 경로별 PortOne 상점·통화·채널 확인', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('본 결제', () => {
    describe.each([...PENDING_PATHS, ...LATE_PATHS, ...CANCELLED_PATHS])(
      '운영 %s',
      (_path, order, run) => {
        it.each(MISMATCHES)('%s 결제는 확정하지 않고 한 번 환불한다', async (_name, override) => {
          const fixture = makeFixture(PRODUCTION, paid('order-1', AMOUNT, override));
          seedOrder(fixture, order);

          await run(fixture);

          expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
          expect(fixture.portone.refund).toHaveBeenCalledWith(
            'order-1',
            AMOUNT,
            CONTEXT_REFUND_REASON,
            expect.stringMatching(/^ghr-finalization-refund-[0-9a-f-]{36}$/),
          );
          expect(fixture.occ.getData('orders/order-1')).toMatchObject({
            status: 'CANCELLED',
            cancelReason: order['cancelReason'] ?? 'payment_context_mismatch',
            finalizationRefund: { reason: 'payment_context_mismatch', status: 'REFUNDED' },
          });
          expect(fixture.occ.getData('payments/order-1')).toBeUndefined();
          expect(fixture.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
          expect(
            fixture.capacity.reacquireAndConsumeLatePaymentInTransaction,
          ).not.toHaveBeenCalled();
          expect(fixture.notifications.sendToUser).not.toHaveBeenCalled();
        });
      },
    );

    it.each([...PENDING_PATHS, ...LATE_PATHS])(
      '스테이징 %s에서는 TEST 채널 결제를 그대로 확정한다',
      async (_path, order, run) => {
        const fixture = makeFixture(STAGING, paid('order-1', AMOUNT, TEST_CHANNEL));
        seedOrder(fixture, order);

        await run(fixture);

        expect(fixture.occ.getData('orders/order-1')?.['status']).toBe('ACCEPTED');
        expect(fixture.occ.getData('payments/order-1')?.['status']).toBe('PAID');
        expect(fixture.portone.refund).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['웹훅 재전송', viaWebhook],
      ['15분 정리', (f: Fixture) => f.payments.cleanupPendingOrders()],
      ['손님 결제 확인', (f: Fixture) => f.payments.checkOrderPayment('order-1', 'user-1')],
      ['10분 확인', viaLateReconcile],
    ])(
      '확인이 생기기 전에 TEST 채널로 확정된 주문은 운영 %s가 환불·취소하지 않는다',
      async (_path, run) => {
        const fixture = makeFixture(PRODUCTION, paid('order-1', AMOUNT, TEST_CHANNEL));
        seedOrder(fixture, { status: 'ACCEPTED' });
        seedPaidPayment(fixture);

        await run(fixture);

        expect(fixture.occ.getData('orders/order-1')).toMatchObject({ status: 'ACCEPTED' });
        expect(fixture.occ.getData('orders/order-1')?.['finalizationRefund']).toBeUndefined();
        expect(fixture.occ.getData('payments/order-1')?.['status']).toBe('PAID');
        expect(fixture.portone.refund).not.toHaveBeenCalled();
        expect(fixture.audit.log).not.toHaveBeenCalled();
      },
    );

    it('불일치 환불 결과가 불명확하면 재조회 뒤 같은 Idempotency-Key로만 다시 요청한다', async () => {
      const fixture = makeFixture(PRODUCTION, paid('order-1', AMOUNT, TEST_CHANNEL));
      seedOrder(fixture);
      fixture.portone.refund.mockRejectedValueOnce(new Error('PortOne timeout'));

      await expect(viaWebhook(fixture)).rejects.toThrow('PortOne timeout');
      expect(fixture.occ.getData('orders/order-1')).toMatchObject({
        status: 'PENDING',
        finalizationRefund: { reason: 'payment_context_mismatch', status: 'UNKNOWN' },
      });

      // 소유 기한(5분)이 지나면 10분 작업이 이어받는다.
      jest.spyOn(Date, 'now').mockReturnValue(NOW + 6 * MINUTE);
      await viaLateReconcile(fixture);

      const keys = fixture.portone.refund.mock.calls.map((call: unknown[]) => call[3]);
      expect(keys).toHaveLength(2);
      expect(keys[1]).toBe(keys[0]);
      expect(fixture.occ.getData('orders/order-1')).toMatchObject({
        status: 'CANCELLED',
        finalizationRefund: { status: 'REFUNDED' },
      });
    });

    describe('이미 결제가 기록된 취소 주문', () => {
      const refundClaim = {
        token: 'refund-token-1',
        owner: 'payment-refund',
        status: 'UNKNOWN',
        providerKey: 'ghr-payment-refund-existing-key',
        expiresAt: NOW - MINUTE,
      };

      it.each([
        ['웹훅', viaWebhook],
        ['15분 정리', (f: Fixture) => f.payments.cleanupPendingOrders()],
      ])(
        'REFUND_FAILED 주문은 %s에서 기존 환불 소유 기록과 같은 키로 마무리한다',
        async (_path, run) => {
          const fixture = makeFixture(PRODUCTION, paid('order-1', AMOUNT, TEST_CHANNEL));
          seedOrder(fixture, { cancellation: { status: 'REFUND_FAILED', reason: '회차 취소' } });
          seedPaidPayment(fixture, { refundClaim });

          await run(fixture);

          expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
          expect(fixture.portone.refund).toHaveBeenCalledWith(
            'order-1',
            AMOUNT,
            '회차 취소',
            refundClaim.providerKey,
          );
          expect(fixture.occ.getData('payments/order-1')?.['status']).toBe('CANCELLED');
          expect(fixture.occ.getData('orders/order-1')).toMatchObject({
            status: 'CANCELLED',
            cancelReason: '회차 취소',
            cancellation: { status: 'COMPLETED' },
          });
          expect(fixture.occ.getData('orders/order-1')?.['finalizationRefund']).toBeUndefined();
        },
      );

      it('PortOne에서 이미 환불됐으면 다시 요청하지 않고 결제 기록만 맞춘다', async () => {
        const fixture = makeFixture(PRODUCTION, paid('order-1', AMOUNT, TEST_CHANNEL));
        seedOrder(fixture, {
          status: 'DELIVERED',
          cancellation: { status: 'REFUND_FAILED', owner: 'post-delivery-refund' },
        });
        seedPaidPayment(fixture, { refundClaim });
        fixture.portone.getPayment
          .mockResolvedValueOnce(paid('order-1', AMOUNT, TEST_CHANNEL))
          .mockResolvedValueOnce(paid('order-1', AMOUNT, { ...TEST_CHANNEL, status: 'CANCELLED' }));

        await viaWebhook(fixture);

        expect(fixture.portone.refund).not.toHaveBeenCalled();
        expect(fixture.occ.getData('payments/order-1')?.['status']).toBe('CANCELLED');
        expect(fixture.occ.getData('orders/order-1')?.['status']).toBe('DELIVERED');
      });
    });
  });

  describe('재배송비', () => {
    const PAYMENT_ID = 'order-charge-charge-1';

    function seedCharge(fixture: Fixture, order: Data = {}) {
      seedOrder(fixture, {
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
        ...order,
      });
      fixture.occ.seed('orderCharges/charge-1', {
        id: 'charge-1',
        orderId: 'order-1',
        storeId: 'store-1',
        userId: 'user-1',
        type: 'REDELIVERY_FEE',
        status: 'PENDING',
        amount: FEE,
        customerResponsible: true,
        holdAt: HOLD_AT,
        portonePaymentId: PAYMENT_ID,
        paidAt: null,
        failedAt: null,
        refundedAt: null,
        createdAt: new Date(NOW - 20 * MINUTE),
        updatedAt: new Date(NOW - 20 * MINUTE),
      });
    }

    const REJECTED = '재배송비 결제 정보가 일치하지 않습니다.';
    // 확정하지 않았을 때 각 진입점이 내는 결과: 웹훅·손님 확인은 400, 주기 확인·종결 전 확인은 결과값.
    const CHARGE_PATHS: Array<[string, (f: Fixture) => Promise<unknown>, string]> = [
      ['웹훅', (f) => f.payments.handleWebhook(paidWebhook(PAYMENT_ID)), REJECTED],
      ['주기 확인', (f) => f.charges.reconcilePendingCharge('charge-1'), 'finalize_failed'],
      ['손님 확인', (f) => f.payments.checkOrderChargePayment('order-1', 'user-1'), REJECTED],
      [
        '고객 사유 종결 전 확인',
        (f) => f.charges.checkPendingChargeBeforeClosure('charge-1'),
        'inconclusive',
      ],
    ];

    describe.each(CHARGE_PATHS)('운영 %s', (_path, run, expected) => {
      it.each(MISMATCHES)('%s 결제는 PENDING으로 두고 확정하지 않는다', async (_name, override) => {
        const fixture = makeFixture(PRODUCTION, paid(PAYMENT_ID, FEE, override));
        seedCharge(fixture);

        await expect(run(fixture).catch((error: Error) => error.message)).resolves.toBe(expected);

        expect(fixture.portone.getPayment).toHaveBeenCalledTimes(1);
        expect(fixture.occ.getData('orderCharges/charge-1')).toMatchObject({
          status: 'PENDING',
          paidAt: null,
        });
        expect(fixture.portone.refund).not.toHaveBeenCalled();
      });
    });

    it.each(CHARGE_PATHS)(
      '스테이징 %s에서는 TEST 채널 결제를 그대로 확정한다',
      async (_path, run) => {
        const fixture = makeFixture(STAGING, paid(PAYMENT_ID, FEE, TEST_CHANNEL));
        seedCharge(fixture);

        await run(fixture);

        expect(fixture.occ.getData('orderCharges/charge-1')?.['status']).toBe('PAID');
      },
    );
  });
});
