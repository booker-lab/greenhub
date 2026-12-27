import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { PaymentFinalizationService } from '../payments/payment-finalization.service';
import type { CreateOrderDto } from './dto/create-order.dto';
import { OrderCapacityService } from './order-capacity.service';
import {
  RoundOrderCreateService,
  UNPAID_CANCEL_LIMIT_MESSAGE,
  UNPAID_EXPIRY_LIMIT_MESSAGE,
} from './round-order-create.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

// 같은 고객이 같은 회차에서 결제하지 않은 예약을 여러 번 만료시키면 잠시 새 예약을 막는다.
// 만료·결제 실패는 실제 정리 코드(cancelPendingOrder)로 만든다.

const START = Date.parse('2026-12-25T10:00:00.000+09:00');
const MINUTE = 60_000;

const round = (id: string) => ({
  id,
  storeId: 'store-1',
  status: 'OPEN',
  schedule: {
    orderOpenAt: '2026-12-25T00:00:00.000+09:00',
    orderCloseAt: '2026-12-31T00:00:00.000+09:00',
  },
  deliveryRegion: { city: '이천시', enabled: true },
  limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
  counters: {
    reservedDeliveryAddresses: 0,
    reservedItemQuantity: 0,
    orderedDeliveryAddresses: 0,
    orderedItemQuantity: 0,
    heldOrderCount: 0,
  },
});
const roundItem = (id: string, roundId: string) => ({
  id,
  roundId,
  storeId: 'store-1',
  productId: 'product-1',
  productNameSnapshot: '호접란',
  roundPrice: 30000,
  saleLimitQuantity: 30,
  reservedQuantity: 0,
  orderedQuantity: 0,
  status: 'ACTIVE',
});

function setup() {
  const memory = createInMemoryFirestore({
    'stores/store-1': { id: 'store-1', salesMode: 'round_direct' },
    'products/product-1': { id: 'product-1', storeId: 'store-1' },
    'saleRounds/round-1': round('round-1'),
    'saleRounds/round-2': round('round-2'),
    'saleRoundItems/item-1': roundItem('item-1', 'round-1'),
    'saleRoundItems/item-2': roundItem('item-2', 'round-2'),
  });
  const firestore = memory.firestore as never;
  const capacity = new OrderCapacityService(firestore);
  const orders = new RoundOrderCreateService(firestore, capacity, {
    saveRecord: jest.fn().mockResolvedValue({}),
  } as never);
  const unused = {} as never;
  const refund = async (orderId: string) => {
    await memory.firestore
      .doc(`payments/${orderId}`)
      .update({ status: 'CANCELLED', refundedAt: new Date() });
    return 'handled';
  };
  const finalization = new PaymentFinalizationService(
    firestore,
    unused,
    { sendToUser: jest.fn().mockResolvedValue(undefined) } as never,
    unused,
    capacity,
    unused,
    { saveRecord: jest.fn().mockResolvedValue({}) } as never,
    { refundByOrderId: refund } as never,
  );
  /** 결제사가 승인한 결제를 확인한다. */
  const confirmPaid = (orderId: string) =>
    finalization.finalizePaidOrder(orderId, {
      id: orderId,
      status: 'PAID',
      amount: { total: memory.read(`orders/${orderId}`)!['totalAmount'] },
      method: { type: 'CARD' },
      transactionId: `tx-${orderId}`,
    });
  const lifecycle = new RoundOrderLifecycleService(
    firestore,
    {
      processRefundByOrderId: refund,
      refundOrderChargesByOrderId: async () => ({ unsettledCount: 0 }),
    } as never,
    { cancelSettlement: jest.fn().mockResolvedValue({}) } as never,
    capacity,
  );
  const cancel = (orderId: string, user = 'user-1') =>
    lifecycle.cancelByConsumer({ storeId: 'store-1', orderId, userId: user });
  let attempt = 0;
  const create = (user = 'user-1', roundNumber = 1, requestId = `attempt-${++attempt}`) =>
    orders.create('store-1', user, {
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      deliveryAddress: { address: '경기도 이천시 중리천로 1', zipCode: '17373' },
      deliveryPhone: '010-1234-5678',
      roundId: `round-${roundNumber}`,
      roundItems: [{ roundItemId: `item-${roundNumber}`, quantity: 1 }],
      clientOrderRequestId: requestId,
    } as unknown as CreateOrderDto) as Promise<{ orderId: string }>;
  /** 주문하고 16분 뒤 정해진 사유로 닫는다. */
  const close = async (reason = 'timeout', user?: string, roundNumber?: number) => {
    const { orderId } = await create(user, roundNumber);
    jest.setSystemTime(Date.now() + 16 * MINUTE);
    await finalization.cancelPendingOrder(orderId, reason);
    return orderId;
  };
  /** 주문하고 정한 시간 뒤 손님이 스스로 취소한다. */
  const holdThenCancel = async (heldMs: number, user?: string, roundNumber?: number) => {
    const { orderId } = await create(user, roundNumber);
    jest.setSystemTime(Date.now() + heldMs);
    await cancel(orderId, user);
    return orderId;
  };
  /** 환불을 결제 문서에 저장한 직후, 주문에 적기 전에 멈춘다. */
  const confirmPaidThenStop = async (orderId: string) => {
    jest
      .spyOn(finalization as any, 'completeCancellationAfterRefund')
      .mockRejectedValueOnce(new Error('멈춤'));
    await expect(confirmPaid(orderId)).rejects.toThrow('멈춤');
    expect(memory.read(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    expect(memory.read(`orders/${orderId}`)!['refundNoticeKind']).toBeUndefined();
  };
  return { memory, create, close, finalization, confirmPaid, confirmPaidThenStop, lifecycle, cancel, holdThenCancel };
}

describe('결제하지 않은 예약의 반복 만료 제한', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'], now: START });
  });
  afterEach(() => jest.useRealTimers());

  it('세 번 만료되면 마지막 만료부터 1시간 동안 409로 막고 아무것도 쓰지 않는다', async () => {
    const { memory, create, close } = setup();
    await close();
    await close();
    await close();
    const lastExpiredAt = Date.now() - MINUTE;
    const before = structuredClone([...memory.records.entries()]);

    await expect(create()).rejects.toMatchObject({
      status: 409,
      message: UNPAID_EXPIRY_LIMIT_MESSAGE,
    });
    jest.setSystemTime(lastExpiredAt + 60 * MINUTE - 1);
    await expect(create()).rejects.toThrow(UNPAID_EXPIRY_LIMIT_MESSAGE);
    expect([...memory.records.entries()]).toEqual(before);

    jest.setSystemTime(lastExpiredAt + 60 * MINUTE);
    await close();
    // 풀린 뒤 한 번 더 만료되면 그때부터 다시 1시간이다.
    await expect(create()).rejects.toThrow(UNPAID_EXPIRY_LIMIT_MESSAGE);
  });

  it('두 번까지는 막지 않고, 다른 고객과 다른 회차에는 영향이 없다', async () => {
    const { create, close } = setup();
    await close();
    await close();
    await close('timeout', 'user-1', 2);
    await expect(close()).resolves.toBeDefined();

    await expect(create()).rejects.toThrow(UNPAID_EXPIRY_LIMIT_MESSAGE);
    await expect(create('user-2')).resolves.toBeDefined();
    await expect(create('user-1', 2)).resolves.toBeDefined();
  });

  it('카드 실패로 닫힌 주문은 세지 않는다', async () => {
    const { create, close } = setup();
    for (let i = 0; i < 4; i += 1) await close('payment_failed');
    await expect(create()).resolves.toBeDefined();
  });

  it.each([
    ['결제가 확인돼 확정된', { status: 'ACCEPTED' }],
    ['결제가 확인돼 환불된', { finalizationRefund: { status: 'REFUNDED' } }],
    [
      '결제가 확인돼 환불된(환불 시각만 남은 예전 기록)',
      { latePaymentRefundedAt: new Date(START) },
    ],
    ['확정된 뒤 취소된', { cancellation: { status: 'COMPLETED' } }],
  ])('닫힌 뒤 %s 주문은 세지 않는다', async (_label, change) => {
    const { memory, create, close } = setup();
    await close();
    await close();
    const orderId = await close();
    memory.records.set(`orders/${orderId}`, { ...memory.read(`orders/${orderId}`), ...change });
    await expect(create()).resolves.toBeDefined();
  });

  it('시간 초과로 닫힌 주문은 나중에 취소를 요청해도 시간 초과로 한 번만 센다', async () => {
    const { memory, create, close, cancel } = setup();
    const orderIds = [await close(), await close(), await close()];
    const lastExpiredAt = Date.now() - MINUTE;
    jest.setSystemTime(Date.now() + 5 * MINUTE);
    for (const orderId of orderIds) {
      await cancel(orderId);
      expect(memory.read(`orders/${orderId}`)).toMatchObject({
        cancelReason: 'timeout',
        cancellation: { status: 'COMPLETED' },
      });
    }
    await expect(create()).rejects.toThrow(UNPAID_EXPIRY_LIMIT_MESSAGE);
    // 스스로 취소한 예약으로는 세지 않고, 막는 시간도 늘지 않는다.
    expect(
      [...memory.records.values()].filter((data) => data['cancelledUnpaidByCustomer']),
    ).toHaveLength(0);
    jest.setSystemTime(lastExpiredAt + 60 * MINUTE);
    await expect(create()).resolves.toBeDefined();
  });

  it('시간 초과로 닫혀 취소까지 요청한 주문이라도 그 뒤 결제가 확인돼 환불됐으면 세지 않는다', async () => {
    const { memory, create, close, cancel, finalization } = setup();
    await close();
    await close();
    const orderId = await close();
    await cancel(orderId);
    memory.records.set(`payments/${orderId}`, { id: orderId, orderId, status: 'CANCELLED' });
    await (finalization as any).completeCancellationAfterRefund(orderId, false);
    await expect(create()).resolves.toBeDefined();
  });

  it('시간 초과로 닫혀 취소까지 요청한 주문의 결제를 환불하고 주문에 적기 전에 멈췄어도 세지 않는다', async () => {
    const { create, close, cancel, confirmPaidThenStop } = setup();
    await close();
    await close();
    const orderId = await close();
    await cancel(orderId);
    await expect(create()).rejects.toThrow(UNPAID_EXPIRY_LIMIT_MESSAGE);
    await confirmPaidThenStop(orderId);
    await expect(create()).resolves.toBeDefined();
  });

  it('만료 시각이 지났지만 아직 닫히지 않은 주문을 취소하면 스스로 취소한 것으로만 센다', async () => {
    const { memory, create, close, holdThenCancel } = setup();
    await close();
    await close();
    const orderId = await holdThenCancel(16 * MINUTE);
    const { reservationId } = memory.read(`orders/${orderId}`)!;
    expect(memory.read(`checkoutReservations/${reservationId}`)).toMatchObject({
      status: 'RELEASED',
      cancelledUnpaidByCustomer: true,
    });
    await expect(create()).resolves.toBeDefined();
  });

  it('회차가 마감됐으면 마감 안내가 먼저다', async () => {
    const { memory, create, close } = setup();
    for (let i = 0; i < 3; i += 1) await close();
    memory.records.set('saleRounds/round-1', {
      ...memory.read('saleRounds/round-1'),
      status: 'CLOSED',
      closeReason: 'MANUAL',
    });
    await expect(create()).rejects.toThrow('현재 주문 가능한 회차가 아닙니다.');
  });

  it('줄을 서는 동안 마감과 세 번째 만료가 함께 생겨도 마감 안내가 먼저다', async () => {
    const { memory, create, close, finalization } = setup();
    await close();
    await close();
    const old = await create();
    jest.setSystemTime(Date.now() + 16 * MINUTE);
    const run = memory.firestore.runTransaction;
    jest.spyOn(memory.firestore, 'runTransaction').mockImplementationOnce(async (callback) => {
      await finalization.cancelPendingOrder(old.orderId, 'timeout');
      memory.records.set('saleRounds/round-1', {
        ...memory.read('saleRounds/round-1'),
        status: 'CLOSED',
        closeReason: 'MANUAL',
      });
      return run(callback);
    });

    await expect(create()).rejects.toThrow('현재 주문 가능한 회차가 아닙니다.');
  });

  it('이미 잡은 살아 있는 예약은 만료가 쌓여도 같은 주문으로 이어진다', async () => {
    const { create, close, finalization } = setup();
    await close();
    await close();
    const old = await create('user-1', 1, 'attempt-old');
    jest.setSystemTime(Date.now() + 10 * MINUTE);
    const live = await create('user-1', 1, 'attempt-live');
    jest.setSystemTime(Date.now() + 6 * MINUTE);
    await finalization.cancelPendingOrder(old.orderId, 'timeout');

    await expect(create()).rejects.toThrow(UNPAID_EXPIRY_LIMIT_MESSAGE);
    await expect(create('user-1', 1, 'attempt-live')).resolves.toMatchObject({
      orderId: live.orderId,
    });
  });
});

describe('결제하지 않고 오래 잡았다가 스스로 취소한 예약의 반복 제한', () => {
  const LONG = 10 * MINUTE + 1;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'], now: START });
  });
  afterEach(() => jest.useRealTimers());

  it('여섯 번 쌓이면 마지막 취소부터 1시간 동안 그 회차만 409로 막고 아무것도 쓰지 않는다', async () => {
    const { memory, create, holdThenCancel } = setup();
    for (let i = 0; i < 6; i += 1) await holdThenCancel(LONG);
    const lastCancelledAt = Date.now();
    const before = structuredClone([...memory.records.entries()]);

    await expect(create()).rejects.toMatchObject({
      status: 409,
      message: UNPAID_CANCEL_LIMIT_MESSAGE,
    });
    jest.setSystemTime(lastCancelledAt + 60 * MINUTE - 1);
    await expect(create()).rejects.toThrow(UNPAID_CANCEL_LIMIT_MESSAGE);
    expect([...memory.records.entries()]).toEqual(before);
    await expect(create('user-2')).resolves.toBeDefined();
    await expect(create('user-1', 2)).resolves.toBeDefined();

    jest.setSystemTime(lastCancelledAt + 60 * MINUTE);
    await expect(create()).resolves.toBeDefined();
  });

  it('10분 안에 취소한 주문은 몇 번이든 세지 않는다', async () => {
    const { create, holdThenCancel } = setup();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);
    for (let i = 0; i < 7; i += 1) await holdThenCancel(10 * MINUTE);
    await expect(create()).resolves.toBeDefined();
  });

  it('결제한 뒤 취소, 카드 실패, 판매자·회차 취소, 이 칸이 없는 예전 예약은 세지 않는다', async () => {
    const { memory, create, close, cancel, lifecycle, holdThenCancel } = setup();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);

    const paid = await create();
    jest.setSystemTime(Date.now() + LONG);
    memory.records.set(`payments/${paid.orderId}`, {
      id: paid.orderId,
      orderId: paid.orderId,
      status: 'PAID',
    });
    await cancel(paid.orderId);

    await close('payment_failed');

    const byRound = await create();
    jest.setSystemTime(Date.now() + LONG);
    await lifecycle.cancelForRound({
      storeId: 'store-1',
      orderId: byRound.orderId,
      expectedStatus: 'PENDING',
      reason: '운영',
    });

    const old = [...memory.records.entries()].find(
      ([, data]) => data['cancelledUnpaidByCustomer'] === true,
    )!;
    const { cancelledUnpaidByCustomer: _drop, ...rest } = old[1];
    memory.records.set('checkoutReservations/old', { ...rest, id: 'old' });

    await expect(create()).resolves.toBeDefined();
  });

  it('취소한 뒤 결제가 확인돼 환불된 주문은 세지 않는다', async () => {
    const { memory, create, confirmPaid, holdThenCancel } = setup();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);
    const orderId = await holdThenCancel(LONG);
    await expect(create()).rejects.toThrow(UNPAID_CANCEL_LIMIT_MESSAGE);

    await confirmPaid(orderId);

    expect(memory.read(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    await expect(create()).resolves.toBeDefined();
  });

  it('취소한 뒤 확인된 결제를 환불하고 주문에 적기 전에 멈췄어도 세지 않는다', async () => {
    const { create, confirmPaidThenStop, holdThenCancel } = setup();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);
    const orderId = await holdThenCancel(LONG);
    await expect(create()).rejects.toThrow(UNPAID_CANCEL_LIMIT_MESSAGE);
    await confirmPaidThenStop(orderId);
    await expect(create()).resolves.toBeDefined();
  });

  it('결제가 확인된 뒤 취소해 환불된 주문은 세지 않는다', async () => {
    const { memory, create, cancel, confirmPaid, holdThenCancel } = setup();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);
    const { orderId } = await create();
    jest.setSystemTime(Date.now() + LONG);
    await confirmPaid(orderId);
    await cancel(orderId);

    expect(memory.read(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    await expect(create()).resolves.toBeDefined();
  });

  it('취소를 시작하고 끝내기 전에 결제가 확인돼 환불된 주문은 세지 않는다', async () => {
    const { memory, create, cancel, confirmPaid, holdThenCancel } = setup();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);
    const { orderId } = await create();
    jest.setSystemTime(Date.now() + LONG);
    const run = memory.firestore.runTransaction;
    jest
      .spyOn(memory.firestore, 'runTransaction')
      .mockImplementationOnce(run)
      .mockImplementationOnce(async (callback) => {
        expect(memory.read(`orders/${orderId}`)).toMatchObject({
          status: 'PENDING',
          cancellation: { status: 'LOCAL_PENDING' },
        });
        await confirmPaid(orderId);
        return run(callback);
      });
    await cancel(orderId);

    expect(memory.read(`orders/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    expect(memory.read(`payments/${orderId}`)).toMatchObject({ status: 'CANCELLED' });
    await expect(create()).resolves.toBeDefined();
  });

  it('만료와 스스로 취소는 따로 센다', async () => {
    const { create, close, holdThenCancel } = setup();
    await close();
    await close();
    for (let i = 0; i < 5; i += 1) await holdThenCancel(LONG);
    await expect(create()).resolves.toBeDefined();
  });
});
