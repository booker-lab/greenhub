// 어드민 주문 검색의 요청 만들기·응답 읽기·결과 문장 — 순수 함수(vitest에서 '@/' alias 없이 검증한다).
// 계약은 docs/specs/api/admin.md §5 `POST /admin/orders/search`다.
// 이름·전화가 주소와 접속 기록에 남지 않도록 검색어는 본문으로만 보내고, 주소·저장소·콘솔에 쓰지 않는다.

import {
  ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH,
  type AdminOrderRow,
  type AdminOrderSearchResult,
} from '@greenhub/shared';
import type { AdminOrder } from './useAdmin.types';

export const ADMIN_ORDER_SEARCH_PATH = '/admin/orders/search';
export const ADMIN_ORDER_SEARCH_MIN_LENGTH = 2;
export { ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH };

/** 띄어쓰기를 뺀 두 글자부터 보낸다. 짧거나 너무 길면 null(보내지 않음)이다. */
export function normalizeOrderSearchQuery(input: string): string | null {
  const query = input.trim();
  if (query.replace(/\s/g, '').length < ADMIN_ORDER_SEARCH_MIN_LENGTH) return null;
  return query.length <= ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH ? query : null;
}

export function buildOrderSearchRequest(query: string): { path: string; init: RequestInit } {
  return {
    path: ADMIN_ORDER_SEARCH_PATH,
    init: { method: 'POST', body: JSON.stringify({ query }) },
  };
}

export type OrderSearchResult = Omit<AdminOrderSearchResult, 'orders'> & { orders: AdminOrder[] };

/** 목록 화면이 쓰는 주문 모양으로 맞춘다(없는 값을 null 대신 비움으로 쓴다). */
function toAdminOrder(row: AdminOrderRow): AdminOrder {
  return {
    ...row,
    deliveryMethod: row.deliveryMethod ?? '',
    schemaVersion: row.schemaVersion ?? undefined,
  };
}

/** 응답 모양이 다르면 던진다. 읽지 못한 것을 "없음"으로 보이지 않게 한다. */
export function readOrderSearchResult(body: unknown): OrderSearchResult {
  const value = body as Partial<AdminOrderSearchResult> | null;
  if (!value || !Array.isArray(value.orders) || typeof value.truncated !== 'boolean') {
    throw new Error('주문 검색 응답을 확인할 수 없습니다.');
  }
  return {
    orders: value.orders.map(toAdminOrder),
    moreMatches: value.moreMatches === true,
    searchedCount: typeof value.searchedCount === 'number' ? value.searchedCount : 0,
    oldestSearchedAt: value.oldestSearchedAt ?? null,
    truncated: value.truncated,
  };
}
