import { OrderChargePaymentService } from './order-charge-payment.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentRefundService } from './payment-refund.service';
import { AUTO_REFUND_RETRY_LIMIT, PaymentsService } from './payments.service';
import { PortoneError } from './portone.client';

type Data = Record<string, any>;

function makeSnap(data: Data | null, ref?: Data) {
  return { exists: data !== null, data: () => data, ref };
}

function makeFirestore(initial: Record<string, Data>) {
  const records = new Map(Object.entries(initial));
  const refs = new Map<string, Data>();
  const doc = jest.fn((path: string) => {
    if (!refs.has(path)) {
      refs.set(path, {
        path,
        get: jest.fn(async () => makeSnap(records.get(path) ?? null, refs.get(path))),
        set: jest.fn(async (data: Data) => records.set(path, data)),
        update: jest.fn(async (data: Data) =>
          records.set(path, { ...(records.get(path) ?? {}), ...data }),
        ),
      });
    }
    return refs.get(path);
  });
  const transaction = {
    get: jest.fn((ref: Data) => ref.get()),
    getAll: (...refs: Data[]) => Promise.all(refs.map((ref) => ref.get())),
    set: jest.fn((ref: Data, data: Data) => ref.set(data)),
    update: jest.fn((ref: Data, data: Data) => ref.update(data)),
  };
  const collection = jest.fn((name: string) => {
    const filters: Array<[string, string, any]> = [];
    const query: Data = {
      where(field: string, op: string, value: any) {
        filters.push([field, op, value]);
        return query;
      },
      limit() {
        return query;
      },
      async get() {
        const docs = Array.from(records.entries())
          .filter(([path, data]) => {
            if (!path.startsWith(`${name}/`)) return false;
            return filters.every(([field, op, value]) =>
              op === '<' ? true : data[field] === value,
            );
          })
          .map(([path, data]) => ({
            id: path.split('/')[1],
            data: () => data,
            ref: doc(path),
          }));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
    return query;
  });
  let transactionQueue = Promise.resolve();
  const firestore = {
    doc,
    collection,
    runTransaction: jest.fn((callback: (tx: Data) => Promise<void>) => {
      const result = transactionQueue.then(() => callback(transaction));
      transactionQueue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    }),
    Timestamp: {
      now: jest.fn(() => new Date('2026-07-17T00:00:00.000Z')),
      fromDate: jest.fn((date: Date) => date),
    },
  };
  return { firestore, records };
}

const paymentData = {
  amount: { total: 100000 },
  status: 'PAID',
  method: { type: 'CARD' },
  transactionId: 'tx-1',
} as never;

function paymentDataWithStatus(status: string, overrides: Data = {}) {
  return { ...(paymentData as Data), status, ...overrides } as never;
}

function makeConfig(values: Record<string, string>) {
  return { get: jest.fn((key: string) => values[key]) } as never;
}

function makeFinalization(overrides: Data = {}, configValues?: Record<string, string>) {
  const order = {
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
    totalAmount: 100000,
    ...overrides,
  };
  const { firestore, records } = makeFirestore({
    'orders/order-1': order,
    'saleRounds/round-1': { name: '10월 4주 금요 회차' },
  });
  const portone = { refund: jest.fn(), getPayment: jest.fn() };
  const notifications = { sendToUser: jest.fn() };
  const opsAlert = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const audit = { log: jest.fn() };
  const capacity = {
    reserveCheckout: jest.fn().mockResolvedValue({ id: 'late-reservation-1' }),
    consumeReservationInTransaction: jest.fn(async () => ({ status: 'CONSUMED' })),
    releaseReservationInTransaction: jest.fn(async () => ({ status: 'EXPIRED' })),
    reacquireAndConsumeLatePaymentInTransaction: jest
      .fn()
      .mockResolvedValue({ id: 'late-reservation-1', status: 'CONSUMED' }),
  };
  const issueWriter = {
    createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }),
    stageIssue: jest.fn(async (issue: Data) => ({ issue, opened: true, write: jest.fn() })),
    alertIfOpened: jest.fn(),
  };
  const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
  const refunds = { refundByOrderId: jest.fn().mockResolvedValue(undefined) };
  const service = new PaymentFinalizationService(
    firestore as never,
    portone as never,
    notifications as never,
    audit as never,
    capacity as never,
    issueWriter as never,
    retention as never,
    refunds as never,
    opsAlert as never,
    undefined,
    undefined,
    configValues ? makeConfig(configValues) : undefined,
  );
  return {
    service,
    firestore,
    records,
    portone,
    notifications,
    audit,
    opsAlert,
    capacity,
    issueWriter,
    retention,
    refunds,
  };
}

describe('결제 최종화 경쟁 조건', () => {
  it.each([
    'PENDING',
    'FAILED',
    'CANCELLED',
  ])('PortOne 상태가 %s이면 정상 주문 finalization을 수행하지 않는다', async (status) => {
    const fixture = makeFinalization(
      status === 'CANCELLED' ? { status: 'CANCELLED', cancelReason: '소비자 취소' } : {},
    );

    await expect(
      fixture.service.finalizePaidOrder('order-1', paymentDataWithStatus(status)),
    ).resolves.toEqual({ ok: true, reason: 'payment_not_paid' });

    expect(fixture.records.get('orders/order-1')?.status).toBe(
      status === 'CANCELLED' ? 'CANCELLED' : 'PENDING',
    );
    expect(fixture.records.has('payments/order-1')).toBe(false);
    expect(fixture.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
    expect(fixture.portone.refund).not.toHaveBeenCalled();
  });

  it('PAID group 결제는 기존 RECRUITING finalization을 유지한다', async () => {
    const fixture = makeFinalization({ saleType: 'group' });

    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toEqual({
      ok: true,
      status: 'RECRUITING',
    });

    expect(fixture.records.get('orders/order-1')?.status).toBe('RECRUITING');
    expect(fixture.records.get('payments/order-1')?.status).toBe('PAID');
  });

  it('PAID 금액이 주문 금액과 다르면 기존 환불 방어를 유지한다', async () => {
    const fixture = makeFinalization();

    await expect(
      fixture.service.finalizePaidOrder(
        'order-1',
        paymentDataWithStatus('PAID', { amount: { total: 99999 } }),
      ),
    ).resolves.toEqual({ ok: false, reason: 'amount_mismatch' });

    expect(fixture.portone.refund).toHaveBeenCalledWith(
      'order-1',
      99999,
      '금액 위변조 감지',
      expect.stringMatching(/^ghr-finalization-refund-[0-9a-f-]{36}$/),
    );
    expect(fixture.records.get('orders/order-1')?.status).toBe('CANCELLED');
    expect(fixture.records.has('payments/order-1')).toBe(false);
  });

  describe('PortOne 상점·통화·채널 확인', () => {
    const productionConfig = {
      RAILWAY_ENVIRONMENT_NAME: 'production',
      PORTONE_STORE_ID: 'store-portone-live',
    };
    const stagingConfig = {
      RAILWAY_ENVIRONMENT_NAME: 'staging',
      PORTONE_STORE_ID: 'store-portone-live',
    };
    const livePayment = {
      storeId: 'store-portone-live',
      currency: 'KRW',
      channel: { type: 'LIVE' },
    };

    it('운영에서 상점·KRW·LIVE 채널이 맞으면 기존처럼 확정한다', async () => {
      const fixture = makeFinalization({}, productionConfig);

      await expect(
        fixture.service.finalizePaidOrder('order-1', paymentDataWithStatus('PAID', livePayment)),
      ).resolves.toEqual({ ok: true, status: 'ACCEPTED' });

      expect(fixture.records.get('orders/order-1')?.status).toBe('ACCEPTED');
      expect(fixture.records.get('payments/order-1')?.status).toBe('PAID');
      expect(fixture.portone.refund).not.toHaveBeenCalled();
    });

    it.each([
      ['운영 TEST 채널', { channel: { type: 'TEST' } }, 'channel.type', 'TEST'],
      ['KRW가 아닌 통화', { currency: 'USD' }, 'currency', 'USD'],
    ])('%s 결제는 금액 불일치처럼 환불하고 취소한다', async (_name, override, field, actual) => {
      const fixture = makeFinalization({}, productionConfig);
      const payment = paymentDataWithStatus('PAID', { ...livePayment, ...override });
      fixture.portone.getPayment.mockResolvedValue(payment);

      await expect(fixture.service.finalizePaidOrder('order-1', payment)).resolves.toEqual({
        ok: false,
        reason: 'payment_context_mismatch',
      });

      expect(fixture.portone.refund).toHaveBeenCalledWith(
        'order-1',
        100000,
        '결제 상점·통화·채널 불일치',
        expect.stringMatching(/^ghr-finalization-refund-[0-9a-f-]{36}$/),
      );
      expect(fixture.records.get('orders/order-1')).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
        finalizationRefund: expect.objectContaining({
          reason: 'payment_context_mismatch',
          status: 'REFUNDED',
        }),
      });
      expect(fixture.records.has('payments/order-1')).toBe(false);
      expect(fixture.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
      expect(fixture.capacity.releaseReservationInTransaction).toHaveBeenCalledWith(
        expect.anything(),
        'reservation-1',
        'RELEASED',
      );
      expect(fixture.notifications.sendToUser).not.toHaveBeenCalled();
      expect(fixture.audit.log).toHaveBeenCalledWith('payment.context_mismatch', {
        userId: 'user-1',
        detail: expect.objectContaining({ orderId: 'order-1', field, actual }),
      });
      expect(fixture.audit.log).not.toHaveBeenCalledWith(
        'payment.amount_tampered',
        expect.anything(),
      );
    });

    it('스테이징에서는 TEST 채널 결제를 확정한다', async () => {
      const fixture = makeFinalization({}, stagingConfig);

      await expect(
        fixture.service.finalizePaidOrder(
          'order-1',
          paymentDataWithStatus('PAID', { ...livePayment, channel: { type: 'TEST' } }),
        ),
      ).resolves.toEqual({ ok: true, status: 'ACCEPTED' });
      expect(fixture.portone.refund).not.toHaveBeenCalled();
    });

    it('스테이징 E2E stub처럼 상점·통화·채널 필드가 없어도 확정한다', async () => {
      const fixture = makeFinalization({}, stagingConfig);

      await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toEqual({
        ok: true,
        status: 'ACCEPTED',
      });
      expect(fixture.portone.refund).not.toHaveBeenCalled();
    });

    it('스테이징에서도 다른 상점 결제는 환불하고 취소한다', async () => {
      const fixture = makeFinalization({}, stagingConfig);

      await expect(
        fixture.service.finalizePaidOrder(
          'order-1',
          paymentDataWithStatus('PAID', { ...livePayment, storeId: 'store-other' }),
        ),
      ).resolves.toEqual({ ok: false, reason: 'payment_context_mismatch' });
      expect(fixture.records.get('orders/order-1')?.status).toBe('CANCELLED');
    });

    it('cleanup scheduler도 같은 확인을 거쳐 운영 TEST 채널 결제를 환불한다', async () => {
      const fixture = makeFinalization({}, productionConfig);
      fixture.portone.getPayment.mockResolvedValue(
        paymentDataWithStatus('PAID', { ...livePayment, channel: { type: 'TEST' } }),
      );
      const service = new PaymentsService(
        fixture.firestore as never,
        fixture.portone as never,
        fixture.service,
        fixture.refunds as never,
        { isOrderChargePaymentId: jest.fn(() => false) } as never,
        fixture.issueWriter as never,
      );

      await service.cleanupPendingOrders();

      expect(fixture.portone.refund).toHaveBeenCalledWith(
        'order-1',
        100000,
        '결제 상점·통화·채널 불일치',
        expect.stringMatching(/^ghr-finalization-refund-[0-9a-f-]{36}$/),
      );
      expect(fixture.records.get('orders/order-1')).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'payment_context_mismatch',
      });
    });

    it('timeout 뒤 늦은 운영 TEST 채널 결제는 회차 한도를 다시 잡지 않고 환불한다', async () => {
      const fixture = makeFinalization(
        { status: 'CANCELLED', cancelReason: 'timeout' },
        productionConfig,
      );
      fixture.portone.getPayment.mockResolvedValue(
        paymentDataWithStatus('PAID', { ...livePayment, channel: { type: 'TEST' } }),
      );

      await expect(
        fixture.service.finalizePaidOrder(
          'order-1',
          paymentDataWithStatus('PAID', { ...livePayment, channel: { type: 'TEST' } }),
        ),
      ).resolves.toEqual({ ok: false, reason: 'payment_context_mismatch' });

      expect(fixture.capacity.reacquireAndConsumeLatePaymentInTransaction).not.toHaveBeenCalled();
      expect(fixture.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
      expect(fixture.portone.refund).toHaveBeenCalledWith(
        'order-1',
        100000,
        '결제 상점·통화·채널 불일치',
        expect.stringMatching(/^ghr-finalization-refund-[0-9a-f-]{36}$/),
      );
      expect(fixture.records.get('orders/order-1')).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'timeout',
        finalizationRefund: expect.objectContaining({
          reason: 'payment_context_mismatch',
          status: 'REFUNDED',
        }),
      });
      expect(fixture.records.has('payments/order-1')).toBe(false);
      expect(fixture.notifications.sendToUser).not.toHaveBeenCalled();

      // 같은 결제의 웹훅 재전송은 소유 표시를 보고 다시 환불하지 않는다.
      await expect(
        fixture.service.finalizePaidOrder(
          'order-1',
          paymentDataWithStatus('PAID', { ...livePayment, channel: { type: 'TEST' } }),
        ),
      ).resolves.toEqual({ ok: false, reason: 'payment_context_mismatch' });
      expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
    });
  });

  it('결제 조회 최종 실패를 허용된 상태 정보만 담아 운영 예외로 기록한다', async () => {
    const fixture = makeFinalization();

    await fixture.service.recordPaymentLookupFailure(
      'order-1',
      new PortoneError(503, 'TEMPORARY_ERROR', 'authorization=민감값'),
    );

    expect(fixture.issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PAYMENT_LOOKUP_FAILED',
        idempotencyKey: 'payment-lookup-failed:order-1',
        latestSnapshot: expect.objectContaining({
          orderStatus: 'PENDING',
          providerStatus: 503,
          providerType: 'TEMPORARY_ERROR',
        }),
      }),
      undefined,
      // 결제사가 멈추면 주문마다 기록이 열리므로 알림은 하나로 묶는다.
      { alertDedupeKey: 'PAYMENT_LOOKUP_FAILED' },
    );
    expect(JSON.stringify(fixture.issueWriter.createOrMergeIssue.mock.calls[0][0])).not.toMatch(
      /authorization|민감값/i,
    );
  });

  it('중복 웹훅은 예약과 주문을 정확히 한 번만 확정한다', async () => {
    const fixture = makeFinalization();
    const results = await Promise.all([
      fixture.service.finalizePaidOrder('order-1', paymentData),
      fixture.service.finalizePaidOrder('order-1', paymentData),
    ]);

    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'ACCEPTED' }),
        expect.objectContaining({ reason: 'already_processed' }),
      ]),
    );
    expect(fixture.capacity.consumeReservationInTransaction).toHaveBeenCalledTimes(1);
    expect(fixture.records.get('orders/order-1')?.status).toBe('ACCEPTED');
    expect(fixture.records.get('payments/order-1')?.status).toBe('PAID');
    expect(fixture.notifications.sendToUser).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['주문 snapshot 이름', '  홍길동  ', 'user-1', '홍길동'],
    ['빈 이름 기본값', '   ', 'user-1', '고객'],
    ['사용자 식별자와 같은 이름 기본값', 'user-1', 'user-1', '고객'],
  ])('ORDER_ACCEPTED에는 %s을 전달한다', async (_name, buyerName, userId, expectedName) => {
    const fixture = makeFinalization({ buyerName, userId });

    await fixture.service.finalizePaidOrder('order-1', paymentData);

    expect(fixture.notifications.sendToUser).toHaveBeenCalledWith(
      userId,
      'ORDER_ACCEPTED',
      { orderId: 'order-1', name: expectedName },
      'order-1',
      'payment-confirmed:order-1',
    );
  });

  it('접수 알림톡 본문에는 고객 화면과 같은 주문번호를 쓴다', async () => {
    const fixture = makeFinalization({ buyerName: '홍길동', orderNumber: '20261101-000003' });

    await fixture.service.finalizePaidOrder('order-1', paymentData);

    expect(fixture.notifications.sendToUser).toHaveBeenCalledWith(
      'user-1',
      'ORDER_ACCEPTED',
      { orderId: '20261101-000003', name: '홍길동' },
      'order-1',
      'payment-confirmed:order-1',
    );
  });

  it('결제 확정 트랜잭션에 원문 제공자 응답 없는 법정 결제 기록을 남긴다', async () => {
    const fixture = makeFinalization();

    await fixture.service.finalizePaidOrder('order-1', paymentData);

    expect(fixture.retention.saveRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'order-1:payment',
        purpose: 'LEGAL_ORDER',
        metadata: {
          amount: 100000,
          orderId: 'order-1',
          orderStatus: 'ACCEPTED',
          payMethod: 'CARD',
          paymentId: 'order-1',
          paymentStatus: 'PAID',
          recordTypes: ['PAYMENT'],
          storeId: 'store-1',
          userId: 'user-1',
        },
        transaction: expect.anything(),
      }),
    );
    expect(JSON.stringify(fixture.retention.saveRecord.mock.calls)).not.toMatch(
      /transactionId|authorization|token|secret/i,
    );
  });

  it('scheduler timeout과 결제 확정 경쟁은 최신 주문 상태 하나로 수렴한다', async () => {
    const fixture = makeFinalization();
    await Promise.all([
      fixture.service.cancelPendingOrder('order-1', 'timeout'),
      fixture.service.finalizePaidOrder('order-1', paymentData),
    ]);

    const order = fixture.records.get('orders/order-1')!;
    expect(['CANCELLED', 'ACCEPTED']).toContain(order.status);
    if (order.status === 'ACCEPTED') {
      expect(fixture.records.get('payments/order-1')?.status).toBe('PAID');
      // Atomic late-payment convergence: finalize-first uses consume,
      // cancel-first-then-late uses single-commit reacquire (no orphan HELD).
      const consumeCalls = fixture.capacity.consumeReservationInTransaction.mock.calls.length;
      const reacquireCalls =
        fixture.capacity.reacquireAndConsumeLatePaymentInTransaction.mock.calls.length;
      expect(consumeCalls + reacquireCalls).toBe(1);
    } else {
      expect(order.cancelReason).toBe('timeout');
      expect(fixture.capacity.releaseReservationInTransaction).toHaveBeenCalledTimes(1);
    }
  });

  it('timeout 뒤 늦은 결제는 새 예약을 소비하고 주문을 확정한다', async () => {
    const fixture = makeFinalization({ status: 'CANCELLED', cancelReason: 'timeout' });
    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toMatchObject({
      status: 'ACCEPTED',
    });
    // Atomic single-commit proof: no separate reserveCheckout transaction.
    expect(
      fixture.capacity.reacquireAndConsumeLatePaymentInTransaction,
    ).toHaveBeenCalledTimes(1);
    expect(fixture.capacity.reserveCheckout).not.toHaveBeenCalled();
    expect(fixture.records.get('orders/order-1')?.reservationId).toBe('late-reservation-1');
  });

  it('늦은 결제는 주문 스냅샷의 옵션 재고(화분)도 다시 잡는다', async () => {
    const fixture = makeFinalization({
      status: 'CANCELLED',
      cancelReason: 'timeout',
      orderItems: [
        {
          roundItemId: 'round-item-1',
          quantity: 2,
          selectedOptions: [{ groupId: 'pot', choiceId: 'printed', stockId: 'stock-pot' }],
        },
        { roundItemId: 'round-item-2', quantity: 1 },
      ],
    });
    await fixture.service.finalizePaidOrder('order-1', paymentData);
    expect(fixture.capacity.reacquireAndConsumeLatePaymentInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ optionStock: [{ stockId: 'stock-pot', quantity: 2 }] }),
    );
  });

  it('늦은 결제 한도 재확보 실패는 전액 환불 기록으로 수렴한다', async () => {
    const fixture = makeFinalization({ status: 'CANCELLED', cancelReason: 'timeout' });
    const { LatePaymentCapacityError } = require('../orders/order-capacity.service');
    fixture.capacity.reacquireAndConsumeLatePaymentInTransaction.mockRejectedValue(
      new LatePaymentCapacityError('결제 만료 후 회차 한도 마감'),
    );
    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toMatchObject({
      reason: 'late_payment_refunded',
    });
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
    expect(fixture.records.get('payments/order-1')).toMatchObject({
      status: 'CANCELLED',
      refundAmount: 100000,
    });
  });
});

describe('환불 멱등 claim', () => {
  it('동일 환불의 동시 호출과 완료 뒤 재시도는 외부 환불을 한 번만 호출한다', async () => {
    const { firestore, records } = makeFirestore({
      'payments/order-1': {
        id: 'order-1',
        orderId: 'order-1',
        status: 'PAID',
        amount: 100000,
        portonePaymentId: 'order-1',
      },
    });
    const portone = { refund: jest.fn().mockResolvedValue(undefined) };
    const issueWriter = { createOrMergeIssue: jest.fn() };
    const service = new PaymentRefundService(
      firestore as never,
      portone as never,
      issueWriter as never,
      { saveRecord: jest.fn().mockResolvedValue({}) } as never,
    );

    await Promise.all([
      service.refundByOrderId('order-1', '고객 요청'),
      service.refundByOrderId('order-1', '고객 요청'),
    ]);
    await service.refundByOrderId('order-1', '고객 요청');

    expect(portone.refund).toHaveBeenCalledTimes(1);
    expect(records.get('payments/order-1')).toMatchObject({
      status: 'CANCELLED',
      refundAmount: 100000,
      refundClaim: null,
    });
  });

  it('자동 환불 최종 실패를 민감정보 없이 운영 예외로 기록한다', async () => {
    const { firestore } = makeFirestore({
      'payments/payment-1': {
        id: 'payment-1',
        orderId: 'order-1',
        storeId: 'store-1',
        status: 'PAID',
        amount: 100000,
        portonePaymentId: 'provider-payment-1',
      },
    });
    const portone = { refund: jest.fn().mockRejectedValue(new Error('provider token=secret')) };
    const issueWriter = { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) };
    const service = new PaymentRefundService(
      firestore as never,
      portone as never,
      issueWriter as never,
      { saveRecord: jest.fn().mockResolvedValue({}) } as never,
    );

    await expect(service.refundByOrderId('order-1', '자동 취소')).rejects.toThrow();

    expect(issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'AUTO_REFUND_FAILED',
        idempotencyKey: 'auto-refund-failed:order-1:payment-1',
      }),
      undefined,
      { precondition: expect.any(Function) },
    );
    expect(JSON.stringify(issueWriter.createOrMergeIssue.mock.calls[0][0])).not.toMatch(
      /token|secret|provider-payment-1/i,
    );
  });

  it('환불 완료 트랜잭션에 분쟁·고객응대 법정 기록을 남긴다', async () => {
    const { firestore } = makeFirestore({
      'payments/payment-1': {
        id: 'payment-1',
        orderId: 'order-1',
        storeId: 'store-1',
        userId: 'user-1',
        status: 'PAID',
        amount: 100000,
        portonePaymentId: 'provider-payment-1',
      },
    });
    const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
    const service = new PaymentRefundService(
      firestore as never,
      { refund: jest.fn().mockResolvedValue(undefined) } as never,
      { createOrMergeIssue: jest.fn() } as never,
      retention as never,
    );

    await service.refundByOrderId('order-1', '고객 요청 원문은 보관하지 않음');

    expect(retention.saveRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'payment-1:refund',
        purpose: 'LEGAL_DISPUTE',
        metadata: {
          amount: 100000,
          orderId: 'order-1',
          orderStatus: 'CANCELLED',
          paymentId: 'payment-1',
          paymentStatus: 'CANCELLED',
          recordTypes: ['REFUND', 'DISPUTE', 'SUPPORT'],
          storeId: 'store-1',
          userId: 'user-1',
        },
        transaction: expect.anything(),
      }),
    );
    expect(JSON.stringify(retention.saveRecord.mock.calls)).not.toMatch(
      /고객 요청 원문|provider-payment-1/i,
    );
  });
});

describe('결제 facade 위임', () => {
  it('웹훅과 scheduler는 최종화 서비스에 위임하고 조회 오류를 격리한다', async () => {
    const order = { id: 'order-1', status: 'PENDING' };
    const { firestore } = makeFirestore({ 'orders/order-1': order });
    const portone = {
      getPayment: jest
        .fn()
        .mockResolvedValueOnce(paymentData)
        .mockRejectedValueOnce(new PortoneError(404, 'PAYMENT_NOT_FOUND', '없음')),
    };
    const finalization = {
      finalizePaidOrder: jest.fn().mockResolvedValue({ ok: true, status: 'ACCEPTED' }),
      cancelPendingOrder: jest.fn().mockResolvedValue(true),
      recordPaymentLookupFailure: jest.fn(),
    };
    const service = new PaymentsService(
      firestore as never,
      portone as never,
      finalization as never,
      { refundByOrderId: jest.fn() } as never,
      {
        isOrderChargePaymentId: jest.fn().mockReturnValue(false),
      } as never,
      { createOrMergeIssue: jest.fn() } as never,
    );

    await service.handleWebhook({
      type: 'Transaction.Paid',
      data: { paymentId: 'order-1' },
    } as never);
    await service.cleanupPendingOrders();

    expect(finalization.finalizePaidOrder).toHaveBeenCalledTimes(1);
    expect(finalization.cancelPendingOrder).toHaveBeenCalledWith('order-1', 'timeout');
    expect(finalization.recordPaymentLookupFailure).not.toHaveBeenCalled();
  });

  it('scheduler의 결제 조회 최종 실패를 운영 예외 기록에 위임한다', async () => {
    const { firestore } = makeFirestore({ 'orders/order-1': { id: 'order-1', status: 'PENDING' } });
    const error = new PortoneError(503, 'TEMPORARY_ERROR', '민감값 없는 일시 오류');
    const finalization = {
      finalizePaidOrder: jest.fn(),
      cancelPendingOrder: jest.fn(),
      recordPaymentLookupFailure: jest.fn().mockResolvedValue(undefined),
    };
    const service = new PaymentsService(
      firestore as never,
      { getPayment: jest.fn().mockRejectedValue(error) } as never,
      finalization as never,
      {} as never,
      {} as never,
      { createOrMergeIssue: jest.fn() } as never,
    );

    await service.cleanupPendingOrders();

    expect(finalization.recordPaymentLookupFailure).toHaveBeenCalledWith('order-1', error);
    expect(finalization.cancelPendingOrder).not.toHaveBeenCalled();
  });
});

describe('재배송비 결제 수명주기', () => {
  function makeChargePayment(configValues?: Record<string, string>) {
    const { firestore, records } = makeFirestore({
      'orders/order-1': {
        id: 'order-1',
        storeId: 'store-1',
        userId: 'user-1',
        status: 'DELIVERY_HELD',
        deliveryHold: {
          heldAt: '2026-08-26T00:00:00.000Z',
          customerResponsible: true,
          redeliveryFee: 5000,
          resolvedAt: null,
        },
        redeliveryChargeId: 'charge-1',
        redeliveryChargeHoldAt: '2026-08-26T00:00:00.000Z',
      },
      'orderCharges/charge-1': {
        id: 'charge-1',
        orderId: 'order-1',
        storeId: 'store-1',
        userId: 'user-1',
        type: 'REDELIVERY_FEE',
        status: 'PENDING',
        amount: 5000,
        customerResponsible: true,
        holdAt: '2026-08-26T00:00:00.000Z',
        portonePaymentId: 'order-charge-charge-1',
        paidAt: null,
        failedAt: null,
        refundedAt: null,
      },
    });
    const portone = {
      getPayment: jest.fn().mockResolvedValue({
        amount: { total: 5000 },
        status: 'PAID',
        method: { type: 'CARD' },
        transactionId: 'charge-tx-1',
      }),
      refund: jest.fn().mockResolvedValue(undefined),
    };
    const service = new OrderChargePaymentService(
      firestore as never,
      portone as never,
      undefined,
      undefined,
      configValues ? makeConfig(configValues) : undefined,
    );
    return { service, firestore, records, portone };
  }

  it('재배송비 결제 웹훅은 서버 검증 뒤 PENDING 청구를 PAID로 확정한다', async () => {
    const fixture = makeChargePayment();
    const facade = new PaymentsService(
      fixture.firestore as never,
      fixture.portone as never,
      {} as never,
      {} as never,
      fixture.service,
      { createOrMergeIssue: jest.fn() } as never,
    );

    await expect(
      facade.handleWebhook({
        type: 'Transaction.Paid',
        data: { paymentId: 'order-charge-charge-1' },
      } as never),
    ).resolves.toMatchObject({ ok: true, status: 'PAID' });

    expect(fixture.records.get('orderCharges/charge-1')).toMatchObject({
      status: 'PAID',
      portoneTransactionId: 'charge-tx-1',
      paidAt: expect.anything(),
    });
  });

  it('필요 없어진 재배송비의 실패 웹훅과 중복 웹훅은 FAILED 상태로 한 번만 수렴한다', async () => {
    const fixture = makeChargePayment();
    fixture.records.set('orderCharges/charge-1', {
      ...fixture.records.get('orderCharges/charge-1')!,
      createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    fixture.records.set('orders/order-1', {
      ...fixture.records.get('orders/order-1')!,
      status: 'CANCELLED',
    });
    fixture.portone.getPayment.mockResolvedValue({ status: 'FAILED', amount: { total: 5000 } });
    const facade = new PaymentsService(
      fixture.firestore as never,
      fixture.portone as never,
      {} as never,
      {} as never,
      fixture.service,
      { createOrMergeIssue: jest.fn() } as never,
    );

    await facade.handleWebhook({
      type: 'Transaction.Failed',
      data: { paymentId: 'order-charge-charge-1' },
    } as never);
    await facade.handleWebhook({
      type: 'Transaction.Failed',
      data: { paymentId: 'order-charge-charge-1' },
    } as never);

    expect(fixture.records.get('orderCharges/charge-1')).toMatchObject({
      status: 'FAILED',
      failedAt: expect.anything(),
    });
    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(1);
  });

  it('재배송비 결제 금액이나 주문 관계가 다르면 확정하지 않는다', async () => {
    const fixture = makeChargePayment();
    fixture.portone.getPayment.mockResolvedValue({
      amount: { total: 4000 },
      status: 'PAID',
      method: { type: 'CARD' },
      transactionId: 'charge-tx-1',
    });

    await expect(
      fixture.service.handleWebhook('Transaction.Paid', 'order-charge-charge-1'),
    ).rejects.toThrow('재배송비 결제 정보가 일치하지 않습니다.');

    expect(fixture.records.get('orderCharges/charge-1')?.status).toBe('PENDING');
  });

  describe('PortOne 상점·통화·채널 확인', () => {
    const productionConfig = {
      RAILWAY_ENVIRONMENT_NAME: 'production',
      PORTONE_STORE_ID: 'store-portone-live',
    };
    const stagingConfig = {
      RAILWAY_ENVIRONMENT_NAME: 'staging',
      PORTONE_STORE_ID: 'store-portone-live',
    };
    const liveChargePayment = {
      amount: { total: 5000 },
      status: 'PAID',
      method: { type: 'CARD' },
      transactionId: 'charge-tx-1',
      storeId: 'store-portone-live',
      currency: 'KRW',
      channel: { type: 'LIVE' },
    };

    it('운영에서 상점·KRW·LIVE 채널이 맞으면 재배송비를 PAID로 확정한다', async () => {
      const fixture = makeChargePayment(productionConfig);
      fixture.portone.getPayment.mockResolvedValue(liveChargePayment);

      await expect(
        fixture.service.handleWebhook('Transaction.Paid', 'order-charge-charge-1'),
      ).resolves.toMatchObject({ ok: true, status: 'PAID' });
      expect(fixture.records.get('orderCharges/charge-1')?.status).toBe('PAID');
    });

    it('스테이징에서는 TEST 채널 재배송비 결제를 확정한다', async () => {
      const fixture = makeChargePayment(stagingConfig);
      fixture.portone.getPayment.mockResolvedValue({
        ...liveChargePayment,
        channel: { type: 'TEST' },
      });

      await expect(
        fixture.service.handleWebhook('Transaction.Paid', 'order-charge-charge-1'),
      ).resolves.toMatchObject({ ok: true, status: 'PAID' });
      expect(fixture.records.get('orderCharges/charge-1')?.status).toBe('PAID');
    });
  });

  it('재배송비 환불의 동시 호출과 완료 뒤 재시도는 PortOne을 한 번만 호출한다', async () => {
    const fixture = makeChargePayment();
    fixture.records.set('orderCharges/charge-1', {
      ...fixture.records.get('orderCharges/charge-1')!,
      status: 'PAID',
      paidAt: new Date('2026-07-17T00:00:00.000Z'),
    });

    await Promise.all([
      fixture.service.refundByOrderId('order-1', '주문 취소'),
      fixture.service.refundByOrderId('order-1', '주문 취소'),
    ]);
    await fixture.service.refundByOrderId('order-1', '주문 취소');

    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
    expect(fixture.portone.refund).toHaveBeenCalledWith(
      'order-charge-charge-1',
      5000,
      '주문 취소',
      expect.stringMatching(/^ghr-order-charge-refund-/),
    );
    expect(fixture.records.get('orderCharges/charge-1')).toMatchObject({
      status: 'REFUNDED',
      refundedAt: expect.anything(),
      refundClaim: null,
    });
  });
});

describe('결제 확정 뒤 결제사 되돌림 웹훅', () => {
  function makeFacade(initial: Record<string, Data>, getPayment?: jest.Mock) {
    const { firestore, records } = makeFirestore(initial);
    const portone = {
      getPayment: getPayment ?? jest.fn().mockResolvedValue(paymentDataWithStatus('CANCELLED')),
    };
    const issueWriter = {
      createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }),
      stageIssue: jest.fn(async (issue: Data, _tx: unknown, _options: unknown) => ({
        issue,
        opened: true,
        write: jest.fn(),
      })),
      alertIfOpened: jest.fn(),
    };
    const finalization = new PaymentFinalizationService(
      firestore as never,
      portone as never,
      {} as never,
      {} as never,
      {} as never,
      issueWriter as never,
      {} as never,
      {} as never,
    );
    const service = new PaymentsService(
      firestore as never,
      portone as never,
      finalization,
      { refundByOrderId: jest.fn() } as never,
      { isOrderChargePaymentId: jest.fn().mockReturnValue(false) } as never,
      issueWriter as never,
    );
    return { service, records, portone, issueWriter };
  }

  const acceptedOrder = { id: 'order-1', storeId: 'store-1', status: 'ACCEPTED' };
  const paidPayment = { id: 'order-1', orderId: 'order-1', status: 'PAID', amount: 100000 };

  it('확정 주문의 결제사 취소는 운영 확인 기록을 남기고 재전송은 같은 기록으로 합친다', async () => {
    const fixture = makeFacade({
      'orders/order-1': acceptedOrder,
      'payments/order-1': paidPayment,
      'settlements/order-1': { id: 'order-1', status: 'confirmed' },
    });
    const webhook = {
      type: 'Transaction.Cancelled',
      data: { paymentId: 'order-1', storeId: 'portone-store', cancellationId: 'cancel-1' },
    } as never;

    await expect(fixture.service.handleWebhook(webhook)).resolves.toEqual({
      ok: true,
      reason: 'provider_reversal_recorded',
    });
    await fixture.service.handleWebhook(webhook);

    expect(fixture.issueWriter.stageIssue).toHaveBeenCalledTimes(2);
    const [first] = fixture.issueWriter.stageIssue.mock.calls[0];
    const [second] = fixture.issueWriter.stageIssue.mock.calls[1];
    expect(first).toEqual(
      expect.objectContaining({
        storeId: 'store-1',
        orderId: 'order-1',
        type: 'PROVIDER_REVERSAL_DETECTED',
        severity: 'critical',
        idempotencyKey: 'provider-reversal:order-1:Transaction.Cancelled:cancel-1',
        latestSnapshot: {
          orderStatus: 'ACCEPTED',
          paymentStatus: 'PAID',
          providerStatus: 'CANCELLED',
          providerEvent: 'Transaction.Cancelled',
          settlementStatus: 'confirmed',
          failureStage: 'provider_reversal',
        },
      }),
    );
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    // 재전송은 관리자가 닫은 기록을 다시 열지 않는다.
    for (const call of fixture.issueWriter.stageIssue.mock.calls) {
      expect(call[2]).toEqual({ keepClosed: true });
    }
    // 주문에는 취소 사실만 더하고 결제·정산 문서는 바꾸지 않는다.
    expect(fixture.records.get('orders/order-1')).toEqual({
      ...acceptedOrder,
      providerCancelledAt: expect.anything(),
    });
    expect(fixture.records.get('payments/order-1')).toEqual(paidPayment);
    expect(fixture.records.get('settlements/order-1')).toEqual({
      id: 'order-1',
      status: 'confirmed',
    });
  });

  it('부분 취소마다 다른 기록을 남긴다', async () => {
    const fixture = makeFacade(
      { 'orders/order-1': { ...acceptedOrder, status: 'DELIVERED' } },
      jest.fn().mockResolvedValue(paymentDataWithStatus('PARTIAL_CANCELLED')),
    );

    for (const cancellationId of ['cancel-1', 'cancel-2']) {
      await fixture.service.handleWebhook({
        type: 'Transaction.PartialCancelled',
        data: { paymentId: 'order-1', storeId: 'portone-store', cancellationId },
      });
    }

    const keys = fixture.issueWriter.createOrMergeIssue.mock.calls.map(
      ([input]) => input.idempotencyKey,
    );
    expect(keys).toEqual([
      'provider-reversal:order-1:Transaction.PartialCancelled:cancel-1',
      'provider-reversal:order-1:Transaction.PartialCancelled:cancel-2',
    ]);
  });

  it.each<[string, Record<string, Data>]>([
    ['우리 쪽에서 취소한 주문', { 'orders/order-1': { ...acceptedOrder, status: 'CANCELLED' } }],
    [
      '환불 claim이 걸린 결제',
      {
        'orders/order-1': acceptedOrder,
        'payments/order-1': { ...paidPayment, refundClaim: { owner: 'payment-refund' } },
      },
    ],
    [
      '환불이 끝난 결제',
      {
        'orders/order-1': acceptedOrder,
        'payments/order-1': { ...paidPayment, status: 'CANCELLED', refundedAt: new Date() },
      },
    ],
  ])('%s의 취소 웹훅은 기록하지 않는다', async (_label, initial) => {
    const fixture = makeFacade(initial);

    await fixture.service.handleWebhook({
      type: 'Transaction.Cancelled',
      data: { paymentId: 'order-1', storeId: 'portone-store' },
    });

    expect(fixture.portone.getPayment).not.toHaveBeenCalled();
    expect(fixture.issueWriter.createOrMergeIssue).not.toHaveBeenCalled();
  });

  it('결제 실패 웹훅은 확정 주문에서 기존처럼 아무 기록도 남기지 않는다', async () => {
    const fixture = makeFacade({ 'orders/order-1': acceptedOrder });

    await expect(
      fixture.service.handleWebhook({
        type: 'Transaction.Failed',
        data: { paymentId: 'order-1', storeId: 'portone-store' },
      }),
    ).resolves.toEqual({ ok: true });

    expect(fixture.issueWriter.createOrMergeIssue).not.toHaveBeenCalled();
  });

  it('분쟁은 환불된 결제여도 기록하고 결제사 조회 실패는 상태로만 남긴다', async () => {
    const fixture = makeFacade(
      {
        'orders/order-1': { ...acceptedOrder, status: 'CANCELLED' },
        'payments/order-1': { ...paidPayment, status: 'CANCELLED', refundedAt: new Date() },
      },
      jest.fn().mockRejectedValue(new PortoneError(503, 'TEMPORARY_ERROR', 'authorization=민감값')),
    );

    await fixture.service.handleWebhook({
      type: 'Transaction.DisputeCreated',
      data: { paymentId: 'order-1', storeId: 'portone-store' },
    });

    expect(fixture.issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'PROVIDER_REVERSAL_DETECTED',
        title: '결제사 분쟁 접수',
        idempotencyKey: 'provider-reversal:order-1:Transaction.DisputeCreated:-',
        latestSnapshot: expect.objectContaining({
          orderStatus: 'CANCELLED',
          providerStatus: 'LOOKUP_FAILED',
          settlementStatus: null,
        }),
      }),
      undefined,
      { keepClosed: true },
    );
    expect(JSON.stringify(fixture.issueWriter.createOrMergeIssue.mock.calls)).not.toMatch(/민감값/);
  });
});

describe('PENDING 정리 cron 동시성', () => {
  function makeCleanup(orderCount: number) {
    const initial: Record<string, Data> = {};
    for (let index = 0; index < orderCount; index += 1) {
      initial[`orders/order-${index}`] = { id: `order-${index}`, status: 'PENDING' };
    }
    const { firestore } = makeFirestore(initial);
    let active = 0;
    let maxActive = 0;
    const releases: Array<() => void> = [];
    const portone = {
      getPayment: jest.fn(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active -= 1;
        return paymentDataWithStatus('FAILED');
      }),
    };
    const finalization = {
      finalizePaidOrder: jest.fn(),
      cancelPendingOrder: jest.fn().mockResolvedValue(true),
      recordPaymentLookupFailure: jest.fn(),
    };
    const service = new PaymentsService(
      firestore as never,
      portone as never,
      finalization as never,
      {} as never,
      {} as never,
      { createOrMergeIssue: jest.fn() } as never,
    );
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    // 대기 중인 PortOne 응답을 풀어 주며 run이 끝날 때까지 기다린다.
    const settle = async (run: Promise<unknown>) => {
      let done = false;
      const tracked = run.finally(() => {
        done = true;
      });
      while (!done) {
        await tick();
        for (const release of releases.splice(0)) release();
      }
      return tracked;
    };
    return { service, portone, finalization, settle, tick, maxActive: () => maxActive };
  }

  it('PortOne 조회를 최대 4건씩만 동시에 보내고 모든 주문을 처리한다', async () => {
    const fixture = makeCleanup(10);

    await fixture.settle(fixture.service.cleanupPendingOrders());

    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(10);
    expect(fixture.maxActive()).toBe(4);
    expect(fixture.finalization.cancelPendingOrder).toHaveBeenCalledTimes(10);
  });

  it('이전 실행이 끝나기 전의 다음 실행은 건너뛰고, 끝난 뒤에는 다시 실행한다', async () => {
    const fixture = makeCleanup(2);

    const first = fixture.service.cleanupPendingOrders();
    await fixture.tick();
    await fixture.service.cleanupPendingOrders();
    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(2);
    await fixture.settle(first);

    await fixture.settle(fixture.service.cleanupPendingOrders());
    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(4);
  });

  it('한 건의 처리 오류는 나머지 주문을 막지 않고, 실행이 끝난 뒤 guard를 푼다', async () => {
    const fixture = makeCleanup(3);
    fixture.portone.getPayment.mockRejectedValueOnce(new Error('조회 실패'));
    fixture.finalization.recordPaymentLookupFailure.mockRejectedValueOnce(new Error('기록 실패'));

    await expect(fixture.settle(fixture.service.cleanupPendingOrders())).rejects.toThrow(
      '기록 실패',
    );
    expect(fixture.finalization.cancelPendingOrder).toHaveBeenCalledTimes(2);

    await fixture.settle(fixture.service.cleanupPendingOrders());
    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(6);
  });

  it('조회 뒤 취소가 실패하면 조회 실패로 기록하지 않고 다음 실행이 다시 취소한다', async () => {
    const fixture = makeCleanup(2);
    fixture.finalization.cancelPendingOrder.mockRejectedValueOnce(new Error('tx 실패'));

    await fixture.settle(fixture.service.cleanupPendingOrders());
    expect(fixture.finalization.recordPaymentLookupFailure).not.toHaveBeenCalled();

    await fixture.settle(fixture.service.cleanupPendingOrders());
    expect(fixture.finalization.cancelPendingOrder).toHaveBeenCalledTimes(4);
  });
});

describe('새 주문 운영 알림', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const roundOrder = {
    orderNumber: '20261101-000007',
    buyerName: '홍길동',
    buyerPhone: '010-1234-5678',
    deliveryPhone: '010-1234-5678',
    address: '경기도 이천시 중리천로 1 101호',
    requestNote: '문 앞에 두세요',
    orderItems: [
      {
        roundItemId: 'round-item-1',
        productId: 'product-1',
        productName: '동양란 춘란',
        quantity: 2,
        selectedOptions: [{ name: '메시지 카드', value: '사랑하는 엄마에게' }],
      },
      { roundItemId: 'round-item-2', productId: 'product-2', productName: '호접란', quantity: 1 },
    ],
  };

  it('결제가 확정된 회차 주문은 회차 이름·상품·금액만 담아 1회 알린다', async () => {
    const fixture = makeFinalization(roundOrder);

    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toEqual({
      ok: true,
      status: 'ACCEPTED',
    });
    await flush();

    expect(fixture.opsAlert.send).toHaveBeenCalledTimes(1);
    expect(fixture.opsAlert.send).toHaveBeenCalledWith({
      level: 'info',
      title: '새 주문',
      lines: [
        '회차: 10월 4주 금요 회차',
        '· 동양란 춘란 × 2',
        '· 호접란 × 1',
        '결제 금액: 100,000원',
      ],
      links: [{ label: '주문 보기', path: '/orders/order-1' }],
    });
    const sent = JSON.stringify(fixture.opsAlert.send.mock.calls);
    for (const forbidden of [
      'store-1',
      'user-1',
      'round-1',
      'product-1',
      '20261101-000007',
      '홍길동',
      '010-1234-5678',
      '중리천로',
      '문 앞에',
      '사랑하는 엄마에게',
      '메시지 카드',
      'tx-1',
    ]) {
      expect(sent).not.toContain(forbidden);
    }
  });

  it('이미 처리된 결제의 웹훅 재전송은 다시 알리지 않는다', async () => {
    const fixture = makeFinalization(roundOrder);

    await fixture.service.finalizePaidOrder('order-1', paymentData);
    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toEqual({
      ok: true,
      reason: 'already_processed',
    });
    await flush();

    expect(fixture.opsAlert.send).toHaveBeenCalledTimes(1);
  });

  it('공동구매 참여는 문구를 나누고 옛 단일 상품 필드를 쓴다', async () => {
    const fixture = makeFinalization({
      saleType: 'group',
      schemaVersion: undefined,
      roundId: undefined,
      reservationId: undefined,
      orderItems: undefined,
      productName: '심비디움 공동구매',
      quantity: 3,
    });

    await fixture.service.finalizePaidOrder('order-1', paymentData);
    await flush();

    expect(fixture.opsAlert.send).toHaveBeenCalledWith({
      level: 'info',
      title: '공동구매 참여',
      lines: ['· 심비디움 공동구매 × 3', '결제 금액: 100,000원'],
      links: [{ label: '주문 보기', path: '/orders/order-1' }],
    });
  });

  it.each([
    ['결제 전 상태', paymentDataWithStatus('PENDING')],
    ['금액 불일치', paymentDataWithStatus('PAID', { amount: { total: 99999 } })],
  ])('%s이면 알리지 않는다', async (_name, data) => {
    const fixture = makeFinalization(roundOrder);

    await fixture.service.finalizePaidOrder('order-1', data);
    await flush();

    expect(fixture.opsAlert.send).not.toHaveBeenCalled();
  });

  it('알림 전송을 기다리지 않아 손님 알림이 늦어지지 않는다', async () => {
    const fixture = makeFinalization(roundOrder);
    fixture.opsAlert.send.mockReturnValue(new Promise(() => undefined));

    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toEqual({
      ok: true,
      status: 'ACCEPTED',
    });
    expect(fixture.notifications.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('회차 이름을 읽지 못하면 이름 줄만 빼고 알리고 결제 확정은 그대로 끝난다', async () => {
    const fixture = makeFinalization(roundOrder);
    fixture.firestore.doc('saleRounds/round-1')?.get.mockRejectedValue(new Error('UNAVAILABLE'));

    await expect(fixture.service.finalizePaidOrder('order-1', paymentData)).resolves.toEqual({
      ok: true,
      status: 'ACCEPTED',
    });
    await flush();

    expect(fixture.opsAlert.send).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '새 주문',
        lines: ['· 동양란 춘란 × 2', '· 호접란 × 1', '결제 금액: 100,000원'],
      }),
    );
    expect(fixture.notifications.sendToUser).toHaveBeenCalledTimes(1);
  });

  it('운영 알림이 꺼져 있으면 회차 문서도 읽지 않는다', async () => {
    const fixture = makeFinalization(roundOrder);
    fixture.opsAlert.enabled = false;

    await fixture.service.finalizePaidOrder('order-1', paymentData);
    await flush();

    expect(fixture.opsAlert.send).not.toHaveBeenCalled();
    expect(fixture.firestore.doc).not.toHaveBeenCalledWith('saleRounds/round-1');
  });
});

describe('PENDING 정리 작업의 취소 뒤 환불 실패 처리(#904 후속)', () => {
  function makeCleanupWith(orders: Record<string, Data>, payment = paymentDataWithStatus('PAID')) {
    const { firestore } = makeFirestore(orders);
    const portone = { getPayment: jest.fn().mockResolvedValue(payment) };
    const finalization = {
      finalizePaidOrder: jest
        .fn()
        .mockResolvedValue({ ok: false, reason: 'cancelled_paid_refunded' }),
      cancelPendingOrder: jest.fn().mockResolvedValue(true),
      recordPaymentLookupFailure: jest.fn().mockResolvedValue(undefined),
    };
    const service = new PaymentsService(
      firestore as never,
      portone as never,
      finalization as never,
      {} as never,
      {} as never,
      { createOrMergeIssue: jest.fn() } as never,
    );
    return { service, portone, finalization };
  }

  it('결제 확정·환불이 실패해도 결제 조회 실패(PAYMENT_LOOKUP_FAILED)로 남기지 않고 다른 주문을 계속 본다', async () => {
    const fixture = makeCleanupWith({
      'orders/order-a': { id: 'order-a', status: 'PENDING' },
      'orders/order-b': { id: 'order-b', status: 'PENDING' },
    });
    fixture.finalization.finalizePaidOrder.mockRejectedValueOnce(new Error('PortOne 환불 실패'));

    await expect(fixture.service.cleanupPendingOrders()).resolves.toBeUndefined();

    expect(fixture.finalization.finalizePaidOrder).toHaveBeenCalledTimes(2);
    expect(fixture.finalization.recordPaymentLookupFailure).not.toHaveBeenCalled();
  });

  it('결제 조회 자체가 실패하면 지금처럼 PAYMENT_LOOKUP_FAILED로 남긴다', async () => {
    const fixture = makeCleanupWith({ 'orders/order-a': { id: 'order-a', status: 'PENDING' } });
    const lookupError = new PortoneError(503, 'UNKNOWN', 'PortOne 장애');
    fixture.portone.getPayment.mockRejectedValueOnce(lookupError);

    await fixture.service.cleanupPendingOrders();

    expect(fixture.finalization.recordPaymentLookupFailure).toHaveBeenCalledWith(
      'order-a',
      lookupError,
    );
    expect(fixture.finalization.finalizePaidOrder).not.toHaveBeenCalled();
  });

  it(`취소 뒤 환불이 자동 재시도 상한(${AUTO_REFUND_RETRY_LIMIT}회)만큼 실패한 주문은 다시 부르지 않는다`, async () => {
    const fixture = makeCleanupWith({
      'orders/exhausted': {
        id: 'exhausted',
        status: 'PENDING',
        cancellation: { status: 'REFUND_FAILED', autoRefundFailures: AUTO_REFUND_RETRY_LIMIT },
      },
      'orders/retrying': {
        id: 'retrying',
        status: 'PENDING',
        cancellation: { status: 'REFUND_FAILED', autoRefundFailures: AUTO_REFUND_RETRY_LIMIT - 1 },
      },
    });

    await fixture.service.cleanupPendingOrders();

    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(1);
    expect(fixture.portone.getPayment).toHaveBeenCalledWith('retrying');
  });
});
