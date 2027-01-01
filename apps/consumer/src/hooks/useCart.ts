'use client';

import type { DeliveryMethod, SaleType } from '@greenhub/shared';
import { useCallback, useSyncExternalStore } from 'react';
import { isSameProductLine, type PurchaseLine, purchaseLines } from '@/lib/checkout-purchase';

const CART_KEY = 'greenhub_cart';
const MAX_CART_ID_LENGTH = 128;
const UNSAFE_CART_ID_CHARACTERS = '/?#\\';

export interface CartItem {
  productId: string;
  name: string;
  price: number;
  image: string;
  quantity: number;
  saleType: SaleType;
  deliveryMethod: DeliveryMethod;
  storeId: string;
  /** 일반 상품 한정 'YYYY-MM-DD' — 슬롯 검증 대상 주문만 채워짐. 옵셔널로 기존 장바구니와 하위 호환. */
  requestedDeliveryDate?: string;
  /** 회차 직배송 항목에만 존재하며 세 필드가 모두 유효할 때 회차 항목으로 취급한다. */
  roundId?: string;
  roundItemId?: string;
  roundPrice?: number;
  /**
   * 옵션 시트(벤치마킹 비교 기능)로 고른 옵션. price = roundPrice + optionPriceDelta.
   * 한 회차 상품은 한 가지 옵션 조합만 담는다(서버가 같은 회차 상품 중복 주문을 거부한다).
   */
  optionChoiceIds?: string[];
  optionLabel?: string;
  optionPriceDelta?: number;
  /** 고른 옵션이 문구 택이라 화분마다 새길 글을 받는 줄. 글은 결제 화면에서 받고 장바구니에는 두지 않는다. */
  asksTagText?: boolean;
}

export interface RoundCartItem extends CartItem {
  roundId: string;
  roundItemId: string;
  roundPrice: number;
}

export type CartItemInput = Omit<CartItem, 'quantity'> & { quantity?: number };

export type CartAddFailureReason =
  | 'different_round'
  | 'incompatible_cart'
  | 'invalid_item'
  /** 브라우저 저장소에 쓰지 못했다. 저장된 장바구니는 그대로다. */
  | 'storage_failed';

export type CartAddResult =
  | { ok: true; items: CartItem[] }
  | { ok: false; reason: CartAddFailureReason; items: CartItem[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isCartIdentifier(value: unknown): value is string {
  if (!isNonEmptyString(value) || value.length > MAX_CART_ID_LENGTH || value.trim() !== value) {
    return false;
  }
  return ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || UNSAFE_CART_ID_CHARACTERS.includes(character);
  });
}

function isPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function readBaseCartItem(value: unknown): CartItem | null {
  if (
    !isRecord(value) ||
    !isCartIdentifier(value.productId) ||
    !isNonEmptyString(value.name) ||
    !isPrice(value.price) ||
    typeof value.image !== 'string' ||
    !isQuantity(value.quantity) ||
    (value.saleType !== 'normal' && value.saleType !== 'group') ||
    (value.deliveryMethod !== 'direct' &&
      value.deliveryMethod !== 'hub' &&
      value.deliveryMethod !== 'parcel') ||
    (value.requestedDeliveryDate !== undefined && typeof value.requestedDeliveryDate !== 'string')
  ) {
    return null;
  }

  return {
    productId: value.productId,
    name: value.name,
    price: value.price,
    image: value.image,
    quantity: value.quantity,
    saleType: value.saleType,
    deliveryMethod: value.deliveryMethod,
    // 과거 장바구니의 누락된 스토어 참조는 결제 전 가드가 수정 경로를 보여주도록 보존한다.
    storeId: typeof value.storeId === 'string' ? value.storeId : '',
    ...(value.requestedDeliveryDate ? { requestedDeliveryDate: value.requestedDeliveryDate } : {}),
  };
}

function hasRoundMetadata(value: Record<string, unknown>) {
  return 'roundId' in value || 'roundItemId' in value || 'roundPrice' in value;
}

/**
 * 옵션 필드가 함께 있으면 셋 다 형식이 맞아야 옵션으로 본다. 없으면 null(옵션 없음).
 * 2026-10-30 전 장바구니에 남은 상품별 문구(optionText)는 읽지 않는다(문구는 결제 때 포장 라벨로 받는다).
 */
function readCartOptions(
  value: Record<string, unknown>,
):
  | Pick<CartItem, 'optionChoiceIds' | 'optionLabel' | 'optionPriceDelta' | 'asksTagText'>
  | null
  | 'invalid' {
  const hasAny =
    'optionChoiceIds' in value || 'optionLabel' in value || 'optionPriceDelta' in value;
  if (!hasAny) return null;
  const ids = value.optionChoiceIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > 3 ||
    !ids.every(isCartIdentifier) ||
    typeof value.optionLabel !== 'string' ||
    !isPrice(value.optionPriceDelta)
  ) {
    return 'invalid';
  }
  return {
    optionChoiceIds: ids as string[],
    optionLabel: value.optionLabel,
    optionPriceDelta: value.optionPriceDelta,
    ...(value.asksTagText === true ? { asksTagText: true } : {}),
  };
}

function normalizeStoredCartItem(value: unknown): CartItem | null {
  const base = readBaseCartItem(value);
  if (!base || !isRecord(value)) return null;
  const options = readCartOptions(value);
  if (options === 'invalid') return null;

  if (
    isCartIdentifier(value.roundId) &&
    isCartIdentifier(value.roundItemId) &&
    isPrice(value.roundPrice) &&
    value.roundPrice + (options?.optionPriceDelta ?? 0) === base.price
  ) {
    return {
      ...base,
      roundId: value.roundId,
      roundItemId: value.roundItemId,
      roundPrice: value.roundPrice,
      ...(options ?? {}),
    };
  }

  return base;
}

export function isRoundCartItem(item: CartItem | undefined): item is RoundCartItem {
  return (
    !!item &&
    isNonEmptyString(item.storeId) &&
    isCartIdentifier(item.roundId) &&
    isCartIdentifier(item.roundItemId) &&
    isPrice(item.roundPrice) &&
    item.roundPrice + (item.optionPriceDelta ?? 0) === item.price
  );
}

function normalizeCartArray(value: unknown): CartItem[] {
  if (!Array.isArray(value)) return EMPTY_CART;

  const normalized = value
    .map((item) => normalizeStoredCartItem(item))
    .filter((item): item is CartItem => item !== null);
  const roundItems = normalized.filter(isRoundCartItem);

  if (roundItems.length === 0) return normalized;
  if (roundItems.length !== normalized.length) return EMPTY_CART;
  if (roundItems.some((item) => item.roundId !== roundItems[0]?.roundId)) return EMPTY_CART;
  return normalized;
}

export function parseCartSnapshot(raw: string | null): CartItem[] {
  if (!raw) return EMPTY_CART;
  try {
    return normalizeCartArray(JSON.parse(raw));
  } catch {
    return EMPTY_CART;
  }
}

function isSameCartItem(left: CartItem, right: CartItem) {
  if (isRoundCartItem(left) && isRoundCartItem(right)) {
    return (
      left.roundId === right.roundId &&
      left.roundItemId === right.roundItemId &&
      left.productId === right.productId
    );
  }
  return !isRoundCartItem(left) && !isRoundCartItem(right) && left.productId === right.productId;
}

/** 이 상품을 담으면 옵션이 바뀌는, 이미 담아 둔 같은 회차 상품. 없으면 null. */
export function cartItemWithOtherOption(
  items: readonly CartItem[],
  input: RoundCartItem,
): RoundCartItem | null {
  const optionKey = (item: RoundCartItem) => [...(item.optionChoiceIds ?? [])].sort().join();
  const existing = items.find((item) => isSameCartItem(item, input));
  return existing && isRoundCartItem(existing) && optionKey(existing) !== optionKey(input)
    ? existing
    : null;
}

export function addCartItem(currentValue: CartItem[], input: CartItemInput): CartAddResult {
  const current = normalizeCartArray(currentValue);
  const inputValue = { ...input, quantity: input.quantity ?? 1 };
  const item = normalizeStoredCartItem(inputValue);

  if (!item || (hasRoundMetadata(inputValue) && !isRoundCartItem(item))) {
    return { ok: false, reason: 'invalid_item', items: current };
  }

  const currentRoundItems = current.filter(isRoundCartItem);
  if (isRoundCartItem(item)) {
    if (currentRoundItems.length !== current.length) {
      return { ok: false, reason: 'incompatible_cart', items: current };
    }
    if (currentRoundItems.some((currentItem) => currentItem.roundId !== item.roundId)) {
      return { ok: false, reason: 'different_round', items: current };
    }
  } else if (currentRoundItems.length > 0) {
    return { ok: false, reason: 'incompatible_cart', items: current };
  }

  const existing = current.find((currentItem) => isSameCartItem(currentItem, item));
  if (!existing) return { ok: true, items: [...current, item] };

  const quantity = existing.quantity + item.quantity;
  if (!isQuantity(quantity)) {
    return { ok: false, reason: 'invalid_item', items: current };
  }
  // 같은 회차 상품을 다른 옵션으로 다시 담으면 새 옵션으로 바꾸고 수량을 더한다.
  return {
    ok: true,
    items: current.map((currentItem) =>
      isSameCartItem(currentItem, item) ? { ...item, quantity } : currentItem,
    ),
  };
}

/**
 * 결제한 줄만큼 장바구니에서 뺀다. 같은 회차 상품·같은 옵션이면 결제한 수량만 빼고 남으면 남긴다.
 * 옵션이 다르거나 결제하지 않은 상품은 그대로 둔다(바로 구매·결제하는 사이 다른 탭에서 담거나 바꾼 상품).
 */
export function subtractPaidLines(
  currentValue: CartItem[],
  paidLines: readonly PurchaseLine[],
): CartItem[] {
  return currentValue.flatMap((item) => {
    if (!isRoundCartItem(item)) return [item];
    const [line] = purchaseLines([item]);
    const paid = paidLines.find((paidLine) => isSameProductLine(paidLine, line));
    if (!paid) return [item];
    const quantity = item.quantity - paid.quantity;
    return quantity > 0 ? [{ ...item, quantity }] : [];
  });
}

// SSR에서도 안전한 localStorage 외부 저장소
let listeners: Array<() => void> = [];
function emitChange() {
  listeners.forEach((listener) => {
    listener();
  });
}
function subscribe(listener: () => void) {
  listeners = [...listeners, listener];
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}
let cachedRaw: string | null = null;
let cachedSnapshot: CartItem[] = [];

function getSnapshot(): CartItem[] {
  if (typeof window === 'undefined') return EMPTY_CART;
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (raw === cachedRaw) return cachedSnapshot;
    cachedRaw = raw;
    cachedSnapshot = parseCartSnapshot(raw);
    return cachedSnapshot;
  } catch {
    cachedRaw = null;
    cachedSnapshot = EMPTY_CART;
    return EMPTY_CART;
  }
}
const EMPTY_CART: CartItem[] = [];
function getServerSnapshot(): CartItem[] {
  return EMPTY_CART;
}
function persist(items: CartItem[]) {
  localStorage.setItem(CART_KEY, JSON.stringify(items));
  emitChange();
}

/** 저장된 장바구니에서 결제한 줄만큼 뺀다. 화면이 사라진 뒤에도 부를 수 있게 훅 밖에 둔다. */
export function subtractStoredPaidLines(paidLines: readonly PurchaseLine[]): void {
  const current = getSnapshot();
  const next = subtractPaidLines(current, paidLines);
  if (next.length !== current.length || next.some((item, index) => item !== current[index])) {
    persist(next);
  }
}

/** 지금 저장된 장바구니. 화면이 그려진 뒤 다른 탭에서 바뀐 것까지 읽는다. */
export function readStoredCart(): CartItem[] {
  return getSnapshot();
}

/** 담은 결과를 저장한다. 저장하지 못하면 저장된 장바구니를 그대로 두고 담지 못했다고 답한다. */
function persistAdded(result: CartAddResult, current: CartItem[]): CartAddResult {
  if (!result.ok) return result;
  try {
    persist(result.items);
    return result;
  } catch {
    return { ok: false, reason: 'storage_failed', items: current };
  }
}

/**
 * 저장된 장바구니를 다시 읽어 그 회차 상품만 비운다. 그 사이 다른 탭에서 다른 회차 상품으로 바뀌었으면 그대로 두고,
 * 화면만 저장된 내용에 맞춘다. 저장하지 못하면 비우지 않은 채로 둔다(새 회차 상품을 담을 때 다시 비운다).
 */
export function clearStoredRound(roundId: string): void {
  const current = getSnapshot();
  const left = current.filter((item) => item.roundId !== roundId);
  try {
    if (left.length < current.length) persist(left);
    else emitChange();
  } catch {}
}

/**
 * 저장된 장바구니를 다시 읽어 아직 그 회차 상품뿐이면 새 상품 하나로 바꾼다. 비우기와 담기를 한 번에 저장해,
 * 저장하지 못해도 빈 장바구니가 남지 않는다. 그 사이 바뀌었으면 건드리지 않고 null이다.
 */
export function replaceStoredRound(roundId: string, item: CartItemInput): CartAddResult | null {
  const current = getSnapshot();
  if (current.length === 0 || current.some((held) => held.roundId !== roundId)) {
    emitChange();
    return null;
  }
  return persistAdded(addCartItem([], item), current);
}

const subscribeNothing = () => () => {};

/** 이 기기에 저장된 장바구니를 읽었는지. 서버가 만든 첫 화면은 담은 상품을 알 수 없어 false다. */
export function useCartReady(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

export function useCart() {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const addItem = useCallback((item: CartItemInput): CartAddResult => {
    const current = getSnapshot();
    return persistAdded(addCartItem(current, item), current);
  }, []);

  const removeItem = useCallback((productId: string) => {
    persist(getSnapshot().filter((i) => i.productId !== productId));
  }, []);

  const updateQuantity = useCallback((productId: string, quantity: number) => {
    if (quantity <= 0) {
      persist(getSnapshot().filter((i) => i.productId !== productId));
      return;
    }
    persist(getSnapshot().map((i) => (i.productId === productId ? { ...i, quantity } : i)));
  }, []);

  const clearCart = useCallback(() => {
    persist([]);
  }, []);

  const totalAmount = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return {
    items,
    addItem,
    removeItem,
    updateQuantity,
    clearCart,
    totalAmount,
    itemCount,
  };
}
