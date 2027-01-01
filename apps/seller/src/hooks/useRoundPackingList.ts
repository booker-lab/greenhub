'use client';

import type { RoundPackingRow } from '@greenhub/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from '@/lib/api';
import { buildPackingListPath } from '@/lib/round-labels';
import { useTokenRef } from '@/lib/use-token-ref';
import { useVisibleRefresh } from './useVisibleRefresh';

/**
 * 회차 포장 목록을 읽는다. 화면을 켜 둔 동안 스스로 다시 읽어 그사이 취소된 주문이 라벨에서 빠지게 한다.
 * 다시 읽지 못하면 앞서 읽은 목록을 그대로 둔다. 한 번도 읽지 못했을 때만 `failed`다.
 */
export function useRoundPackingList(
  storeId: string | null | undefined,
  token: string | null | undefined,
  roundId: string,
) {
  const { tokenRef, hasToken } = useTokenRef(token);
  const [rows, setRows] = useState<RoundPackingRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    if (!storeId || !hasToken) return;
    const currentRequestId = ++requestId.current;
    try {
      const next = await apiJson<RoundPackingRow[]>(
        buildPackingListPath(storeId, roundId),
        tokenRef.current,
      );
      if (requestId.current !== currentRequestId) return;
      setRows(next);
      setFailed(false);
    } catch {
      if (requestId.current === currentRequestId) setFailed(true);
    }
  }, [storeId, hasToken, roundId, tokenRef]);

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);
  useVisibleRefresh(load);

  const retry = useCallback(() => {
    setFailed(false);
    void load();
  }, [load]);

  return { rows, failed: failed && rows === null, retry };
}
