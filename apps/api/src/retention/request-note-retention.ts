import { isFinalizationRefundUnfinished } from '../payments/_lib/refund-ownership';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';

type DocRecord = Record<string, unknown>;

/** 배송 요청사항(`orders.requestNote`) 보관 기간. 배송 완료·주문 취소·미배송 종결 시각 기준. */
export const REQUEST_NOTE_RETENTION_DAYS = 90;

/**
 * 끝난 주문 상태마다 끝난 시각을 적는 칸. 여기에 없는 상태는 끝나지 않은 주문이라 지우지 않는다.
 * 그 칸이 없는 주문(칸이 생기기 전 배송 완료, 픽업 완료, 취소 기록 없이 닫힌 결제 대기 주문)은
 * `updatedAt`을 쓴다. 끝난 상태로 바꾸는 쓰기는 모두 `updatedAt`을 함께 바꾸므로 끝난 시각보다 이르지 않다.
 */
const ENDED_AT_READERS: Readonly<Record<string, (order: DocRecord) => unknown>> = {
  DELIVERED: (order) => order['deliveredAt'],
  REVIEWED: (order) => order['deliveredAt'],
  PICKED_UP: () => null,
  CANCELLED: (order) => record(order['cancellation'])?.['completedAt'],
  CLOSED_UNDELIVERED: (order) => record(order['customerFaultClosure'])?.['closedAt'],
};

/**
 * - DUE: 끝난 지 90일이 지났고 주문 문서에 진행 중인 취소·환불이 없다.
 * - NOT_DUE: 아직 끝나지 않았거나 90일이 지나지 않았다.
 * - BLOCKED: 90일이 지났지만 취소·환불이 끝나지 않았다.
 * - UNREADABLE: 끝난 주문인데 끝난 시각을 읽을 수 없다(지우지 않는다).
 */
export type RequestNoteDecision = 'DUE' | 'NOT_DUE' | 'BLOCKED' | 'UNREADABLE';

function record(value: unknown): DocRecord | null {
  return value && typeof value === 'object' ? (value as DocRecord) : null;
}

/** 주문에 취소·배송 후 환불·확정 환불이 시작됐고 끝났다고 확인되지 않는지. 모르는 취소 상태도 진행 중으로 본다. */
function hasUnfinishedRefund(order: DocRecord): boolean {
  const cancellation = record(order['cancellation']);
  if (cancellation && cancellation['status'] !== 'COMPLETED') return true;
  const postDeliveryRefund = record(order['postDeliveryRefund']);
  if (postDeliveryRefund && !postDeliveryRefund['completedAt']) return true;
  return isFinalizationRefundUnfinished(order);
}

/** 주문 문서만으로 요청사항을 지울 때가 됐는지 본다. 결제·재배송비·보존 보류는 호출자가 따로 확인한다. */
export function decideRequestNoteRetention(
  order: DocRecord,
  cutoffMillis: number,
): RequestNoteDecision {
  const status = order['status'];
  if (typeof status !== 'string' || !Object.hasOwn(ENDED_AT_READERS, status)) return 'NOT_DUE';
  const endedAtMillis = timestampMillis(ENDED_AT_READERS[status](order) ?? order['updatedAt']);
  if (!Number.isFinite(endedAtMillis)) return 'UNREADABLE';
  if (endedAtMillis > cutoffMillis) return 'NOT_DUE';
  return hasUnfinishedRefund(order) ? 'BLOCKED' : 'DUE';
}

/** 결제나 재배송비 문서에 끝나지 않은 환불 표시가 남아 있는지. 환불이 끝나면 `refundClaim`은 null이 된다. */
export function hasOpenRefundClaim(document: DocRecord | null | undefined): boolean {
  return document?.['refundClaim'] != null;
}
