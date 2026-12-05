/**
 * 주문 상세 "영수증 보기"(소비자 감사 빠진 기능 7순위, 2026-12-05).
 *
 * 결제 영수증·증빙을 볼 곳이 없었다. API(`GET /payments/orders/:orderId/receipt`)가 주문자에게만 PG사
 * 영수증 주소를 주고, 앱은 그 주소를 새 창으로 연다. 결제 대기·취소 주문에는 버튼을 두지 않는다
 * (취소 주문은 결제 전 취소와 결제 뒤 환불을 화면에서 구분하지 못한다).
 */

import type { OrderStatus } from '@greenhub/shared';

export const ORDER_RECEIPT_LABEL = '영수증 보기';
// API `RECEIPT_NOT_AVAILABLE_CODE`와 같은 문자열이다.
export const RECEIPT_NOT_AVAILABLE_CODE = 'RECEIPT_NOT_AVAILABLE';
export const ORDER_RECEIPT_NOT_AVAILABLE_MESSAGE =
  '이 결제는 영수증을 바로 볼 수 없어요. 아래 고객센터로 문의해 주세요.';
export const ORDER_RECEIPT_FAILED_MESSAGE =
  '영수증을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';

const RECEIPT_HIDDEN_STATUSES: ReadonlySet<OrderStatus> = new Set(['PENDING', 'CANCELLED']);

/** 결제가 끝나 영수증을 볼 수 있는 주문 상태인지. */
export function canViewOrderReceipt(status: OrderStatus): boolean {
  return !RECEIPT_HIDDEN_STATUSES.has(status);
}

/** API 응답에서 https 영수증 주소만 꺼낸다. 아니면 null이다. */
export function readOrderReceiptUrl(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const url = (value as { receiptUrl?: unknown }).receiptUrl;
  if (typeof url !== 'string') return null;
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** 영수증 조회 실패 문구. PG사가 영수증을 주지 않는 결제(404 + 코드)만 문의 안내로 바꾼다. */
export function orderReceiptFailureMessage(status: number, body: unknown): string {
  const code =
    typeof body === 'object' && body !== null ? (body as { code?: unknown }).code : undefined;
  return status === 404 && code === RECEIPT_NOT_AVAILABLE_CODE
    ? ORDER_RECEIPT_NOT_AVAILABLE_MESSAGE
    : ORDER_RECEIPT_FAILED_MESSAGE;
}
