import { customerOrderLabel } from './customer-order-label';

/** 결제 확정(접수) 안내의 멱등 키. 확정 직후 발송과 빠진 안내를 찾는 감시 작업이 같은 키를 쓴다. */
export function paymentConfirmedNoticeKey(orderId: string): string {
  return `payment-confirmed:${orderId}`;
}

/** 접수 안내(`ORDER_ACCEPTED`) 본문 변수. 이름이 없거나 사용자 식별자면 "고객"으로 쓴다. */
export function orderAcceptedVariables(
  order: Record<string, unknown>,
  orderId: string,
): { orderId: string; name: string } {
  const buyerName = typeof order['buyerName'] === 'string' ? order['buyerName'].trim() : '';
  return {
    orderId: customerOrderLabel(order, orderId),
    name: buyerName && buyerName !== order['userId'] ? buyerName : '고객',
  };
}
