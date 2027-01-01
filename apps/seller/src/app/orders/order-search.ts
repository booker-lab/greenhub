import type { Order } from '@greenhub/shared';

/** 서버 검색을 부르는 글자 수(띄어쓰기를 뺀 최소, 전체 최대) — API `seller-order-search.ts`와 같은 값 */
const SERVER_SEARCH_MIN_LENGTH = 2;
const SERVER_SEARCH_MAX_LENGTH = 50;

/**
 * 목록 응답에는 전화번호와 주소가 없어 서버가 견준다. 서버에 보낼 검색어를 돌려주고,
 * 한 글자이거나(쉼표는 세지 않는다) 너무 길면 null(서버 호출 안 함)이다.
 */
export function serverSearchQuery(query: string): string | null {
  const trimmed = query.trim();
  if (compact(trimmed).replace(/,/g, '').length < SERVER_SEARCH_MIN_LENGTH) return null;
  return trimmed.length > SERVER_SEARCH_MAX_LENGTH ? null : trimmed;
}

function compact(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/** 검색 중인지. 빈칸만 있으면 검색이 아니다. */
export const isOrderSearch = (query: string): boolean => compact(query) !== '';

/**
 * 통합 검색 한 칸 — 손님 이름·주문번호는 목록 데이터로 바로 비교하고,
 * 전화번호와 주소는 서버가 찾아 준 주문 id(serverMatchIds)에 들어 있는지로 판단한다.
 * 검색어가 비어 있으면 항상 통과한다.
 */
export function matchesOrderSearch(
  order: Pick<Order, 'id' | 'buyerName' | 'orderNumber'>,
  query: string,
  serverMatchIds?: ReadonlySet<string> | null,
): boolean {
  const q = compact(query);
  if (!q) return true;
  if (order.buyerName && compact(order.buyerName).includes(q)) return true;
  const orderNumber = order.orderNumber ?? `#${order.id.slice(-8).toUpperCase()}`;
  if (compact(orderNumber).includes(q)) return true;
  return serverMatchIds?.has(order.id) ?? false;
}

export function filterOrdersBySearch<T extends Pick<Order, 'id' | 'buyerName' | 'orderNumber'>>(
  orders: T[],
  query: string,
  serverMatchIds?: ReadonlySet<string> | null,
): T[] {
  if (!isOrderSearch(query)) return orders;
  return orders.filter((order) => matchesOrderSearch(order, query, serverMatchIds));
}

/**
 * "맞는 주문이 없다"고 말해도 되는지. 아직 읽는 중이거나 하나라도 읽지 못했으면 없는 것이 아니라 모르는 것이다.
 */
export function canSayNoOrders({
  found,
  loading,
  readFailed,
  archiveSearch,
  search,
}: {
  found: number;
  loading: boolean;
  /** 주문 목록이나 끝난 주문을 읽지 못했다. */
  readFailed: boolean;
  /** 검색 중이면 끝난 주문에서 찾는 일의 상태. */
  archiveSearch: ArchiveSearchState;
  /** 검색 중이면 전화번호·주소 검색의 상태. */
  search: { searching: boolean; error: boolean } | null;
}): boolean {
  const archiveKnown = archiveSearch === 'off' || archiveSearch === 'done';
  return (
    found === 0 && !loading && !readFailed && archiveKnown && !search?.searching && !search?.error
  );
}

/** 완료·취소한 주문에서 찾는 일의 상태. off는 따로 찾을 것이 없는 때(검색하지 않음, 회차를 골라 모두 받음)다. */
export type ArchiveSearchState = 'off' | 'searching' | 'failed' | 'done';

export function readArchiveSearch(
  needed: boolean,
  archive: { loaded: boolean; hasMore: boolean; loading: boolean; error: string | null },
): ArchiveSearchState {
  if (!needed) return 'off';
  if (archive.error !== null) return 'failed';
  return archive.loaded && !archive.hasMore && !archive.loading ? 'done' : 'searching';
}
