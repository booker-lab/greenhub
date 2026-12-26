import {
  sanitizeNotificationVariable,
  toSingleLineText,
} from '../notifications/notification-templates';
import type { RefundNoticeKind } from '../notifications/refund-notice-reasons';

type OrderRecord = Record<string, any>;

/** 환불을 알리는 취소 안내의 종류. 손님·판매자의 취소는 각자의 사유로, 나머지는 고정 문구로 알린다. */
export type CancelRefundNoticeKind = RefundNoticeKind | 'CUSTOMER_CANCEL' | 'SELLER_CANCEL';

/** 이 주문의 취소·환불을 손님에게 알리기로 한 안내. 주문마다 하나다. */
export const REFUND_NOTICE_KIND_FIELD = 'refundNoticeKind';

/**
 * 환불된 취소를 이 종류로 알릴지 정한다. 취소를 끝내는 트랜잭션에서 읽은 주문으로 부르고 `patch`를 같은
 * 트랜잭션에서 쓴다. 취소 요청 여럿과 늦은 결제 환불이 겹쳐도 먼저 끝낸 쪽만 알린다. 같은 종류가 다시 끝내면
 * 맡기기 전에 멈췄을 수 있어 또 맡기고, 발송 기록이 있으면 보내지 않는다(`sendIfUnrecorded`).
 */
export function claimRefundNotice(
  order: OrderRecord,
  kind: CancelRefundNoticeKind,
): { send: boolean; patch: OrderRecord } {
  const claimed = order[REFUND_NOTICE_KIND_FIELD] as unknown;
  if (claimed) return { send: claimed === kind, patch: {} };
  // 결제 확정 경로가 주문을 살리지 않고 바로 돌려준 결제는 그 경로가 늦은 결제로 알린다.
  if (kind !== 'LATE_PAYMENT' && order['latePaymentRefundedAt']) return { send: false, patch: {} };
  return { send: true, patch: { [REFUND_NOTICE_KIND_FIELD]: kind } };
}

/**
 * 이미 이 종류로 알리기로 한 주문인지. 취소를 끝낸 뒤 같은 요청이 다시 오면 이 종류만 같은 멱등 키로 다시 맡긴다.
 * 앞 요청이 저장한 뒤 맡기기 전에 멈췄을 때만 실제로 가고, 그 키의 발송 기록이 있으면 가지 않는다(`sendIfUnrecorded`).
 */
export function isRefundNoticeClaimed(order: OrderRecord, kind: CancelRefundNoticeKind): boolean {
  return order[REFUND_NOTICE_KIND_FIELD] === kind;
}

export const REFUNDED_REASON_SUFFIX = ' (전액 환불했습니다)';
/** ORDER_CANCELLED 사유 칸의 최대 글자 수(notification-templates.ts의 reason). */
const REASON_MAX_LENGTH = 100;

/** 취소 사유 뒤에 환불했다고 붙인다. 사유가 길면 사유를 줄여 환불했다는 말이 잘리지 않게 한다. */
export function refundedCancelReason(reason: string): string {
  // 사유에 연락처나 링크가 있으면 사유만 고정 문구로 바뀌고 뒷말은 남게 먼저 정리한다.
  const cleaned = sanitizeNotificationVariable('reason', reason);
  return `${toSingleLineText(cleaned, REASON_MAX_LENGTH - REFUNDED_REASON_SUFFIX.length)}${REFUNDED_REASON_SUFFIX}`;
}
