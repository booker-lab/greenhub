import type { Order } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OrderDeliveryCard, OrderSummaryCard } from './OrderInfoSection';

const ORDER = {
  id: 'order-1',
  orderNumber: '20270126-000001',
  roundId: 'round-1',
  saleType: 'normal',
  status: 'ACCEPTED',
  deliveryMethod: 'direct',
  deliveryAddress: { address: '경기도 이천시 증신로 20', addressDetail: '302호', zipCode: '17379' },
  requestedDeliveryDate: '2027-01-26',
  totalAmount: 80000,
  createdAt: '2027-01-17T01:00:00.000Z',
} as Order;
const summary = (order: Partial<Order> = {}) =>
  renderToStaticMarkup(<OrderSummaryCard order={{ ...ORDER, ...order }} groupConfig={null} />);

describe('주문 상세에서 뺀 줄', () => {
  it('회차 주문에는 판매 방식을 적지 않고, 회차가 아닌 주문에는 적는다', () => {
    expect(summary()).not.toContain('일반 판매');
    expect(summary({ roundId: null })).toContain('일반 판매');
    expect(summary({ roundId: null, saleType: 'group' })).toContain('공동구매');
  });

  it('금액은 맨 위 카드에 두지 않는다', () => {
    expect(summary()).toContain('20270126-000001');
    expect(summary()).not.toContain('80,000원');
  });

  it('배송 정보에는 서울·경기 줄이 없다', () => {
    const html = renderToStaticMarkup(<OrderDeliveryCard order={ORDER} />);
    expect(html).toContain('희망 배송일');
    expect(html).not.toContain('서울·경기');
  });
});
