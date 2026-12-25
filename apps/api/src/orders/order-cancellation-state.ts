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
