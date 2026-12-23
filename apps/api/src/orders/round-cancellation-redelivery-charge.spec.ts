// 회차 주문 취소는 결제된 재배송비가 모두 환불된 뒤에만 완료된다.
// 실제 RoundOrderLifecycleService·PaymentsService·환불 서비스를 연결하고 Firestore(OCC fake)와 PortOne만 가짜다.

import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { OrderChargePaymentService } from '../payments/order-charge-payment.service';
import { PaymentRefundService } from '../payments/payment-refund.service';
import { PaymentsService } from '../payments/payments.service';
import { SettlementsService } from '../settlements/settlements.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

type Data = Record<string, any>;

const ORDER_ID = 'order-1';
const ORDER_PATH = `orders/${ORDER_ID}`;
const PAYMENT_PATH = `payments/${ORDER_ID}`;
const CHARGE_PATH = 'orderCharges/charge-1';
const ROUND_PATH = 'saleRounds/round-1';
const PAYMENT_PORTONE_ID = 'pay-1';
const CHARGE_PORTONE_ID = 'order-charge-charge-1';
const CLAIM = { ownerId: 'owner-1', leaseId: 'lease-1' };
const COMPLETED = { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } };

type WorldOptions = {
  status?: string;
  cancellation?: string | null;
  /** null이면 결제 문서가 없다. */
  payment?: 'PAID' | 'CANCELLED' | null;
  /** null이면 재배송비가 없다. */
  charge?: 'PAID' | 'REFUNDED' | null;
};

function makeWorld(options: WorldOptions = {}) {
  const { status = 'DELIVERY_HELD', cancellation = 'REFUNDING' } = options;
  const { payment = 'CANCELLED', charge = 'PAID' } = options;
  const occ = createOccFirestore();
  const now = new Date().toISOString();
  occ.seed(ORDER_PATH, {
    id: ORDER_ID,
    storeId: 'store-1',
    userId: 'user-1',
    schemaVersion: 2,
    roundId: 'round-1',
    reservationId: 'reservation-1',
    status,
    ...(cancellation
      ? { cancellation: { status: cancellation, reason: '판매자 취소', updatedAt: now } }
      : {}),
  });
  occ.seed(ROUND_PATH, {
    id: 'round-1',
    storeId: 'store-1',
    status: 'OPEN',
    schedule: { orderCloseAt: new Date(Date.now() + 3_600_000).toISOString() },
    cancellation: {
      status: 'CANCELLING',
      ...CLAIM,
      leaseExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
  });
  if (payment) {
    occ.seed(PAYMENT_PATH, {
      id: ORDER_ID,
      orderId: ORDER_ID,
      storeId: 'store-1',
      userId: 'user-1',
      status: payment,
      amount: 30000,
      portonePaymentId: PAYMENT_PORTONE_ID,
      refundedAt: payment === 'CANCELLED' ? new Date() : null,
    });
  }
  if (charge) {
    occ.seed(CHARGE_PATH, {
      id: 'charge-1',
      orderId: ORDER_ID,
      storeId: 'store-1',
      type: 'REDELIVERY_FEE',
      status: charge,
      amount: 3000,
      portonePaymentId: CHARGE_PORTONE_ID,
      refundedAt: charge === 'REFUNDED' ? new Date() : null,
    });
  }

  const amounts: Record<string, number> = { [PAYMENT_PORTONE_ID]: 30000, [CHARGE_PORTONE_ID]: 3000 };
  const cancelledAtProvider = new Set<string>();
  const portone = {
    refund: jest.fn(async (paymentId: string, ..._rest: unknown[]) => {
      // PortOne은 이미 취소된 결제의 취소 요청을 거절한다.
      if (cancelledAtProvider.has(paymentId)) throw new Error('PAYMENT_ALREADY_CANCELLED');
      cancelledAtProvider.add(paymentId);
    }),
    getPayment: jest.fn(async (paymentId: string) => ({
      id: paymentId,
      status: cancelledAtProvider.has(paymentId) ? 'CANCELLED' : 'PAID',
      amount: { total: amounts[paymentId] },
    })),
  };
  const issueWriter = { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) };
  const retention = { saveRecord: jest.fn().mockResolvedValue(undefined) };
  const payments = new PaymentsService(
    occ.firestore as never,
    portone as never,
    {} as never,
    new PaymentRefundService(
      occ.firestore as never,
      portone as never,
      issueWriter as never,
      retention as never,
    ),
    new OrderChargePaymentService(occ.firestore as never, portone as never, issueWriter as never),
    issueWriter as never,
  );
  const settlements = { cancelSettlement: jest.fn().mockResolvedValue({}) };
  const capacity = {
    releaseForOrderCancellationInTransaction: jest.fn().mockResolvedValue({}),
  };
  const service = new RoundOrderLifecycleService(
    occ.firestore as never,
    payments,
    settlements as never,
    capacity as never,
  );
  const cancel = (cancellationClaim?: typeof CLAIM, reason = '판매자 취소') =>
    service.cancelForRound({
      storeId: 'store-1',
      orderId: ORDER_ID,
      expectedStatus: 'DELIVERY_HELD',
      reason,
      cancellationClaim,
    });
  const refundCalls = (paymentId: string) =>
    portone.refund.mock.calls.filter(([id]) => id === paymentId).length;
  /** PortOne 콘솔에서 손으로 환불해 우리 기록만 PAID로 남은 결제를 만든다. */
  const refundInConsole = (paymentId: string) => cancelledAtProvider.add(paymentId);
  return {
    occ,
    portone,
    payments,
    settlements,
    capacity,
    service,
    cancel,
    refundCalls,
    refundInConsole,
  };
}

type World = ReturnType<typeof makeWorld>;

function expectAllRefunded(world: World) {
  expect(world.occ.getData(ORDER_PATH)).toMatchObject(COMPLETED);
  expect(world.occ.getData(PAYMENT_PATH)).toMatchObject({ status: 'CANCELLED' });
  expect(world.occ.getData(CHARGE_PATH)).toMatchObject({ status: 'REFUNDED' });
}

function expectRetryable(world: World) {
  const order = world.occ.getData(ORDER_PATH) as Data;
  expect(order['cancellation'].status).not.toBe('COMPLETED');
  expect(world.occ.getData(CHARGE_PATH)).toMatchObject({ status: 'PAID' });
  expect(world.settlements.cancelSettlement).not.toHaveBeenCalled();
}

type LifecycleHook = { applyLocalCancellation: (input: unknown) => Promise<unknown> };

function defer() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('회차 취소와 재배송비 환불', () => {
  const stopped: Array<[string, WorldOptions]> = [
    ['REFUNDING', { cancellation: 'REFUNDING' }],
    ['LOCAL_PENDING', { cancellation: 'LOCAL_PENDING' }],
    ['LOCAL_FAILED', { cancellation: 'LOCAL_FAILED' }],
    ['REFUND_FAILED', { cancellation: 'REFUND_FAILED' }],
    ['주문 CANCELLED + REFUNDING', { status: 'CANCELLED', cancellation: 'REFUNDING' }],
    ['주문 CANCELLED + LOCAL_PENDING', { status: 'CANCELLED', cancellation: 'LOCAL_PENDING' }],
    ['주문 CANCELLED + LOCAL_FAILED', { status: 'CANCELLED', cancellation: 'LOCAL_FAILED' }],
    ['주문 CANCELLED + REFUND_FAILED', { status: 'CANCELLED', cancellation: 'REFUND_FAILED' }],
  ];

  describe.each(stopped)('본 결제만 환불된 채 %s에서 멈춤', (_name, options) => {
    it('다시 취소하면 재배송비를 환불하고 한 번에 완료한다', async () => {
      const world = makeWorld(options);

      await expect(world.cancel()).resolves.toEqual({ orderId: ORDER_ID, status: 'CANCELLED' });

      expectAllRefunded(world);
      expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(0);
      expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
      expect(world.settlements.cancelSettlement).toHaveBeenCalledTimes(1);
      // 이미 CANCELLED인 주문의 수량은 다시 돌려주지 않는다.
      expect(world.capacity.releaseForOrderCancellationInTransaction).toHaveBeenCalledTimes(
        options.status === 'CANCELLED' ? 0 : 1,
      );
    });

    it('재배송비 환불이 실패하면 완료하지 않고 다음 시도가 이어서 끝낸다', async () => {
      const world = makeWorld(options);
      world.portone.refund.mockRejectedValueOnce(new Error('PortOne 응답 없음'));

      await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
      expectRetryable(world);
      const firstKey = world.portone.refund.mock.calls[0][3];

      await world.cancel();
      expectAllRefunded(world);
      expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(0);
      // 결과를 모르는 요청 뒤에는 PortOne을 다시 읽고 같은 키로만 다시 요청한다.
      expect(world.portone.getPayment).toHaveBeenCalledWith(CHARGE_PORTONE_ID);
      expect(world.portone.refund.mock.calls[1][3]).toBe(firstKey);
    });

    it('다른 시도가 재배송비를 환불하는 중이면 완료하지 않는다', async () => {
      const world = makeWorld(options);
      world.occ.updateOutsideTransaction(CHARGE_PATH, {
        refundClaim: {
          token: 'other',
          owner: 'order-charge-refund',
          status: 'CLAIMED',
          providerKey: 'ghr-order-charge-refund-other',
          expiresAt: Date.now() + 60_000,
        },
      });

      await expect(world.cancel()).rejects.toThrow('재배송비 환불이 아직 끝나지 않아');

      expectRetryable(world);
      expect(world.portone.refund).not.toHaveBeenCalled();
    });

    it('회차 전체 취소 claim으로 이어 가도 같다', async () => {
      const world = makeWorld(options);

      await world.cancel(CLAIM);

      expectAllRefunded(world);
      expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(0);
      expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
    });
  });

  it('첫 취소는 본 결제와 재배송비를 한 번씩 환불하고 완료한다', async () => {
    const world = makeWorld({ cancellation: null, payment: 'PAID' });

    await world.cancel();
    await world.cancel();

    expectAllRefunded(world);
    expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(1);
    expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
  });

  it('본 결제 환불 뒤 재배송비 환불이 실패해도 본 결제 환불은 전체에서 한 번이다', async () => {
    const world = makeWorld({ cancellation: null, payment: 'PAID' });
    world.portone.refund
      .mockImplementationOnce(async () => undefined)
      .mockRejectedValueOnce(new Error('PortOne 응답 없음'));

    await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
    expectRetryable(world);
    await world.cancel();

    expectAllRefunded(world);
    expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(1);
  });

  it.each(['REFUNDED', null] as const)(
    '본 결제가 환불된 REFUNDING 주문은 재배송비가 %s이면 환불 요청 없이 한 번에 끝난다',
    async (charge) => {
      const world = makeWorld({ charge });

      await world.cancel();

      expect(world.occ.getData(ORDER_PATH)).toMatchObject(COMPLETED);
      expect(world.portone.refund).not.toHaveBeenCalled();
      expect(world.settlements.cancelSettlement).toHaveBeenCalledTimes(1);
    },
  );

  describe.each([
    ['회차 claim 없이', undefined],
    ['회차 전체 취소 claim으로', CLAIM],
  ])('두 요청이 동시에 옴 (%s)', (_name, claim) => {
    it.each([
      ['본 결제만 환불된 REFUNDING', {}, 0],
      ['첫 취소', { cancellation: null, payment: 'PAID' as const }, 1],
    ])('%s: 한 요청이 완료하고 환불 요청은 한 번씩이다', async (_case, options, paymentRefunds) => {
      const world = makeWorld(options);

      const results = await Promise.allSettled([world.cancel(claim), world.cancel(claim)]);

      // 진 쪽은 이긴 쪽이 재배송비를 환불하는 동안 왔으면 409, 끝난 뒤였으면 성공이다.
      expect(results.map((result) => result.status)).toContain('fulfilled');
      for (const result of results) {
        if (result.status === 'rejected') {
          expect(String(result.reason)).toContain('재배송비 환불이 아직 끝나지 않아');
        }
      }
      expectAllRefunded(world);
      expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(paymentRefunds);
      expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
    });

    it('한쪽이 재배송비를 환불하는 동안 온 요청은 409로 끝나고, 먼저 온 요청이 완료한다', async () => {
      const world = makeWorld();
      const posted = defer();
      const release = defer();
      world.portone.refund.mockImplementationOnce(async () => {
        posted.resolve();
        await release.promise;
      });

      const winner = world.cancel(claim);
      await posted.promise;
      await expect(world.cancel(claim)).rejects.toThrow('재배송비 환불이 아직 끝나지 않아');
      release.resolve();
      await winner;

      expectAllRefunded(world);
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    });

    it('진 쪽의 실패 기록이 이긴 쪽의 완료 직전에 끼면 둘 다 실패하지만 버튼이 있는 재시도 상태로 남는다', async () => {
      const world = makeWorld();
      const posted = defer();
      const release = defer();
      const loserFailed = defer();
      world.portone.refund.mockImplementationOnce(async () => {
        posted.resolve();
        await release.promise;
      });
      const lifecycle = world.service as unknown as LifecycleHook;
      const apply = lifecycle.applyLocalCancellation.bind(world.service);
      const winnerAtApply = defer();
      jest.spyOn(lifecycle, 'applyLocalCancellation').mockImplementationOnce(async (input) => {
        winnerAtApply.resolve();
        await loserFailed.promise;
        return apply(input);
      });
      const refundCharges = world.payments.refundOrderChargesByOrderId.bind(world.payments);

      const winner = expect(world.cancel(claim)).rejects.toThrow('주문 취소 재시도 상태가 아닙니다');
      await posted.promise;
      jest
        .spyOn(world.payments, 'refundOrderChargesByOrderId')
        .mockImplementationOnce(async (orderId, reason) => {
          const result = await refundCharges(orderId, reason);
          release.resolve();
          await winnerAtApply.promise;
          return result;
        });
      await expect(world.cancel(claim)).rejects.toThrow('재배송비 환불이 아직 끝나지 않아');
      loserFailed.resolve();
      await winner;

      expect(world.occ.getData(ORDER_PATH)).toMatchObject({
        status: 'DELIVERY_HELD',
        cancellation: { status: 'LOCAL_FAILED' },
      });
      await world.cancel(claim);
      expectAllRefunded(world);
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
    });
  });

  describe('이미 끝난 취소에 다른 요청의 늦은 기록이 도착함', () => {
    /** 지금부터 주문에 쓰이는 cancellation.status를 모은다. */
    function recordStatuses(world: World) {
      const statuses: unknown[] = [];
      const arm = () =>
        world.occ.setBeforeCommit((context) => {
          for (const write of context.writes) {
            if (write.path !== ORDER_PATH || write.kind === 'delete') continue;
            statuses.push((write.data['cancellation'] as Data | undefined)?.['status']);
          }
          arm();
        });
      arm();
      return statuses;
    }
    const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

    it('늦은 LOCAL_PENDING이 완료를 되돌리지 않는다', async () => {
      const world = makeWorld();
      const late = defer();
      const original = world.payments.refundOrderChargesByOrderId.bind(world.payments);
      jest
        .spyOn(world.payments, 'refundOrderChargesByOrderId')
        .mockImplementationOnce(async () => {
          await late.promise;
          return { unsettledCount: 0 };
        })
        .mockImplementation(original);

      const slow = world.cancel();
      await tick();
      await world.cancel();
      expectAllRefunded(world);
      const statuses = recordStatuses(world);
      late.resolve();
      await expect(slow).resolves.toEqual({ orderId: ORDER_ID, status: 'CANCELLED' });
      world.occ.clearHooks();

      // 한 순간도 미완료로 돌아가지 않아야, 그 요청이 거기서 멈춰도 주문이 막히지 않는다.
      expect(statuses).toEqual([]);
      expectAllRefunded(world);
    });

    it('로컬 확정 단계의 늦은 LOCAL_FAILED가 완료를 되돌리지 않는다', async () => {
      const world = makeWorld({ cancellation: 'LOCAL_FAILED', charge: 'REFUNDED' });
      const late = defer();
      const lifecycle = world.service as unknown as LifecycleHook;
      const original = lifecycle.applyLocalCancellation.bind(world.service);
      jest
        .spyOn(lifecycle, 'applyLocalCancellation')
        .mockImplementationOnce(async () => {
          await late.promise;
          throw new Error('로컬 확정 실패');
        })
        .mockImplementation(original);

      const slow = expect(world.cancel()).rejects.toThrow('로컬 확정 실패');
      await tick();
      await world.cancel();
      late.resolve();
      await slow;

      expectAllRefunded(world);
    });

    it('완료한 뒤 정산 취소가 실패하면 LOCAL_FAILED를 남겨 다음 시도가 정산을 다시 정리한다', async () => {
      const world = makeWorld();
      world.occ.seed('settlements/order-1', { status: 'pending', netAmount: 28500 });
      world.settlements.cancelSettlement.mockRejectedValueOnce(new Error('정산 취소 실패'));

      await expect(world.cancel()).rejects.toThrow('정산 취소 실패');
      expect(world.occ.getData(ORDER_PATH)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'LOCAL_FAILED' },
      });

      await world.cancel();
      expect(world.settlements.cancelSettlement).toHaveBeenCalledTimes(2);
      expectAllRefunded(world);
      expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
    });

    /** 먼저 완료한 요청의 정산 취소가 늦어지는 사이 다른 요청이 실제 cancelSettlement까지 끝낸다. */
    async function failSettlementAfterOtherFinished(settlement: Data) {
      const world = makeWorld();
      world.occ.seed('settlements/order-1', settlement);
      const real = new SettlementsService(
        world.occ.firestore as never,
        { get: () => undefined } as never,
        { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) } as never,
      );
      const reached = defer();
      const late = defer();
      world.settlements.cancelSettlement
        .mockImplementationOnce(async () => {
          reached.resolve();
          await late.promise;
          throw new Error('정산 취소 실패');
        })
        .mockImplementation((orderId: string) => real.cancelSettlement(orderId));

      const slow = expect(world.cancel()).rejects.toThrow('정산 취소 실패');
      await reached.promise;
      // 주문은 이미 COMPLETED라 새 요청은 바로 끝난다. 겹친 요청이 정산까지 끝낸 상황은 직접 부른다.
      await world.settlements.cancelSettlement(ORDER_ID);
      late.resolve();
      await slow;
      return world;
    }

    it.each([
      ['취소된 정산', { status: 'pending', netAmount: 28500 }, { status: 'cancelled' }],
      [
        '지급 뒤 회수 필요까지 기록된 정산',
        { status: 'paid', netAmount: 28500 },
        { status: 'paid', recoveryRequired: true },
      ],
    ])('다른 요청이 정산까지 끝냈으면(%s) 늦은 정산 실패가 완료를 되돌리지 않는다', async (_name, before, after) => {
      const world = await failSettlementAfterOtherFinished(before);

      expect(world.occ.getData('settlements/order-1')).toMatchObject(after);
      expectAllRefunded(world);
    });

    it('정산이 없는 주문은 정리할 것이 없어 정산 취소 호출이 실패해도 완료를 되돌리지 않는다', async () => {
      const world = makeWorld();
      world.settlements.cancelSettlement.mockRejectedValueOnce(new Error('정산 취소 실패'));

      await expect(world.cancel()).rejects.toThrow('정산 취소 실패');

      expectAllRefunded(world);
      await world.cancel();
      expectAllRefunded(world);
    });

    it.each([
      ['회수 기록 전의 지급 완료', { status: 'paid' }],
      ['아직 취소되지 않음', { status: 'confirmed' }],
      ['알 수 없는 상태', { status: 'SOME_FUTURE_STATUS' }],
    ])('정산이 끝난 것을 확인할 수 없으면(%s) LOCAL_FAILED를 남기고 다음 시도가 끝낸다', async (_name, settlement) => {
      const world = makeWorld();
      world.occ.seed('settlements/order-1', settlement);
      world.settlements.cancelSettlement.mockRejectedValueOnce(new Error('정산 취소 실패'));

      await expect(world.cancel()).rejects.toThrow('정산 취소 실패');
      expect(world.occ.getData(ORDER_PATH)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'LOCAL_FAILED' },
      });

      await world.cancel();
      expect(world.settlements.cancelSettlement).toHaveBeenCalledTimes(2);
      expectAllRefunded(world);
    });
  });

  it('판매자 취소가 실패한 뒤 관리자가 다른 사유로 이어 가도 재배송비는 같은 키와 첫 사유로 요청한다', async () => {
    const world = makeWorld();
    world.portone.refund.mockRejectedValueOnce(new Error('PortOne 응답 없음'));

    await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
    await world.cancel(undefined, '관리자 강제 환불');

    const [first, second] = world.portone.refund.mock.calls;
    expect(second).toEqual(first);
    expect(first[2]).toBe('판매자 취소');
    expect(world.occ.getData(CHARGE_PATH)).toMatchObject({
      status: 'REFUNDED',
      refundReason: '판매자 취소',
    });
  });

  // 관리자 안내의 "실패하면 두 번까지 더 누르세요"가 실제로 끝나는지 확인한다.
  it.each([
    ['본 결제', [PAYMENT_PORTONE_ID], 1],
    ['재배송비', [CHARGE_PORTONE_ID], 1],
    ['본 결제와 재배송비', [PAYMENT_PORTONE_ID, CHARGE_PORTONE_ID], 2],
  ])('%s를 콘솔에서 환불해 우리 기록만 PAID면 다시 눌러 끝낸다', async (_name, ids, failures) => {
    const world = makeWorld({ payment: 'PAID' });
    for (const id of ids) world.refundInConsole(id);

    for (let i = 0; i < failures; i += 1) {
      await expect(world.cancel()).rejects.toThrow('PAYMENT_ALREADY_CANCELLED');
    }
    await world.cancel();

    expectAllRefunded(world);
    // 거절된 첫 요청 뒤에는 PortOne을 읽고 기록만 맞춘다.
    expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(1);
    expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
  });

  it('취소가 끝난 뒤 늦게 도착한 다른 시도의 환불 실패가 완료를 되돌리지 않는다', async () => {
    const world = makeWorld();
    const original = world.payments.refundOrderChargesByOrderId.bind(world.payments);
    let finishLate!: () => void;
    const late = new Promise<void>((resolve) => {
      finishLate = resolve;
    });
    jest
      .spyOn(world.payments, 'refundOrderChargesByOrderId')
      .mockImplementationOnce(async () => {
        // 앞선 시도의 claim을 보고 미완료로 판단했지만 기록하기 전에 늦어졌다.
        await late;
        return { unsettledCount: 1 };
      })
      .mockImplementation(original);

    const loser = world.cancel();
    const loserResult = expect(loser).rejects.toThrow('재배송비 환불이 아직 끝나지 않아');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await world.cancel();
    expectAllRefunded(world);
    finishLate();
    await loserResult;

    expectAllRefunded(world);
  });

  it.each<[string, string, Data]>([
    ['재배송비', CHARGE_PATH, { status: 'PAID', refundedAt: null }],
    ['본 결제', PAYMENT_PATH, { status: 'PAID', refundedAt: null }],
  ])('끝난 취소에 %s가 늦게 확정돼 남아 있어도 늦은 실패 기록이 완료를 되돌리지 않는다', async (_name, path, paid) => {
    for (const stage of ['refund', 'local'] as const) {
      const world = makeWorld(
        stage === 'local' ? { cancellation: 'LOCAL_FAILED', charge: 'REFUNDED' } : {},
      );
      const late = defer();
      const lifecycle = world.service as unknown as LifecycleHook;
      const [target, method] =
        stage === 'refund'
          ? ([world.payments, 'refundOrderChargesByOrderId'] as const)
          : ([lifecycle, 'applyLocalCancellation'] as const);
      const spy = jest.spyOn(target as any, method as never) as unknown as jest.SpyInstance;
      const original = (target as any)[method].getMockImplementation?.();
      spy.mockImplementationOnce(async () => {
        await late.promise;
        throw new Error('늦은 실패');
      });
      if (original) spy.mockImplementation(original);

      const slow = expect(world.cancel()).rejects.toThrow('늦은 실패');
      await new Promise((resolve) => setTimeout(resolve, 20));
      await world.cancel();
      world.occ.updateOutsideTransaction(path, paid);
      late.resolve();
      await slow;

      // COMPLETED로 남아야 10분 작업이 본 결제·재배송비를 이어받고, 주문이 버튼 없는 실패로 남지 않는다.
      expect(world.occ.getData(ORDER_PATH)).toMatchObject(COMPLETED);
    }
  });

  it('끝난 취소에 남은 본 결제 환불이 실패해도 주문은 완료로 남는다', async () => {
    const world = makeWorld({ status: 'CANCELLED', cancellation: 'COMPLETED', payment: 'PAID' });
    world.portone.refund.mockRejectedValueOnce(new Error('PortOne 응답 없음'));

    await expect(world.cancel()).rejects.toThrow('PortOne 응답 없음');
    expect(world.occ.getData(ORDER_PATH)).toMatchObject(COMPLETED);

    await world.cancel();
    expectAllRefunded(world);
  });

  it('완료 직전에 결제가 확정된 재배송비도 환불한 뒤에만 완료한다', async () => {
    const world = makeWorld({ charge: null });
    const original = world.payments.refundOrderChargesByOrderId.bind(world.payments);
    jest
      .spyOn(world.payments, 'refundOrderChargesByOrderId')
      .mockImplementationOnce(async (orderId, reason) => {
        const result = await original(orderId, reason);
        world.occ.seed(CHARGE_PATH, {
          id: 'charge-1',
          orderId: ORDER_ID,
          storeId: 'store-1',
          status: 'PAID',
          amount: 3000,
          portonePaymentId: CHARGE_PORTONE_ID,
        });
        return result;
      })
      .mockImplementation(original);

    await world.cancel();

    expectAllRefunded(world);
    expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
  });

  describe('트랜잭션이 다시 실행될 때', () => {
    /** 재배송비를 읽은 완료 트랜잭션이 커밋하기 직전에 한 번 끼어든다. */
    function interruptCompletion(world: World, change: () => void) {
      let interrupted = false;
      const arm = () =>
        world.occ.setBeforeCommit((context) => {
          if (!interrupted && context.readPaths.includes(CHARGE_PATH) && context.writes.length > 0) {
            if (context.readPaths.includes(ORDER_PATH)) {
              interrupted = true;
              change();
            }
          }
          arm();
        });
      arm();
      return () => interrupted;
    }

    it('버려진 시도가 본 미환불 재배송비로 다시 환불하지 않는다', async () => {
      const world = makeWorld({ cancellation: 'LOCAL_FAILED' });
      const refundCharges = jest.spyOn(world.payments, 'refundOrderChargesByOrderId');
      const interrupted = interruptCompletion(world, () => {
        world.occ.updateOutsideTransaction(CHARGE_PATH, {
          status: 'REFUNDED',
          refundedAt: new Date(),
        });
      });

      await world.cancel();
      world.occ.clearHooks();

      expect(interrupted()).toBe(true);
      expectAllRefunded(world);
      expect(refundCharges).not.toHaveBeenCalled();
      expect(world.portone.refund).not.toHaveBeenCalled();
    });

    it('버려진 시도의 완료 판단이 새로 결제된 재배송비를 지나치지 않는다', async () => {
      const world = makeWorld({ cancellation: 'LOCAL_FAILED', charge: null });
      let attempts = 0;
      const arm = () =>
        world.occ.setBeforeCommit((context) => {
          const completes = context.writes.some(
            (write) =>
              write.path === ORDER_PATH &&
              write.kind === 'update' &&
              (write.data['cancellation'] as Data)?.['status'] === 'COMPLETED',
          );
          if (completes && (attempts += 1) === 1) {
            world.occ.seed(CHARGE_PATH, {
              id: 'charge-1',
              orderId: ORDER_ID,
              storeId: 'store-1',
              status: 'PAID',
              amount: 3000,
              portonePaymentId: CHARGE_PORTONE_ID,
            });
            world.occ.updateOutsideTransaction(ORDER_PATH, { probe: 1 });
          }
          arm();
        });
      arm();

      await world.cancel();
      world.occ.clearHooks();

      expect(attempts).toBe(2);
      expectAllRefunded(world);
      expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
    });
  });

  it('손님 취소를 이어 가도 재배송비를 환불한 뒤 완료한다', async () => {
    const world = makeWorld();

    await world.service.cancelByConsumer({
      storeId: 'store-1',
      orderId: ORDER_ID,
      userId: 'user-1',
    });

    expectAllRefunded(world);
  });

  it('결제 전(PENDING) 주문은 환불 경로를 거치지 않고 지금처럼 바로 취소된다', async () => {
    const world = makeWorld({ status: 'PENDING', cancellation: null, payment: null, charge: null });
    const refundPayment = jest.spyOn(world.payments, 'processRefundByOrderId');
    const refundCharges = jest.spyOn(world.payments, 'refundOrderChargesByOrderId');

    await world.cancel();

    expect(world.occ.getData(ORDER_PATH)).toMatchObject(COMPLETED);
    expect(refundPayment).not.toHaveBeenCalled();
    expect(refundCharges).not.toHaveBeenCalled();
  });

  it('재배송비가 없는 결제 주문은 지금처럼 본 결제만 한 번 환불하고 취소된다', async () => {
    const world = makeWorld({
      status: 'ACCEPTED',
      cancellation: null,
      payment: 'PAID',
      charge: null,
    });

    await world.cancel();

    expect(world.occ.getData(ORDER_PATH)).toMatchObject(COMPLETED);
    expect(world.occ.getData(PAYMENT_PATH)).toMatchObject({ status: 'CANCELLED' });
    expect(world.portone.refund).toHaveBeenCalledTimes(1);
  });
});
