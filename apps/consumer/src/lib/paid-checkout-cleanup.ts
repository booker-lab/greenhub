import { subtractStoredPaidLines } from '@/hooks/useCart';
import { clearOwnCheckoutAttempt } from '@/lib/checkout-attempt';
import {
  type CheckoutPurchase,
  isPaidOrder,
  type PurchaseLine,
  purchaseLinesOfOrder,
} from '@/lib/checkout-purchase';
import { clearCheckoutOfOrder } from '@/lib/checkout-start';
import { clearDraftTagTexts, readCheckoutDraftStorage } from '@/lib/payment-checkout-draft';
import { takePendingOrderPayment } from '@/lib/payment-redirect';

// 장바구니에서 이미 뺀 주문 ID. 결제 직전에 복제한 탭은 같은 결제 전 기록을 가지므로, 장바구니와 같은 곳에 두어 두 번
// 빼지 않게 한다. 장바구니 정리에만 쓴다. 이미 결제했는지는 서버가 판단한다(lib/same-item-order).
export const SETTLED_ORDERS_STORAGE_KEY = 'greenhub_settled_orders';
const MAX_SETTLED_ORDERS = 20;

/** 이 주문을 처음 빼는 것이면 적어 두고 true. 읽거나 저장하지 못하면 탭의 기록만으로 판단하도록 true다. */
function claimCartSettlement(orderId: string): boolean {
  let settled: unknown[] = [];
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SETTLED_ORDERS_STORAGE_KEY) ?? '[]');
    if (Array.isArray(stored)) settled = stored;
  } catch {
    // 깨진 기록은 새로 쓴다.
  }
  if (settled.includes(orderId)) return false;
  try {
    localStorage.setItem(
      SETTLED_ORDERS_STORAGE_KEY,
      JSON.stringify([...settled, orderId].slice(-MAX_SETTLED_ORDERS)),
    );
  } catch {
    // 남기지 못해도 이 탭의 결제 전 기록은 지워져 이 탭에서는 두 번 빼지 않는다.
  }
  return true;
}

/**
 * 결제가 끝난 주문의 것만 정리한다: 장바구니에서 결제한 수량, 이 주문을 만든 결제 상품·입력값·결제 시도 기록.
 * 이 탭에서 결제하던 주문이면 적던 택 문구도 지운다. 그사이 새 결제를 시작했으면 배송지 등은 남지만, 앞 주문의 글이 다음
 * 화분에 새겨지면 안 된다. 지난 주문의 상세를 열어 본 것만으로는 지우지 않는다.
 *
 * 화면의 effect가 아니라 결과를 안 자리에서 바로 부른다. effect에 두면 결제창이 열린 사이 손님이 화면을 떠났을 때
 * 돌지 않아, 결제한 상품이 장바구니에 남는다.
 *
 * 장바구니에서는 수량을 빼므로 같은 주문을 두 번 빼면 안 된다. 이 탭에 그 주문의 결제 전 기록이 있을 때, 그 기록을
 * 지우면서, 다른 탭이 이미 빼지 않았으면 한 번만 뺀다. 저장소가 막혀도 던지지 않는다(결제는 이미 끝났으므로 완료 처리를 막지 않는다).
 */
function settleOrder(orderId: string, attemptId: string | null, lines: PurchaseLine[]): void {
  try {
    if (lines.length > 0 && claimCartSettlement(orderId)) subtractStoredPaidLines(lines);
  } catch {
    // 장바구니를 고치지 못해도 아래 정리는 이어 간다.
  }
  clearCheckoutOfOrder(orderId);
  clearOwnCheckoutAttempt(readCheckoutDraftStorage(), attemptId);
}

/**
 * 결제창이 성공이라고 답한 직후에 부른다. recorded는 결제 전 기록을 저장했는지다. 저장소가 막혀 저장하지 못한 PC에서는
 * 다시 정리할 자리가 없으므로 여기서 한 번 뺀다.
 */
export function settlePaidPurchase(purchase: CheckoutPurchase, recorded: boolean): void {
  const taken = takePendingOrderPayment(readCheckoutDraftStorage(), purchase.orderId);
  settleOrder(purchase.orderId, purchase.attemptId, taken || !recorded ? purchase.lines : []);
  clearDraftTagTexts(readCheckoutDraftStorage());
}

/**
 * 서버에서 읽은 주문이 결제를 확인했으면 정리한다. 모바일 복귀, 결제창이 결과를 주지 않은 결제, 이미 결제했다는 거절이
 * 여기로 온다. 결제 대기·취소·취소 진행 중·결제 확인 멈춤이면 아무것도 하지 않고 기록을 남겨 둔다.
 */
export function settleConfirmedOrder(order: unknown): void {
  if (!isPaidOrder(order)) return;
  const { id } = order as { id?: unknown };
  if (typeof id !== 'string') return;
  const taken = takePendingOrderPayment(readCheckoutDraftStorage(), id);
  const lines = taken ? (taken.lines ?? purchaseLinesOfOrder(order)) : [];
  settleOrder(id, taken?.attemptId ?? null, lines);
  if (taken) clearDraftTagTexts(readCheckoutDraftStorage());
}
