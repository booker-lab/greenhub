import type { Order } from '@greenhub/shared';

// 주문 한 줄에 쓰는 글자. 카드(좁은 화면)와 표(PC)가 같은 값을 쓴다.

export const orderHref = (order: Pick<Order, 'id'>) => `/orders/${order.id}`;

export function orderNumberText(order: Pick<Order, 'id' | 'orderNumber'>): string {
  return order.orderNumber ?? `#${order.id.slice(-8).toUpperCase()}`;
}

/** 주문 전체 수량. 상품이 여러 종이면 "총"을 붙인다. 숫자가 아니면 null. */
export function orderQuantityText(order: Pick<Order, 'quantity' | 'orderItems'>): string | null {
  if (typeof order.quantity !== 'number' || !Number.isFinite(order.quantity)) return null;
  const multiple = Array.isArray(order.orderItems) && order.orderItems.length > 1;
  return `${multiple ? '총 ' : ''}${order.quantity.toLocaleString()}개`;
}

/** 줄 끝에 보일 다음 행동. 모두 주문 상세로 가고, 실제 처리와 확인은 상세에서 한다. */
export function orderRowAction(order: Pick<Order, 'status'>): { label: string; problem: boolean } {
  if (order.status === 'DELIVERY_HELD') return { label: '해결하기', problem: true };
  if (order.status === 'ACCEPTED' || order.status === 'CONFIRMED') {
    return { label: '준비 시작', problem: false };
  }
  return { label: '보기', problem: false };
}
