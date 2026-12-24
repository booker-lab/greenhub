import type { RoundCartItem } from '@/hooks/useCart';

/**
 * 결제 하나가 무엇을 샀는지 나타내는 값. 결제를 시작할 때 만들고, 성공·거절·모바일 복귀·결과 화면이 모두 이 값으로
 * 무엇을 정리할지 가린다.
 *
 * 결제한 기록(`greenhub_paid_purchases`)은 이 브라우저의 모든 탭이 보게 localStorage에 둔다. 이미 결제한 줄 모르고
 * 다른 탭이나 먼저 열어 둔 결제 화면에서 같은 상품을 다시 결제하는 일을 막고, 같은 주문을 두 번 정리하지 않게 한다.
 * 회차 상품 줄·주문 ID·시각만 넣고 이름·주소·요청사항은 넣지 않는다.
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

interface PaidPurchase {
  orderId: string;
  lines: PurchaseLine[];
  paidAt: number;
}

export const PAID_PURCHASES_STORAGE_KEY = 'greenhub_paid_purchases';
// 모바일 복귀 기록·결제 입력값과 같은 2시간이다. 결제 시도 ID(30분)보다 길어 늦게 온 결과도 같은 주문으로 알아보고,
// 그보다 오래 열어 둔 결제 화면은 회차 정보부터 새로 읽어야 하므로 더 남기지 않는다.
export const PAID_PURCHASES_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_PAID_PURCHASES = 20;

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
 * 서버가 결제를 확인했고 아직 살아 있는 주문인지. 결제 대기·취소·종결 주문과 결제 확인이 멈춘 주문은 아니다.
 * 취소가 진행 중이어도 상태가 살아 있으면 결제한 주문이다. API `CHECKOUT_ATTEMPT_PAID`는 이미 취소됐지만 환불이 끝나지
 * 않은 주문도 포함하는데, 그런 주문은 산 것이 아니므로 여기서는 빼 장바구니를 정리하지 않는다.
 */
export function isPaidOrder(order: unknown): boolean {
  return (
    isRecord(order) &&
    typeof order.status === 'string' &&
    PAID_ORDER_STATUSES.has(order.status) &&
    order.paymentOnHold !== true
  );
}

function localStore(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readPaidPurchases(now = Date.now()): PaidPurchase[] {
  try {
    const value: unknown = JSON.parse(localStore()?.getItem(PAID_PURCHASES_STORAGE_KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.orderId !== 'string') return [];
      const lines = readPurchaseLines(entry.lines);
      const { paidAt } = entry;
      if (!lines || typeof paidAt !== 'number' || paidAt > now) return [];
      return now - paidAt > PAID_PURCHASES_TTL_MS
        ? []
        : [{ orderId: entry.orderId, lines, paidAt }];
    });
  } catch {
    return [];
  }
}

/** 결제한 기록을 남긴다. 이미 남긴 주문이면 false다. 저장소가 막히면 남기지 못해도 true로 정리를 이어 가게 한다. */
export function recordPaidPurchase(
  purchase: Pick<CheckoutPurchase, 'orderId' | 'lines'>,
  now = Date.now(),
): boolean {
  const recorded = readPaidPurchases(now);
  if (recorded.some((entry) => entry.orderId === purchase.orderId)) return false;
  try {
    localStore()?.setItem(
      PAID_PURCHASES_STORAGE_KEY,
      JSON.stringify(
        [...recorded, { orderId: purchase.orderId, lines: purchase.lines, paidAt: now }].slice(
          -MAX_PAID_PURCHASES,
        ),
      ),
    );
  } catch {
    // 결제는 이미 끝났다. 기록이 없으면 다른 탭에서 알리지 못할 뿐이다.
  }
  return true;
}

/** 로그아웃하면 다음 사람에게 앞사람의 결제가 보이지 않게 지운다. */
export function clearPaidPurchases(): void {
  try {
    localStore()?.removeItem(PAID_PURCHASES_STORAGE_KEY);
  } catch {
    // 저장소가 막혀도 로그아웃은 막지 않는다. 기록은 두 시간 뒤 쓰이지 않는다.
  }
}
