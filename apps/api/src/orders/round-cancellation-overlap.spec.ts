// 같은 회차 주문에 취소·환불 요청이 겹쳐도, 한쪽이 환불을 끝냈으면 취소가 완료되고 늦은 기록이 되돌리지 않는다.
// 회차 취소·관리자 환불·손님 취소·결제 환불·예약 반환·정산은 실제 서비스를 쓰고 Firestore(OCC fake)와 PortOne만 가짜다.

import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { AdminService } from '../admin/admin.service';
import { OrderChargePaymentService } from '../payments/order-charge-payment.service';
import { PaymentRefundService } from '../payments/payment-refund.service';
import { PaymentsService } from '../payments/payments.service';
import { SaleRoundStateService } from '../sale-rounds/sale-round-state.service';
import { SettlementsService } from '../settlements/settlements.service';
import { OrderCapacityService } from './order-capacity.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

type Data = Record<string, any>;

const ORDER = 'orders/order-1';
const PAYMENT = 'payments/order-1';
const CHARGE = 'orderCharges/charge-1';
const ROUND = 'saleRounds/round-1';
const ITEM = 'saleRoundItems/item-1';
const RESERVATION = 'checkoutReservations/reservation-1';
const SETTLEMENT = 'settlements/order-1';
const PAYMENT_ID = 'pay-1';
const CHARGE_ID = 'order-charge-charge-1';
const HOUR = 3_600_000;
const IN_FLIGHT = '재배송비 환불이 아직 끝나지 않아 주문 취소를 완료하지 못했습니다';

/** 본 결제는 환불됐고 재배송비가 남은 채 REFUNDING인 주문이 기본값이다. */
function makeWorld(options: { payment?: 'PAID' | 'CANCELLED'; cancellation?: Data | null } = {}) {
  const { payment = 'CANCELLED' } = options;
  const { cancellation = { status: 'REFUNDING', reason: '첫 취소', updatedAt: new Date().toISOString() } } =
    options;
  const occ = createOccFirestore();
  occ.seed(ORDER, {
    id: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    schemaVersion: 2,
    roundId: 'round-1',
    reservationId: 'reservation-1',
    status: 'DELIVERY_HELD',
    ...(cancellation ? { cancellation } : {}),
  });
  occ.seed(ROUND, {
    id: 'round-1',
    storeId: 'store-1',
    status: 'OPEN',
    schedule: {
      orderOpenAt: new Date(Date.now() - HOUR).toISOString(),
      orderCloseAt: new Date(Date.now() + HOUR).toISOString(),
    },
    counters: {
      reservedDeliveryAddresses: 0,
      orderedDeliveryAddresses: 3,
      reservedItemQuantity: 0,
      orderedItemQuantity: 5,
      heldOrderCount: 2,
    },
  });
  occ.seed(ITEM, {
    id: 'item-1',
    storeId: 'store-1',
    roundId: 'round-1',
    reservedQuantity: 0,
    orderedQuantity: 5,
  });
  occ.seed(RESERVATION, {
    id: 'reservation-1',
    storeId: 'store-1',
    roundId: 'round-1',
    status: 'CONSUMED',
    items: [{ roundItemId: 'item-1', quantity: 2 }],
    itemQuantityTotal: 2,
  });
  occ.seed(SETTLEMENT, { storeId: 'store-1', status: 'pending', netAmount: 28500 });
  occ.seed(PAYMENT, {
    id: 'order-1',
    orderId: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    status: payment,
    amount: 30000,
    portonePaymentId: PAYMENT_ID,
    refundedAt: payment === 'CANCELLED' ? new Date() : null,
  });
  occ.seed(CHARGE, {
    id: 'charge-1',
    orderId: 'order-1',
    storeId: 'store-1',
    type: 'REDELIVERY_FEE',
    status: 'PAID',
    amount: 3000,
    portonePaymentId: CHARGE_ID,
    refundedAt: null,
  });

  const amounts: Data = { [PAYMENT_ID]: 30000, [CHARGE_ID]: 3000 };
  const cancelled = new Set<string>();
  const portone = {
    refund: jest.fn(async (id: string, ..._rest: unknown[]) => {
      if (cancelled.has(id)) throw new Error('PAYMENT_ALREADY_CANCELLED');
      cancelled.add(id);
    }),
    getPayment: jest.fn(async (id: string) => ({
      id,
      status: cancelled.has(id) ? 'CANCELLED' : 'PAID',
      amount: { total: amounts[id] },
    })),
  };
  const firestore = occ.firestore as never;
  const issues = { createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-1' }) } as never;
  const retention = { saveRecord: jest.fn().mockResolvedValue(undefined) } as never;
  const payments = new PaymentsService(
    firestore,
    portone as never,
    {} as never,
    new PaymentRefundService(firestore, portone as never, issues, retention),
    new OrderChargePaymentService(firestore, portone as never, issues),
    issues,
  );
  const settlements = new SettlementsService(firestore, { get: () => undefined } as never, issues);
  const lifecycle = new RoundOrderLifecycleService(
    firestore,
    payments,
    settlements,
    new OrderCapacityService(firestore),
  );
  const rounds = new SaleRoundStateService(firestore, lifecycle);
  const admin = new AdminService(firestore, payments, settlements, lifecycle, {
    logAdmin: jest.fn().mockResolvedValue(undefined),
  } as never);

  /** 주문에 저장된 cancellation.status를 순서대로 모은다. */
  const statuses: unknown[] = [];
  const watch = () =>
    occ.setBeforeCommit((context) => {
      for (const write of context.writes) {
        if (write.path !== ORDER || write.kind === 'delete') continue;
        statuses.push((write.data['cancellation'] as Data | undefined)?.['status']);
      }
      watch();
    });
  watch();

  const run = {
    round: () => rounds.cancel({ storeId: 'store-1', roundId: 'round-1', reason: '회차 취소' }),
    admin: () => admin.forceRefund('order-1', { reason: '관리자 환불' }, 'admin-1'),
    consumer: () =>
      lifecycle.cancelByConsumer({ storeId: 'store-1', orderId: 'order-1', userId: 'user-1' }),
  };
  return {
    occ,
    portone,
    payments,
    lifecycle,
    settlements,
    statuses,
    run,
    order: () => occ.getData(ORDER) as Data,
    round: () => occ.getData(ROUND) as Data,
  };
}

type World = ReturnType<typeof makeWorld>;
type Actor = keyof World['run'];
type LifecycleHook = { applyLocalCancellation: (...args: unknown[]) => Promise<unknown> };

function defer() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** 취소·환불·수량 반환·정산 취소가 모두 끝났고 각각 한 번만 일어났다. */
function expectDoneOnce(world: World, paymentRefunds = 0) {
  expect(world.order()).toMatchObject({
    status: 'CANCELLED',
    cancellation: { status: 'COMPLETED' },
  });
  expect(world.occ.getData(PAYMENT)).toMatchObject({ status: 'CANCELLED' });
  expect(world.occ.getData(CHARGE)).toMatchObject({ status: 'REFUNDED' });
  expect(world.occ.getData(RESERVATION)).toMatchObject({ status: 'RELEASED' });
  expect(world.round()['counters']).toMatchObject({
    orderedDeliveryAddresses: 2,
    orderedItemQuantity: 3,
    heldOrderCount: 1,
  });
  expect(world.occ.getData(ITEM)).toMatchObject({ orderedQuantity: 3 });
  expect(world.occ.getData(SETTLEMENT)).toMatchObject({ status: 'cancelled' });
  const calls = (id: string) => world.portone.refund.mock.calls.filter((call) => call[0] === id);
  expect(calls(PAYMENT_ID)).toHaveLength(paymentRefunds);
  expect(calls(CHARGE_ID)).toHaveLength(1);
}

const PAIRS: Array<[Actor, Actor]> = [
  ['round', 'admin'],
  ['admin', 'round'],
  ['admin', 'admin'],
  ['consumer', 'round'],
  ['round', 'consumer'],
  ['consumer', 'admin'],
  ['admin', 'consumer'],
];

const STAGES = ['환불 완료 전', '환불 완료 직후', '완료 처리 직전', '주문 CANCELLED 뒤'] as const;

/** 먼저 온 요청이 재배송비를 환불하는 동안 나중 요청이 409로 판단하고, 그 실패 기록만 stage까지 늦어진다. */
async function overlap(world: World, first: Actor, second: Actor, stage: (typeof STAGES)[number]) {
  const posted = defer();
  const provider = defer();
  const refunded = defer();
  const afterRefund = defer();
  const applying = defer();
  const apply = defer();
  const judged = defer();
  const loserRecord = defer();
  const sendRefund = world.portone.refund.getMockImplementation()!;
  world.portone.refund.mockImplementationOnce(async (id) => {
    posted.resolve();
    await provider.promise;
    return sendRefund(id);
  });
  const refundCharges = world.payments.refundOrderChargesByOrderId.bind(world.payments);
  jest
    .spyOn(world.payments, 'refundOrderChargesByOrderId')
    .mockImplementationOnce(async (orderId, reason) => {
      const result = await refundCharges(orderId, reason);
      refunded.resolve();
      await afterRefund.promise;
      return result;
    })
    .mockImplementationOnce(async (orderId, reason) => {
      const result = await refundCharges(orderId, reason);
      judged.resolve();
      await loserRecord.promise;
      return result;
    });
  const hook = world.lifecycle as unknown as LifecycleHook;
  const applyLocal = hook.applyLocalCancellation.bind(world.lifecycle);
  jest.spyOn(hook, 'applyLocalCancellation').mockImplementationOnce(async (...args) => {
    applying.resolve();
    await apply.promise;
    return applyLocal(...args);
  });

  const winner = world.run[first]().then(
    () => 'ok',
    (error: Error) => error.message,
  );
  await posted.promise;
  const loser = world.run[second]().then(
    () => 'ok',
    (error: Error & { getStatus?: () => number }) => `${error.getStatus?.()} ${error.message}`,
  );
  await judged.promise;
  const failLoser = async () => {
    loserRecord.resolve();
    await loser;
  };

  if (stage === '환불 완료 전') await failLoser();
  provider.resolve();
  await refunded.promise;
  if (stage === '환불 완료 직후') await failLoser();
  afterRefund.resolve();
  await applying.promise;
  const before = world.statuses.length;
  if (stage === '완료 처리 직전') await failLoser();
  const lateWrites = world.statuses.slice(before);
  apply.resolve();
  const winnerResult = await winner;
  const completedAt = world.statuses.length;
  if (stage === '주문 CANCELLED 뒤') await failLoser();
  lateWrites.push(...world.statuses.slice(completedAt));
  return { winner: winnerResult, loser: await loser, lateWrites };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('회차 주문의 겹친 취소·환불', () => {
  describe.each(PAIRS)('%s 요청이 먼저, %s 요청이 나중', (first, second) => {
    it.each(STAGES)('나중 요청의 실패 기록이 %s에 와도 먼저 온 요청이 취소를 끝낸다', async (stage) => {
      const world = makeWorld();

      const result = await overlap(world, first, second, stage);

      expect(result.winner).toBe('ok');
      expect(result.loser).toContain(`409 ${IN_FLIGHT}`);
      expectDoneOnce(world);
      // 환불이 끝난 뒤 늦게 온 실패는 진행 상태를 바꾸지 않는다.
      expect(result.lateWrites).toEqual([]);
      if (first === 'round') {
        expect(world.round()).toMatchObject({ status: 'CANCELLED' });
      }
      if (second === 'round') {
        // 409를 받은 회차 취소는 회차에만 실패로 남고, 다시 누르면 환불 요청 없이 끝난다.
        expect(world.round()).toMatchObject({ cancellation: { status: 'LOCAL_FAILED' } });
        await world.run.round();
        expect(world.round()).toMatchObject({ status: 'CANCELLED' });
        expectDoneOnce(world);
      }
    });
  });

  it.each(PAIRS)('첫 취소로 %s·%s가 동시에 와도 결제마다 한 번 환불하고 끝난다', async (first, second) => {
    const world = makeWorld({ payment: 'PAID', cancellation: null });

    const results = await Promise.allSettled([world.run[first](), world.run[second]()]);

    expect(results.map((result) => result.status)).toContain('fulfilled');
    expectDoneOnce(world, 1);
  });

  it.each(PAIRS)('본 결제를 %s가 환불하는 동안 온 %s가 409로 끝나도 먼저 온 요청이 끝낸다', async (first, second) => {
    const world = makeWorld({ payment: 'PAID', cancellation: null });
    const posted = defer();
    const provider = defer();
    const sendRefund = world.portone.refund.getMockImplementation()!;
    world.portone.refund.mockImplementationOnce(async (id) => {
      posted.resolve();
      await provider.promise;
      return sendRefund(id);
    });

    const winner = world.run[first]();
    await posted.promise;
    const started = world.order()['cancellation'];
    expect(started).toMatchObject({ status: 'REFUNDING' });
    await expect(world.run[second]()).rejects.toMatchObject({ status: 409 });
    // 먼저 온 요청이 여기서 멈추면 멈춘 취소 알림이 처음 시작한 시각으로 찾아야 한다.
    expect(world.order()['cancellation']).toEqual(started);
    provider.resolve();
    await winner;

    expectDoneOnce(world, 1);
  });

  it('예전 서버가 완료 처리 직전에 식별자 없는 REFUND_FAILED로 덮어써도 끝낸다', async () => {
    const world = makeWorld();
    const hook = world.lifecycle as unknown as LifecycleHook;
    const applyLocal = hook.applyLocalCancellation.bind(world.lifecycle);
    jest.spyOn(hook, 'applyLocalCancellation').mockImplementationOnce(async (...args) => {
      world.occ.updateOutsideTransaction(ORDER, {
        cancellation: {
          status: 'REFUND_FAILED',
          reason: '관리자 환불',
          updatedAt: new Date().toISOString(),
        },
      });
      return applyLocal(...args);
    });

    await world.run.round();

    expectDoneOnce(world);
  });

  describe('진짜 실패는 남는다', () => {
    it.each<[Actor]>([['round'], ['admin'], ['consumer']])(
      '%s: 환불이 실패하면 REFUND_FAILED로 남고 다시 누르면 같은 키로 끝낸다',
      async (actor) => {
        const world = makeWorld();
        world.portone.refund.mockRejectedValueOnce(new Error('PortOne 응답 없음'));

        await expect(world.run[actor]()).rejects.toThrow('PortOne 응답 없음');
        expect(world.order()).toMatchObject({
          status: 'DELIVERY_HELD',
          cancellation: { status: 'REFUND_FAILED' },
        });

        await world.run[actor]();
        const [first, second] = world.portone.refund.mock.calls;
        expect(second).toEqual(first);
        expect(world.order()).toMatchObject({ cancellation: { status: 'COMPLETED' } });
      },
    );

    it('환불은 끝났는데 그 요청이 오류로 끝나면 LOCAL_FAILED로 남고 다시 누르면 환불 없이 끝낸다', async () => {
      const world = makeWorld();
      const refundCharges = world.payments.refundOrderChargesByOrderId.bind(world.payments);
      jest
        .spyOn(world.payments, 'refundOrderChargesByOrderId')
        .mockImplementationOnce(async (orderId, reason) => {
          await refundCharges(orderId, reason);
          throw new Error('남은 재배송비 조회 실패');
        });

      await expect(world.run.admin()).rejects.toThrow('남은 재배송비 조회 실패');
      expect(world.order()).toMatchObject({
        status: 'DELIVERY_HELD',
        cancellation: { status: 'LOCAL_FAILED' },
      });

      await world.run.admin();
      expectDoneOnce(world);
    });

    it('먼저 온 요청의 본 결제 환불 실패를 나중 요청의 늦은 기록이 지우지 않는다', async () => {
      const world = makeWorld({ payment: 'PAID', cancellation: null });
      const posted = defer();
      const provider = defer();
      world.portone.refund.mockImplementationOnce(async () => {
        posted.resolve();
        await provider.promise;
        throw new Error('PortOne 응답 없음');
      });
      // 나중 요청은 두 번 모두 "다른 시도가 본 결제를 환불하는 중"으로 판단하고, 두 번째 기록이 늦어진다.
      const refundCharges = world.payments.refundOrderChargesByOrderId.bind(world.payments);
      const judged = defer();
      const late = defer();
      jest
        .spyOn(world.payments, 'refundOrderChargesByOrderId')
        .mockImplementationOnce(refundCharges)
        .mockImplementationOnce(async (orderId, reason) => {
          const result = await refundCharges(orderId, reason);
          judged.resolve();
          await late.promise;
          return result;
        });

      const first = expect(world.run.round()).rejects.toThrow('PortOne 응답 없음');
      await posted.promise;
      const second = expect(world.run.admin()).rejects.toMatchObject({ status: 409 });
      await judged.promise;
      provider.resolve();
      await first;
      late.resolve();
      await second;

      expect(world.order()).toMatchObject({
        status: 'DELIVERY_HELD',
        cancellation: { status: 'REFUND_FAILED' },
      });
      await world.run.admin();
      expect(world.order()).toMatchObject({ cancellation: { status: 'COMPLETED' } });
    });
  });
});
