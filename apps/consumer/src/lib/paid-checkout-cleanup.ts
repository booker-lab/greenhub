import { parseCartSnapshot, removeCartRoundItems, removeStoredRoundItems } from '@/hooks/useCart';
import { clearPaidCheckoutDraft, readCheckoutDraftStorage } from '@/lib/payment-checkout-draft';

/**
 * 결제가 끝난 회차 상품을 이 브라우저의 장바구니·결제 상품(`checkout_cart`)·결제 입력값에서 뺀다.
 *
 * 결제창이 성공을 돌려준 직후 부른다. 화면의 effect에 두면 결제창이 열린 사이 손님이 화면을 떠났을 때 돌지 않아,
 * 결제한 상품이 장바구니에 남고 다시 결제하면 두 번째 주문이 된다.
 *
 * - 이번에 결제한 회차 상품만 뺀다. 바로 구매·결제하는 사이 담은 다른 상품, 떠난 뒤 새로 시작한 다른 결제는 남긴다.
 * - 두 번 불러도 결과가 같고, 저장소가 막혀도 던지지 않는다(결제는 이미 끝났으므로 완료 처리를 막지 않는다).
 */
export function clearPaidCheckout(roundItemIds: readonly string[]): void {
  try {
    removeStoredRoundItems(roundItemIds);
  } catch {
    // 장바구니를 고치지 못해도 아래 결제 상품·입력값 정리는 이어 간다.
  }
  const storage = readCheckoutDraftStorage();
  if (!storage) return;
  try {
    const items = parseCartSnapshot(storage.getItem(CHECKOUT_CART_KEY));
    const rest = removeCartRoundItems(items, roundItemIds);
    if (rest.length !== items.length) {
      if (rest.length === 0) storage.removeItem(CHECKOUT_CART_KEY);
      else storage.setItem(CHECKOUT_CART_KEY, JSON.stringify(rest));
    }
  } catch {
    // 위와 같다.
  }
  clearPaidCheckoutDraft(storage, roundItemIds);
}

const CHECKOUT_CART_KEY = 'checkout_cart';
