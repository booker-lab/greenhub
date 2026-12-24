'use client';

import { useSession } from 'next-auth/react';
import { useRef, useState } from 'react';
import { apiJson } from '@/lib/api';
import { useAdminOrderCommands } from './useAdmin.commerce';
import {
  buildOrderSearchRequest,
  normalizeOrderSearchQuery,
  type OrderSearchResult,
  readOrderSearchResult,
} from './useAdmin.orderSearch.read';

const SEARCH_ERROR = '주문 검색 중 오류 발생';

/**
 * 어드민 주문 검색. 한 번에 최근 주문 500건까지 읽으므로 글자마다가 아니라 찾기를 눌렀을 때만 보낸다.
 * 검색어와 결과는 이 화면의 메모리에만 있다. 환불 뒤에는 마지막 검색어로 다시 찾아 상태를 맞춘다.
 */
export function useAdminOrderSearch() {
  const { data: session, status } = useSession();
  const token = session?.user.accessToken;
  const [result, setResult] = useState<OrderSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const lastQuery = useRef<string | null>(null);

  /** 보냈으면 오류(성공은 null)를, 검색어가 짧아 보내지 않았으면 null을 돌려준다. */
  const search = async (input: string): Promise<string | null> => {
    const query = normalizeOrderSearchQuery(input);
    if (!query || !token) return null;
    // 다른 검색어로 찾는 동안 이전 결과를 새 결과로 착각하지 않게 비운다.
    if (query !== lastQuery.current) setResult(null);
    lastQuery.current = query;
    seq.current += 1;
    const current = seq.current;
    setLoading(true);
    setError(null);
    try {
      const { path, init } = buildOrderSearchRequest(query);
      const next = readOrderSearchResult(await apiJson(path, token, init));
      if (current === seq.current) setResult(next);
      return null;
    } catch {
      if (current === seq.current) setError(SEARCH_ERROR);
      return SEARCH_ERROR;
    } finally {
      if (current === seq.current) setLoading(false);
    }
  };

  const reload = () => search(lastQuery.current ?? '');
  const commands = useAdminOrderCommands(token, reload);

  return {
    ready: status !== 'loading' && Boolean(token),
    result,
    loading,
    error,
    search,
    reload,
    ...commands,
  };
}
