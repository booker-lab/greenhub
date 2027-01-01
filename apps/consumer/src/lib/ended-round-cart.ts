import {
  type CartAddResult,
  type CartItem,
  type CartItemInput,
  replaceStoredRound,
} from '@/hooks/useCart';
import { fetchPublicSaleRound, loadPublicSaleRoundsState } from '@/hooks/useSaleRounds';
import { isRoundEnded } from '@/lib/ended-round';

/** 담아 둔 상품의 회차가 끝났는지. 회차를 읽지 못했거나 찾지 못하면 모르는 것이므로 false다. */
async function isCartRoundEnded(storeId: string, roundId: string): Promise<boolean> {
  try {
    const state = await loadPublicSaleRoundsState(storeId);
    if (state.status === 'error') return false;
    // 목록은 최근 지난 회차만 담는다. 더 오래된 회차는 그 회차만 따로 읽는다.
    const round =
      state.rounds.find(({ id }) => id === roundId) ??
      (await fetchPublicSaleRound(storeId, roundId));
    return round !== null && isRoundEnded(round, Date.now());
  } catch {
    return false;
  }
}

/**
 * 다른 회차 상품이 있어 담기가 거절됐을 때, 담긴 것(held)이 끝난 회차 것이면 새 상품으로 바꾼다. 살 수 없는 상품이라 잃는 것이 없다.
 * 아직 살 수 있는 회차이거나, 회차를 읽지 못했거나, 조회하는 사이 장바구니가 바뀌었으면 건드리지 않고 null이다.
 * null이면 부른 쪽이 평소 담는 길을 처음부터 다시 탄다.
 */
export async function replaceEndedRoundCart(
  held: readonly CartItem[],
  item: CartItemInput,
): Promise<CartAddResult | null> {
  const [first] = held;
  if (!first?.roundId || !(await isCartRoundEnded(first.storeId, first.roundId))) return null;
  return replaceStoredRound(first.roundId, item);
}

/**
 * 담는다. 끝난 회차 상품 때문에 거절되면 그 상품을 비우고 담는다(cleared). 옵션이 없는 상품(바로 담기·다시 주문하기)에 쓴다.
 */
export async function addClearingEndedRound(
  addItem: (item: CartItemInput) => CartAddResult,
  item: CartItemInput,
): Promise<{ result: CartAddResult; cleared: boolean }> {
  const first = addItem(item);
  if (first.ok || first.reason !== 'different_round') return { result: first, cleared: false };
  const replaced = await replaceEndedRoundCart(first.items, item);
  return replaced
    ? { result: replaced, cleared: replaced.ok }
    : { result: addItem(item), cleared: false };
}

// 담은 뒤 장바구니로 옮겨 가는 화면(상품·다시 주문하기)이 장바구니에 남기는 알림. 새로고침하면 사라진다.
let clearedNotice = false;
export function leavePastRoundClearedNotice(): void {
  clearedNotice = true;
}
/** 남긴 알림이 있으면 true. 한 번만 준다. */
export function takePastRoundClearedNotice(): boolean {
  const left = clearedNotice;
  clearedNotice = false;
  return left;
}
