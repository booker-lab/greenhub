import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ShortageOrder } from '../../../../lib/round-packing';
import { ShortageOrderCard } from './ShortageOrderCard';

const item = (productName: string, quantity: number) => ({
  roundItemId: null,
  productId: productName,
  productName,
  quantity,
  options: [],
});
const order = (others: ShortageOrder['others']): ShortageOrder => ({
  row: {
    orderId: 'order-1',
    orderNumber: '20261001-000001',
    status: 'ACCEPTED',
    cancelling: false,
    createdAt: '2026-10-01T03:00:00.000Z',
    buyerName: '김그린',
    recipientName: '박엄마',
    addressLabel: '101동 1203호',
    packageLabel: null,
    requestNote: null,
    items: [item('빅립', 2), ...others],
  },
  quantity: 2,
  others,
  needed: true,
});
const render = (others: ShortageOrder['others']) =>
  renderToStaticMarkup(
    <ShortageOrderCard
      order={order(others)}
      callButton={<button type="button">전화 걸기</button>}
    />,
  );

describe('모자란 꽃이 든 주문', () => {
  it('취소하면 함께 취소되는 다른 상품을 밝힌다', () => {
    expect(render([item('만천홍', 3)])).toContain('함께 취소되는 상품: 만천홍 3개');
    expect(render([])).not.toContain('함께 취소되는 상품');
  });

  it('전화 걸기와 지금 있는 주문 취소 화면으로 잇는다', () => {
    const html = render([]);
    expect(html).toContain('전화 걸기');
    expect(html).toContain('href="/orders/order-1?cancel=1"');
    expect(html).toContain('박엄마');
    expect(html).toContain('주문한 분 김그린');
  });
});
