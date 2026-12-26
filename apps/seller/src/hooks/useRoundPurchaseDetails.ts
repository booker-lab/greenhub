'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from '@/lib/api';
import { useTokenRef } from '../lib/use-token-ref';
import { readRoundDetail, type SellerSaleRound } from './useSaleRounds';
import { useVisibleRefresh } from './useVisibleRefresh';

export interface RoundPurchaseDetail {
  round: SellerSaleRound;
  /** 이 수량을 서버에서 읽은 시각(ms). */
  readAt: number;
}

/** 새로 읽은 결과를 합친다. 읽지 못한 회차(null)는 이전 값을 읽은 시각과 함께 그대로 둔다. */
export function mergeRoundPurchaseDetails(
  previous: readonly RoundPurchaseDetail[],
  roundIds: readonly string[],
  results: readonly (SellerSaleRound | null)[],
  readAt: number,
): RoundPurchaseDetail[] {
  return roundIds.flatMap((id, index) => {
    const round = results[index];
    if (round) return [{ round, readAt }];
    return previous.filter((detail) => detail.round.id === id);
  });
}

/**
 * 구매 목록을 보일 회차들의 상세를 읽는다. 회차 작업 잠금(useSaleRounds)을 쓰지 않는다.
 * 화면이 보이는 동안 스스로 다시 읽고, 토큰 갱신만으로는 다시 읽지 않는다.
 * version을 바꾸면 바로 다시 읽는다. 다시 읽는 동안은 이전 값을 그대로 둔다.
 */
export function useRoundPurchaseDetails(
  storeId: string | null,
  token: string | null,
  roundIds: readonly string[],
  version = '',
) {
  const { tokenRef, hasToken } = useTokenRef(token);
  const idsKey = roundIds.join(',');
  const [details, setDetails] = useState<RoundPurchaseDetail[]>([]);
  const [failed, setFailed] = useState(false);
  const detailsRef = useRef<RoundPurchaseDetail[]>([]);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!storeId || !hasToken) return;
    const currentRequestId = ++requestId.current;
    const ids = idsKey ? idsKey.split(',') : [];
    const results = await Promise.all(
      ids.map(async (id) => {
        try {
          const path = `/stores/${encodeURIComponent(storeId)}/sale-rounds/${encodeURIComponent(id)}`;
          return readRoundDetail(await apiJson(path, tokenRef.current), storeId, id);
        } catch {
          return null;
        }
      }),
    );
    if (requestId.current !== currentRequestId) return;
    const next = mergeRoundPurchaseDetails(detailsRef.current, ids, results, Date.now());
    detailsRef.current = next;
    setDetails(next);
    setFailed(next.length < ids.length);
  }, [storeId, hasToken, idsKey, tokenRef]);

  useEffect(() => {
    void version;
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load, version]);
  useVisibleRefresh(load);

  return { details, failed, retry: load };
}
