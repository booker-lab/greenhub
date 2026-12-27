type OrderRecord = Record<string, unknown>;

// 판매자·소비자·회차 취소가 시작될 수 있는 주문 상태. 로컬 취소 확정도 같은 상태에서만 한다.
export const CANCELLABLE_ORDER_STATUSES: readonly string[] = [
  'PENDING',
  'ACCEPTED',
  'RECRUITING',
  'CONFIRMED',
  'PREPARING',
  'DELIVERY_HELD',
];

/**
 * 주문 취소가 시작됐지만 아직 COMPLETED로 끝나지 않은 `cancellation.status` 값.
 * 이 상태의 주문은 취소 orchestration이 상태·환불·재고를 소유하므로 배송 전이나
 * 재배송비 결제 확정 같은 다른 write가 끼어들면 안 된다.
 * 취소를 되돌리는 경로는 없으므로 REFUND_FAILED도 재시도 대기 중인 취소로 본다.
 */
export const CANCELLATION_IN_PROGRESS_STATUSES = [
  'REFUNDING',
  'LOCAL_PENDING',
  'LOCAL_FAILED',
  'REFUND_FAILED',
] as const;

export function isOrderCancellationInProgress(order: OrderRecord | null | undefined): boolean {
  const cancellation = order?.['cancellation'] as OrderRecord | null | undefined;
  const status = cancellation?.['status'];
  return (
    typeof status === 'string' &&
    (CANCELLATION_IN_PROGRESS_STATUSES as readonly string[]).includes(status)
  );
}

/** 이미 취소됐거나 취소가 진행 중인 주문인지 확인한다. */
export function isOrderCancelledOrCancelling(order: OrderRecord | null | undefined): boolean {
  return order?.['status'] === 'CANCELLED' || isOrderCancellationInProgress(order);
}

/** 결제 전에 취소를 끝낸 시각. 결제한 주문의 취소와 시스템이 닫은 주문에는 없다. */
export const CANCELLED_BEFORE_PAYMENT_FIELD = 'cancelledBeforePaymentAt';

/** 결제 확정 경로가 직접 만든 환불·취소 기록의 소유자. */
export const FINALIZATION_REFUND_OWNER = 'payment-finalization';

/** 결제를 기다리던 주문을 시스템이 닫을 때 남기는 사유: 15분 시간 초과, 결제 실패. */
export const SYSTEM_CLOSE_REASONS = ['timeout', 'payment_failed'] as const;
export type SystemCloseReason = (typeof SYSTEM_CLOSE_REASONS)[number];

/**
 * 시스템이 결제 전에 닫은 주문이면 그 사유, 아니면 null. 사람이 취소할 때 적은 사유도 같은 `cancelReason` 칸에
 * 들어가므로 값만 보지 않는다. 사람의 취소에는 취소 기록(`cancellation`)이나 결제 전 취소 표시가 남고, 시스템이
 * 닫은 주문에는 둘 다 없다. 닫은 뒤 확인된 결제의 환불이 실패해 결제 확정 경로가 새로 만든 기록은 사람의
 * 취소가 아니다(끝난 취소에 덧붙인 기록에는 `completedAt`이 남아 있다).
 */
export function systemCloseReason(
  order: OrderRecord | null | undefined,
): SystemCloseReason | null {
  if (order?.['status'] !== 'CANCELLED' || order[CANCELLED_BEFORE_PAYMENT_FIELD]) return null;
  const cancellation = order['cancellation'] as OrderRecord | null | undefined;
  if (
    cancellation &&
    (cancellation['owner'] !== FINALIZATION_REFUND_OWNER || cancellation['completedAt'])
  ) {
    return null;
  }
  return SYSTEM_CLOSE_REASONS.find((reason) => reason === order['cancelReason']) ?? null;
}

/**
 * 결제가 확정되기 전에 취소된(취소 중인) 주문인지. 이런 주문에 확인된 결제는 손님에게 따로 알려야 한다.
 * 결제 시간 초과(timeout)는 확정하거나 확정 환불로 가므로 여기 들지 않는다.
 */
export function isCancelledBeforePayment(order: OrderRecord): boolean {
  if (order['status'] === 'PENDING') return true;
  return (
    order['status'] === 'CANCELLED' &&
    (Boolean(order[CANCELLED_BEFORE_PAYMENT_FIELD]) ||
      systemCloseReason(order) === 'payment_failed')
  );
}

/**
 * 회차 주문에서 환불·마무리 단계까지 간 취소. 같은 취소를 다시 요청하면 주문 상태와 주문 마감을 다시 묻지 않고
 * 이어서 끝낸다. 환불에 실패한 취소(REFUND_FAILED)는 처음 취소할 때처럼 다시 묻는다.
 */
const RESUMABLE_ROUND_CANCELLATION_STATUSES: readonly unknown[] = [
  'REFUNDING',
  'LOCAL_PENDING',
  'LOCAL_FAILED',
];

/** 회차 주문의 취소를 새로 시작할 수 있는 상태인지. 상태가 문자열이 아니면 false다. */
export function isCancellableOrderStatus(order: OrderRecord): boolean {
  const status = order['status'];
  return typeof status === 'string' && CANCELLABLE_ORDER_STATUSES.includes(status);
}

/** 손님이 직접 취소할 수 있는 때(회차 주문 마감 시각 전)인지. 마감 시각을 읽을 수 없으면 마감으로 본다. */
export function isBeforeRoundOrderClose(
  round: OrderRecord | null | undefined,
  nowMillis: number,
): boolean {
  const schedule = round?.['schedule'] as { orderCloseAt?: string | number | Date } | undefined;
  const closeAt = new Date(schedule?.orderCloseAt ?? 0).getTime();
  return Number.isFinite(closeAt) && closeAt > nowMillis;
}

/** 옛 일반 주문은 공동구매 모집 중에만 손님이 직접 취소한다. */
export function isLegacyCustomerCancellableStatus(order: OrderRecord): boolean {
  return order['status'] === 'RECRUITING';
}

/** 옛 일반 주문의 취소를 다른 요청이 처리하는 중인지. 처리 표시가 만료됐으면 다시 잡을 수 있다. */
export function isLegacyCancellationClaimed(order: OrderRecord, nowMillis: number): boolean {
  const cancellation = order['cancellation'] as OrderRecord | null | undefined;
  if (cancellation?.['status'] !== 'REFUNDING') return false;
  const claim = cancellation['refundClaim'] as { token?: unknown; expiresAt?: unknown } | undefined;
  if (typeof claim?.token !== 'string' || claim.token.length === 0) return true;
  return typeof claim.expiresAt !== 'number' || claim.expiresAt > nowMillis;
}

function isRoundOrder(order: OrderRecord): boolean {
  return order['schemaVersion'] === 2 && Boolean(order['roundId']);
}

/** 손님이 직접 취소할 수 있는지 정하려면 회차를 읽어야 하는 주문인지. */
export function needsRoundForCustomerCancel(order: OrderRecord): boolean {
  return isRoundOrder(order) && isCancellableOrderStatus(order);
}

/**
 * 손님이 지금 이 주문을 직접 취소할 수 있는지(표시용). 취소 요청(`PATCH .../cancel`)이 트랜잭션에서 쓰는 것과 같은
 * 조건으로 정한다. 이미 시작한 취소를 다시 눌러 이어서 끝낼 수 있는 주문도 true다. 회차 주문이면 회차를 함께 넘긴다.
 * 이미 `CANCELLED`인 주문은 남은 마무리가 있어도 false다. 취소 요청은 받아 주지만 손님에게는 끝난 주문이고, 남은
 * 마무리는 매장·관리자 쪽(멈춘 취소 알림, 환불 재시도)이 맡는다.
 */
export function canCustomerCancelOrder(
  order: OrderRecord,
  round: OrderRecord | null | undefined,
  nowMillis: number,
): boolean {
  if (!isRoundOrder(order)) {
    return (
      order['schemaVersion'] !== 2 &&
      isLegacyCustomerCancellableStatus(order) &&
      !isLegacyCancellationClaimed(order, nowMillis)
    );
  }
  if (!isCancellableOrderStatus(order)) return false;
  const cancellation = order['cancellation'] as OrderRecord | null | undefined;
  if (RESUMABLE_ROUND_CANCELLATION_STATUSES.includes(cancellation?.['status'])) return true;
  return round?.['storeId'] === order['storeId'] && isBeforeRoundOrderClose(round, nowMillis);
}
