import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentRefundService } from './payment-refund.service';
import { RoundOrderLifecycleService } from '../orders/round-order-lifecycle.service';

type Data = Record<string, unknown>;

type MockDocumentRef = {
  path: string;
  get: () => Promise<MockSnapshot>;
  set: (data: Data) => Promise<void>;
  update: (data: Data) => Promise<void>;
};

type MockSnapshot = {
  exists: boolean;
  data(): Data | null;
  ref?: MockDocumentRef;
};

type MockQueryDocument = {
  id: string;
  data(): Data;
  ref: MockDocumentRef;
};

type MockQuery = {
  where(field: string, op: string, value: unknown): MockQuery;
  limit(value?: number): MockQuery;
  get(): Promise<{ empty: boolean; docs: MockQueryDocument[] }>;
};

type MockTransaction = {
  get(target: MockDocumentRef | MockQuery): Promise<unknown>;
  getAll(...refs: MockDocumentRef[]): Promise<unknown[]>;
  set(ref: MockDocumentRef, data: Data): void;
  update(ref: MockDocumentRef, data: Data): void;
};

type CancellationInput = {
  storeId: string;
  orderId: string;
  reason: string;
};

type CancellationLifecycleHook = {
  applyLocalCancellation: (input: CancellationInput) => Promise<{
    completed: boolean;
    needsRefund: boolean;
  }>;
};

type MockFirestore = {
  doc(path: string): MockDocumentRef;
  collection(name: string): MockQuery;
  runTransaction<T>(callback: (tx: MockTransaction) => Promise<T>): Promise<T>;
  Timestamp: { now(): Date };
  FieldValue: { increment(value: number): { __increment: number } };
};

function makeSnap(data: Data | null, ref?: MockDocumentRef): MockSnapshot {
  return { exists: data !== null, data: () => data, ref };
}

function makeFirestore(initial: Record<string, Data>) {
  const records = new Map<string, Data>(Object.entries(initial));
  const refs = new Map<string, MockDocumentRef>();
  const doc = (path: string): MockDocumentRef => {
    if (!refs.has(path)) {
      const ref: MockDocumentRef = {
        path,
        get: jest.fn(() => Promise.resolve(makeSnap(records.get(path) ?? null, ref))),
        set: jest.fn((data: Data) => {
          records.set(path, data);
          return Promise.resolve();
        }),
        update: jest.fn((data: Data) => {
          records.set(path, { ...(records.get(path) ?? {}), ...data });
          return Promise.resolve();
        }),
      };
      refs.set(path, ref);
    }
    return refs.get(path)!;
  };
  const collection = (name: string): MockQuery => {
    const filters: Array<[string, string, unknown]> = [];
    const query: MockQuery = {
      where(field: string, op: string, value: unknown) {
        filters.push([field, op, value]);
        return query;
      },
      limit() {
        return query;
      },
      get() {
        const docs = Array.from(records.entries())
          .filter(([path, data]) => {
            if (!path.startsWith(`${name}/`)) return false;
            return filters.every(([field, op, value]) =>
              op === '<' ? true : data[field] === value,
            );
          })
          .map(([path, data]) => ({
            id: path.split('/').at(-1) ?? '',
            data: () => data,
            ref: doc(path),
          }));
        return Promise.resolve({ empty: docs.length === 0, docs });
      },
    };
    return query;
  };

  let transactionQueue = Promise.resolve();
  const firestore: MockFirestore = {
    doc,
    collection,
    runTransaction: jest.fn(<T>(callback: (tx: MockTransaction) => Promise<T>) => {
      const result = transactionQueue.then(async () => {
        const pending = new Map<string, Data>();
        const tx: MockTransaction = {
          get: jest.fn((target: MockDocumentRef | MockQuery): Promise<unknown> =>
            'path' in target
              ? Promise.resolve(
                  makeSnap(pending.get(target.path) ?? records.get(target.path) ?? null, target),
                )
              : target.get(),
          ),
          getAll: (...refs) => Promise.all(refs.map((ref) => tx.get(ref))),
          set: jest.fn((ref: MockDocumentRef, data: Data) => pending.set(ref.path, data)),
          update: jest.fn((ref: MockDocumentRef, data: Data) => {
            const current = pending.get(ref.path) ?? records.get(ref.path) ?? {};
            pending.set(ref.path, { ...current, ...data });
          }),
        };
        const value = await callback(tx);
        for (const [path, data] of pending) records.set(path, data);
        return value;
      });
      transactionQueue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    }),
    Timestamp: {
      now: jest.fn(() => new Date('2026-08-23T00:00:00.000Z')),
    },
    FieldValue: { increment: jest.fn((value: number) => ({ __increment: value })) },
  };
  return { firestore, records };
}

function makeOrder(overrides: Data = {}) {
  return {
    id: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    status: 'PENDING',
    schemaVersion: 2,
    roundId: 'round-1',
    reservationId: 'reservation-1',
    saleType: 'normal',
    totalAmount: 100000,
    deliveryAddress: { address: '경기도 이천시 중리천로 1' },
    orderItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
    ...overrides,
  };
}

function makeFixture(orderOverrides: Data = {}) {
  const { firestore, records } = makeFirestore({
    'orders/order-1': makeOrder(orderOverrides),
    'saleRounds/round-1': {
      storeId: 'store-1',
      schedule: { orderCloseAt: '2099-08-23T00:00:00.000Z' },
    },
  });
  const portone = {
    refund: jest.fn().mockResolvedValue(undefined),
    // UNKNOWN 환불 재시도는 POST 전에 PortOne 상태를 다시 읽는다. 기본값은 아직 환불되지 않은 PAID.
    getPayment: jest.fn().mockResolvedValue({ id: 'order-1', status: 'PAID', amount: { total: 100000 } }),
  };
  const issueWriter = { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) };
  const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
  const refunds = new PaymentRefundService(
    firestore as never,
    portone as never,
    issueWriter as never,
    retention as never,
  );
  const capacity = {
    reserveCheckout: jest.fn().mockResolvedValue({ id: 'late-reservation-1' }),
    consumeReservationInTransaction: jest.fn().mockResolvedValue({ status: 'CONSUMED' }),
    releaseReservationInTransaction: jest.fn().mockResolvedValue({ status: 'RELEASED' }),
    releaseForOrderCancellationInTransaction: jest
      .fn()
      .mockResolvedValue({ reservation: { status: 'RELEASED' }, counters: null }),
    adjustHeldOrderCountInTransaction: jest.fn().mockResolvedValue({
      heldOrderCount: 0,
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
    }),
    reacquireAndConsumeLatePaymentInTransaction: jest
      .fn()
      .mockResolvedValue({ id: 'late-reservation-1', status: 'CONSUMED' }),
  };
  const notifications = { sendToUser: jest.fn() };
  const finalization = new PaymentFinalizationService(
    firestore as never,
    portone as never,
    notifications as never,
    { log: jest.fn() } as never,
    capacity as never,
    issueWriter as never,
    retention as never,
    refunds,
  );
  const payments = {
    processRefundByOrderId: jest.fn((orderId: string, reason: string) =>
      refunds.refundByOrderId(orderId, reason),
    ),
    refundOrderChargesByOrderId: jest.fn().mockResolvedValue({ unsettledCount: 0 }),
  };
  const settlements = { cancelSettlement: jest.fn().mockResolvedValue(undefined) };
  const lifecycle = new RoundOrderLifecycleService(
    firestore as never,
    payments as never,
    settlements as never,
    capacity as never,
  );
  return { firestore, records, portone, payments, finalization, lifecycle, notifications, capacity };
}

const paidPayment = {
  amount: { total: 100000 },
  status: 'PAID',
  method: { type: 'CARD' },
  transactionId: 'tx-1',
} as never;

type Fixture = ReturnType<typeof makeFixture>;

// 진행 중 취소(LOCAL_PENDING) 주문에 PAID가 확인됐는데 환불 요청 결과가 불명확(시간 초과)한 상태를
// 실제 첫 finalization으로 만든다: 주문 PENDING + REFUND_FAILED, 결제 PAID + refundClaim UNKNOWN.
async function leaveRefundFailedPendingOrder(fixture: Fixture): Promise<string> {
  fixture.portone.refund.mockRejectedValueOnce(new Error('PortOne timeout'));
  await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).rejects.toThrow(
    'PortOne timeout',
  );
  expect(fixture.records.get('orders/order-1')).toMatchObject({
    status: 'PENDING',
    cancellation: { status: 'REFUND_FAILED' },
  });
  expect(fixture.records.get('payments/order-1')).toMatchObject({
    status: 'PAID',
    refundClaim: expect.objectContaining({ owner: 'payment-refund', status: 'UNKNOWN' }),
  });
  const providerKey = (fixture.records.get('payments/order-1')?.['refundClaim'] as Data)[
    'providerKey'
  ];
  expect(typeof providerKey).toBe('string');
  return providerKey as string;
}

function expectNotAccepted(fixture: Fixture) {
  expect(fixture.records.get('orders/order-1')?.['status']).toBe('PENDING');
  expect(fixture.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
  expect(fixture.notifications.sendToUser).not.toHaveBeenCalledWith(
    'user-1',
    'ORDER_ACCEPTED',
    expect.anything(),
    'order-1',
  );
}

// 환불 재시도가 성공하면 결제 확정 경로가 REFUND_FAILED로 멈춘 PENDING 주문의 취소를 마무리한다.
// 정상 접수(ACCEPTED)로 빠지지 않고, 원래 취소 사유를 지키며, 결제 예약을 한 번 돌려준다.
function expectCancellationCompletedAfterRetry(fixture: Fixture, reason: string) {
  expect(fixture.records.get('orders/order-1')).toMatchObject({
    status: 'CANCELLED',
    cancelReason: reason,
    cancellation: expect.objectContaining({ status: 'COMPLETED', reason }),
  });
  expect(fixture.capacity.consumeReservationInTransaction).not.toHaveBeenCalled();
  expect(fixture.capacity.releaseForOrderCancellationInTransaction).toHaveBeenCalledTimes(1);
  expect(fixture.capacity.releaseForOrderCancellationInTransaction).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ reservationId: 'reservation-1', decrementHeld: false }),
  );
  expect(fixture.notifications.sendToUser).not.toHaveBeenCalledWith(
    'user-1',
    'ORDER_ACCEPTED',
    expect.anything(),
    expect.anything(),
  );
}

function refundProviderKeys(fixture: Fixture): unknown[] {
  return (fixture.portone.refund.mock.calls as unknown[][]).map((call) => call[3]);
}

describe('P0-002 회차 취소와 결제 finalization 경합', () => {
  it('cancel first: 완료된 취소 뒤 늦은 PAID를 기존 환불 경로로 수렴시킨다', async () => {
    const fixture = makeFixture();

    await fixture.lifecycle.cancelByConsumer({
      storeId: 'store-1',
      orderId: 'order-1',
      userId: 'user-1',
      reason: '소비자 취소',
    });
    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: false, reason: 'cancelled_paid_refunded' });
    expect(fixture.records.get('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
    expect(fixture.records.get('payments/order-1')).toMatchObject({
      status: 'CANCELLED',
      refundAmount: 100000,
    });
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
  });

  it('payment first: 취소 요청이 시작된 뒤 결제 확정이 먼저 커밋되어도 최신 상태로 환불 취소한다', async () => {
    const fixture = makeFixture();
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const readStarted = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const orderRef = fixture.firestore.doc('orders/order-1');
    const originalGet = orderRef.get;
    let firstRead = true;
    orderRef.get = jest.fn(async () => {
      const snapshot = await originalGet();
      if (firstRead) {
        firstRead = false;
        reached();
        await gate;
      }
      return snapshot;
    });

    const cancellation = fixture.lifecycle.cancelByConsumer({
      storeId: 'store-1',
      orderId: 'order-1',
      userId: 'user-1',
      reason: '소비자 취소',
    });
    await readStarted;

    await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).resolves.toEqual({
      ok: true,
      status: 'ACCEPTED',
    });
    expect(fixture.records.get('orders/order-1')?.status).toBe('ACCEPTED');

    release();
    await cancellation;

    expect(fixture.records.get('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
    expect(fixture.records.get('payments/order-1')).toMatchObject({ status: 'CANCELLED' });
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
  });

  it('cancellation claim first: PAID가 기록되어도 로컬 취소가 최신 결제를 다시 확인한다', async () => {
    const fixture = makeFixture();
    let release!: () => void;
    let reached!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const applyStarted = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const lifecycleHook = fixture.lifecycle as unknown as CancellationLifecycleHook;
    const unboundOriginalApply = lifecycleHook.applyLocalCancellation;
    const originalApply = unboundOriginalApply.bind(
      fixture.lifecycle,
    ) as CancellationLifecycleHook['applyLocalCancellation'];
    lifecycleHook.applyLocalCancellation = (input) => {
      reached();
      return gate.then(() => originalApply(input));
    };

    const cancellation = fixture.lifecycle.cancelByConsumer({
      storeId: 'store-1',
      orderId: 'order-1',
      userId: 'user-1',
      reason: '소비자 취소',
    });
    await applyStarted;

    await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).resolves.toEqual({
      ok: false,
      reason: 'cancelled_paid_refunded',
    });
    expect(fixture.records.get('orders/order-1')?.status).toBe('PENDING');
    expect(fixture.records.get('payments/order-1')?.status).toBe('CANCELLED');

    release();
    await cancellation;

    expect(fixture.records.get('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
    expect(fixture.records.get('payments/order-1')).toMatchObject({ status: 'CANCELLED' });
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
  });

  it('cancellation claim exists: 진행 중 취소는 정상 ACCEPTED 전환을 차단한다', async () => {
    const fixture = makeFixture({
      cancellation: { status: 'LOCAL_PENDING', reason: '소비자 취소' },
    });

    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: false, reason: 'cancelled_paid_refunded' });
    expect(fixture.records.get('orders/order-1')?.status).toBe('PENDING');
    expect(fixture.records.get('payments/order-1')?.status).toBe('CANCELLED');
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
  });

  it('취소 후 확인된 결제의 환불 실패는 정상 취소 완료로 숨기지 않는다', async () => {
    const fixture = makeFixture({
      status: 'CANCELLED',
      cancelReason: '소비자 취소',
      cancellation: { status: 'COMPLETED', reason: '소비자 취소' },
    });
    fixture.portone.refund.mockRejectedValueOnce(new Error('환불 실패'));

    await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).rejects.toThrow(
      '환불 실패',
    );
    expect(fixture.records.get('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'REFUND_FAILED' },
    });
    expect(fixture.records.get('payments/order-1')).toMatchObject({
      status: 'PAID',
      refundClaim: expect.objectContaining({ owner: 'payment-refund', status: 'UNKNOWN' }),
    });
  });

  it('REFUND_FAILED로 남은 PENDING 주문의 PAID 재확정은 ACCEPTED 대신 같은 providerKey로 재조회 후 환불한다', async () => {
    const fixture = makeFixture({
      cancellation: { status: 'LOCAL_PENDING', reason: '회차 취소' },
    });
    const providerKey = await leaveRefundFailedPendingOrder(fixture);

    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: false, reason: 'cancelled_paid_refunded' });
    expectCancellationCompletedAfterRetry(fixture, '회차 취소');
    // 첫 시도와 재시도 모두 환불 요청 전에 PortOne 상태를 먼저 읽고, 같은 provider 멱등 키로만 요청한다.
    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(2);
    expect(fixture.portone.getPayment.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.portone.refund.mock.invocationCallOrder[0],
    );
    expect(fixture.portone.getPayment.mock.invocationCallOrder[1]).toBeLessThan(
      fixture.portone.refund.mock.invocationCallOrder[1],
    );
    expect(refundProviderKeys(fixture)).toEqual([providerKey, providerKey]);
    expect(fixture.records.get('payments/order-1')).toMatchObject({
      status: 'CANCELLED',
      refundAmount: 100000,
    });
  });

  it('REFUND_FAILED 재확정에서 첫 환불이 이미 반영됐으면 다시 요청하지 않고 결제를 환불 완료로 맞춘다', async () => {
    const fixture = makeFixture({
      cancellation: { status: 'LOCAL_PENDING', reason: '회차 취소' },
    });
    await leaveRefundFailedPendingOrder(fixture);
    fixture.portone.getPayment.mockResolvedValueOnce({
      id: 'order-1',
      status: 'CANCELLED',
      amount: { total: 100000 },
    });

    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: false, reason: 'cancelled_paid_refunded' });
    expectCancellationCompletedAfterRetry(fixture, '회차 취소');
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
    expect(fixture.records.get('payments/order-1')).toMatchObject({
      status: 'CANCELLED',
      refundAmount: 100000,
    });
  });

  it('REFUND_FAILED 재확정에서 PortOne 재조회가 실패하면 refundClaim과 providerKey를 지우지 않는다', async () => {
    const fixture = makeFixture({
      cancellation: { status: 'LOCAL_PENDING', reason: '회차 취소' },
    });
    const providerKey = await leaveRefundFailedPendingOrder(fixture);
    fixture.portone.getPayment.mockRejectedValueOnce(new Error('PortOne 조회 실패'));

    await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).rejects.toThrow(
      'PortOne 조회 실패',
    );

    expectNotAccepted(fixture);
    expect(fixture.portone.refund).toHaveBeenCalledTimes(1);
    expect(fixture.records.get('orders/order-1')).toMatchObject({
      cancellation: { status: 'REFUND_FAILED' },
    });
    expect(fixture.records.get('payments/order-1')).toMatchObject({
      status: 'PAID',
      refundClaim: expect.objectContaining({ status: 'UNKNOWN', providerKey }),
    });
  });

  it('환불 실패 기록은 취소 소유자가 남긴 cancellation 값을 지키고 자동 재시도 횟수를 센다', async () => {
    const fixture = makeFixture({
      cancellation: {
        status: 'LOCAL_PENDING',
        reason: '회차 취소',
        owner: 'round-cancel',
        requestedBy: 'seller-1',
      },
    });

    await leaveRefundFailedPendingOrder(fixture);

    expect(fixture.records.get('orders/order-1')?.['cancellation']).toMatchObject({
      status: 'REFUND_FAILED',
      reason: '회차 취소',
      owner: 'round-cancel',
      requestedBy: 'seller-1',
      autoRefundFailures: 1,
    });
  });

  it('완료된 취소에 생긴 환불 실패는 결제 확정 경로가 소유하고, 재시도 성공 뒤 다시 COMPLETED로 닫는다', async () => {
    const fixture = makeFixture({
      status: 'CANCELLED',
      cancelReason: '소비자 취소',
      cancellation: { status: 'COMPLETED', reason: '소비자 취소' },
    });
    fixture.portone.refund.mockRejectedValueOnce(new Error('환불 실패'));
    await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).rejects.toThrow(
      '환불 실패',
    );
    expect(fixture.records.get('orders/order-1')?.['cancellation']).toMatchObject({
      status: 'REFUND_FAILED',
      owner: 'payment-finalization',
      reason: '소비자 취소',
      autoRefundFailures: 1,
    });

    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: false, reason: 'cancelled_paid_refunded' });
    expect(fixture.records.get('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancelReason: '소비자 취소',
      cancellation: expect.objectContaining({ status: 'COMPLETED', reason: '소비자 취소' }),
    });
    expect(fixture.records.get('payments/order-1')?.['status']).toBe('CANCELLED');
    // 이미 CANCELLED였던 주문이라 결제 예약은 원래 취소에서 정리됐다. 다시 돌려주지 않는다.
    expect(fixture.capacity.releaseForOrderCancellationInTransaction).not.toHaveBeenCalled();
  });

  it('배송 후 환불이 REFUND_FAILED로 남은 주문에 PAID가 다시 와도 PortOne이 이미 취소면 환불을 요청하지 않는다', async () => {
    const fixture = makeFixture({
      status: 'DELIVERED',
      cancellation: {
        status: 'REFUND_FAILED',
        reason: '배송 후 환불',
        owner: 'post-delivery-refund',
      },
    });
    fixture.records.set('payments/order-1', {
      id: 'order-1',
      orderId: 'order-1',
      status: 'PAID',
      amount: 100000,
      portonePaymentId: 'order-1',
    });
    fixture.portone.getPayment.mockResolvedValueOnce({
      id: 'order-1',
      status: 'CANCELLED',
      amount: { total: 100000 },
    });

    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: false, reason: 'cancelled_paid_refunded' });
    expect(fixture.portone.getPayment).toHaveBeenCalledTimes(1);
    expect(fixture.portone.refund).not.toHaveBeenCalled();
    expect(fixture.records.get('payments/order-1')?.['status']).toBe('CANCELLED');
    // 배송 후 주문의 마무리(정산 정리 등)는 배송 후 환불 소유자가 맡는다. 주문 상태는 그대로 둔다.
    expect(fixture.records.get('orders/order-1')).toMatchObject({
      status: 'DELIVERED',
      cancellation: expect.objectContaining({
        status: 'REFUND_FAILED',
        owner: 'post-delivery-refund',
      }),
    });
  });

  it('환불 소유 기록이 남은 결제 문서는 정상 확정 경로에서도 PAID로 덮어쓰지 않는다', async () => {
    const fixture = makeFixture();
    const refundClaim = {
      token: 'refund-token-1',
      owner: 'payment-refund',
      status: 'UNKNOWN',
      providerKey: 'ghr-payment-refund-existing-key',
      expiresAt: 0,
    };
    fixture.records.set('payments/order-1', {
      id: 'order-1',
      orderId: 'order-1',
      status: 'PAID',
      amount: 100000,
      portonePaymentId: 'order-1',
      refundClaim,
    });

    await expect(fixture.finalization.finalizePaidOrder('order-1', paidPayment)).rejects.toThrow(
      '환불 기록이 남은 결제 문서는 PAID로 덮어쓰지 않습니다.',
    );

    // 트랜잭션 전체가 중단되므로 주문 전환·결제 덮어쓰기 모두 커밋되지 않는다.
    expect(fixture.records.get('orders/order-1')?.['status']).toBe('PENDING');
    expect(fixture.notifications.sendToUser).not.toHaveBeenCalled();
    expect(fixture.records.get('payments/order-1')?.['refundClaim']).toEqual(refundClaim);
    expect(fixture.portone.refund).not.toHaveBeenCalled();
  });

  it('normal payment: 취소 claim이 없는 PAID는 기존 ACCEPTED 전환을 유지한다', async () => {
    const fixture = makeFixture();

    const result = await fixture.finalization.finalizePaidOrder('order-1', paidPayment);

    expect(result).toEqual({ ok: true, status: 'ACCEPTED' });
    expect(fixture.records.get('orders/order-1')?.status).toBe('ACCEPTED');
    expect(fixture.records.get('payments/order-1')?.status).toBe('PAID');
    expect(fixture.portone.refund).not.toHaveBeenCalled();
  });

  it('normal unpaid cancellation: 결제 기록이 없으면 PortOne 환불 없이 취소한다', async () => {
    const fixture = makeFixture();

    await fixture.lifecycle.cancelByConsumer({
      storeId: 'store-1',
      orderId: 'order-1',
      userId: 'user-1',
      reason: '소비자 취소',
    });

    expect(fixture.records.get('orders/order-1')?.status).toBe('CANCELLED');
    expect(fixture.records.has('payments/order-1')).toBe(false);
    expect(fixture.portone.refund).not.toHaveBeenCalled();
    expect(fixture.payments.processRefundByOrderId).not.toHaveBeenCalled();
  });
});
