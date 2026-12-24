import type { RoundCartItem } from '@/hooks/useCart';
import { isCancellingBeforeArrival } from '@/lib/order-delivery-date';

/**
 * 결제 하나가 무엇을 샀는지 나타내는 값. 결제를 시작할 때 만들고, 성공·거절·모바일 복귀·결과 화면이 모두 이 값으로
 * 무엇을 정리할지 가린다.
 */

export interface PurchaseLine {
  roundItemId: string;
  /** 고른 옵션. 순서와 상관없이 비교하도록 정렬해 둔다. */
  optionChoiceIds: string[];
  quantity: number;
}

export interface CheckoutPurchase {
  orderId: string;
  /** 주문을 만든 결제 시도 ID. 주문 상세에서 이어서 결제하면 모르므로 null이다. */
  attemptId: string | null;
  lines: PurchaseLine[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readLine(value: unknown): PurchaseLine | null {
  if (
    !isRecord(value) ||
    typeof value.roundItemId !== 'string' ||
    value.roundItemId.length === 0 ||
    !Array.isArray(value.optionChoiceIds) ||
    !value.optionChoiceIds.every((id): id is string => typeof id === 'string') ||
    typeof value.quantity !== 'number' ||
    !Number.isSafeInteger(value.quantity) ||
    value.quantity <= 0
  ) {
    return null;
  }
  return {
    roundItemId: value.roundItemId,
    optionChoiceIds: [...value.optionChoiceIds].sort(),
    quantity: value.quantity,
  };
}

/** 저장된 상품 줄을 읽는다. 하나라도 모양이 다르면 null. */
export function readPurchaseLines(value: unknown): PurchaseLine[] | null {
  if (!Array.isArray(value)) return null;
  const lines = value.map(readLine);
  return lines.every((line): line is PurchaseLine => line !== null) ? lines : null;
}

export function purchaseLines(items: readonly RoundCartItem[]): PurchaseLine[] {
  return items.map((item) => ({
    roundItemId: item.roundItemId,
    optionChoiceIds: [...(item.optionChoiceIds ?? [])].sort(),
    quantity: item.quantity,
  }));
}

/** 서버 주문의 회차 상품 줄. 읽을 수 없는 줄은 뺀다. */
export function purchaseLinesOfOrder(order: unknown): PurchaseLine[] {
  const items = isRecord(order) && Array.isArray(order.orderItems) ? order.orderItems : [];
  return items.flatMap((item) => {
    if (!isRecord(item)) return [];
    const options = Array.isArray(item.selectedOptions) ? item.selectedOptions : [];
    const line = readLine({
      roundItemId: item.roundItemId,
      optionChoiceIds: options.map((option) => (isRecord(option) ? option.choiceId : null)),
      quantity: item.quantity,
    });
    return line ? [line] : [];
  });
}

/** 같은 회차 상품을 같은 옵션으로 산 줄인지. 수량은 보지 않는다. */
export function isSameProductLine(
  left: Pick<PurchaseLine, 'roundItemId' | 'optionChoiceIds'>,
  right: Pick<PurchaseLine, 'roundItemId' | 'optionChoiceIds'>,
): boolean {
  return (
    left.roundItemId === right.roundItemId &&
    left.optionChoiceIds.length === right.optionChoiceIds.length &&
    left.optionChoiceIds.every((id, index) => id === right.optionChoiceIds[index])
  );
}

const PAID_ORDER_STATUSES = new Set([
  'RECRUITING',
  'CONFIRMED',
  'ACCEPTED',
  'PREPARING',
  'DELIVERING',
  'DELIVERY_HELD',
  'HUB_ARRIVED',
  'PICKED_UP',
  'DELIVERED',
  'REVIEWED',
]);

/**
 * 서버가 결제를 확인했고 아직 살아 있는 주문인지. 결제 대기·취소·종결 주문, 취소·환불이 진행 중인 주문(오지 않는다)과
 * 결제 확인이 멈춘 주문은 아니다.
 */
export function isPaidOrder(order: unknown): boolean {
  return (
    isRecord(order) &&
    typeof order.status === 'string' &&
    PAID_ORDER_STATUSES.has(order.status) &&
    !isCancellingBeforeArrival({ status: order.status, cancellation: order.cancellation }) &&
    order.paymentOnHold !== true
  );
}

/** 취소·종결됐거나 취소가 진행 중인 주문인지. 손님이 다시 사도 되는 주문이다. 결제 확인이 멈춘 주문은 아니다. */
export function isClosedOrder(order: unknown): boolean {
  return (
    isRecord(order) &&
    typeof order.status === 'string' &&
    order.paymentOnHold !== true &&
    (order.status === 'CANCELLED' ||
      order.status === 'CLOSED_UNDELIVERED' ||
      isCancellingBeforeArrival({ status: order.status, cancellation: order.cancellation }))
  );
}
