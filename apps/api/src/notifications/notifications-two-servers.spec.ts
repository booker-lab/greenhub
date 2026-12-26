import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { NotificationsService } from './notifications.service';

// 트랜잭션 콜백은 두 까닭으로 다시 돈다. 충돌로 첫 쓰기가 버려졌으면 다른 쪽이 먼저 한 것이고, 첫 쓰기는
// 저장됐는데 답만 잃었으면 내가 한 것이다. 앞의 것은 알리지 않고 뒤의 것은 한 번 알린다.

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
  /** 이 문서를 쓰는 첫 트랜잭션이 저장된 뒤 답을 잃어, 콜백이 처음부터 다시 돈다. */
  const loseReplyAfterWriting = (prefix: string) => {
    const run = occ.firestore.runTransaction;
    const written = () => JSON.stringify(occ.listData(prefix));
    const lost = { count: 0 };
    jest.spyOn(occ.firestore, 'runTransaction').mockImplementation(async (callback: any) => {
      const before = written();
      const result = await run(callback);
      if (lost.count > 0 || written() === before) return result;
      lost.count += 1;
      return run(callback);
    });
    return lost;
  };
  return { occ, aligo, server, loseReplyAfterWriting };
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

  it('맡은 기록을 저장한 뒤 답을 잃고 다시 돌면 자기가 맡은 것으로 보고 한 번 보낸다', async () => {
    const { occ, aligo, server, loseReplyAfterWriting } = setup();
    const lost = loseReplyAfterWriting('notificationDeliveries/');
    const send = () =>
      server().sendToUser('user-1', 'ORDER_CANCELLED', { orderId: '1', reason: '-' }, 'order-1', KEY);

    await send();
    await send();

    expect(lost.count).toBe(1);
    expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    expect(occ.listData('notificationDeliveries/')).toMatchObject([{ status: 'SENT', attempt: 1 }]);
  });
});

describe('공동구매 미달 취소 안내', () => {
  const order = {
    id: 'order-1',
    userId: 'user-1',
    productId: 'product-1',
    status: 'RECRUITING',
    deliveryPhone: '01012345678',
  };
  function setupGroup() {
    const world = setup();
    world.occ.seed('products/product-1', { id: 'product-1', name: '공동구매' });
    world.occ.seed('orders/order-1', order);
    const cancelLack = () =>
      (world.server() as any).cancelGroupBuyLack('product-1', { currentQuantity: 1, minQuantity: 2 });
    return { ...world, cancelLack };
  }

  it.each([
    ['손님 취소가 시작됐으면', { cancellation: { status: 'REFUNDING' } }],
    ['다른 까닭으로 취소됐으면', { status: 'CANCELLED', cancelReason: '판매자 취소' }],
  ])('저장하기 전에 %s 미달 취소로 알리지 않는다', async (_label, change) => {
    const { occ, aligo, cancelLack } = setupGroup();
    let raced = false;
    occ.setBeforeCommit(async ({ writes }) => {
      expect(writes.map(({ path }) => path)).toEqual(['orders/order-1']);
      raced = true;
      await occ.firestore.doc('orders/order-1').set({ ...order, ...change });
    });

    await cancelLack();

    expect(raced).toBe(true);
    expect(occ.getData('orders/order-1')).toEqual({ ...order, ...change });
    expect(aligo.sendAlimtalk).not.toHaveBeenCalled();
  });

  it('취소를 저장한 뒤 답을 잃고 다시 돌아도 참여자에게 한 번 알린다', async () => {
    const { occ, aligo, cancelLack, loseReplyAfterWriting } = setupGroup();
    const lost = loseReplyAfterWriting('orders/');

    await cancelLack();

    expect(lost.count).toBe(1);
    expect(occ.getData('orders/order-1')).toMatchObject({ status: 'CANCELLED' });
    expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
  });

  it('서버 두 대가 함께 미달로 취소해도 같은 키라 한 번만 알린다', async () => {
    const { occ, aligo, cancelLack } = setupGroup();
    occ.setBeforeCommit(() => cancelLack());

    await cancelLack();

    expect(aligo.sendAlimtalk).toHaveBeenCalledTimes(1);
    expect(occ.listData('notificationDeliveries/')).toMatchObject([
      { status: 'SENT', idempotencyKey: 'group-buy:product-1:GROUP_CANCELLED_LACK:order-1' },
    ]);
  });
});
