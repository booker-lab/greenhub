import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { createRoundPaymentWorld } from '../../test/helpers/round-payment-world';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import { OrdersQueryService } from './orders-query.service';

// 손님 주문 상세의 refundedAmount: 취소된 주문의 본 결제에서 환불이 끝난 금액.

type Data = Record<string, any>;

const as = (sub: string, role: string) => ({ sub, role }) as JwtPayload;
const CONSUMER = as('user-1', 'consumer');

function setup(order: Data, payment?: Data) {
  const memory = createInMemoryFirestore({
    'stores/store-1': { id: 'store-1', ownerId: 'seller-1' },
    'orders/order-1': { id: 'order-1', storeId: 'store-1', userId: 'user-1', ...order },
    ...(payment
      ? {
          'payments/order-1': {
            id: 'order-1',
            orderId: 'order-1',
            amount: 30000,
            payMethod: 'CARD',
            portonePaymentId: 'provider-id',
            portoneTransactionId: 'provider-tx',
            ...payment,
          },
        }
      : {}),
  });
  const doc = jest.spyOn(memory.firestore, 'doc');
  const service = new OrdersQueryService(memory.firestore as never);
  return {
    service,
    doc,
    detail: (requester = CONSUMER) => service.getOrderById('order-1', requester) as Promise<Data>,
    paymentReads: () => doc.mock.calls.filter(([path]) => path === 'payments/order-1').length,
  };
}

const REFUNDED = { status: 'CANCELLED', refundAmount: 30000, refundedAt: new Date() };
const CANCELLED = { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } };

describe('손님 주문 상세의 환불된 금액(refundedAmount)', () => {
  it('환불이 끝난 취소 주문에 금액만 싣고 결제 정보는 싣지 않는다', async () => {
    const detail = await setup(CANCELLED, REFUNDED).detail();
    expect(detail['refundedAmount']).toBe(30000);
    expect(JSON.stringify(detail)).not.toMatch(/provider-|CARD/);
  });

  it.each<[string, Data, Data | undefined]>([
    ['결제 전에 취소한 주문', CANCELLED, undefined],
    ['환불이 진행 중인 주문', CANCELLED, { status: 'PAID', refundAmount: null, refundedAt: null }],
    ['다른 주문의 결제 기록', CANCELLED, { ...REFUNDED, orderId: 'order-2' }],
    ['금액이 없는 기록', CANCELLED, { ...REFUNDED, refundAmount: null }],
    ['금액이 0인 기록', CANCELLED, { ...REFUNDED, refundAmount: 0 }],
  ])('%s이면 칸이 없다', async (_label, order, payment) => {
    expect(await setup(order, payment).detail()).not.toHaveProperty('refundedAmount');
  });

  it('취소되지 않은 주문은 결제 기록을 읽지 않는다', async () => {
    const world = setup({ status: 'ACCEPTED' }, { status: 'PAID' });
    expect(await world.detail()).not.toHaveProperty('refundedAmount');
    expect(world.paymentReads()).toBe(0);
  });

  it('결제 기록을 읽지 못해도 주문 상세는 그대로 준다', async () => {
    const world = setup(CANCELLED, REFUNDED);
    const read = world.doc.getMockImplementation()!;
    world.doc.mockImplementation((path) => {
      if (path === 'payments/order-1') throw new Error('14 UNAVAILABLE');
      return read(path);
    });
    const detail = await world.detail();
    expect(detail).toMatchObject({ id: 'order-1', status: 'CANCELLED' });
    expect(detail).not.toHaveProperty('refundedAmount');
  });

  it('목록과 판매자·관리자 응답에는 없고 결제 기록도 읽지 않는다', async () => {
    const world = setup(CANCELLED, REFUNDED);
    for (const requester of [as('seller-1', 'seller'), as('admin-1', 'admin')]) {
      expect(await world.detail(requester)).not.toHaveProperty('refundedAmount');
    }
    const [listed] = (await world.service.getMyOrders('user-1')) as Data[];
    expect(listed).not.toHaveProperty('refundedAmount');
    expect(world.paymentReads()).toBe(0);
  });

  it('손님이 취소해 환불한 주문과 늦게 확인돼 환불한 주문에 실제 환불 금액이 나온다', async () => {
    const world = createRoundPaymentWorld();
    const orders = new OrdersQueryService(world.occ.firestore as never);
    const read = async (orderId: string) =>
      ((await orders.getOrderById(orderId, as('u', 'consumer'))) as Data)['refundedAmount'];

    const cancelled = await world.placePaidOrder();
    expect(await read(cancelled)).toBeUndefined();
    await world.lifecycle.cancelByConsumer({ storeId: 's', orderId: cancelled, userId: 'u' });
    expect(await read(cancelled)).toBe(world.occ.getData(`payments/${cancelled}`)!['amount']);

    // 시간이 지나 닫힌 뒤 회차가 마감돼, 늦게 확인된 결제를 되살리지 않고 환불한 주문.
    const late = await world.placeOrder('attempt-late');
    world.patchOrder(late, { createdAt: new Date(Date.now() - 16 * 60_000) });
    await world.payments.cleanupPendingOrders();
    expect(world.order(late)).toMatchObject({ status: 'CANCELLED', cancelReason: 'timeout' });
    expect(await read(late)).toBeUndefined();
    world.occ.updateOutsideTransaction('saleRounds/r', { status: 'CLOSED', closeReason: 'MANUAL' });
    world.provider.set(late, 'PAID');
    await world.webhook('Transaction.Paid', late);
    expect(world.order(late)['latePaymentRefundedAt']).toBeDefined();
    expect(await read(late)).toBe(world.order(late)['totalAmount']);
  });
});
