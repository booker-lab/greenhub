export type BoardTab = 'preparing' | 'delivering';

/** 주소에 탭이 없을 때 배송 목록이 먼저 여는 탭. 배송 중인 주문이 있으면 "배송 중"이다. */
export function landingBoardTab(orders: readonly { status?: string }[]): BoardTab {
  return orders.some((order) => order.status === 'DELIVERING') ? 'delivering' : 'preparing';
}
