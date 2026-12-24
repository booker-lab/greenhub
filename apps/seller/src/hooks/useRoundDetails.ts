'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiJson } from '@/lib/api';
import { readRoundDetail, type SellerSaleRound } from './useSaleRounds';

interface RoundDetailsResult {
  key: string;
  details: SellerSaleRound[];
  failed: boolean;
}

/**
 * 회차 여러 개의 상세(상품별 수량)를 직접 읽는다. 회차 작업 잠금(useSaleRounds)을 쓰지 않아
 * 토큰 갱신으로 다시 읽을 때도 이전 읽기와 부딪히지 않는다.
 * version을 바꾸면 다시 읽는다. 다시 읽는 동안은 이전 값을 그대로 둔다.
 */
export function useRoundDetails(
  storeId: string | null,
  token: string | null,
  roundIds: readonly string[],
  version = '',
) {
  const idsKey = roundIds.join(',');
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<RoundDetailsResult>({
    key: '',
    details: [],
    failed: false,
  });

  useEffect(() => {
    void version;
    void attempt;
    if (!storeId || !token) return;
    let cancelled = false;
    const ids = idsKey ? idsKey.split(',') : [];
    void (async () => {
      const results = await Promise.allSettled(
        ids.map(async (id) =>
          readRoundDetail(
            await apiJson(
              `/stores/${encodeURIComponent(storeId)}/sale-rounds/${encodeURIComponent(id)}`,
              token,
            ),
            storeId,
            id,
          ),
        ),
      );
      if (cancelled) return;
      setResult({
        key: idsKey,
        details: results.flatMap((entry) => (entry.status === 'fulfilled' ? [entry.value] : [])),
        failed: results.some((entry) => entry.status === 'rejected'),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [idsKey, storeId, token, version, attempt]);

  return {
    details: result.details,
    failed: result.failed,
    loaded: result.key === idsKey,
    retry: useCallback(() => setAttempt((current) => current + 1), []),
  };
}
