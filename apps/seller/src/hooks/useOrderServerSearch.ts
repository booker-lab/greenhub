'use client';

import type { Order } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useEffect, useMemo, useState } from 'react';
import { type ApiRequestOptions, apiJson } from '@/lib/api';
import { buildSellerOrdersPath } from './useOrders.recovery';

const DEBOUNCE_MS = 300;
/** 본문으로 보내지만 조회다. 손님과 통화하며 기다릴 수 있는 만큼만 기다린다. */
const SEARCH_TIMEOUT_MS = 10_000;

/**
 * 전화번호·주소 검색 요청 — 두 값이 URL·접속 로그에 남지 않도록 POST 본문으로만 보낸다.
 * 경로에는 매장 id만 들어가고, 실패해도 다른 방식으로 다시 보내지 않는다.
 */
export function buildOrderSearchRequest(
  storeId: string,
  query: string,
): { path: string; init: ApiRequestOptions } {
  return {
    path: `${buildSellerOrdersPath(storeId)}/search`,
    init: { method: 'POST', body: JSON.stringify({ query }), timeoutMs: SEARCH_TIMEOUT_MS },
  };
}

interface SearchState {
  key: string | null;
  orders: Order[] | null;
  error: boolean;
}

/**
 * 판매자 주문 목록의 전화번호·주소 검색 — 목록 응답에는 두 값이 없으므로 서버가 견줘 맞는 자기 매장 주문만
 * 받는다. 아직 받지 않은 끝난 주문도 들어 있다. query가 null이면 호출하지 않는다.
 */
export function useOrderServerSearch(storeId: string | null, query: string | null) {
  const { data: session } = useSession();
  const token = session?.user.accessToken;
  // 다시 찾기를 누를 때마다 늘어 같은 검색어도 새 검색이 된다.
  const [attempt, setAttempt] = useState(0);
  const key = storeId && token && query ? `${attempt}:${storeId}:${query}` : null;
  const [state, setState] = useState<SearchState>({ key: null, orders: null, error: false });

  useEffect(() => {
    if (!key || !storeId || !token || !query) return;
    let active = true;
    const timer = setTimeout(() => {
      const { path, init } = buildOrderSearchRequest(storeId, query);
      apiJson<Order[]>(path, token, init)
        .then((payload) => {
          if (!active) return;
          if (!Array.isArray(payload)) throw new Error('주문 검색 응답 형식이 올바르지 않습니다.');
          setState({ key, orders: payload, error: false });
        })
        .catch(() => {
          if (active) setState({ key, orders: null, error: true });
        });
    }, DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, storeId, token, query]);

  // 이전 검색어의 결과는 현재 검색어에 쓰지 않는다.
  const current = key !== null && state.key === key;
  const orders = current ? state.orders : null;
  const matchIds = useMemo(
    () => (orders ? new Set(orders.map((order) => order.id)) : null),
    [orders],
  );
  return {
    orders,
    matchIds,
    searching: key !== null && !current,
    error: current && state.error,
    retry: () => setAttempt((count) => count + 1),
  };
}
