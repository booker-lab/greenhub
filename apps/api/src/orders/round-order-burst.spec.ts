import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import type { CreateOrderDto } from './dto/create-order.dto';
import { OrderCapacityService } from './order-capacity.service';
import { RoundOrderCreateService } from './round-order-create.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';
import {
  ROUND_WRITE_QUEUE_CUSTOMER_LIMIT,
  RoundWriteQueueService,
} from './round-write-queue.service';

type Data = Record<string, any>;

// 여러 손님이 몇 초 안에 겹쳐 주문해도 사전 확인이 끝난 순서대로 자리가 남은 만큼 성공해야 한다.
// 왕복 하나를 RTT로 두고 가짜 시계로 재서, 트랜잭션 안의 왕복이 다시 늘어나면 실패하게 한다.

const RTT = 140;
const SEATS = 15;

function setup({ seats = SEATS, servers = 1, rtt = 0 } = {}) {
  const occ = createOccFirestore();
  const seed: Record<string, Data> = {
    'stores/store-1': { id: 'store-1', salesMode: 'round_direct', ownerId: 'seller-1' },
    'products/product-1': {
      id: 'product-1',
      storeId: 'store-1',
      options: [
        {
          id: 'pot',
          name: '화분',
          choices: [{ id: 'white', label: '흰색', priceDelta: 0, stockId: 'stock-1' }],
        },
      ],
    },
    'optionStocks/stock-1': {
      id: 'stock-1',
      storeId: 'store-1',
      name: '흰색 화분',
      stockQuantity: 100,
      reservedQuantity: 0,
      orderedQuantity: 0,
    },
    'saleRounds/round-1': {
      id: 'round-1',
      storeId: 'store-1',
      status: 'OPEN',
      schedule: {
        orderOpenAt: '2026-07-14T00:00:00.000+09:00',
        orderCloseAt: '2099-07-20T00:00:00.000+09:00',
      },
      deliveryRegion: { city: '이천시', enabled: true },
      limits: { maxDeliveryAddresses: seats, maxItemQuantity: 100 },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
        heldOrderCount: 0,
      },
    },
    'saleRoundItems/round-item-1': {
      id: 'round-item-1',
      roundId: 'round-1',
      storeId: 'store-1',
      productId: 'product-1',
      productNameSnapshot: '호접란',
      productImageUrlSnapshot: null,
      roundPrice: 30000,
      saleLimitQuantity: 100,
      reservedQuantity: 0,
      orderedQuantity: 0,
      status: 'ACTIVE',
    },
  };
  for (const [path, data] of Object.entries(seed)) occ.seed(path, data);

  const transactionMs: number[] = [];
  let transactions = 0;
  const wait = (ms: number) =>
    ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
  const run = occ.firestore.runTransaction;
  // 실제 SDK처럼 첫 읽기가 트랜잭션을 열고, 함께 보낸 나머지 읽기는 그 답을 받은 뒤 나간다.
  const delayed = async (callback: (tx: any) => Promise<unknown>) => {
    transactions += 1;
    let startedAt = 0;
    const result = await run(async (tx) => {
      startedAt = Date.now();
      let opened: Promise<void> | null = null;
      const roundTrip = () => {
        if (!opened) {
          opened = wait(rtt);
          return opened;
        }
        return opened.then(() => wait(rtt));
      };
      const value = await callback({
        ...tx,
        get: async (target: unknown) => {
          await roundTrip();
          return tx.get(target);
        },
        getAll: async (...refs: any[]) => {
          await roundTrip();
          return tx.getAll(...refs);
        },
      });
      await wait(rtt);
      return value;
    });
    transactionMs.push(Date.now() - startedAt);
    return result;
  };
  const firestore = { ...occ.firestore, runTransaction: delayed } as never;
  const roundFilledWithUnpaidHolds = jest.fn().mockResolvedValue(undefined);
  const queues = Array.from({ length: servers }, () => new RoundWriteQueueService());
  const services = queues.map(
    (queue) =>
      new RoundOrderCreateService(
        firestore,
        new OrderCapacityService(firestore),
        { saveRecord: jest.fn().mockResolvedValue({}) } as never,
        undefined,
        queue,
        { roundFilledWithUnpaidHolds } as never,
      ),
  );
  const lifecycle = new RoundOrderLifecycleService(
    firestore,
    {} as never,
    { cancelSettlement: jest.fn().mockResolvedValue({}) } as never,
    new OrderCapacityService(firestore),
    undefined,
    undefined,
    undefined,
    undefined,
    queues[0],
  );
  const cancel = (user: number, orderId: string) =>
    lifecycle.cancelByConsumer({ storeId: 'store-1', orderId, userId: `user-${user}` });
  const create = (
    user: number,
    attempt = `attempt-${user}`,
    extra: Data = { acknowledgedOrders: [] },
  ) =>
    services[user % servers].create('store-1', `user-${user}`, {
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      deliveryAddress: { address: '경기도 이천시 중리천로 1', zipCode: '17373' },
      deliveryPhone: '010-1234-5678',
      roundId: 'round-1',
      roundItems: [{ roundItemId: 'round-item-1', quantity: 1, optionChoiceIds: ['white'] }],
      clientOrderRequestId: attempt,
      ...extra,
    } as unknown as CreateOrderDto);
  return {
    occ,
    create,
    cancel,
    transactionMs,
    transactionCount: () => transactions,
    roundFilledWithUnpaidHolds,
  };
}

describe('회차 주문이 몰릴 때', () => {
  afterEach(() => jest.useRealTimers());

  it.each([
    ['처음 온 손님', 0],
    ['예전에 만료된 예약이 있는 손님', 3],
  ])(
    '%s의 트랜잭션은 왕복 세 번(내 문서, 함께 고치는 문서, 저장)으로 끝난다',
    async (_label, expiredCount) => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      const { occ, create, transactionMs } = setup({ rtt: RTT });
      for (let i = 0; i < expiredCount; i += 1) {
        const orderId = createHash('sha256')
          .update(`store-1:user-0:old-${i}`)
          .digest('hex')
          .slice(0, 32);
        occ.seed(`orders/${orderId}`, {
          storeId: 'store-1',
          userId: 'user-0',
          roundId: 'round-1',
          status: 'CANCELLED',
          cancelReason: 'timeout',
        });
        occ.seed(`checkoutReservations/old-${i}`, {
          storeId: 'store-1',
          userId: 'user-0',
          roundId: 'round-1',
          status: 'EXPIRED',
          idempotencyKey: `checkout:old-${i}`,
          expiresAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
        });
      }
      const order = create(0);
      while (transactionMs.length === 0) {
        await jest.advanceTimersByTimeAsync(RTT / 2);
        await new Promise((resolve) => setImmediate(resolve));
      }
      await order;
      expect(transactionMs[0]).toBeLessThanOrEqual(RTT * 3 + RTT / 2);
    },
  );

  it('한꺼번에 온 주문을 사전 확인이 끝난 순서대로 자리만큼 받고, 나머지는 마감으로 거절한다', async () => {
    const { occ, create, transactionCount } = setup();
    const results = await Promise.allSettled(
      Array.from({ length: SEATS + 5 }, (_, user) => create(user)),
    );

    expect(results.map(({ status }) => status)).toEqual([
      ...Array(SEATS).fill('fulfilled'),
      ...Array(5).fill('rejected'),
    ]);
    for (const result of results.slice(SEATS)) {
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    }
    expect(occ.getData('saleRounds/round-1')?.['counters']).toMatchObject({
      reservedDeliveryAddresses: SEATS,
      reservedItemQuantity: SEATS,
    });
    const numbers = occ.listData('orders/').map((order) => order['orderNumber']);
    expect(new Set(numbers).size).toBe(SEATS);

    // 마감된 뒤에 온 주문은 회차 문서를 잠그지 않고 끝난다.
    const before = transactionCount();
    await expect(create(99)).rejects.toThrow('현재 주문 가능한 회차가 아닙니다.');
    expect(transactionCount()).toBe(before);
  });

  it('사전 확인 도중 같은 시도의 앞 요청이 마지막 자리를 잡아도 그 주문을 돌려준다', async () => {
    const { occ, create } = setup({ seats: 1 });
    const roundRef = occ.firestore.doc('saleRounds/round-1');
    const readRound = roundRef.get;
    let first: unknown;
    // 뒤 요청이 "주문 없음"을 읽은 뒤, 회차를 읽기 전에 앞 요청이 끝난다.
    jest.spyOn(roundRef, 'get').mockImplementationOnce(async () => {
      first = await create(0);
      return readRound();
    });

    const second = await create(0);

    expect(first).toBeDefined();
    expect(second).toEqual(first);
    expect(occ.listData('orders/')).toHaveLength(1);
  });

  it('새 주문을 저장한 뒤에만 회차 마감 알림을 확인하고, 재요청과 거절에서는 하지 않는다', async () => {
    const { create, roundFilledWithUnpaidHolds } = setup({ seats: 1 });
    await create(0);
    expect(roundFilledWithUnpaidHolds.mock.calls).toEqual([['round-1']]);
    await create(0);
    await expect(create(1)).rejects.toThrow('현재 주문 가능한 회차가 아닙니다.');
    expect(roundFilledWithUnpaidHolds).toHaveBeenCalledTimes(1);
  });

  it('서버가 두 대여서 줄이 따로여도 한도를 넘지 않는다', async () => {
    const { occ, create } = setup({ seats: 3, servers: 2 });
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, user) => create(user)));

    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(3);
    expect(occ.listData('orders/')).toHaveLength(3);
    expect(occ.getData('saleRounds/round-1')?.['counters']).toMatchObject({
      reservedDeliveryAddresses: 3,
    });
    expect(occ.getData('optionStocks/stock-1')?.['reservedQuantity']).toBe(3);
  });

  // 같은 상품을 다시 사도 확인을 받지 않는 요청(acknowledgedOrders 칸 없음)으로 줄만 본다.
  describe('한 손님이 요청을 한꺼번에 많이 보낼 때', () => {
    /** 가짜 시계를 돌려 끝난 때(ms)를 잰다. */
    async function finishedAt(work: Promise<unknown>, limitMs: number) {
      const startedAt = Date.now();
      let endedAt: number | null = null;
      work.then(
        () => (endedAt = Date.now()),
        () => (endedAt = Date.now()),
      );
      while (endedAt === null && Date.now() - startedAt < limitMs) {
        await jest.advanceTimersByTimeAsync(RTT / 2);
        await new Promise((resolve) => setImmediate(resolve));
      }
      return endedAt === null ? null : endedAt - startedAt;
    }

    it('줄에는 세 건까지만 서고 나머지는 바로 429를 받아, 뒤에 온 손님의 주문이 몇 초 안에 끝난다', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      const { create } = setup({ rtt: RTT });
      const many = Promise.allSettled(
        Array.from({ length: 60 }, (_, i) => create(1, `many-attempt-${i}`, {})),
      );
      await jest.advanceTimersByTimeAsync(5);
      const other = create(2);

      const took = await finishedAt(other, 20_000);
      await expect(other).resolves.toMatchObject({ orderId: expect.any(String) });
      expect(took).toBeLessThan(4_000);

      await finishedAt(many, 20_000);
      const refused = (await many).filter((result) => result.status === 'rejected');
      expect(refused).toHaveLength(60 - ROUND_WRITE_QUEUE_CUSTOMER_LIMIT);
      for (const { reason } of refused as PromiseRejectedResult[]) {
        expect(reason.getStatus()).toBe(429);
        expect(reason.message).toBe('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.');
      }
    });

    it('429를 받은 결제 시도는 아무것도 남기지 않고, 같은 시도로 다시 누르면 주문된다', async () => {
      const { create, occ } = setup();
      const results = await Promise.allSettled(
        Array.from({ length: 4 }, (_, i) => create(1, `again-attempt-${i}`, {})),
      );
      const refused = results.findIndex((result) => result.status === 'rejected');
      expect(refused).toBeGreaterThanOrEqual(0);
      const before = occ.listData('orders/').length;
      expect(before).toBe(ROUND_WRITE_QUEUE_CUSTOMER_LIMIT);
      // 활성 예약 3건 제한에 걸리지 않게 앞 예약을 비운다.
      for (const reservation of occ.listData('checkoutReservations/')) {
        occ.seed(`checkoutReservations/${reservation['id']}`, {
          ...reservation,
          status: 'RELEASED',
        });
      }
      await expect(create(1, `again-attempt-${refused}`, {})).resolves.toMatchObject({
        orderId: expect.any(String),
      });
    });

    it('이미 끝난 취소를 여러 번 불러도 줄을 서지 않고 같은 답을 준다', async () => {
      const { cancel, occ, transactionCount } = setup();
      occ.seed('orders/done', {
        id: 'done',
        storeId: 'store-1',
        userId: 'user-1',
        roundId: 'round-1',
        schemaVersion: 2,
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      const answers = await Promise.all(Array.from({ length: 20 }, () => cancel(1, 'done')));
      expect(answers).toEqual(Array(20).fill({ orderId: 'done', status: 'CANCELLED' }));
      expect(transactionCount()).toBe(0);
      await expect(cancel(2, 'done')).rejects.toMatchObject({ status: 403 });
    });

    it('끝난 취소라도 환불되지 않은 결제가 있으면 줄을 서서 이어 간다', async () => {
      const { cancel, occ, transactionCount } = setup();
      occ.seed('orders/done', {
        id: 'done',
        storeId: 'store-1',
        userId: 'user-1',
        roundId: 'round-1',
        schemaVersion: 2,
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      occ.seed('payments/done', { id: 'done', orderId: 'done', status: 'PAID' });
      await cancel(1, 'done').catch(() => undefined);
      expect(transactionCount()).toBeGreaterThan(0);
    });
  });
});
