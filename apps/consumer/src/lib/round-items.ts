import type { SaleRound, SaleRoundItem } from '@greenhub/shared';

// 회차 상품을 화면에 놓는 규칙. 타일(RoundTile)과 홈 대표 상품이 같은 순서를 쓴다.

/** 타일에서 빼서 아래 한 줄로 모을 상품의 표시 이름. 타일로 둘 상품이면 null. */
export function unavailableLabel(
  item: Pick<SaleRoundItem, 'status'>,
  round: Pick<SaleRound, 'status'>,
  isPast: boolean,
): '품절' | '판매 종료' | null {
  if (isPast) return null;
  if (item.status === 'SOLD_OUT') return '품절';
  if (round.status === 'OPEN' && item.status === 'CLOSED') return '판매 종료';
  return null;
}

/** 숨긴 상품을 빼고 판매자가 정한 순서(displayOrder)로 놓는다. */
export function visibleRoundItems(round: { items: SaleRoundItem[] }) {
  return round.items
    .filter((item) => item.status !== 'HIDDEN')
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/** 타일로 둘 상품과 그 아래 한 줄로 모을 품절·판매 종료 상품을 나눈다. 순서는 받은 그대로다. */
export function splitRoundItems(
  items: readonly SaleRoundItem[],
  round: Pick<SaleRound, 'status'>,
  isPast: boolean,
) {
  const tiles: SaleRoundItem[] = [];
  const unavailable: Array<{ item: SaleRoundItem; label: string }> = [];
  for (const item of items) {
    const label = unavailableLabel(item, round, isPast);
    if (label) unavailable.push({ item, label });
    else tiles.push(item);
  }
  return { tiles, unavailable };
}

export interface HomeFeature {
  productName: string;
  /** 큰 사진. 사진이 있는 상품이 하나도 없으면 null(난초 선 그림). */
  imageUrl: string | null;
  /** 그 상품의 "이번 회차 한마디". 비어 있으면 null(손글씨 카드를 뺀다). */
  note: string | null;
}

/**
 * 홈 맨 위 큰 사진에 나올 대표 상품. 화면에 보이는 순서(타일 → 품절·판매 종료 줄)에서 사진이 있는 첫 상품이고,
 * 모두 사진이 없으면 첫 상품이다. 한마디는 반드시 고른 그 상품의 것만 쓴다. 상품이 없으면 null.
 */
export function pickHomeFeature(
  round: (Pick<SaleRound, 'status'> & { items: SaleRoundItem[] }) | null,
): HomeFeature | null {
  if (!round) return null;
  const { tiles, unavailable } = splitRoundItems(visibleRoundItems(round), round, false);
  const shown = [...tiles, ...unavailable.map(({ item }) => item)];
  const feature = shown.find((item) => item.productImageUrlSnapshot?.trim()) ?? shown[0];
  if (!feature) return null;
  return {
    productName: feature.productNameSnapshot,
    imageUrl: feature.productImageUrlSnapshot?.trim() || null,
    note: feature.roundNote?.trim() || null,
  };
}

/** 손글씨 카드 아래 작은 글씨. 예: "디어 오키드 · K9 한마디". 가게 이름을 모르면 상품 이름만 쓴다. */
export function homeNoteSource(productName: string, storeName: string | null | undefined): string {
  const store = storeName?.trim();
  return `${store ? `${store} · ` : ''}${productName} 한마디`;
}
