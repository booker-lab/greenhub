import type { Order, SaleType } from '@greenhub/shared';
import { isCancellationStopped } from '../../lib/order-cancellation';
import {
  type DateGroup,
  type DateRangePreset,
  type GroupConfigMap,
  getDateRange,
  getOrderDate,
  groupOrdersByDate,
  LIST_TABS,
  type OrderGroup,
  type OrderListScope,
  type OrderListTab,
  STATUS_GROUP_MAP,
  scopeIncludesGroup,
} from './_constants';
import {
  getOrderPriorityCounts,
  type OrderPriorityCounts,
  shouldShowActionRequiredOrder,
} from './order-priority';
import { filterOrdersBySearch, isOrderSearch } from './order-search';

/** IN_DELIVERY 탭 하위 필터 — page의 subFilter state와 동일한 vocabulary */
export type InDeliverySubFilter = 'ALL' | 'DELIVERING' | 'HUB_ARRIVED';

/** 이름·전화·주문번호 통합 검색 — 전화는 서버가 찾아 준 주문 id 집합으로 전달한다 */
export interface OrdersSearch {
  query: string;
  serverMatchIds?: ReadonlySet<string> | null;
}

export interface OrdersListFilter {
  activeTab: OrderListScope;
  subFilter: InDeliverySubFilter;
  heldOnly: boolean;
  dateRange: { from: Date; to: Date } | null;
  groupConfigMap?: GroupConfigMap;
}

export interface OrdersViewModelInput {
  orders: Order[];
  saleType: SaleType;
  activeTab: OrderListScope;
  subFilter: InDeliverySubFilter;
  heldOnly: boolean;
  datePreset: DateRangePreset;
  customFrom: string;
  customTo: string;
  groupConfigMap?: GroupConfigMap;
  search?: OrdersSearch;
}

export interface OrdersViewModel {
  saleTypeOrders: Order[];
  priorityCounts: OrderPriorityCounts;
  scopedGroupCounts: Record<OrderGroup, number>;
  customInvalid: boolean;
  dateRange: { from: Date; to: Date } | null;
  groupProductIds: string[];
  filteredOrders: Order[];
  groupedOrders: DateGroup[];
}

/**
 * PHASE_1_INPUT_DERIVATION — fetch boundary 이전 순수 계산.
 * useGroupConfigs(productIds)가 fetch에 필요하므로 raw orders를 saleType으로
 * 한 번만 scope하고, 같은 참조에서 group fetch용 productIds를 함께 파생한다.
 * 반환된 saleTypeOrders 참조를 PHASE_2에 그대로 전달하면 scope 중복이 없다.
 */
export interface OrdersFetchInput {
  saleTypeOrders: Order[];
  groupProductIds: string[];
}

/**
 * PHASE_2_VIEW_MODEL — fetch boundary 이후 순수 계산 입력.
 * saleTypeOrders는 PHASE_1이 반환한 동일 참조를 전달한다. saleType은
 * 재-scope용이 아니라 resolveOrdersDateRange(normal/group 분기)용이다.
 */
export interface OrdersScopedViewInput {
  saleTypeOrders: Order[];
  saleType: SaleType;
  activeTab: OrderListScope;
  subFilter: InDeliverySubFilter;
  heldOnly: boolean;
  datePreset: DateRangePreset;
  customFrom: string;
  customTo: string;
  groupConfigMap?: GroupConfigMap;
  search?: OrdersSearch;
}

/** PHASE_2 출력 — 뱃지/목록/그룹핑 렌더 데이터 (fetch input 제외). */
export interface OrdersScopedView {
  priorityCounts: OrderPriorityCounts;
  scopedGroupCounts: Record<OrderGroup, number>;
  customInvalid: boolean;
  dateRange: { from: Date; to: Date } | null;
  filteredOrders: Order[];
  groupedOrders: DateGroup[];
}

function updatedMillis(order: Order): number {
  // 목록 투영에 updatedAt이 빠질 수 있어 없으면 0으로 본다.
  const value = Date.parse(order.updatedAt ?? '');
  return Number.isNaN(value) ? 0 : value;
}

/**
 * 진행 중 주문 목록과 끝난 주문 페이지를 합친다. 두 목록을 받은 시각이 달라 같은 주문이
 * 양쪽에 있을 수 있다(진행 중일 때 받고, 끝난 뒤 끝난 주문 페이지에도 들어옴). 같은 주문은 한 번만,
 * 더 최근에 바뀐 쪽(updatedAt)으로 남긴다. 같으면 진행 중 목록 쪽을 쓴다. 순서는 진행 중 → 끝난 주문.
 */
export function mergeActiveAndArchivedOrders(active: Order[], archived: Order[]): Order[] {
  if (archived.length === 0) return active;
  const archivedById = new Map(archived.map((order) => [order.id, order]));
  const merged = active.map((order) => {
    const other = archivedById.get(order.id);
    if (!other) return order;
    archivedById.delete(order.id);
    return updatedMillis(other) > updatedMillis(order) ? other : order;
  });
  return [...merged, ...archived.filter((order) => archivedById.has(order.id))];
}

/** 회차 필터(`?round=`) — 지정하면 그 회차 주문만 남긴다. 없으면 입력 그대로. */
export function filterOrdersByRound(orders: Order[], roundId: string | null): Order[] {
  if (!roundId) return orders;
  return orders.filter((order) => order.roundId === roundId);
}

/** 판매 유형 1차 분기 — 일반은 group 제외, 공구는 group만 */
export function filterBySaleType(orders: Order[], saleType: SaleType): Order[] {
  return orders.filter((order) =>
    saleType === 'group' ? order.saleType === 'group' : order.saleType !== 'group',
  );
}

/** 탭 뱃지 집계 — 표시 목록과 동일한 판매 유형 scope로 집계한다 */
export function countOrdersByGroup(orders: Order[]): Record<OrderGroup, number> {
  const result: Record<OrderGroup, number> = {
    ACTION_REQUIRED: 0,
    WAITING: 0,
    IN_DELIVERY: 0,
    DONE: 0,
    CANCELLED: 0,
  };
  for (const order of orders) {
    result[STATUS_GROUP_MAP[order.status]] += 1;
  }
  return result;
}

/** 직접 입력 범위 유효성 — 시작일이 종료일보다 늦으면 true */
export function isCustomRangeInvalid(
  preset: DateRangePreset,
  customFrom: string,
  customTo: string,
): boolean {
  return preset === 'custom' && !!customFrom && !!customTo && customFrom > customTo;
}

/** 날짜 범위 계산 — 공구 토글은 날짜 필터 칩 미노출이므로 범위 자체를 만들지 않는다 */
export function resolveOrdersDateRange(
  saleType: SaleType,
  preset: DateRangePreset,
  tab: OrderListScope,
  customFrom = '',
  customTo = '',
): { from: Date; to: Date } | null {
  return saleType === 'normal' ? getDateRange(preset, tab, customFrom, customTo) : null;
}

/** 공구 토글일 때만 표시 후보 productId를 모아 groupProductConfig 일괄 fetch에 사용 */
export function collectGroupProductIds(
  saleTypeOrders: Order[],
  saleType: SaleType,
  activeTab: OrderListScope,
): string[] {
  if (saleType !== 'group') return [];
  return saleTypeOrders
    .filter((order) => scopeIncludesGroup(activeTab, STATUS_GROUP_MAP[order.status]))
    .map((order) => order.productId);
}

/**
 * 표시 목록 필터 — 입력 순서 유지.
 * requestedDeliveryDate = null(공동구매 등)은 제외하지 않고 "날짜 미정"으로 내려보낸다 (T6).
 */
export function filterOrdersForView(saleTypeOrders: Order[], filter: OrdersListFilter): Order[] {
  const { activeTab, subFilter, heldOnly, dateRange, groupConfigMap } = filter;
  return saleTypeOrders.filter((order) => {
    if (!scopeIncludesGroup(activeTab, STATUS_GROUP_MAP[order.status])) return false;
    if (
      heldOnly &&
      (activeTab === 'ACTION_REQUIRED' || activeTab === 'TODO') &&
      !shouldShowActionRequiredOrder(order.status, heldOnly)
    ) {
      return false;
    }
    if (activeTab === 'IN_DELIVERY' && subFilter !== 'ALL' && order.status !== subFilter) {
      return false;
    }
    if (dateRange) {
      const d = getOrderDate(order, activeTab, groupConfigMap);
      if (d && (d < dateRange.from || d > dateRange.to)) return false;
    }
    return true;
  });
}

/** 날짜 그룹 섹션용 파생 데이터 */
export function groupFilteredOrdersByDate(
  filteredOrders: Order[],
  tab: OrderListScope,
  groupConfigMap?: GroupConfigMap,
): DateGroup[] {
  return groupOrdersByDate(filteredOrders, tab, groupConfigMap);
}

/**
 * 배송 보류와 멈춘 취소를 날짜 묶음에서 꺼내 맨 위에 둘 목록으로 나눈다. 남은 주문의 순서와 묶음은 그대로다.
 * 두 결과를 합치면 받은 주문과 같다(빠지거나 두 번 나오는 주문이 없다).
 */
export function splitProblemOrders(groups: readonly DateGroup[]): {
  problems: Order[];
  groups: DateGroup[];
} {
  const isProblem = (order: Order) =>
    order.status === 'DELIVERY_HELD' || isCancellationStopped(order);
  return {
    problems: groups.flatMap((group) => group.orders.filter(isProblem)),
    groups: groups
      .map((group) => ({ ...group, orders: group.orders.filter((order) => !isProblem(order)) }))
      .filter((group) => group.orders.length > 0),
  };
}

export interface TabGroup {
  tab: OrderListTab;
  label: string;
  orders: Order[];
}

/** 검색 결과를 어느 탭의 주문인지로 묶는다. 탭 순서를 따르고, 묶음 안에서는 받은 순서 그대로다. */
export function groupOrdersByTab(orders: readonly Order[]): TabGroup[] {
  return LIST_TABS.map(({ key, label, groups }) => ({
    tab: key,
    label,
    orders: orders.filter((order) => groups.includes(STATUS_GROUP_MAP[order.status])),
  })).filter((group) => group.orders.length > 0);
}

/** page의 파생 계산 전체를 같은 순서로 조합한다 */
export function deriveOrdersFetchInput(
  orders: Order[],
  saleType: SaleType,
  activeTab: OrderListScope,
): OrdersFetchInput {
  const saleTypeOrders = filterBySaleType(orders, saleType);
  return {
    saleTypeOrders,
    groupProductIds: collectGroupProductIds(saleTypeOrders, saleType, activeTab),
  };
}

/**
 * PHASE_2 — 이미 scope된 동일 참조에서 counts와 filtered를 함께 파생한다.
 * 뱃지와 목록이 서로 다른 scope 배열에서 계산되는 구조적 불일치가 불가능하다.
 * 검색 중에는 탭·상태·날짜 조건을 쓰지 않고 모든 탭에서 찾는다(목록은 groupOrdersByTab으로 묶는다).
 * 업무 우선순위 집계는 검색과 무관한 판매 유형 전체 기준이다(우선순위 진입 시 검색을 비운다).
 */
export function buildOrdersScopedViewModel(input: OrdersScopedViewInput): OrdersScopedView {
  const {
    saleTypeOrders,
    saleType,
    activeTab,
    subFilter,
    heldOnly,
    datePreset,
    customFrom,
    customTo,
    groupConfigMap,
    search,
  } = input;
  const dateRange = resolveOrdersDateRange(saleType, datePreset, activeTab, customFrom, customTo);
  const searchedOrders = search
    ? filterOrdersBySearch(saleTypeOrders, search.query, search.serverMatchIds)
    : saleTypeOrders;
  const filteredOrders =
    search && isOrderSearch(search.query)
      ? searchedOrders
      : filterOrdersForView(searchedOrders, {
          activeTab,
          subFilter,
          heldOnly,
          dateRange,
          groupConfigMap,
        });
  return {
    priorityCounts: getOrderPriorityCounts(saleTypeOrders),
    scopedGroupCounts: countOrdersByGroup(searchedOrders),
    customInvalid: isCustomRangeInvalid(datePreset, customFrom, customTo),
    dateRange,
    filteredOrders,
    groupedOrders: groupFilteredOrdersByDate(filteredOrders, activeTab, groupConfigMap),
  };
}

/**
 * 단일 진입 조합 — PHASE_1 + PHASE_2를 같은 saleTypeOrders 참조로 연결한다.
 * fetch가 필요 없는 테스트/단순 호출용. page는 hook 경계 때문에 두 함수를
 * 직접 순서대로 호출하고, 이 함수는 그 조합과 동일함을 보장한다.
 */
export function buildOrdersViewModel(input: OrdersViewModelInput): OrdersViewModel {
  const {
    orders,
    saleType,
    activeTab,
    subFilter,
    heldOnly,
    datePreset,
    customFrom,
    customTo,
    groupConfigMap,
    search,
  } = input;
  const fetchInput = deriveOrdersFetchInput(orders, saleType, activeTab);
  const scoped = buildOrdersScopedViewModel({
    saleTypeOrders: fetchInput.saleTypeOrders,
    saleType,
    activeTab,
    subFilter,
    heldOnly,
    datePreset,
    customFrom,
    customTo,
    groupConfigMap,
    search,
  });
  return {
    saleTypeOrders: fetchInput.saleTypeOrders,
    groupProductIds: fetchInput.groupProductIds,
    ...scoped,
  };
}
