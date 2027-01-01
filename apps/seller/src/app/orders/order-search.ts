import type { Order } from '@greenhub/shared';
import { GROUP_TABS, type OrderGroup } from './_constants';

/** 서버 전화 검색을 부르는 최소 숫자 수 — API `normalizeSellerPhoneSearch`와 같은 값 */
export const PHONE_SEARCH_MIN_DIGITS = 4;
const PHONE_SEARCH_MAX_DIGITS = 20;

/**
 * 목록 응답에는 전화번호가 없다. 검색어가 숫자·하이픈·공백·괄호·+로만 되어 있고
 * 숫자가 4~20자리면 서버 전화 검색에 보낼 숫자를 돌려준다. 아니면 null(서버 호출 안 함).
 */
export function phoneSearchDigits(query: string): string | null {
  const trimmed = query.trim();
  if (!trimmed || !/^[\d\s\-+().]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < PHONE_SEARCH_MIN_DIGITS || digits.length > PHONE_SEARCH_MAX_DIGITS) {
    return null;
  }
  return digits;
}

function compact(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/**
 * 통합 검색 한 칸 — 손님 이름·주문번호는 목록 데이터로 바로 비교하고,
 * 전화는 서버가 찾아 준 주문 id(phoneMatchIds)에 들어 있는지로 판단한다.
 * 검색어가 비어 있으면 항상 통과한다.
 */
export function matchesOrderSearch(
  order: Pick<Order, 'id' | 'buyerName' | 'orderNumber'>,
  query: string,
  phoneMatchIds?: ReadonlySet<string> | null,
): boolean {
  const q = compact(query);
  if (!q) return true;
  if (order.buyerName && compact(order.buyerName).includes(q)) return true;
  const orderNumber = order.orderNumber ?? `#${order.id.slice(-8).toUpperCase()}`;
  if (compact(orderNumber).includes(q)) return true;
  return phoneMatchIds?.has(order.id) ?? false;
}

export function filterOrdersBySearch<T extends Pick<Order, 'id' | 'buyerName' | 'orderNumber'>>(
  orders: T[],
  query: string,
  phoneMatchIds?: ReadonlySet<string> | null,
): T[] {
  if (!compact(query)) return orders;
  return orders.filter((order) => matchesOrderSearch(order, query, phoneMatchIds));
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

/**
 * 검색했는데 지금 탭의 목록이 비었을 때 할 말. 맞는 주문이 다른 탭에 있으면 그 탭과 건수를 말하고,
 * 다 찾아보지 못했으면(settled=false) null이다. "없습니다"는 다 찾아본 뒤에만 말한다.
 */
export function describeEmptySearch(
  counts: Record<OrderGroup, number>,
  activeTab: OrderGroup,
  settled: boolean,
): string | null {
  const elsewhere = GROUP_TABS.filter((tab) => tab.key !== activeTab && counts[tab.key] > 0);
  if (counts[activeTab] > 0) return '고른 날짜·조건에는 검색어와 맞는 주문이 없습니다';
  if (elsewhere.length > 0) {
    const found = elsewhere.map((tab) => `${tab.label} ${counts[tab.key].toLocaleString()}건`);
    return `다른 탭에서 찾았어요: ${found.join(', ')}`;
  }
  return settled ? '검색어와 맞는 주문이 없습니다' : null;
}
