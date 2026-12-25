import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { createSettledOrdersLifecycle } from '../../test/helpers/settled-orders-lifecycle';
import { OrdersQueryService } from './orders-query.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';

type Data = Record<string, unknown>;

const BEFORE_CLOSE = '2099-01-01T00:00:00.000Z';
const AFTER_CLOSE = '2026-01-01T00:00:00.000Z';
const consumer = { sub: 'user-1', role: 'consumer' as const };

function makeWorld(order: Data, round: Data | null) {
  const occ = createOccFirestore();
  occ.seed('orders/order-1', {
    id: 'order-1',
    storeId: 'store-1',
    userId: 'user-1',
    totalAmount: 10000,
    quantity: 1,
    ...order,
  });
  if (round) occ.seed('saleRounds/round-1', { id: 'round-1', storeId: 'store-1', ...round });
  const payments = {
    processRefundByOrderId: jest.fn().mockResolvedValue(undefined),
    refundOrderChargesByOrderId: jest.fn().mockResolvedValue({ unsettledCount: 0 }),
  };
  const settlements = { cancelSettlement: jest.fn().mockResolvedValue({}) };
  const capacity = { releaseForOrderCancellationInTransaction: jest.fn().mockResolvedValue({}) };
  const notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  const firestore = occ.firestore as never;
  const lifecycle = createSettledOrdersLifecycle(
    firestore,
    notifications as never,
    payments as never,
    settlements as never,
    capacity as never,
    new RoundOrderLifecycleService(
      firestore,
      payments as never,
      settlements as never,
      capacity as never,
    ),
  );
  return {
    firestore: occ.firestore,
    read: async () =>
      (await new OrdersQueryService(firestore).getOrderById('order-1', consumer))['canCancel'],
    cancel: () => lifecycle.cancelOrder('store-1', 'order-1', 'user-1'),
  };
}

const roundOrder = (status: string, overrides: Data = {}) => ({
  schemaVersion: 2,
  roundId: 'round-1',
  deliveryMethod: 'direct',
  status,
  ...overrides,
});
const round = (orderCloseAt: string, overrides: Data = {}) => ({
  status: 'OPEN',
  schedule: { orderOpenAt: '2025-12-01T00:00:00.000Z', orderCloseAt },
  ...overrides,
});
const progress = (status: string) => ({ cancellation: { status, reason: '소비자 취소' } });

describe('주문 상세의 직접 취소 가능 여부(canCancel)', () => {
  it.each<[string, boolean, Data, Data | null]>([
    ['마감 전 결제 완료', true, roundOrder('ACCEPTED'), round(BEFORE_CLOSE)],
    ['마감 전 결제 대기', true, roundOrder('PENDING'), round(BEFORE_CLOSE)],
    ['마감 전 준비 중', true, roundOrder('PREPARING'), round(BEFORE_CLOSE)],
    [
      '한도가 차 닫혔지만 마감 시각 전',
      true,
      roundOrder('ACCEPTED'),
      round(BEFORE_CLOSE, { status: 'CLOSED', closeReason: 'CAPACITY' }),
    ],
    ['마감 뒤 결제 완료', false, roundOrder('ACCEPTED'), round(AFTER_CLOSE)],
    ['마감 뒤 결제 대기', false, roundOrder('PENDING'), round(AFTER_CLOSE)],
    ['배송 중', false, roundOrder('DELIVERING'), round(BEFORE_CLOSE)],
    ['배송 완료', false, roundOrder('DELIVERED'), round(BEFORE_CLOSE)],
    ['회차가 없음', false, roundOrder('ACCEPTED'), null],
    ['다른 매장 회차', false, roundOrder('ACCEPTED'), round(BEFORE_CLOSE, { storeId: 'store-2' })],
    ['마감 시각을 읽을 수 없음', false, roundOrder('ACCEPTED'), round('알 수 없음')],
    [
      '마감 뒤 환불까지 간 취소를 이어 감',
      true,
      roundOrder('ACCEPTED', progress('LOCAL_FAILED')),
      round(AFTER_CLOSE),
    ],
    [
      '마감 뒤 환불에 실패한 취소',
      false,
      roundOrder('ACCEPTED', progress('REFUND_FAILED')),
      round(AFTER_CLOSE),
    ],
    ['회차 정보가 빠진 회차 주문', false, { schemaVersion: 2, status: 'ACCEPTED' }, null],
    ['모집 중 공동구매', true, { saleType: 'group', status: 'RECRUITING' }, null],
    [
      '환불이 진행 중인 공동구매',
      false,
      { saleType: 'group', status: 'RECRUITING', ...progress('REFUNDING') },
      null,
    ],
    ['확정된 공동구매', false, { saleType: 'group', status: 'CONFIRMED' }, null],
  ])('%s: %s이고 실제 취소 요청의 결과와 같다', async (_name, expected, order, roundData) => {
    const world = makeWorld(order, roundData);

    expect(await world.read()).toBe(expected);
    const accepted = await world.cancel().then(
      () => true,
      () => false,
    );
    expect(accepted).toBe(expected);
  });

  // 뜻한 예외: 손님에게는 끝난 주문이라 false지만, 취소 요청은 남은 마무리를 이어서 받아 준다.
  it.each<[string, Data, Data | null]>([
    ['마감 뒤 회차 주문', roundOrder('CANCELLED', progress('LOCAL_FAILED')), round(AFTER_CLOSE)],
    ['옛 공동구매', { saleType: 'group', status: 'CANCELLED', ...progress('LOCAL_FAILED') }, null],
  ])(
    '이미 취소됐고 마무리만 남은 %s은 요청을 받아 줘도 false다',
    async (_name, order, roundData) => {
      const world = makeWorld(order, roundData);

      expect(await world.read()).toBe(false);
      await expect(world.cancel()).resolves.toMatchObject({ status: 'CANCELLED' });
    },
  );

  it('상태가 문자열이 아닌 주문은 false이고 취소 요청도 거절한다', async () => {
    const world = makeWorld(
      { ...roundOrder('ACCEPTED'), status: ['ACCEPTED'] },
      round(BEFORE_CLOSE),
    );

    expect(await world.read()).toBe(false);
    await expect(world.cancel()).rejects.toThrow('취소할 수 없는 주문 상태입니다.');
  });

  it('이미 취소된 주문은 false다', async () => {
    const cancelled = roundOrder('CANCELLED', progress('COMPLETED'));

    expect(await makeWorld(cancelled, round(BEFORE_CLOSE)).read()).toBe(false);
  });

  it('회차를 읽지 못하면 값을 싣지 않고 주문은 그대로 돌려준다', async () => {
    const world = makeWorld(roundOrder('ACCEPTED'), round(BEFORE_CLOSE));
    const readDoc = world.firestore.doc.bind(world.firestore);
    const failing = {
      ...world.firestore,
      doc: (path: string) =>
        path.startsWith('saleRounds/')
          ? { get: () => Promise.reject(new Error('일시 오류')) }
          : readDoc(path),
    };

    const detail = await new OrdersQueryService(failing as never).getOrderById('order-1', consumer);

    expect(detail).toMatchObject({ id: 'order-1', canChangeDeliveryInfo: false });
    expect(detail).not.toHaveProperty('canCancel');
  });
});
