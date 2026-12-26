import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { NotificationsService } from './notifications.service';

// 서버 여러 대가 같은 문서를 동시에 읽고 쓴다. 충돌로 버려진 시도의 판단은 쓰지 않고 커밋된 시도만 따른다.

const KEY = 'refund-notice:LATE_PAYMENT:order-1';

function setup() {
  const occ = createOccFirestore();
  occ.seed('orders/order-1', { id: 'order-1', userId: 'user-1', deliveryPhone: '01012345678' });
  const aligo = {
    sendAlimtalk: jest.fn().mockResolvedValue({ success: true, outcome: 'ACCEPTED' }),
  };
  const server = () =>
    new NotificationsService(
      occ.firestore as never,
      aligo as never,
      { processRefundByOrderId: jest.fn().mockResolvedValue(undefined) } as never,
      { createOrMergeIssue: jest.fn().mockResolvedValue({}) } as never,
    );
  return { occ, aligo, server };
}

describe('서버 두 대의 고객 안내', () => {
  it('같은 키의 안내를 동시에 맡아 둘 다 빈 기록을 읽어도 한 대만 보낸다', async () => {
    const { occ, aligo, server } = setup();
    const send = () =>
      server().sendToUser('user-1', 'ORDER_CANCELLED', { orderId: '1', reason: '-' }, 'order-1', KEY);
    // 첫 서버가 빈 기록을 읽고 저장하기 전에 둘째 서버도 빈 기록을 읽고 먼저 맡는다.
    let second = false;
    occ.setBeforeCommit(async () => {
      expect(occ.listData('notificationDeliveries/')).toEqual([]);
      second = true;
      await send();
    });

    await send();

    expect(second).toBe(true);
    expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    expect(occ.listData('notificationDeliveries/')).toMatchObject([{ status: 'SENT', attempt: 1 }]);
  });

  it('공동구매 미달 취소와 손님 취소가 겹쳐 손님 취소가 남으면 미달 취소로 알리지 않는다', async () => {
    const { occ, server } = setup();
    occ.seed('products/product-1', { id: 'product-1', name: '공동구매' });
    const order = { id: 'order-1', userId: 'user-1', productId: 'product-1', status: 'RECRUITING' };
    occ.seed('orders/order-1', order);
    let raced = false;
    occ.setBeforeCommit(async ({ writes }) => {
      if (raced || !writes.some(({ path }) => path === 'orders/order-1')) return;
      raced = true;
      await occ.firestore
        .doc('orders/order-1')
        .set({ ...order, cancellation: { status: 'REFUNDING' } });
    });
    const service = server();
    const sendToUser = jest.spyOn(service, 'sendToUser').mockResolvedValue(undefined);

    await (service as any).cancelGroupBuyLack('product-1', { currentQuantity: 1, minQuantity: 2 });

    expect(raced).toBe(true);
    expect(occ.getData('orders/order-1')).toMatchObject({ status: 'RECRUITING' });
    expect(sendToUser).not.toHaveBeenCalled();
  });
});
