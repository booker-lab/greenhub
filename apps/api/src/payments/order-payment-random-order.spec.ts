// 주문·결제·취소·정리 작업이 무작위 순서로 겹쳐도 정원·수량·돈·손님 안내가 맞는지 본다. 실제 서비스를 쓰고
// Firestore(OCC fake)·결제사·시계만 가짜다. 실패하면 이름에 적힌 씨앗으로 같은 순서를 다시 돌릴 수 있다.
// 길게 돌리기: ORDER_RANDOM_FIRST_SEED=1000 ORDER_RANDOM_SECONDS=60 npx jest order-payment-random-order

import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { installVirtualClock, seededRandom } from '../../test/helpers/virtual-clock';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OrderCapacityService } from '../orders/order-capacity.service';
import { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';
import { OrdersLifecycleService } from '../orders/orders-lifecycle.service';
import { RoundOrderCreateService } from '../orders/round-order-create.service';
import { RoundOrderLifecycleService } from '../orders/round-order-lifecycle.service';
import { RoundWriteQueueService } from '../orders/round-write-queue.service';
import { SaleRoundStateService } from '../sale-rounds/sale-round-state.service';
import { SettlementsService } from '../settlements/settlements.service';
import { OrderChargePaymentService } from './order-charge-payment.service';
import { PaymentFinalizationService } from './payment-finalization.service';
import { PaymentRefundService } from './payment-refund.service';
import { PaymentsService } from './payments.service';
import { PortoneError } from './portone.client';

type Data = Record<string, any>;
type ProviderPayment = { status: string; amount: number; refunds: number; keys: Set<string> };

const SEEDS = 40;
const FIRST_SEED = Number(process.env['ORDER_RANDOM_FIRST_SEED'] ?? 1);
const SECONDS = Number(process.env['ORDER_RANDOM_SECONDS'] ?? 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const OPEN_AT = Date.parse('2027-01-17T01:00:00.000Z');
const PRICE = 30_000;

/** 씨앗 하나로 한 회차를 처음부터 끝까지 돌리고 어긋난 것과 무슨 일이 있었는지를 돌려준다. */
async function runRound(seed: number) {
  const clock = installVirtualClock(OPEN_AT);
  const random = seededRandom(seed);
  const problems = new Set<string>();
  const seen = { accepted: 0, refunded: 0, unpaid: 0, conflicts: 0 };
  let faulty = random.chance(0.5);
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const fail = (probability: number) => faulty && random.chance(probability);

  // 다시 시도는 아래 runTransaction이 실제 SDK처럼 쉬었다가 한다.
  const occ = createOccFirestore({ maxAttempts: 1 });
  const rows = (prefix: string) => occ.listData(prefix) as Data[];
  const read = (path: string) => occ.getData(path) as Data | undefined;
  const seats = random.int(2, 5);
  const quantityLimit = random.int(3, 8);
  occ.seed('stores/s', { id: 's', salesMode: 'round_direct', ownerId: 'seller' });
  occ.seed('saleRounds/r', {
    id: 'r',
    storeId: 's',
    status: 'SCHEDULED',
    closeReason: null,
    cancellation: null,
    schedule: {
      orderOpenAt: new Date(OPEN_AT).toISOString(),
      orderCloseAt: new Date(OPEN_AT + 48 * HOUR).toISOString(),
    },
    deliveryRegion: { city: '이천시' },
    limits: { maxDeliveryAddresses: seats, maxItemQuantity: quantityLimit },
    counters: {
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
      heldOrderCount: 0,
    },
  });
  for (const id of ['i', 'j']) {
    occ.seed(`products/p${id}`, { id: `p${id}`, storeId: 's' });
    occ.seed(`saleRoundItems/${id}`, {
      id,
      roundId: 'r',
      storeId: 's',
      productId: `p${id}`,
      productNameSnapshot: `난 ${id}`,
      roundPrice: PRICE,
      saleLimitQuantity: random.int(2, 6),
      reservedQuantity: 0,
      orderedQuantity: 0,
      status: 'ACTIVE',
    });
  }

  /** 커밋할 때마다: 회차·상품의 집계가 예약의 합과 같고 한도를 넘지 않는다. */
  const everAccepted = new Set<string>();
  function checkCounts() {
    const reservations = rows('checkoutReservations/');
    const held = reservations.filter(({ status }) => status === 'HELD');
    const paid = reservations.filter(({ status }) => status === 'CONSUMED');
    const quantity = (list: Data[], itemId?: string) =>
      list
        .flatMap(({ items }) => items as Data[])
        .filter(({ roundItemId }) => !itemId || roundItemId === itemId)
        .reduce((sum, item) => sum + item['quantity'], 0);
    const { counters } = read('saleRounds/r')!;
    if (
      counters.reservedDeliveryAddresses !== held.length ||
      counters.orderedDeliveryAddresses !== paid.length ||
      counters.reservedItemQuantity !== quantity(held) ||
      counters.orderedItemQuantity !== quantity(paid)
    ) {
      problems.add('회차 집계가 예약과 다름');
    }
    if (held.length + paid.length > seats) problems.add('정원 초과');
    if (quantity(held) + quantity(paid) > quantityLimit) problems.add('회차 수량 초과');
    for (const item of rows('saleRoundItems/')) {
      const itemHeld = quantity(held, item['id']);
      const itemPaid = quantity(paid, item['id']);
      if (item['reservedQuantity'] !== itemHeld || item['orderedQuantity'] !== itemPaid) {
        problems.add('상품 집계가 예약과 다름');
      }
      if (itemHeld + itemPaid > item['saleLimitQuantity']) problems.add('상품 수량 초과');
    }
    for (const order of rows('orders/')) {
      if (order['status'] === 'ACCEPTED') everAccepted.add(order['id']);
    }
  }

  // 결제사: 승인·거절·취소와 웹훅. 웹훅은 늦거나 겹치거나 오지 않을 수 있다.
  const provider = new Map<string, ProviderPayment>();
  const working = new Set<Promise<unknown>>();
  const track = (work: Promise<unknown>) => {
    const tracked = work.catch(() => undefined).finally(() => working.delete(tracked));
    working.add(tracked);
    return tracked;
  };
  async function deliver(type: string, paymentId: string) {
    await sleep(random.chance(0.8) ? random.int(100, 4_000) : random.int(5_000, 25 * MINUTE));
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      try {
        const data = { paymentId, storeId: 'ps' };
        await random.pick(servers).payments.handleWebhook({ type, data } as never);
        return;
      } catch {
        await sleep(random.int(20, 90) * 1_000 * attempt);
      }
    }
  }
  function emit(type: string, paymentId: string) {
    if (random.chance(0.2)) return;
    for (let i = random.chance(0.15) ? 2 : 1; i > 0; i -= 1) void track(deliver(type, paymentId));
  }
  const timeout = () => new PortoneError(504, 'PORTONE_TIMEOUT', '시간 초과');
  const portone = {
    getPayment: async (id: string) => {
      await sleep(random.int(40, 700));
      if (fail(0.05)) throw timeout();
      const payment = provider.get(id);
      if (!payment) throw new PortoneError(404, 'PAYMENT_NOT_FOUND', '없음');
      const { status, amount } = payment;
      await sleep(random.int(20, 400));
      return { id, status, amount: { total: amount }, method: { type: 'CARD' }, transactionId: id };
    },
    refund: async (id: string, amount: number, _reason: string, key: string) => {
      await sleep(random.int(50, 900));
      const payment = provider.get(id)!;
      if (fail(0.08)) throw timeout();
      if (amount !== payment.amount) problems.add('환불 금액이 결제 금액과 다름');
      payment.keys.add(key);
      if (payment.keys.size > 1) problems.add('한 결제에 환불 키가 둘');
      if (payment.status === 'PAID') {
        payment.status = 'CANCELLED';
        payment.refunds += 1;
        emit('Transaction.Cancelled', id);
      }
      if (fail(0.1)) throw timeout();
    },
  } as never;

  // 손님 안내. 실제처럼 같은 멱등 키는 한 번만 나간다.
  const notices = new Map<string, { orderId: string; template: string }>();
  const notifications = {
    sendToUser: async (_user: string, template: string, _v: Data, orderId: string, key: string) => {
      await sleep(random.int(30, 900));
      notices.set(key, { orderId, template });
    },
  } as never;

  /** 왕복 시간과 충돌 재시도를 실제처럼 둔 Firestore. */
  const latency = () => sleep(random.int(3, 160));
  const unavailable = () => Object.assign(new Error('14 UNAVAILABLE'), { code: 14 });
  async function runTransaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (attempt > 0) await sleep(random.int(300, 1_000) * 1.5 ** attempt);
      const versions = new Map<string, number>();
      const note = (ref: { path?: string }) => {
        if (ref?.path && !versions.has(ref.path)) versions.set(ref.path, occ.getVersion(ref.path));
      };
      try {
        const result = await occ.firestore.runTransaction(async (tx: any) => {
          const value = await callback({
            ...tx,
            get: async (target: any) => {
              await latency();
              note(target);
              return tx.get(target);
            },
            getAll: async (...refs: any[]) => {
              await latency();
              refs.forEach(note);
              return tx.getAll(...refs);
            },
          });
          await latency();
          if (fail(0.01)) throw unavailable();
          return value;
        });
        checkCounts();
        // 저장은 됐지만 답을 잃었다. SDK는 같은 일을 처음부터 다시 한다.
        if (fail(0.01)) throw unavailable();
        return result as T;
      } catch (error: any) {
        // 실제 Firestore의 한 트랜잭션은 한 시점을 읽는다. 읽는 사이 문서가 바뀌었으면 충돌로 보고 다시 한다.
        const stale = [...versions].some(([path, version]) => occ.getVersion(path) !== version);
        const conflicted = stale || error?.message === 'transaction retry limit exceeded';
        if (!conflicted && error?.code !== 14) throw error;
        if (conflicted) seen.conflicts += 1;
        last = conflicted ? Object.assign(new Error('10 ABORTED'), { code: 10 }) : error;
      }
    }
    throw last;
  }
  const firestore = { ...occ.firestore, runTransaction } as never;

  function makeServer() {
    const issues = new OperationIssueWriterService(firestore);
    const retention = { saveRecord: async () => ({}) } as never;
    const dispatcher = new OrderNoticeDispatcher();
    const capacity = new OrderCapacityService(firestore);
    const queue = new RoundWriteQueueService();
    const refunds = new PaymentRefundService(firestore, portone, issues, retention);
    const charges = new OrderChargePaymentService(firestore, portone, issues);
    const finalization = new PaymentFinalizationService(
      firestore,
      portone,
      notifications,
      { log: async () => undefined } as never,
      capacity,
      issues,
      retention,
      refunds,
      undefined,
      dispatcher,
      queue,
    );
    const payments = new PaymentsService(
      firestore,
      portone,
      finalization,
      refunds,
      charges,
      issues,
    );
    const settlements = new SettlementsService(
      firestore,
      { get: () => undefined } as never,
      issues,
    );
    const round = new RoundOrderLifecycleService(
      firestore,
      payments,
      settlements,
      capacity,
      undefined,
      notifications,
      dispatcher,
      issues,
      queue,
    );
    const orders = new OrdersLifecycleService(
      firestore,
      notifications,
      payments,
      settlements,
      capacity,
      round,
      undefined,
      dispatcher,
    );
    const create = new RoundOrderCreateService(firestore, capacity, retention, undefined, queue);
    const roundState = new SaleRoundStateService(firestore, round);
    setInterval(() => void payments.cleanupPendingOrders().catch(() => undefined), MINUTE);
    setInterval(
      () => void payments.reconcileCancelledOrderPayments().catch(() => undefined),
      10 * MINUTE,
    );
    return { payments, orders, round, create, roundState };
  }
  const servers = [makeServer(), makeServer()];
  const server = () => random.pick(servers);

  // 손님: 주문하고, 결제하거나 닫거나 실패하고, 가끔 취소한다. 같은 요청을 겹쳐 보내기도 한다.
  const cancelledByPeople = new Set<string>();
  async function pay(orderId: string, amount: number) {
    const payment = { status: 'READY', amount, refunds: 0, keys: new Set<string>() };
    provider.set(orderId, payment);
    if (random.chance(0.15)) return;
    const [low, high] = random.pick([
      [5, 180],
      [5, 180],
      [13 * 60, 17 * 60],
      [16 * 60, 60 * 60],
    ]);
    await sleep(random.int(low, high) * 1_000);
    if (random.chance(0.2)) {
      payment.status = 'FAILED';
      emit('Transaction.Failed', orderId);
      await sleep(random.int(1, 90) * 1_000);
      if (random.chance(0.3)) return;
    }
    payment.status = 'PAID';
    emit('Transaction.Paid', orderId);
  }
  async function shop(userId: string) {
    await sleep(random.chance(0.6) ? random.int(0, 1_500) : random.int(0, 20) * MINUTE);
    for (let intent = random.int(1, 3); intent > 0; intent -= 1) {
      const itemId = random.pick(['i', 'j']);
      const request = {
        productId: `p${itemId}`,
        quantity: 1,
        saleType: 'normal',
        deliveryMethod: 'direct',
        deliveryAddress: { address: '경기도 이천시 중리천로 1', zipCode: '17373' },
        deliveryPhone: '010-1234-5678',
        roundId: 'r',
        roundItems: [{ roundItemId: itemId, quantity: random.int(1, 2) }],
        clientOrderRequestId: `${userId}-attempt-${intent}`,
      } as never;
      const order = () => server().create.create('s', userId, request) as Promise<Data>;
      const taps = await Promise.allSettled(random.chance(0.15) ? [order(), order()] : [order()]);
      const made = taps.flatMap((tap) => (tap.status === 'fulfilled' ? [tap.value] : []));
      if (new Set(made.map(({ orderId }) => orderId)).size > 1) problems.add('한 시도에 주문 둘');
      if (made[0]) {
        const orderId = made[0]['orderId'] as string;
        const paying = track(pay(orderId, made[0]['portonePaymentParams'].amount));
        if (random.chance(0.3)) void track(cancelLater(orderId, userId));
        if (random.chance(0.6)) await paying;
      }
      await sleep(random.int(1, 600) * 1_000);
    }
  }
  async function cancelLater(orderId: string, userId: string) {
    await sleep(random.chance(0.6) ? random.int(1, 200) * 1_000 : random.int(5, 40) * MINUTE);
    if (read(`orders/${orderId}`)?.['status'] === 'CANCELLED') return;
    cancelledByPeople.add(orderId);
    const press = () => server().orders.cancelOrder('s', orderId, userId);
    await Promise.allSettled(random.chance(0.2) ? [press(), press()] : [press()]);
  }
  const refundByAdmin = (orderId: string) => {
    cancelledByPeople.add(orderId);
    return server().round.cancelForRound({
      storeId: 's',
      orderId,
      expectedStatus: read(`orders/${orderId}`)!['status'],
      reason: '관리자 환불',
      customerNotice: 'ADMIN_REFUND',
    });
  };
  for (let user = random.int(3, 7); user > 0; user -= 1) void track(shop(`user-${user}`));
  if (random.chance(0.4)) {
    void track(
      sleep(random.int(1, 40) * MINUTE).then(async () => {
        const orders = rows('orders/');
        if (orders.length > 0) await refundByAdmin(random.pick(orders)['id']);
      }),
    );
  }
  let roundCancelled = false;
  if (random.chance(0.25)) {
    void track(
      sleep(random.int(2, 45) * MINUTE).then(async () => {
        roundCancelled = true;
        for (let attempt = 0; attempt < 8; attempt += 1) {
          try {
            await server().roundState.cancel({ storeId: 's', roundId: 'r', reason: '회차 취소' });
            return;
          } catch {
            await sleep(random.int(1, 6) * MINUTE);
          }
        }
      }),
    );
  }

  try {
    for (let i = 0; working.size > 0 && i < 1_000; i += 1) await clock.advance(10 * MINUTE);
    if (working.size > 0) problems.add('끝나지 않는 요청');
    faulty = false;
    await clock.advance(3 * HOUR);

    // 자동 재시도가 멈춘 취소는 운영 기록이 있어야 하고, 사람이 다시 누르면 끝나야 한다.
    const unfinished = (order: Data) =>
      order['status'] === 'PENDING' ||
      order['latePaymentUnsettledAt'] != null ||
      (order['finalizationRefund'] && order['finalizationRefund'].status !== 'REFUNDED') ||
      (order['cancellation'] && order['cancellation'].status !== 'COMPLETED');
    for (const order of rows('orders/').filter(unfinished)) {
      const open = rows('operationIssues/').some(
        ({ orderId, status }) => orderId === order['id'] && status === 'OPEN',
      );
      if (!open) problems.add('멈춘 주문에 운영 기록이 없음');
      void track(refundByAdmin(order['id']));
      await clock.advance(10 * MINUTE);
    }
    await clock.advance(HOUR);

    checkCounts();
    for (const order of rows('orders/')) {
      const id = order['id'] as string;
      const payment = provider.get(id);
      const record = read(`payments/${id}`);
      const refunded = (payment?.refunds ?? 0) > 0;
      const sent = [...notices.values()].filter(({ orderId }) => orderId === id);
      const cancelNotices = sent.filter(({ template }) => template === 'ORDER_CANCELLED').length;
      if (unfinished(order)) problems.add('끝나지 않은 주문');
      // 자리는 확정한 주문만 하나씩 갖는다. 늦은 결제로 되살린 주문은 새 예약을 갖는다.
      const holding = rows('checkoutReservations/').filter(
        (reservation) =>
          (reservation['orderId'] === id || reservation['id'] === order['reservationId']) &&
          ['HELD', 'CONSUMED'].includes(reservation['status']),
      ).length;
      if (holding !== (order['status'] === 'ACCEPTED' ? 1 : 0)) {
        problems.add(`${order['status']} 주문의 자리가 ${holding}개`);
      }
      if ((payment?.refunds ?? 0) > 1) problems.add('두 번 환불');
      if (order['status'] === 'ACCEPTED') {
        seen.accepted += 1;
        if (payment?.status !== 'PAID' || record?.['status'] !== 'PAID') {
          problems.add('결제가 없는 확정');
        }
      } else {
        if (refunded) seen.refunded += 1;
        else seen.unpaid += 1;
        if (payment?.status === 'PAID') problems.add('취소됐는데 돈이 남음');
        if (refunded && record && record['status'] !== 'CANCELLED') {
          problems.add('환불이 결제 기록에 없음');
        }
        if (everAccepted.has(id) && !cancelledByPeople.has(id) && !roundCancelled) {
          problems.add('확정한 주문을 까닭 없이 취소함');
        }
      }
      if (cancelNotices !== (refunded ? 1 : 0)) {
        problems.add(`환불 안내 ${cancelNotices}번(환불 ${refunded ? '됨' : '안 됨'})`);
      }
    }
    for (const issue of rows('operationIssues/')) {
      if (
        issue['type'] === 'AUTO_REFUND_FAILED' &&
        issue['status'] === 'OPEN' &&
        read(`payments/${issue['orderId']}`)?.['status'] === 'CANCELLED'
      ) {
        problems.add('환불이 끝났는데 환불 기록이 열려 있음');
      }
    }
  } finally {
    clock.restore();
  }
  return { problems: [...problems], seen };
}

describe('주문과 결제가 무작위 순서로 겹칠 때', () => {
  beforeAll(() => {
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
  });
  afterAll(() => jest.restoreAllMocks());

  it(
    '정원·수량을 넘지 않고, 두 번 환불하거나 취소한 주문에 돈을 남기지 않으며, 환불은 한 번 알린다',
    async () => {
      const until = Date.now() + SECONDS * 1_000;
      const failures: string[] = [];
      const total = { accepted: 0, refunded: 0, unpaid: 0, conflicts: 0 };
      let seed = FIRST_SEED;
      for (; seed < FIRST_SEED + SEEDS || Date.now() < until; seed += 1) {
        const { problems, seen } = await runRound(seed);
        for (const key of Object.keys(total) as Array<keyof typeof total>) total[key] += seen[key];
        if (problems.length > 0) failures.push(`씨앗 ${seed}: ${problems.join(', ')}`);
      }
      expect(failures).toEqual([]);
      // 확정·환불·미결제·충돌이 모두 실제로 일어난 순서여야 뜻이 있다.
      for (const count of Object.values(total)) expect(count).toBeGreaterThan(10);
      if (SECONDS > 0) console.info(`씨앗 ${FIRST_SEED}~${seed - 1}`, total);
    },
    (SECONDS + 60) * 1_000,
  );
});
