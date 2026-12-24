'use client';

import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAllSettlements } from '@/hooks/useReceivable';
import type { Settlement } from '../_constants';

interface PeriodState {
  key: string;
  settlements: Settlement[] | null;
  error: string | null;
}

/** 기간의 정산을 끝까지 받는다. 기간이 바뀌면 이전 기간의 값은 보이지 않는다. */
export function usePeriodSettlements(from: string, to: string) {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const token = session?.user.accessToken ?? null;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const ready = Boolean(storeId && token);
  const key = `${storeId}/${from}/${to}`;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PeriodState>({ key: '', settlements: null, error: null });

  useEffect(() => {
    void attempt;
    const accessToken = tokenRef.current;
    if (!ready || !storeId || !accessToken) return;
    let cancelled = false;
    setState({ key, settlements: null, error: null });
    fetchAllSettlements(storeId, accessToken, { from, to }).then(
      (settlements) => {
        if (!cancelled) setState({ key, settlements, error: null });
      },
      (cause: unknown) => {
        if (cancelled) return;
        setState({
          key,
          settlements: null,
          error: cause instanceof Error ? cause.message : '정산을 불러오지 못했습니다.',
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ready, storeId, key, from, to, attempt]);

  const current = state.key === key ? state : null;
  return {
    settlements: current?.settlements ?? null,
    error: current?.error ?? null,
    loading: !current?.settlements && !current?.error,
    retry: useCallback(() => setAttempt((value) => value + 1), []),
  };
}
