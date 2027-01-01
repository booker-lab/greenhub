// 기사 배송 순서(work-app-convenience-plan.md Q61). 배송 중(DELIVERING) 주문을 처음에는 주소순으로 모으고,
// 기사가 위아래로 옮기면 그 순서를 따른다. 배송 목록의 "다음 배송지"와 지도 탭이 같은 순서를 쓴다.
// 좌표와 경로 추천은 쓰지 않는다(docs/ux-audit/driver/plan.md D-20).
//
// 이 휴대폰(localStorage)에만 둔다. 저장하는 것은 주문 ID와 순서, 그리고 누구의 순서인지 가릴 사용자 ID뿐이고
// 고객 이름·주소·전화번호는 저장하지 않는다. 기사가 순서를 바꾸기 전에는 아무것도 저장하지 않는다.
import { splitDeliveryAddress, withoutProvince } from './address-parts';

export type DeliveryStop = {
  id: string;
  status?: string;
  deliveryMethod?: string;
  address?: string | null;
  deliveryAddress?: { address?: string } | null;
  hubAddress?: string | null;
};

export type DeliveryMove = 'up' | 'down' | 'first';

const collator = new Intl.Collator('ko', { numeric: true });

/** 주소를 견주는 낱말들. 기본 주소(시·군·구 → 동·도로명 → 번지) 뒤에 동·호수를 붙인다. */
function addressWords(order: DeliveryStop): string[] {
  const parts =
    order.deliveryMethod === 'hub'
      ? { base: order.hubAddress?.trim() ?? '', detail: null }
      : splitDeliveryAddress(order.address, order.deliveryAddress?.address);
  if (!parts?.base) return [];
  return `${withoutProvince(parts.base)} ${parts.detail ?? ''}`.trim().split(/\s+/);
}

/** 낱말마다 견준다. 한 줄로 견주면 "중리천로 20"과 "중리천로20번길"처럼 띄어쓰기가 순서를 바꾼다. */
function compareWords(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    const order = collator.compare(a[index], b[index]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/**
 * 배송 중 주문을 배송할 순서로 놓는다. 정한 순서(savedIds)가 있으면 그 순서가 먼저이고, 거기 없는 새 주문은 끝에
 * 주소순으로 붙인다. 배송 중이 아닌 주문(보류)은 받은 순서 그대로 뒤에 둔다.
 */
export function arrangeDeliveries<T extends DeliveryStop>(
  orders: readonly T[],
  savedIds: readonly string[] | null,
): T[] {
  const rank = new Map(savedIds?.map((id, index) => [id, index]));
  const last = rank.size;
  const delivering = orders
    .filter((order) => order.status === 'DELIVERING')
    .map((order) => ({ order, rank: rank.get(order.id) ?? last, words: addressWords(order) }))
    .sort((a, b) => a.rank - b.rank || compareWords(a.words, b.words))
    .map(({ order }) => order);
  return [...delivering, ...orders.filter((order) => order.status !== 'DELIVERING')];
}

/** 한 곳을 한 칸 위·아래나 맨 위로 옮긴 순서. 더 옮길 곳이 없으면 그대로다. */
export function moveDelivery(ids: readonly string[], id: string, move: DeliveryMove): string[] {
  const from = ids.indexOf(id);
  if (from === -1) return [...ids];
  const to = move === 'first' ? 0 : move === 'up' ? from - 1 : from + 1;
  if (to < 0 || to >= ids.length) return [...ids];
  const next = ids.filter((other) => other !== id);
  next.splice(to, 0, id);
  return next;
}

/** 배송 중에서 빠진(완료·보류) 주문을 지운 순서. */
export function pruneDeliveryOrder(
  savedIds: readonly string[],
  deliveringIds: readonly string[],
): string[] {
  const current = new Set(deliveringIds);
  return savedIds.filter((id) => current.has(id));
}

const STORAGE_KEY = 'greenhub:driver:delivery-order';
const listeners = new Set<() => void>();
/** 저장하지 못한 순서. 앱을 켜 둔 동안만 쓴다. 저장소에 옛 값이 남아 있어도 이 값이 먼저다. */
let unsaved: string | null = null;

function notify() {
  for (const listener of [...listeners]) listener();
}

export function subscribeDeliveryOrder(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function readDeliveryOrderSnapshot(): string | null {
  if (unsaved !== null) return unsaved;
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** 지금 순서가 저장되지 않아 앱을 닫으면 사라지는가. */
export function isDeliveryOrderUnsaved(): boolean {
  return unsaved !== null;
}

/** 이 기사의 순서. 없거나 다른 계정의 것이거나 깨졌으면 null이다(주소순). */
export function parseDeliveryOrder(raw: string | null, userId: string): string[] | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as { userId?: unknown; orderIds?: unknown } | null;
    if (saved?.userId !== userId || !Array.isArray(saved.orderIds)) return null;
    return [
      ...new Set(
        saved.orderIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ];
  } catch {
    return null;
  }
}

/** 순서를 저장한다. 저장하지 못했으면 false이고, 앱을 켜 둔 동안은 그대로 쓴다. */
export function saveDeliveryOrder(userId: string, orderIds: readonly string[]): boolean {
  const raw = JSON.stringify({ userId, orderIds });
  try {
    window.localStorage.setItem(STORAGE_KEY, raw);
    unsaved = null;
  } catch {
    unsaved = raw;
  }
  notify();
  return unsaved === null;
}

/** 순서를 지운다(로그아웃, 계정 바뀜, 주소순으로 되돌리기, 남은 배송 없음). */
export function clearDeliveryOrder(): void {
  unsaved = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 저장소가 막혀 있으면 지울 것도 없다.
  }
  notify();
}
