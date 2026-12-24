import { subtractStoredPaidLines } from '@/hooks/useCart';
import { clearOwnCheckoutAttempt } from '@/lib/checkout-attempt';
import {
  type CheckoutPurchase,
  isPaidOrder,
  purchaseLinesOfOrder,
  recordPaidPurchase,
} from '@/lib/checkout-purchase';
import { clearCheckoutOfOrder } from '@/lib/checkout-start';
import { readCheckoutDraftStorage } from '@/lib/payment-checkout-draft';
import { clearPendingOrderPaymentOf, peekPendingOrderPayment } from '@/lib/payment-redirect';

/**
 * 결제가 끝난 주문의 것만 정리한다: 장바구니에서 결제한 수량, 이 주문을 만든 결제 상품·입력값·결제 시도 기록.
 *
 * 화면의 effect가 아니라 결과를 안 자리에서 바로 부른다. effect에 두면 결제창이 열린 사이 손님이 화면을 떠났을 때
 * 돌지 않아, 결제한 상품이 장바구니에 남는다.
 *
 * 장바구니에서는 수량을 빼므로 같은 주문을 두 번 빼면 안 된다. 결제한 기록에 이미 있는 주문이면 장바구니는 건드리지
 * 않는다. 저장소가 막혀도 던지지 않는다(결제는 이미 끝났으므로 완료 처리를 막지 않는다).
 */
export function settlePaidPurchase(purchase: CheckoutPurchase): void {
  if (purchase.lines.length > 0 && recordPaidPurchase(purchase)) {
    try {
      subtractStoredPaidLines(purchase.lines);
    } catch {
      // 장바구니를 고치지 못해도 아래 정리는 이어 간다.
    }
  }
  const storage = readCheckoutDraftStorage();
  clearCheckoutOfOrder(purchase.orderId);
  clearOwnCheckoutAttempt(storage, { id: purchase.attemptId, orderId: purchase.orderId });
  clearPendingOrderPaymentOf(storage, purchase.orderId);
}

/**
 * 서버에서 읽은 주문이 결제를 확인했으면, 결제 전에 남긴 기록이 이 주문의 것일 때 정리한다. 모바일 복귀나 결제창이
 * 결과를 주지 않은 결제가 여기로 온다. 결제 대기·취소·결제 확인 멈춤이면 아무것도 하지 않고 기록을 남겨 둔다.
 */
export function settleConfirmedOrder(order: unknown): void {
  if (!isPaidOrder(order)) return;
  const pending = peekPendingOrderPayment(readCheckoutDraftStorage(), Date.now());
  if (!pending || pending.paymentId !== (order as { id?: unknown }).id) return;
  settlePaidPurchase({
    orderId: pending.paymentId,
    attemptId: pending.attemptId,
    lines: pending.lines ?? purchaseLinesOfOrder(order),
  });
}
