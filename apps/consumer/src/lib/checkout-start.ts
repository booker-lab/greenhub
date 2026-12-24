import type { CartItem } from '@/hooks/useCart';
import { readPaidPurchases } from '@/lib/checkout-purchase';
import { clearCheckoutDraft, readCheckoutDraftStorage } from '@/lib/payment-checkout-draft';

/**
 * 지금 이 탭에서 진행 중인 결제 하나. 장바구니의 결제 버튼·상품의 바로 구매를 누를 때마다 새로 시작한다.
 *
 * - `seenOrderIds`: 시작할 때 이미 있던 결제 기록. 여기에 없는 기록은 이 결제를 시작한 뒤에 끝난 결제다. 시각을 비교하지
 *   않아 기기 시계가 바뀌어도 틀리지 않고, 결제 화면을 새로고침해도 처음 시작한 때를 기준으로 본다.
 * - `orderId`: 이 결제로 만든 주문. `checkout_cart`와 입력값이 어느 주문의 것인지 가려, 늦게 끝난 앞 결제가 새로 시작한
 *   결제의 상품과 입력값을 지우지 않게 한다.
 */
export interface CheckoutStart {
  id: string;
  seenOrderIds: string[];
  orderId: string | null;
}

export const CHECKOUT_CART_STORAGE_KEY = 'checkout_cart';
export const CHECKOUT_START_STORAGE_KEY = 'greenhub_checkout_start';

function newStart(): CheckoutStart {
  return {
    id: crypto.randomUUID(),
    seenOrderIds: readPaidPurchases().map((purchase) => purchase.orderId),
    orderId: null,
  };
}

export function readCheckoutStart(): CheckoutStart | null {
  try {
    const raw = readCheckoutDraftStorage()?.getItem(CHECKOUT_START_STORAGE_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<CheckoutStart> | null) : null;
    if (
      typeof value?.id !== 'string' ||
      !Array.isArray(value.seenOrderIds) ||
      !value.seenOrderIds.every((id) => typeof id === 'string')
    ) {
      return null;
    }
    return {
      id: value.id,
      seenOrderIds: value.seenOrderIds,
      orderId: typeof value.orderId === 'string' ? value.orderId : null,
    };
  } catch {
    return null;
  }
}

function saveStart(start: CheckoutStart): void {
  try {
    readCheckoutDraftStorage()?.setItem(CHECKOUT_START_STORAGE_KEY, JSON.stringify(start));
  } catch {
    // 남기지 못하면 이 화면이 가진 값으로만 판단한다.
  }
}

/** 고른 상품으로 새 결제를 시작한다. 결제 상품을 저장하지 못하면 던진다(부르는 화면이 안내한다). */
export function startCheckout(items: readonly CartItem[]): CheckoutStart {
  sessionStorage.setItem(CHECKOUT_CART_STORAGE_KEY, JSON.stringify(items));
  const start = newStart();
  saveStart(start);
  return start;
}

/** 이 탭에서 진행 중인 결제. 시작 기록이 없으면(이전 버전에서 시작한 결제 등) 지금을 시작으로 본다. */
export function currentCheckoutStart(): CheckoutStart {
  const stored = readCheckoutStart();
  if (stored) return stored;
  const start = newStart();
  saveStart(start);
  return start;
}

/** 이 결제로 만든 주문을 적는다. 그사이 새 결제를 시작했으면 새 결제의 기록을 건드리지 않는다. */
export function attachCheckoutOrder(startId: string, orderId: string): void {
  const stored = readCheckoutStart();
  if (stored?.id === startId) saveStart({ ...stored, orderId });
}

/** 이 주문을 만든 결제의 상품과 입력값을 지운다. 새로 시작한 다른 결제의 것이면 남긴다. */
export function clearCheckoutOfOrder(orderId: string): void {
  if (readCheckoutStart()?.orderId !== orderId) return;
  const storage = readCheckoutDraftStorage();
  try {
    storage?.removeItem(CHECKOUT_CART_STORAGE_KEY);
    storage?.removeItem(CHECKOUT_START_STORAGE_KEY);
  } catch {
    // 저장소가 막혀도 결제 완료 처리는 막지 않는다.
  }
  clearCheckoutDraft(storage);
}
