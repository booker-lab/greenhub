/**
 * 취소한 주문의 환불 안내.
 *
 * 손님 주문 상세 응답의 `refundedAmount`(본 결제 가운데 환불이 끝난 금액, 원)가 있으면 그 금액으로 "환불했어요"라고 한다.
 * 결제 전에 취소했거나 환불이 진행 중이거나 이 칸을 모르는 예전 서버면 칸이 없다. 그때는 취소 진행 상태(`cancellation.status`)로
 * 가른다. 진행 중이면 결제한 주문인지 알 수 있지만, 끝나면(`COMPLETED`) 결제 전에 취소한 주문과 구별되지 않아 결제하지 않은
 * 손님에게도 맞는 말로 알린다.
 */
import { formatCancelReason } from '@/lib/order-cancel-reason';

const CARD_DELAY = '카드사에 따라 며칠 걸릴 수 있어요.';
// 서버는 결제를 확인한 주문만 이 단계로 보낸다. 나머지 진행 단계는 결제하지 않은 주문도 지난다.
const REFUND_STEPS: readonly unknown[] = ['REFUNDING', 'REFUND_FAILED'];
const LOCAL_STEPS: readonly unknown[] = ['LOCAL_PENDING', 'LOCAL_FAILED'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function won(amount: unknown): string {
  return typeof amount === 'number' && amount > 0
    ? `${amount.toLocaleString('ko-KR')}원을`
    : '결제한 금액을';
}

function refunded(amount: unknown): string {
  return `${won(amount)} 결제한 수단으로 환불했어요. ${CARD_DELAY}`;
}

/** 취소됐거나 취소 중인 주문에 보일 환불 안내. 결제하지 않은 주문이거나 이미 사유가 환불을 말하면 null. */
export function orderRefundNotice(order: unknown): string | null {
  if (!isRecord(order)) return null;
  const cancelled = order.status === 'CANCELLED';
  const reason = cancelled ? formatCancelReason(order.cancelReason) : null;
  if (reason?.includes('환불했')) return null;
  // 사유가 "환불돼요"까지만 말하면, 환불이 끝났고 얼마인지는 새 소식이라 함께 보인다.
  const { refundedAmount } = order;
  if (Number.isSafeInteger(refundedAmount) && (refundedAmount as number) > 0) {
    return refunded(refundedAmount);
  }
  const step = isRecord(order.cancellation) ? order.cancellation.status : null;
  // 결제하지 않은 주문을 서버가 닫으면 취소 기록이 없다.
  if (!step) return null;
  if (reason?.includes('환불')) return null;
  const paidUntilNow = !cancelled && order.status !== 'PENDING';
  if (REFUND_STEPS.includes(step) || (paidUntilNow && LOCAL_STEPS.includes(step))) {
    return `${won(order.totalAmount)} 결제한 수단으로 환불하고 있어요. ${CARD_DELAY}`;
  }
  if (!cancelled) return null;
  // 배송을 시도했거나 배송 뒤 환불한 주문은 결제한 주문이다.
  const postDelivery = isRecord(order.postDeliveryRefund) ? order.postDeliveryRefund : null;
  if (postDelivery || isRecord(order.deliveryHold)) {
    return refunded(postDelivery?.amount ?? order.totalAmount);
  }
  return `결제하셨다면 결제한 수단으로 환불돼요. ${CARD_DELAY}`;
}
