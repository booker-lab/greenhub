import { toAdminOrderRow } from '../admin/admin-lists';
import { createMemoryFirestore } from '../common/testing/memory-firestore';
import { orderAlertItemLines } from '../ops-alerts/order-alert-items';
import { projectDriverCompletedOrder, projectDriverOrder } from './driver-order-read-model';
import { OrdersQueryService } from './orders-query.service';

// 택 문구에는 사람 이름이 들어갈 수 있다. 손님 본인, 판매자·관리자의 주문 상세, 포장 화면에만 싣는다.
const NAME = '엄마 딸 지은';
const TAG_TEXTS = [{ main: '축하합니다', sub: NAME }];
const ORDER = {
  id: 'order-1',
  storeId: 'store-1',
  roundId: 'round-1',
  schemaVersion: 2,
  orderNumber: '20270117-000001',
  userId: 'consumer-1',
  driverId: 'driver-1',
  status: 'DELIVERING',
  deliveryMethod: 'direct',
  productName: '빅립',
  quantity: 1,
  totalAmount: 35000,
  createdAt: '2027-01-17T01:00:00.000Z',
  deliveryAddress: { address: '경기도 이천시 중리천로 1', addressDetail: '101호' },
  orderItems: [
    { productId: 'product-1', productName: '빅립', quantity: 1, unitPrice: 35000, tagTexts: TAG_TEXTS },
  ],
};

describe('택 문구를 싣는 응답', () => {
  const service = () => {
    const { firestore } = createMemoryFirestore({
      'stores/store-1': { ownerId: 'seller-1' },
      'orders/order-1': ORDER,
    });
    return new OrdersQueryService(firestore as never);
  };
  const requester = (role: 'seller' | 'admin') => ({ sub: `${role}-1`, role });

  it.each(['seller', 'admin'] as const)('%s 주문 상세에는 싣고 매장 목록에는 싣지 않는다', async (role) => {
    const detail = await service().getOrder('store-1', 'order-1', requester(role));
    expect(detail['orderItems'][0]['tagTexts']).toEqual(TAG_TEXTS);

    const listed = await service().getOrders('store-1', requester(role), {});
    expect(listed).toHaveLength(1);
    expect(listed[0]['orderItems'][0]).toMatchObject({ productName: '빅립', quantity: 1 });
    expect(JSON.stringify(listed)).not.toContain(NAME);
    expect(JSON.stringify(listed)).not.toContain('tagTexts');
  });

  it.each([
    ['관리자 목록', () => toAdminOrderRow(ORDER, new Map())],
    ['기사 목록', () => projectDriverOrder(ORDER, 'driver-1', 'list')],
    ['기사 상세', () => projectDriverOrder(ORDER, 'driver-1', 'detail')],
    ['기사 완료 내역', () => projectDriverCompletedOrder(ORDER, '2027-01-26T01:00:00.000Z')],
    ['운영 텔레그램의 상품 줄', () => orderAlertItemLines(ORDER)],
  ])('%s에는 싣지 않는다', (_label, read) => {
    const shown = JSON.stringify(read());
    expect(shown).toContain('빅립');
    expect(shown).not.toContain(NAME);
    expect(shown).not.toContain('축하합니다');
  });
});
