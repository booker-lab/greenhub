import { subtractStoredPaidLines } from '@/hooks/useCart';
import { clearOwnCheckoutAttempt } from '@/lib/checkout-attempt';
import {
  type CheckoutPurchase,
  isPaidOrder,
  type PurchaseLine,
  purchaseLinesOfOrder,
} from '@/lib/checkout-purchase';
import { clearCheckoutOfOrder } from '@/lib/checkout-start';
import { readCheckoutDraftStorage } from '@/lib/payment-checkout-draft';
import { takePendingOrderPayment } from '@/lib/payment-redirect';

/**
 * 결제가 끝난 주문의 것만 정리한다: 장바구니에서 결제한 수량, 이 주문을 만든 결제 상품·입력값·결제 시도 기록.
 *
 * 화면의 effect가 아니라 결과를 안 자리에서 바로 부른다. effect에 두면 결제창이 열린 사이 손님이 화면을 떠났을 때
 * 돌지 않아, 결제한 상품이 장바구니에 남는다.
 *
 * 장바구니에서는 수량을 빼므로 같은 주문을 두 번 빼면 안 된다. 이 탭에 그 주문의 결제 전 기록이 있을 때, 그 기록을
 * 지우면서 한 번만 뺀다. 저장소가 막혀도 던지지 않는다(결제는 이미 끝났으므로 완료 처리를 막지 않는다).
 */
function settleOrder(orderId: string, attemptId: string | null, lines: PurchaseLine[]): void {
  try {
    if (lines.length > 0) subtractStoredPaidLines(lines);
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
}
