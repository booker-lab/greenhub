import type { OrderStatus, RoundPackingRow } from '@greenhub/shared';
import type { BulkPrepareOrder } from './round-orders';

// 회차 포장 목록(GET /stores/:storeId/orders/packing-list)을 화면이 쓰는 묶음으로 나눈다
// (work-app-convenience-plan.md Q56·Q62). 주문 상태는 서버 값만 쓰고, 포장 체크는 이 기기의 메모다.

/** 아직 배송을 시작하지 않아 포장할 수 있는 상태. */
const BEFORE_DELIVERY: ReadonlySet<OrderStatus> = new Set([
  'RECRUITING',
  'ACCEPTED',
  'CONFIRMED',
  'PREPARING',
]);

export const isBeforeDelivery = (status: OrderStatus) => BEFORE_DELIVERY.has(status);

export function buildPackingListPath(storeId: string, roundId: string): string {
  return `/stores/${encodeURIComponent(storeId)}/orders/packing-list?roundId=${encodeURIComponent(roundId)}`;
}

export const packingHref = (roundId: string) => `/packing/${encodeURIComponent(roundId)}`;
export const shortageHref = (roundId: string, productId: string) =>
  `${packingHref(roundId)}/shortage?product=${encodeURIComponent(productId)}`;

export interface PackingGroups {
  /** 취소 처리 중이라 포장하면 안 되는 주문. */
  cancelling: RoundPackingRow[];
  toPack: RoundPackingRow[];
  packed: RoundPackingRow[];
  /** 배송 중이거나 끝난 주문(배송 보류 포함). */
  shipped: RoundPackingRow[];
}

/**
 * 상태로 먼저 가른다. 배송 후 환불도 취소와 같은 진행 표시(cancelling)를 쓰므로, 이미 나간 주문에는
 * "포장하지 마세요"를 붙이지 않는다.
 */
export function groupPackingRows(
  rows: readonly RoundPackingRow[],
  packed: ReadonlySet<string>,
): PackingGroups {
  const groups: PackingGroups = { cancelling: [], toPack: [], packed: [], shipped: [] };
  for (const row of rows) {
    if (!isBeforeDelivery(row.status)) groups.shipped.push(row);
    else if (row.cancelling) groups.cancelling.push(row);
    else if (packed.has(row.orderId)) groups.packed.push(row);
    else groups.toPack.push(row);
  }
  return groups;
}

/** 모두 준비 시작에 넘길 주문. 취소 처리 중인 주문은 서버가 준비 시작을 받지 않으므로 뺀다. */
export function bulkPrepareOrders(rows: readonly RoundPackingRow[]): BulkPrepareOrder[] {
  return rows
    .filter((row) => !row.cancelling)
    .map((row) => ({
      id: row.orderId,
      status: row.status,
      orderNumber: row.orderNumber ?? undefined,
      buyerName: row.buyerName ?? undefined,
      createdAt: row.createdAt ?? '',
    }));
}

/** 꽃을 받을 분: 선물이면 받는 분, 아니면 주문자. */
export function packingRowName(row: Pick<RoundPackingRow, 'buyerName' | 'recipientName'>): string {
  return row.recipientName?.trim() || row.buyerName?.trim() || '이름 없음';
}

export interface ShortageOrder {
  row: RoundPackingRow;
  /** 이 주문에 든 모자란 꽃의 개수. */
  quantity: number;
  /** 취소하면 함께 취소되는 다른 상품. */
  others: RoundPackingRow['items'];
  /** 모자란 개수를 채우려면 이 주문까지 해당한다. */
  needed: boolean;
}

export interface Shortage {
  /** 취소 처리 중인 몫을 뺀, 아직 모자란 개수. */
  missing: number;
  /** 취소 처리 중인 주문에 든 개수. */
  cancellingQuantity: number;
  orders: ShortageOrder[];
  neededCount: number;
}

/**
 * 모자란 꽃이 든 주문을 늦게 들어온 순서로 놓고, 어디까지 취소하면 채워지는지 표시한다.
 * 서버는 취소가 끝나야 회차 주문 수량을 줄이므로, 취소 처리 중인 주문의 몫은 모자란 개수에서 먼저 뺀다.
 */
export function findShortageOrders(
  rows: readonly RoundPackingRow[],
  productId: string,
  missing: number,
): Shortage {
  const quantityOf = (row: RoundPackingRow) =>
    row.items.reduce((sum, item) => (item.productId === productId ? sum + item.quantity : sum), 0);
  const groups = groupPackingRows(rows, new Set());
  const cancellingQuantity = groups.cancelling.reduce((sum, row) => sum + quantityOf(row), 0);
  const left = Math.max(0, missing - cancellingQuantity);
  let covered = 0;
  const orders = groups.toPack
    .filter((row) => quantityOf(row) > 0)
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    .map((row) => {
      const quantity = quantityOf(row);
      const needed = covered < left;
      covered += quantity;
      return {
        row,
        quantity,
        others: row.items.filter((item) => item.productId !== productId),
        needed,
      };
    });
  return {
    missing: left,
    cancellingQuantity,
    orders,
    neededCount: orders.filter((order) => order.needed).length,
  };
}
