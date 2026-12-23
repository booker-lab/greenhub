// 취소 주문 늦은 결제 수렴(PaymentsService.reconcileCancelledOrderPayments, MONEY-2) 계약.
// 결제 시간 초과·결제 실패로 먼저 취소한 주문에 결제가 늦게 완료되고 웹훅까지 빠져도, 최근 취소 주문을
// PortOne에 다시 물어 PAID면 기존 finalizePaidOrder로만 넘긴다. PAID가 아니면 아무것도 바꾸지 않는다.
// 실제 PortOne 호출 없음. 확정 경로 자체(한도 재확보·환불)는 payments.service.spec.ts 등이 소유한다.

import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { PaymentsService } from './payments.service';
import {
  PORTONE_TIMEOUT_ERROR_STATUS,
  PORTONE_TIMEOUT_ERROR_TYPE,
  PortoneError,
} from './portone.client';

type Occ = ReturnType<typeof createOccFirestore>;

const NOW = Date.parse('2026-12-05T03:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function paid(amount = 30000) {
  return { id: 'ignored', status: 'PAID', amount: { total: amount }, method: { type: 'CARD' } };
}

function makeService(occ: Occ, getPayment: jest.Mock, finalizePaidOrder?: jest.Mock) {
  const finalization = {
    finalizePaidOrder:
      finalizePaidOrder ?? jest.fn().mockResolvedValue({ ok: true, status: 'ACCEPTED' }),
  };
  const service = new PaymentsService(
    occ.firestore as never,
    { getPayment } as never,
    finalization as never,
    {} as never,
    { isOrderChargePaymentId: () => false } as never,
    { createOrMergeIssue: jest.fn() } as never,
  );
  return { service, finalization };
}

function seedCancelled(occ: Occ, orderId: string, overrides: Record<string, unknown> = {}) {
  occ.seed(`orders/${orderId}`, {
    id: orderId,
    userId: 'consumer-1',
    storeId: 'store-1',
    schemaVersion: 2,
    status: 'CANCELLED',
    cancelReason: 'timeout',
    totalAmount: 30000,
    updatedAt: new Date(NOW - 20 * MINUTE),
    ...overrides,
  });
}

describe('취소 주문 늦은 결제 수렴(reconcileCancelledOrderPayments)', () => {
  let now = NOW;

  beforeEach(() => {
    now = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each(['timeout', 'payment_failed'])(
    '%s로 취소한 주문이 PortOne에서 PAID면 기존 finalizePaidOrder로 넘긴다',
    async (cancelReason) => {
      const occ = createOccFirestore();
      seedCancelled(occ, 'order-1', { cancelReason });
      const getPayment = jest.fn().mockResolvedValue(paid());
      const { service, finalization } = makeService(occ, getPayment);

      await service.reconcileCancelledOrderPayments();

      expect(getPayment).toHaveBeenCalledWith('order-1');
      expect(finalization.finalizePaidOrder).toHaveBeenCalledWith('order-1', paid(), {
        autoRetryLimit: 5,
      });
      const order = occ.getData('orders/order-1');
      expect(order?.['latePaymentCheckedAtMs']).toBe(NOW);
      // 조회 범위 기준인 updatedAt과 취소 상태는 이 작업이 바꾸지 않는다.
      expect(order?.['status']).toBe('CANCELLED');
      expect(order?.['cancelReason']).toBe(cancelReason);
      expect(order?.['updatedAt']).toEqual(new Date(NOW - 20 * MINUTE));
    },
  );

  it('PortOne이 PAID가 아니거나 결제 건이 없으면 아무것도 확정하지 않는다', async () => {
    const occ = createOccFirestore();
    seedCancelled(occ, 'order-ready');
    seedCancelled(occ, 'order-missing');
    seedCancelled(occ, 'order-e2e-scope', { cancelReason: 'payment_failed' });
    const getPayment = jest.fn(async (orderId: string) => {
      if (orderId === 'order-ready') return { ...paid(), status: 'READY' };
      if (orderId === 'order-missing') {
        throw new PortoneError(404, 'PAYMENT_NOT_FOUND', '결제 건이 존재하지 않습니다.');
      }
      throw new PortoneError(404, 'E2E_PAYMENT_OUT_OF_SCOPE', 'E2E 실행 범위 밖 결제입니다.');
    });
    const { service, finalization } = makeService(occ, getPayment);

    await expect(service.reconcileCancelledOrderPayment('order-ready')).resolves.toBe('not_paid');
    await expect(service.reconcileCancelledOrderPayment('order-missing')).resolves.toBe('not_paid');
    await expect(service.reconcileCancelledOrderPayment('order-e2e-scope')).resolves.toBe(
      'not_paid',
    );
    expect(finalization.finalizePaidOrder).not.toHaveBeenCalled();
  });

  it('대상이 아닌 취소 주문은 PortOne에 묻지 않는다', async () => {
    const occ = createOccFirestore();
    seedCancelled(occ, 'customer-cancel', { cancelReason: '고객 요청' });
    seedCancelled(occ, 'amount-mismatch', { cancelReason: 'amount_mismatch' });
    seedCancelled(occ, 'too-old', { updatedAt: new Date(NOW - 73 * HOUR) });
    seedCancelled(occ, 'late-refunded', { latePaymentRefundedAt: new Date(NOW - HOUR) });
    seedCancelled(occ, 'finalization-refund', { finalizationRefund: { status: 'REFUNDED' } });
    seedCancelled(occ, 'refund-failed', {
      cancelReason: 'payment_failed',
      cancellation: { status: 'REFUND_FAILED' },
    });
    occ.seed('orders/pending', {
      id: 'pending',
      status: 'PENDING',
      updatedAt: new Date(NOW - 20 * MINUTE),
    });
    const getPayment = jest.fn().mockResolvedValue(paid());
    const { service, finalization } = makeService(occ, getPayment);

    await service.reconcileCancelledOrderPayments();

    expect(getPayment).not.toHaveBeenCalled();
    expect(finalization.finalizePaidOrder).not.toHaveBeenCalled();
    await expect(service.reconcileCancelledOrderPayment('customer-cancel')).resolves.toBe(
      'skipped',
    );
    expect(occ.getData('orders/customer-cancel')?.['latePaymentCheckedAtMs']).toBeUndefined();
  });

  it('같은 주문은 30분 간격 하한 안에서 다시 조회하지 않는다', async () => {
    const occ = createOccFirestore();
    seedCancelled(occ, 'order-1');
    const getPayment = jest.fn().mockResolvedValue({ ...paid(), status: 'READY' });
    const { service } = makeService(occ, getPayment);

    await service.reconcileCancelledOrderPayments();
    now = NOW + 29 * MINUTE;
    await service.reconcileCancelledOrderPayments();
    expect(getPayment).toHaveBeenCalledTimes(1);

    now = NOW + 30 * MINUTE;
    await service.reconcileCancelledOrderPayments();
    expect(getPayment).toHaveBeenCalledTimes(2);
    expect(occ.getData('orders/order-1')?.['latePaymentCheckedAtMs']).toBe(NOW + 30 * MINUTE);
  });

  it('동시에 같은 주문을 두 번 확인해도 PortOne 조회는 한 번만 한다', async () => {
    const occ = createOccFirestore();
    seedCancelled(occ, 'order-1');
    const getPayment = jest.fn().mockResolvedValue(paid());
    const { service, finalization } = makeService(occ, getPayment);

    const results = await Promise.all([
      service.reconcileCancelledOrderPayment('order-1'),
      service.reconcileCancelledOrderPayment('order-1'),
    ]);

    expect(results.sort()).toEqual(['finalized', 'skipped']);
    expect(getPayment).toHaveBeenCalledTimes(1);
    expect(finalization.finalizePaidOrder).toHaveBeenCalledTimes(1);
  });

  it('조회 실패·확정 오류는 상태를 바꾸지 않고 다른 주문 확인을 막지 않는다', async () => {
    const occ = createOccFirestore();
    seedCancelled(occ, 'lookup-timeout', { updatedAt: new Date(NOW - 3 * HOUR) });
    seedCancelled(occ, 'finalize-error', { updatedAt: new Date(NOW - 2 * HOUR) });
    seedCancelled(occ, 'ok', { updatedAt: new Date(NOW - HOUR) });
    const getPayment = jest.fn(async (orderId: string) => {
      if (orderId === 'lookup-timeout') {
        throw new PortoneError(
          PORTONE_TIMEOUT_ERROR_STATUS,
          PORTONE_TIMEOUT_ERROR_TYPE,
          'PortOne 응답 시간 초과',
        );
      }
      return paid();
    });
    const finalizePaidOrder = jest.fn(async (orderId: string) => {
      if (orderId === 'finalize-error') throw new Error('트랜잭션 실패');
      return { ok: true, status: 'ACCEPTED' };
    });
    const { service } = makeService(occ, getPayment, finalizePaidOrder);

    await expect(service.reconcileCancelledOrderPayments()).resolves.toBeUndefined();

    expect(finalizePaidOrder).toHaveBeenCalledWith('ok', paid(), { autoRetryLimit: 5 });
    expect(finalizePaidOrder).toHaveBeenCalledWith('finalize-error', paid(), {
      autoRetryLimit: 5,
    });
    for (const id of ['lookup-timeout', 'finalize-error', 'ok']) {
      expect(occ.getData(`orders/${id}`)?.['status']).toBe('CANCELLED');
      expect(occ.getData(`orders/${id}`)?.['latePaymentCheckedAtMs']).toBe(NOW);
    }
    await expect(service.reconcileCancelledOrderPayment('lookup-timeout')).resolves.toBe('skipped');
  });

  it('한 번 실행에 최대 50건만, 조회한 적 없는 주문부터 본다', async () => {
    const occ = createOccFirestore();
    for (let i = 0; i < 55; i += 1) {
      seedCancelled(occ, `order-${String(i).padStart(2, '0')}`, {
        // 앞의 5건은 31분 전에 조회했던 주문이다(간격은 지났지만 처음 보는 주문보다 뒤로 간다).
        ...(i < 5 ? { latePaymentCheckedAtMs: NOW - 31 * MINUTE } : {}),
      });
    }
    const getPayment = jest.fn().mockResolvedValue({ ...paid(), status: 'FAILED' });
    const { service } = makeService(occ, getPayment);

    await service.reconcileCancelledOrderPayments();

    expect(getPayment).toHaveBeenCalledTimes(50);
    const asked = new Set(getPayment.mock.calls.map(([id]) => id));
    for (let i = 5; i < 55; i += 1) {
      expect(asked.has(`order-${String(i).padStart(2, '0')}`)).toBe(true);
    }
  });

  it('이전 실행이 끝나기 전에는 다음 실행을 건너뛴다', async () => {
    const occ = createOccFirestore();
    seedCancelled(occ, 'order-1');
    let release!: () => void;
    const getPayment = jest.fn(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ ...paid(), status: 'READY' });
        }),
    );
    const { service } = makeService(occ, getPayment);

    const first = service.reconcileCancelledOrderPayments();
    // 첫 실행이 PortOne 응답을 기다리는 지점까지 진행시킨다.
    while (getPayment.mock.calls.length === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    await service.reconcileCancelledOrderPayments();
    release();
    await first;

    expect(getPayment).toHaveBeenCalledTimes(1);
  });
});
