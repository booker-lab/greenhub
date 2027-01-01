// 모자란 꽃 화면에서 주문 상세의 취소 창을 바로 여는 주소. 창만 열고, 취소는 지금처럼 사유를 적고 확정해야 한다.

export const buildOrderCancelHref = (orderId: string) =>
  `/orders/${encodeURIComponent(orderId)}?cancel=1`;

export const wantsCancel = (search: string) => new URLSearchParams(search).get('cancel') === '1';
