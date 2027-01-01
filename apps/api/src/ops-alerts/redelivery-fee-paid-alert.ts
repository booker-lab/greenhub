import { customerOrderLabel } from '../notifications/customer-order-label';
import { orderAlertLink } from './ops-alert-links';
import type { OpsAlertService } from './ops-alert.service';

/** 재배송비가 결제돼 판매자가 재배송을 시작할 차례임을 알리는 운영 알림. 같은 청구는 한 번만 보낸다. */
export function redeliveryFeePaidAlert(
  order: Record<string, unknown> | undefined,
  charge: Record<string, any>,
): Parameters<OpsAlertService['send']>[0] {
  const orderId = String(charge['orderId']);
  return {
    level: 'warning',
    title: '재배송비 결제',
    lines: [
      `주문번호: ${customerOrderLabel(order, orderId)}`,
      `재배송비 ${Number(charge['amount']).toLocaleString('ko-KR')}원이 결제됐어요. 재배송을 시작해 주세요.`,
    ],
    links: [orderAlertLink(orderId)],
    dedupeKey: `redelivery-fee-paid:${charge['id']}`,
  };
}
