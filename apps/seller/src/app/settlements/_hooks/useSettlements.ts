'use client';

import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { todayKST } from '@greenhub/shared';
import { ApiError, apiJson } from '@/lib/api';
import type {
  Settlement,
  SettlementListQuery,
  SettlementListResponse,
  SettlementStatus,
  SettlementTab,
} from '../_constants';
import {
  appendSettlementPage,
  isSameSettlementQuery,
  readSettlementPage,
  settlementListPath,
} from '../_lib';

export interface UseSettlementsResult {
  today: string;

  from: string;
  setFrom: (v: string) => void;
  to: string;
  setTo: (v: string) => void;

  settlements: Settlement[];
  /** settlements·listLoading·listError가 가리키는 조회 조건. 아직 조회하지 않았으면 null. */
  listQuery: SettlementListQuery | null;
  listLoading: boolean;
  listError: string;
  /** 서버가 같은 조건의 정산이 더 있다고 알려 준 경우만 true. */
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string;

  fetchSettlements: (f?: string, t?: string, status?: SettlementStatus) => Promise<void>;
  loadMoreSettlements: () => Promise<void>;
}

export function useSettlements(activeTab: SettlementTab): UseSettlementsResult {
  const { data: session } = useSession();
  const storeId = session?.user.storeId;
  const token = session?.user.accessToken;

  const today = todayKST();
  // 기간별 조회는 이번 달 1일~오늘(한국 날짜)을 미리 채워 빈 날짜 칸(yyyy-mm-dd)으로 시작하지 않는다.
  const [from, setFrom] = useState(() => `${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [listQuery, setListQuery] = useState<SettlementListQuery | null>(null);
  const listQueryRef = useRef<SettlementListQuery | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState('');
  // 지금 보이는 목록의 조회 조건과 다음 위치. 응답을 반영할 때 함께 바꿔 더 보기가 다른 조건으로 이어지지 않게 한다.
  const pageRef = useRef<{ query: SettlementListQuery; nextCursor: string | null }>({
    query: {},
    nextCursor: null,
  });
  // 새 조회를 시작하면 늦게 도착한 이전 조회·더 보기 응답은 버린다.
  const listRequestRef = useRef(0);
  const loadingMoreRef = useRef(false);

  const fetchSettlements = useCallback(
    async (f?: string, t?: string, status?: SettlementStatus) => {
      if (!storeId || !token) return;
      const requestId = ++listRequestRef.current;
      const query: SettlementListQuery = { from: f, to: t, status };
      // 다른 조건의 목록은 새 결과를 받기 전에 비운다. 실패해도 앞 조건의 금액이 이 조건의 것처럼 남지 않는다.
      if (!isSameSettlementQuery(listQueryRef.current, query)) {
        listQueryRef.current = query;
        pageRef.current = { query, nextCursor: null };
        setListQuery(query);
        setSettlements([]);
        setHasMore(false);
      }
      setListLoading(true);
      setListError('');
      setLoadMoreError('');
      try {
        const data = await apiJson<SettlementListResponse>(
          settlementListPath(storeId, query),
          token,
        );
        if (requestId !== listRequestRef.current) return;
        const page = readSettlementPage(data);
        pageRef.current = { query, nextCursor: page.nextCursor };
        setSettlements(page.settlements);
        setHasMore(page.hasMore);
      } catch (e) {
        if (requestId !== listRequestRef.current) return;
        setListError(e instanceof ApiError ? e.message : '조회에 실패했습니다');
      } finally {
        if (requestId === listRequestRef.current) setListLoading(false);
      }
    },
    [storeId, token],
  );

  const loadMoreSettlements = useCallback(async () => {
    const { query, nextCursor } = pageRef.current;
    if (!storeId || !token || !nextCursor || loadingMoreRef.current) return;
    const requestId = listRequestRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError('');
    try {
      const data = await apiJson<SettlementListResponse>(
        settlementListPath(storeId, query, nextCursor),
        token,
      );
      if (requestId !== listRequestRef.current) return;
      const page = readSettlementPage(data);
      pageRef.current = { query, nextCursor: page.nextCursor };
      setSettlements((current) => appendSettlementPage(current, page.settlements));
      setHasMore(page.hasMore);
    } catch (e) {
      if (requestId !== listRequestRef.current) return;
      setLoadMoreError(e instanceof ApiError ? e.message : '더 불러오지 못했습니다');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [storeId, token]);

  useEffect(() => {
    if (activeTab === 'orders') fetchSettlements();
  }, [activeTab, fetchSettlements]);

  return {
    today,
    from,
    setFrom,
    to,
    setTo,
    settlements,
    listQuery,
    listLoading,
    listError,
    hasMore,
    loadingMore,
    loadMoreError,
    fetchSettlements,
    loadMoreSettlements,
  };
}
