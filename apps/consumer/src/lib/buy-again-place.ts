/**
 * 결제를 마치지 못한 상품을 다시 살 곳.
 *
 * "바로 구매"로 결제하던 손님의 장바구니는 비어 있을 수 있다. 그 상품이 장바구니에 있을 때만 장바구니를 말하고,
 * 없으면 상품 화면으로 보낸다. 문구와 주소를 여기서 함께 정한다.
 */
import type { CartItem } from '@/hooks/useCart';

export interface BuyAgainPlace {
  inCart: boolean;
  href: string;
  /** 그곳으로 가는 버튼. */
  label: string;
  /** 다시 결제하러 가는 주 버튼. */
  payLabel: string;
  /** "… 다시 주문해 주세요" 앞에 붙는 말. */
  how: string;
}

const CART: BuyAgainPlace = {
  inCart: true,
  href: '/cart',
  label: '장바구니로 가기',
  payLabel: '장바구니에서 다시 결제하기',
  how: '장바구니에서',
};

interface BoughtItem {
  productId?: unknown;
  roundItemId?: unknown;
}

function isInCart(cart: readonly CartItem[], item: BoughtItem): boolean {
  // 같은 상품이라도 다른 회차에 담은 것이면 다른 상품이다.
  return cart.some((line) =>
    item.roundItemId ? line.roundItemId === item.roundItemId : line.productId === item.productId,
  );
}

/** items는 사려던 상품이다. 모르면 빈 배열을 넘긴다(장바구니에 담은 것이 있으면 장바구니, 없으면 홈). */
export function buyAgainPlace(
  cart: readonly CartItem[],
  items: readonly BoughtItem[],
): BuyAgainPlace {
  const missing = items.find((item) => !isInCart(cart, item));
  if (cart.length > 0 && !missing) return CART;
  const productId = missing?.productId;
  const known = typeof productId === 'string' && productId.length > 0;
  const label = known ? '상품 다시 보기' : '상품 보러 가기';
  return {
    inCart: false,
    href: known ? `/products/${encodeURIComponent(productId)}` : '/',
    label,
    payLabel: label,
    how: '상품을 골라',
  };
}

/** 서버 주문에 든 상품으로 정한다. 회차가 아닌 예전 주문은 상품이 주문에 바로 적혀 있다. */
export function buyAgainPlaceOfOrder(cart: readonly CartItem[], order: unknown): BuyAgainPlace {
  const value = (order ?? {}) as { orderItems?: unknown; productId?: unknown };
  const items = Array.isArray(value.orderItems)
    ? value.orderItems.filter((item) => typeof item === 'object' && item !== null)
    : [];
  if (items.length > 0) return buyAgainPlace(cart, items);
  return buyAgainPlace(cart, value.productId ? [{ productId: value.productId }] : []);
}
