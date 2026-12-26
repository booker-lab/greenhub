import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { PaymentFinalizationService } from '../payments/payment-finalization.service';
import type { CreateOrderDto } from './dto/create-order.dto';
import { OrderCapacityService } from './order-capacity.service';
import { RoundOrderCreateService, UNPAID_EXPIRY_LIMIT_MESSAGE } from './round-order-create.service';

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
  const finalization = new PaymentFinalizationService(
    firestore,
    unused,
    unused,
    unused,
    capacity,
    unused,
    unused,
    unused,
  );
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
  return { memory, create, close, finalization };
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
