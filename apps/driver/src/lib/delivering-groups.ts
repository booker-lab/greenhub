// 배송 중 탭 묶음. 보류(DELIVERY_HELD) 주문은 "보류" 묶음으로 따로 보이고, 나머지는 "배송할 주문"이다.
// 배송할 주문 안 순서는 받은 순서 그대로다. 화면이 먼저 배송 순서(delivery-order.ts)로 놓아 넘긴다.
// 사진을 찍고 올라가기를 기다리는 주문은 이미 다녀온 곳이라 "사진 올리는 중"으로 따로 묶는다.
// 보류·사진 묶음은 첫 화면 행 수를 배송할 주문과 따로 세어, 다른 묶음이 배송할 주문을 첫 화면 밖으로 밀어내지 않게 한다.

export type DeliveringGroups<T> = {
  /** 보류가 아닌 첫 DELIVERING 주문. "다음 배송지" 카드로 크게 보인다. */
  next: T | undefined;
  /** 다음 배송지를 뺀 배송할 주문. */
  rest: T[];
  /** 문 앞 사진이 올라가기를 기다리는 주문. */
  uploading: T[];
  held: T[];
};

const NONE: ReadonlySet<string> = new Set();

export function groupDeliveringOrders<T extends { id: string; status?: string }>(
  orders: readonly T[],
  uploadingIds: ReadonlySet<string> = NONE,
): DeliveringGroups<T> {
  const notHeld = orders.filter((order) => order.status !== 'DELIVERY_HELD');
  const active = notHeld.filter((order) => !uploadingIds.has(order.id));
  const next = active.find((order) => order.status === 'DELIVERING');
  return {
    next,
    rest: next ? active.filter((order) => order !== next) : active,
    uploading: notHeld.filter((order) => uploadingIds.has(order.id)),
    held: orders.filter((order) => order.status === 'DELIVERY_HELD'),
  };
}

export type DeliveringFirstScreen<T> = DeliveringGroups<T> & { hidden: number };

/** 배송할 주문(다음 배송지 제외)·사진 올리는 중·보류 묶음이 각각 limit행까지 보이고, hidden은 가려진 행 수의 합이다. */
export function takeDeliveringFirstScreen<T>(
  groups: DeliveringGroups<T>,
  limit: number,
): DeliveringFirstScreen<T> {
  const rest = groups.rest.slice(0, limit);
  const uploading = groups.uploading.slice(0, limit);
  const held = groups.held.slice(0, limit);
  const total = groups.rest.length + groups.uploading.length + groups.held.length;
  return {
    next: groups.next,
    rest,
    uploading,
    held,
    hidden: total - rest.length - uploading.length - held.length,
  };
}
