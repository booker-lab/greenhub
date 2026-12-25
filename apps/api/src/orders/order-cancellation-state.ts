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

/** 결제 전에 취소를 끝낸 시각. 결제한 주문의 취소에는 없다. */
export const CANCELLED_BEFORE_PAYMENT_FIELD = 'cancelledBeforePaymentAt';

/**
 * 결제가 확정되기 전에 취소된(취소 중인) 주문인지. 이런 주문에 확인된 결제는 손님에게 따로 알려야 한다.
 * 결제 시간 초과(timeout)는 확정하거나 확정 환불로 가므로 여기 들지 않는다.
 */
export function isCancelledBeforePayment(order: OrderRecord): boolean {
  if (order['status'] === 'PENDING') return true;
  return (
    order['status'] === 'CANCELLED' &&
    (order['cancelReason'] === 'payment_failed' || Boolean(order[CANCELLED_BEFORE_PAYMENT_FIELD]))
  );
}
