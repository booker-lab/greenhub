import {
  REDELIVERY_FEE_REQUEST_DAILY_LIMIT,
  type RedeliveryFeeActions,
  type RedeliveryPaymentActionability,
  toDateStrKST,
} from '@greenhub/shared';
import { isOrderCancellationInProgress } from '../order-cancellation-state';
import { isPaidRedeliveryFailed } from './redelivery-failure';

type OrderRecord = Record<string, any>;

const ADJUSTABLE_STATUSES: readonly unknown[] = ['DELIVERY_HELD', 'PREPARING'];

/** 판매자가 결제 요청을 다시 보낸 기록. 같은 보류의 같은 서울 날짜 안에서만 센다. */
export const REDELIVERY_FEE_REQUEST_FIELD = 'redeliveryFeeRequest';

export interface RedeliveryFeeRequestRecord {
  holdAt: string;
  date: string;
  count: number;
}

/** 판매자가 지금 보류에서 결제를 다시 요청한 적이 있는지. */
export function isPaymentRequestedForCurrentHold(order: Record<string, any>): boolean {
  const record = order[REDELIVERY_FEE_REQUEST_FIELD] as RedeliveryFeeRequestRecord | undefined;
  return Boolean(record?.holdAt) && record?.holdAt === order['deliveryHold']?.['heldAt'];
}

/** 이 보류에서 오늘 이미 다시 보낸 횟수. */
export function redeliveryFeeRequestsToday(order: OrderRecord, nowMs: number): number {
  const record = order[REDELIVERY_FEE_REQUEST_FIELD] as RedeliveryFeeRequestRecord | undefined;
  if (
    !record ||
    record.holdAt !== order['deliveryHold']?.['heldAt'] ||
    record.date !== toDateStrKST(new Date(nowMs)) ||
    !Number.isSafeInteger(record.count)
  ) {
    return 0;
  }
  return Math.max(0, record.count);
}

/**
 * 판매자가 지금 이 재배송비로 할 수 있는 일. 결제가 필요한 보류가 없으면 null이다.
 * - 손님이 지금 결제할 수 있으면 금액 고치기·받지 않기·다시 요청을 모두 할 수 있다.
 * - 결제사에서 결제가 취소돼 손님이 같은 청구로 결제할 수 없으면(`FAILED`) 금액을 다시 정하거나 받지 않을 수 있다.
 * - 재배송비를 낸 재배송이 다시 보류되면 손님은 또 결제할 수 없으므로 받지 않기만 할 수 있다.
 * - 이미 결제했거나 취소가 진행 중이거나 결제 연결을 확인할 수 없으면 아무것도 할 수 없다.
 */
export function resolveRedeliveryFeeActions(
  order: OrderRecord,
  payment: RedeliveryPaymentActionability,
  nowMs: number,
): RedeliveryFeeActions | null {
  if (!payment.required) return null;
  const adjustable =
    order['schemaVersion'] === 2 &&
    typeof order['roundId'] === 'string' &&
    ADJUSTABLE_STATUSES.includes(order['status']) &&
    !isOrderCancellationInProgress(order);
  const payable = adjustable && payment.canPay;
  const replaceable = payable || (adjustable && payment.status === 'FAILED' && !payment.onHold);
  const failedAgain =
    adjustable &&
    typeof order['redeliveryChargeHoldAt'] === 'string' &&
    isPaidRedeliveryFailed(order);
  const requestsLeftToday = Math.max(
    0,
    REDELIVERY_FEE_REQUEST_DAILY_LIMIT - redeliveryFeeRequestsToday(order, nowMs),
  );
  return {
    canChangeAmount: replaceable,
    canWaive: replaceable || failedAgain,
    canRequestPayment: payable && requestsLeftToday > 0,
    requestsLeftToday,
  };
}
