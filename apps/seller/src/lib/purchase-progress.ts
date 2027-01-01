import type { Order } from '@greenhub/shared';
import { isCancellationUnfinished } from './order-cancellation';
import { isBeforeDelivery } from './round-packing';
import { MAX_BOUGHT } from './round-work';

// 경매에서 산 꽃과 남은 꽃(work-app-convenience-plan.md Q57). 필요한 개수는 서버 회차 상품 집계(orderedQuantity),
// 산 개수는 판매자가 이 기기에 적은 값이다.

export interface PurchaseProgressLine {
  productId: string;
  productName: string;
  /** 주문받은 개수. 취소가 끝나지 않은 주문의 몫은 뺐다. */
  needed: number;
  /** 취소가 끝나지 않아 needed에서 뺀 개수. */
  cancelling: number;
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

/**
 * 취소가 끝나지 않은 주문에 든 개수(상품 이름별). 서버는 취소가 끝나야 회차 상품 집계를 줄이므로, 그대로 두면
 * 포장 목록에서는 빠진 주문의 꽃을 더 사라고 하게 된다. 이미 나간 주문의 환불은 꽃을 썼으므로 넣지 않는다.
 *
 * 주문 목록 응답의 품목에는 이름과 수량만 있다. 회차 주문의 품목 이름은 회차 상품의 productNameSnapshot을 그대로
 * 옮긴 값이고 주문이 열린 뒤에는 바뀌지 않으므로 이름으로 맞춘다.
 */
export function countCancellingQuantities(
  orders: ReadonlyArray<
    Pick<Order, 'status' | 'cancellationProgress'> & {
      orderItems?: ReadonlyArray<{ productName: string; quantity: number }>;
    }
  >,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const order of orders) {
    if (!isCancellationUnfinished(order) || !isBeforeDelivery(order.status)) continue;
    for (const { productName, quantity } of order.orderItems ?? []) {
      counts.set(productName, (counts.get(productName) ?? 0) + quantity);
    }
  }
  return counts;
}

export function buildPurchaseProgress(
  items: ReadonlyArray<{ productId: string; productName: string; orderedQuantity: number }>,
  bought: Readonly<Record<string, number>>,
  /** 상품 이름 → 취소가 끝나지 않은 개수(countCancellingQuantities). */
  cancelling: ReadonlyMap<string, number> = new Map(),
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
    .map(([productId, { productName, needed: ordered }]) => {
      const count = bought[productId] ?? null;
      const removed = Math.min(ordered, cancelling.get(productName) ?? 0);
      const needed = ordered - removed;
      return {
        productId,
        productName,
        needed,
        cancelling: removed,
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
