// 결제 확정·취소·만료 정리가 주문 만들기와 같은 줄에 서는지, 줄에서 차례를 얻지 못했을 때 누가 이어받는지 본다.
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  createRoundPaymentWorld,
  type RoundPaymentWorld,
} from '../../test/helpers/round-payment-world';
import { retryableUnavailableBody } from '../common/filters/firestore-retryable-error.filter';
import { ROUND_WRITE_QUEUE_WAIT_LIMIT_MS } from '../orders/round-write-queue.service';

type Data = Record<string, any>;

const MINUTE = 60 * 1000;

describe('회차 쓰기 줄에 선 결제 확정과 취소', () => {
  let world: RoundPaymentWorld;
  let offset = 0;

  beforeEach(() => {
    offset = 0;
    const realNow = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    for (const method of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, method).mockImplementation(() => undefined);
    }
    world = createRoundPaymentWorld();
    patch('saleRounds/r', { limits: { maxDeliveryAddresses: 100, maxItemQuantity: 100 } });
    patch('saleRoundItems/i', { saleLimitQuantity: 100 });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const patch = (path: string, data: Data) =>
    world.occ.seed(path, { ...world.occ.getData(path), ...data });
  const counters = () => world.occ.getData('saleRounds/r')?.['counters'] as Data;
  const place = (name: string) => world.placeOrder(`attempt-${name}`, { userId: `user-${name}` });
  const placeMany = async (prefix: string, count: number) => {
    const ids: string[] = [];
    for (let n = 0; n < count; n += 1) ids.push(await place(`${prefix}${n}`));
    return ids;
  };
  const accepted = () =>
    world.notifications.sendToUser.mock.calls.filter((call) => call[1] === 'ORDER_ACCEPTED');
  const cancel = (orderId: string) =>
    world.lifecycle.cancelByConsumer({
      storeId: 's',
      orderId,
      userId: String(world.order(orderId)['userId']),
    });
  const makeOverdue = (orderId: string) =>
    world.patchOrder(orderId, { createdAt: new Date(Date.now() - 16 * MINUTE) });
  /** 다음 한 건이 차례를 얻지 못하고 기다림 상한을 넘긴 것으로 한다. */
  const missTurnOnce = () =>
    jest
      .spyOn(world.queue, 'run')
      .mockRejectedValueOnce(new ServiceUnavailableException(retryableUnavailableBody()));

  it('주문·결제 확정·취소·만료 정리가 한꺼번에 와도 서로 밀어내지 않고 한 번에 끝난다', async () => {
    const paid = await placeMany('paid', 8);
    const cancelled = await placeMany('cancel', 3);
    const overdue = await placeMany('late', 3);
    for (const id of paid) world.provider.set(id, 'PAID');
    for (const id of overdue) makeOverdue(id);

    const run = world.occ.firestore.runTransaction;
    let transactions = 0;
    let attempts = 0;
    jest.spyOn(world.occ.firestore, 'runTransaction').mockImplementation((callback) => {
      transactions += 1;
      return run((tx) => {
        attempts += 1;
        return callback(tx);
      });
    });
    await Promise.all([
      ...paid.map((id) => world.webhook('Transaction.Paid', id)),
      ...cancelled.map(cancel),
      world.payments.cleanupPendingOrders(),
      ...Array.from({ length: 8 }, (_, n) => place(`new${n}`)),
    ]);

    expect(attempts).toBe(transactions);
    expect(paid.map((id) => world.order(id)['status'])).toEqual(Array(8).fill('ACCEPTED'));
    for (const id of [...cancelled, ...overdue]) {
      expect(world.order(id)['status']).toBe('CANCELLED');
    }
    expect(counters()).toEqual({
      reservedDeliveryAddresses: 8,
      reservedItemQuantity: 8,
      orderedDeliveryAddresses: 8,
      orderedItemQuantity: 8,
      heldOrderCount: 0,
    });
  });

  it('결제 확정은 기다리는 주문 만들기보다 먼저 끝나고, 기다린 주문도 모두 받는다', async () => {
    const paid = await placeMany('paid', 5);
    for (const id of paid) world.provider.set(id, 'PAID');
    const done: string[] = [];
    let open!: () => void;
    const busy = world.queue.run(() => new Promise<void>((resolve) => (open = resolve)));
    const line = jest.spyOn(world.queue, 'run');
    const waitForLine = async (count: number) => {
      while (line.mock.calls.length < count) await new Promise((resolve) => setImmediate(resolve));
    };

    const orders = Array.from({ length: 5 }, (_, n) =>
      place(`new${n}`).then(() => void done.push('주문')),
    );
    await waitForLine(5);
    const payments = paid.map((id) =>
      world.webhook('Transaction.Paid', id).then(() => void done.push('확정')),
    );
    await waitForLine(10);
    open();
    await Promise.all([busy, ...orders, ...payments]);

    // 확정은 저장 뒤 손님 안내까지 하고 끝나므로 마지막 한두 건의 끝난 순서는 겹칠 수 있어 앞부분만 본다.
    expect(done.slice(0, 4)).toEqual(Array(4).fill('확정'));
    expect(done.filter((name) => name === '주문')).toHaveLength(5);
  });

  it('서버마다 줄이 따로여도 확정·취소·주문의 결과와 수량이 맞는다', async () => {
    const paid = await placeMany('paid', 3);
    const [cancelled] = await placeMany('cancel', 1);
    for (const id of paid) world.provider.set(id, 'PAID');
    // 요청마다 다른 서버가 받은 것처럼 줄을 세우지 않는다.
    jest.spyOn(world.queue, 'run').mockImplementation((task) => task());

    await Promise.all([
      ...paid.map((id) => world.webhook('Transaction.Paid', id)),
      world.webhook('Transaction.Paid', paid[0]),
      cancel(cancelled),
      place('new'),
    ]);

    expect(paid.map((id) => world.order(id)['status'])).toEqual(Array(3).fill('ACCEPTED'));
    expect(accepted()).toHaveLength(3);
    expect(counters()).toMatchObject({
      reservedDeliveryAddresses: 1,
      reservedItemQuantity: 1,
      orderedDeliveryAddresses: 3,
      orderedItemQuantity: 3,
    });
  });

  it('확정 트랜잭션은 내 문서와 함께 고치는 문서를 한 번씩만 읽어 줄을 짧게 잡는다', async () => {
    const orderId = await place('a');
    world.provider.set(orderId, 'PAID');
    const run = world.occ.firestore.runTransaction;
    const reads: string[][] = [];
    jest.spyOn(world.occ.firestore, 'runTransaction').mockImplementation((callback) =>
      run((tx) =>
        callback({
          ...tx,
          get: ((target: { path?: string }) => {
            reads.push([target.path ?? '쿼리']);
            return tx.get(target);
          }) as typeof tx.get,
          getAll: (...refs) => {
            reads.push(refs.map((ref) => ref.path));
            return tx.getAll(...refs);
          },
        }),
      ),
    );

    await world.webhook('Transaction.Paid', orderId);

    expect(world.order(orderId)['status']).toBe('ACCEPTED');
    expect(reads).toEqual([
      [
        `orders/${orderId}`,
        `payments/${orderId}`,
        `checkoutReservations/${world.order(orderId)['reservationId']}`,
      ],
      ['saleRounds/r', 'saleRoundItems/i'],
    ]);
  });

  it('같은 주문의 웹훅 두 번과 손님 결제 확인이 겹쳐도 한 번만 확정하고 한 번만 안내한다', async () => {
    const orderId = await place('a');
    world.provider.set(orderId, 'PAID');

    await Promise.all([
      world.webhook('Transaction.Paid', orderId),
      world.payments.checkOrderPayment(orderId, 'user-a'),
      world.webhook('Transaction.Paid', orderId),
    ]);

    expect(world.order(orderId)['status']).toBe('ACCEPTED');
    expect(counters()).toMatchObject({ reservedItemQuantity: 0, orderedItemQuantity: 1 });
    expect(accepted()).toHaveLength(1);
    expect(world.portone.refund).not.toHaveBeenCalled();
  });

  describe('차례를 얻지 못하면', () => {
    it.each([
      ['웹훅 재전송', (id: string) => world.webhook('Transaction.Paid', id)],
      ['손님 결제 확인', (id: string) => world.payments.checkOrderPayment(id, 'user-a')],
      [
        '15분 정리',
        (id: string) => {
          makeOverdue(id);
          return world.payments.cleanupPendingOrders();
        },
      ],
    ])('확정은 아무것도 바꾸지 않고 503이 되고 다음 확인이 이어받는다: %s', async (_label, takeOver) => {
      const orderId = await place('a');
      world.provider.set(orderId, 'PAID');
      missTurnOnce();

      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toMatchObject({
        status: 503,
      });
      expect(world.order(orderId)['status']).toBe('PENDING');
      expect(world.occ.getData(`payments/${orderId}`)).toBeUndefined();
      expect(world.portone.refund).not.toHaveBeenCalled();

      await takeOver(orderId);
      expect(world.order(orderId)['status']).toBe('ACCEPTED');
      expect(accepted()).toHaveLength(1);
    });

    it('시간이 지나 닫힌 주문의 확정은 10분 작업이 이어받는다', async () => {
      const orderId = await place('a');
      makeOverdue(orderId);
      await world.payments.cleanupPendingOrders();
      expect(world.order(orderId)['cancelReason']).toBe('timeout');
      world.provider.set(orderId, 'PAID');
      missTurnOnce();
      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toMatchObject({
        status: 503,
      });

      await world.payments.reconcileCancelledOrderPayments();
      expect(world.order(orderId)['status']).toBe('ACCEPTED');
    });

    it.each([
      ['결제가 없는', undefined, 'CANCELLED'],
      ['결제가 실패한', 'FAILED', 'CANCELLED'],
      ['결제된', 'PAID', 'ACCEPTED'],
    ])(
      '15분 정리는 %s 주문 한 건이 밀려도 나머지를 처리하고 다음 실행이 마저 한다',
      async (_label, provider, status) => {
        const ids = await placeMany('late', 6);
        for (const id of ids) {
          makeOverdue(id);
          if (provider) world.provider.set(id, provider);
        }
        missTurnOnce();

        await expect(world.payments.cleanupPendingOrders()).resolves.toBeUndefined();
        const statuses = ids.map((id) => world.order(id)['status']);
        expect(statuses.filter((value) => value === 'PENDING')).toHaveLength(1);
        expect(statuses.filter((value) => value === status)).toHaveLength(5);
        // 결제 조회는 성공했으므로 조회 실패 기록을 남기지 않는다.
        expect(world.issues()).toEqual([]);

        await world.payments.cleanupPendingOrders();
        expect(ids.map((id) => world.order(id)['status'])).toEqual(Array(6).fill(status));
      },
    );

    it('10분 작업은 한 건이 밀려도 나머지 늦은 결제를 확정한다', async () => {
      const ids = await placeMany('late', 5);
      ids.forEach(makeOverdue);
      await world.payments.cleanupPendingOrders();
      for (const id of ids) world.provider.set(id, 'PAID');
      missTurnOnce();

      await world.payments.reconcileCancelledOrderPayments();
      expect(ids.filter((id) => world.order(id)['status'] === 'ACCEPTED')).toHaveLength(4);
      offset = 31 * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
      expect(ids.map((id) => world.order(id)['status'])).toEqual(Array(5).fill('ACCEPTED'));
    });

    it('취소는 시작하기 전에 503이 되어 환불하지 않고, 다시 누르면 끝난다', async () => {
      const orderId = await place('a');
      world.provider.set(orderId, 'PAID');
      await world.webhook('Transaction.Paid', orderId);
      const before = world.order(orderId);
      missTurnOnce();

      await expect(cancel(orderId)).rejects.toMatchObject({ status: 503 });
      expect(world.order(orderId)).toEqual(before);
      expect(world.portone.refund).not.toHaveBeenCalled();

      await cancel(orderId);
      expect(world.order(orderId)['cancellation']).toMatchObject({ status: 'COMPLETED' });
      expect(world.portone.refund).toHaveBeenCalledTimes(1);
      expect(counters()).toMatchObject({ orderedDeliveryAddresses: 0, orderedItemQuantity: 0 });
    });
  });

  describe('환불한 뒤 줄이 오래 막혀도', () => {
    /** 환불 요청이 끝나는 순간부터 줄을 붙잡아, 마무리가 기다림 상한까지 차례를 얻지 못하게 한다. */
    const blockLineAfterRefund = () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'Date', 'queueMicrotask'] });
      const refund = world.portone.refund.getMockImplementation()!;
      world.portone.refund.mockImplementation(async (id, ...rest) => {
        await refund(id, ...rest);
        for (let n = 0; n < 4; n += 1) {
          void world.queue.run(() => new Promise<void>(() => undefined), { first: true }).catch(
            () => undefined,
          );
        }
      });
    };
    const settleWithClock = async (work: Promise<unknown>) => {
      let finished = false;
      const result = work.finally(() => {
        finished = true;
      });
      result.catch(() => undefined);
      for (let ms = 0; !finished && ms <= ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2; ms += 500) {
        for (let n = 0; n < 20; n += 1) await new Promise((resolve) => setImmediate(resolve));
        await jest.advanceTimersByTimeAsync(500);
      }
      return result;
    };

    it('손님 취소를 끝낸다', async () => {
      const orderId = await place('a');
      world.provider.set(orderId, 'PAID');
      await world.webhook('Transaction.Paid', orderId);
      blockLineAfterRefund();

      await settleWithClock(cancel(orderId));

      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      expect(counters()).toMatchObject({ orderedDeliveryAddresses: 0, orderedItemQuantity: 0 });
    });

    it('결제 전에 취소하던 주문의 환불을 마무리하고 손님에게 알린다', async () => {
      const orderId = await place('a');
      world.patchOrder(orderId, {
        cancellation: { status: 'REFUND_FAILED', reason: '소비자 취소', updatedAt: new Date() },
      });
      world.provider.set(orderId, 'PAID');
      blockLineAfterRefund();

      await settleWithClock(world.webhook('Transaction.Paid', orderId));

      expect(world.order(orderId)).toMatchObject({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED' },
      });
      expect(counters()).toMatchObject({ reservedDeliveryAddresses: 0, reservedItemQuantity: 0 });
      expect(world.notifications.sendToUser.mock.calls.map((call) => call[4])).toEqual([
        `refund-notice:LATE_PAYMENT:${orderId}`,
      ]);
    });
  });
});
