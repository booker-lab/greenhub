import { MAX_BOUGHT } from './round-work';

// 경매에서 산 꽃과 남은 꽃(work-app-convenience-plan.md Q57). 필요한 개수는 서버 회차 상품 집계(orderedQuantity),
// 산 개수는 판매자가 이 기기에 적은 값이다.

export interface PurchaseProgressLine {
  productId: string;
  productName: string;
  /** 주문받은 개수. */
  needed: number;
  /** 적은 개수. 아직 적지 않았으면 null. */
  bought: number | null;
  /** 더 사야 하는 개수. */
  missing: number;
  /** 필요한 것보다 더 산 개수(취소로 주문이 줄어도 산 개수는 그대로 둔다). */
  surplus: number;
}

export interface PurchaseProgress {
  lines: PurchaseProgressLine[];
  needed: number;
  missing: number;
  /** 하나라도 적었다. */
  recorded: boolean;
  /** 필요한 꽃을 모두 샀다. */
  done: boolean;
}

export function buildPurchaseProgress(
  items: ReadonlyArray<{ productId: string; productName: string; orderedQuantity: number }>,
  bought: Readonly<Record<string, number>>,
): PurchaseProgress {
  const products = new Map<string, { productName: string; needed: number }>();
  for (const { productId, productName, orderedQuantity } of items) {
    const known = products.get(productId);
    products.set(productId, {
      productName: known?.productName ?? productName,
      needed: (known?.needed ?? 0) + orderedQuantity,
    });
  }
  const lines = [...products]
    .map(([productId, { productName, needed }]) => {
      const count = bought[productId] ?? null;
      return {
        productId,
        productName,
        needed,
        bought: count,
        missing: Math.max(0, needed - (count ?? 0)),
        surplus: Math.max(0, (count ?? 0) - needed),
      };
    })
    .filter((line) => line.needed > 0 || line.surplus > 0);
  const missing = lines.reduce((sum, line) => sum + line.missing, 0);
  return {
    lines,
    needed: lines.reduce((sum, line) => sum + line.needed, 0),
    missing,
    recorded: lines.some((line) => line.bought !== null),
    done: missing === 0,
  };
}

/** 숫자 칸에 적은 값. 비우면 null(적지 않음), 받을 수 없는 값이면 undefined다. */
export function readBoughtInput(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d+$/.test(trimmed) || Number(trimmed) > MAX_BOUGHT) return undefined;
  return Number(trimmed);
}
