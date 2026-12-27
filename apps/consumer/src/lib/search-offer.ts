import type { Product, SaleRoundItem } from '@greenhub/shared';
import type { PublicSaleRound } from '@/hooks/useSaleRounds';
import { roundProductHref } from '@/lib/round-quick-add';
import { resolveRoundProductAvailability } from '@/lib/round-product-state';
import { ROUND_FULL_LABEL } from '@/lib/round-schedule-label';

/** 회차로만 파는 매장의 상품을 검색 결과에 보이는 값. 상품 기본 가격은 회차 판매가가 아니라 쓰지 않는다. */
export type SearchOffer =
  | { kind: 'listed'; price: number; label: string | null; href: string }
  | { kind: 'absent' };

function statusLabel(
  round: PublicSaleRound,
  item: SaleRoundItem,
  nowMillis: number,
): string | null {
  const { state, isPurchasable } = resolveRoundProductAvailability(round, item, nowMillis);
  if (isPurchasable) return null;
  if (state === 'sold_out') return '품절';
  if (state === 'full') return ROUND_FULL_LABEL;
  return state === 'closed' ? '판매 마감' : '판매 예정';
}

/** 이번 회차에 있으면 그 회차 가격과 상태, 없으면 absent. 같은 상품이 둘 이상이면 상품 상세처럼 없는 것으로 본다. */
export function roundSearchOffer(
  product: Pick<Product, 'id' | 'storeId'>,
  currentRound: PublicSaleRound | null,
  nowMillis: number,
): SearchOffer {
  const items =
    currentRound?.storeId === product.storeId
      ? currentRound.items.filter(
          (item) => item.productId === product.id && item.status !== 'HIDDEN',
        )
      : [];
  if (!currentRound || items.length !== 1) return { kind: 'absent' };
  const [item] = items;
  return {
    kind: 'listed',
    price: item.roundPrice,
    label: statusLabel(currentRound, item, nowMillis),
    href: roundProductHref(item),
  };
}
