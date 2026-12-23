// 회차 주문 취소는 결제된 재배송비가 모두 환불된 뒤에만 완료된다.
// 실제 RoundOrderLifecycleService·PaymentsService·환불 서비스를 연결하고 Firestore(OCC fake)와 PortOne만 가짜다.

import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { OrderChargePaymentService } from '../payments/order-charge-payment.service';
import { PaymentRefundService } from '../payments/payment-refund.service';
import { PaymentsService } from '../payments/payments.service';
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
  const cancel = (cancellationClaim?: typeof CLAIM) =>
    service.cancelForRound({
      storeId: 'store-1',
      orderId: ORDER_ID,
      expectedStatus: 'DELIVERY_HELD',
      reason: '판매자 취소',
      cancellationClaim,
    });
  const refundCalls = (paymentId: string) =>
    portone.refund.mock.calls.filter(([id]) => id === paymentId).length;
  return { occ, portone, payments, settlements, capacity, service, cancel, refundCalls };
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

  it.each([undefined, CLAIM])('두 요청이 동시에 와도 환불 요청은 한 번씩이고 완료로 남는다', async (claim) => {
    for (const options of [{}, { cancellation: null, payment: 'PAID' as const }]) {
      const world = makeWorld(options);

      await Promise.allSettled([world.cancel(claim), world.cancel(claim)]);
      // 진 쪽이 먼저 실패를 적었으면 다음 시도가 이어서 끝낸다.
      await world.cancel(claim);

      expectAllRefunded(world);
      expect(world.refundCalls(PAYMENT_PORTONE_ID)).toBe(options.payment ? 1 : 0);
      expect(world.refundCalls(CHARGE_PORTONE_ID)).toBe(1);
    }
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
