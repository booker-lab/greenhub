'use client';

import type { RoundPackingRow } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiJson } from '@/lib/api';
import { buildPackingListPath } from '@/lib/round-packing';
import { SELLER_ORDERS_POLL_INTERVAL_MS, shouldPollSellerOrders } from './useOrders.freshness';
import { readRoundDetail, type SellerSaleRound } from './useSaleRounds';

export interface RoundPacking {
  round: SellerSaleRound;
  rows: RoundPackingRow[];
}

interface PackingState {
  key: string;
  data: RoundPacking | null;
  error: string | null;
  notFound: boolean;
}

/**
 * 한 회차의 상품별 수량과 포장 목록. 화면을 켜 둔 동안 1분마다, 돌아왔을 때 바로 다시 읽어
 * 그 사이 취소된 주문을 알린다. 다시 읽기에 실패하면 이전 목록을 그대로 두고 error만 남긴다.
 */
export function useRoundPacking(roundId: string) {
  const { data: session, status } = useSession();
  const storeId = session?.user.storeId ?? null;
  const token = session?.user.accessToken ?? null;
  // 토큰이 갱신될 때마다 다시 읽지 않도록 요청할 때 읽는다.
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const ready = Boolean(storeId && token);
  const key = `${storeId}/${roundId}`;
  const [state, setState] = useState<PackingState>({
    key,
    data: null,
    error: null,
    notFound: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);

  const refresh = useCallback(async () => {
    const accessToken = tokenRef.current;
    if (!ready || !storeId || !accessToken) return;
    const requestId = ++requestIdRef.current;
    inFlightRef.current = true;
    setRefreshing(true);
    const [round, rows] = await Promise.allSettled([
      apiJson(
        `/stores/${encodeURIComponent(storeId)}/sale-rounds/${encodeURIComponent(roundId)}`,
        accessToken,
      ).then((payload) => readRoundDetail(payload, storeId, roundId)),
      apiJson<RoundPackingRow[]>(buildPackingListPath(storeId, roundId), accessToken).then(
        (payload) => {
          if (!Array.isArray(payload)) throw new Error('포장 목록 응답 형식이 올바르지 않습니다.');
          return payload;
        },
      ),
    ]);
    if (requestIdRef.current !== requestId) return;
    inFlightRef.current = false;
    setRefreshing(false);
    if (round.status === 'fulfilled' && rows.status === 'fulfilled') {
      setState({
        key,
        data: { round: round.value, rows: rows.value },
        error: null,
        notFound: false,
      });
      return;
    }
    const reason =
      round.status === 'rejected' ? round.reason : (rows as PromiseRejectedResult).reason;
    setState((current) => ({
      key,
      data: current.key === key ? current.data : null,
      error: reason instanceof Error ? reason.message : '포장 목록을 불러오지 못했어요.',
      notFound:
        round.status === 'rejected' &&
        round.reason instanceof ApiError &&
        round.reason.status === 404,
    }));
  }, [ready, storeId, roundId, key]);

  useEffect(() => {
    void refresh();
    const revalidate = () => {
      const hidden = document.visibilityState === 'hidden';
      if (shouldPollSellerOrders({ hidden, inFlight: inFlightRef.current })) void refresh();
    };
    const timer = setInterval(revalidate, SELLER_ORDERS_POLL_INTERVAL_MS);
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    return () => {
      requestIdRef.current += 1;
      inFlightRef.current = false;
      clearInterval(timer);
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
    };
  }, [refresh]);

  const current = state.key === key ? state : null;
  const noStore = status === 'authenticated' && !storeId;
  return {
    storeId,
    accessToken: token,
    data: current?.data ?? null,
    error: noStore ? '판매자 가게 정보를 확인할 수 없습니다.' : (current?.error ?? null),
    notFound: current?.notFound ?? false,
    refreshing,
    refresh,
  };
}
