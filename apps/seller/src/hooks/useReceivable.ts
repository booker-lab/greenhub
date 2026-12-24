'use client';

import type { RoundPackingRow, SaleRound } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type OrderOperationIssue,
  readStoreOperationIssueList,
} from '@/app/orders/[id]/operation-issues';
import type {
  Settlement,
  SettlementListQuery,
  SettlementListResponse,
} from '@/app/settlements/_constants';
import {
  appendSettlementPage,
  readSettlementPage,
  settlementListPath,
} from '@/app/settlements/_lib';
import { apiJson } from '@/lib/api';
import { buildReceivable, type Receivable, roundIdsToCheck } from '@/lib/receivable';
import { buildPackingListPath } from '@/lib/round-packing';

/** 조건에 맞는 정산을 끝까지 받는다. 일부만 더한 금액을 합계로 보이지 않기 위해서다. */
export async function fetchAllSettlements(
  storeId: string,
  token: string,
  query: SettlementListQuery,
  first?: { settlements: Settlement[]; nextCursor: string | null },
): Promise<Settlement[]> {
  let page = first;
  let all: Settlement[] = page?.settlements ?? [];
  let cursor = page?.nextCursor ?? null;
  const seen = new Set<string>();
  while (!page || cursor) {
    if (cursor) {
      if (seen.has(cursor)) throw new Error('정산 목록의 다음 쪽을 확인하지 못했습니다.');
      seen.add(cursor);
    }
    page = readSettlementPage(
      await apiJson<SettlementListResponse>(settlementListPath(storeId, query, cursor), token),
    );
    all = appendSettlementPage(all, page.settlements);
    cursor = page.nextCursor;
  }
  return all;
}

async function loadReceivable(storeId: string, token: string) {
  const [recent, issues] = await Promise.all([
    apiJson<SettlementListResponse>(settlementListPath(storeId, {}), token).then(
      readSettlementPage,
    ),
    apiJson(`/stores/${encodeURIComponent(storeId)}/operation-issues`, token).then((payload) =>
      readStoreOperationIssueList(payload, storeId),
    ),
  ]);
  let settlements = recent.settlements;
  // 최근 정산만으로는 오래전에 못 받은 돈이 빠질 수 있다. 그때만 못 받은 정산을 상태별로 끝까지 받는다.
  if (recent.hasMore) {
    const unpaid = await Promise.all(
      (['pending', 'confirmed'] as const).map((status) =>
        fetchAllSettlements(storeId, token, { status }),
      ),
    );
    settlements = unpaid.reduce(appendSettlementPage, settlements);
  }
  const rows = new Map(
    await Promise.all(
      roundIdsToCheck(settlements).map(async (roundId) => {
        const payload = await apiJson<RoundPackingRow[]>(
          buildPackingListPath(storeId, roundId),
          token,
        );
        if (!Array.isArray(payload)) throw new Error('회차 주문 응답 형식이 올바르지 않습니다.');
        return [roundId, payload] as const;
      }),
    ),
  );
  return { settlements, rows, issues };
}

interface LoadState {
  storeId: string | null;
  data: {
    settlements: Settlement[];
    rows: Map<string, RoundPackingRow[]>;
    issues: OrderOperationIssue[];
  } | null;
  error: string | null;
}

export interface UseReceivableResult {
  /** 받기 전이거나 한 번도 받지 못했으면 null이다. 0원으로 보이지 않는다. */
  receivable: Receivable | null;
  loading: boolean;
  /** 값이 있는데 error도 있으면 이전에 받은 값이다. */
  error: string | null;
  retry: () => void;
}

/**
 * 이번 회차 받을 돈. 정산·회차 주문·운영 기록을 모두 받아야 보류를 가릴 수 있으므로 하나라도 실패하면
 * 금액을 새로 정하지 않는다. version이 바뀌면(주문이 배송 완료되는 등) 다시 읽고, null인 동안은 기다린다.
 */
export function useReceivable(
  {
    rounds,
    loading: roundsLoading,
    error: roundsError,
  }: {
    rounds: readonly SaleRound[];
    loading: boolean;
    error: string | null;
  },
  version: string | null = '',
): UseReceivableResult {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const token = session?.user.accessToken ?? null;
  // 토큰이 갱신될 때마다 다시 읽지 않도록 요청할 때 읽는다.
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const ready = Boolean(storeId && token);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState<LoadState>({ storeId, data: null, error: null });

  useEffect(() => {
    void attempt;
    const accessToken = tokenRef.current;
    if (version === null || !ready || !storeId || !accessToken) return;
    let cancelled = false;
    setLoading(true);
    loadReceivable(storeId, accessToken)
      .then(
        (data) => {
          if (!cancelled) setState({ storeId, data, error: null });
        },
        (cause: unknown) => {
          if (cancelled) return;
          setState((current) => ({
            storeId,
            data: current.storeId === storeId ? current.data : null,
            error: cause instanceof Error ? cause.message : '정산 정보를 불러오지 못했습니다.',
          }));
        },
      )
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ready, storeId, attempt, version]);

  const current = state.storeId === storeId ? state : null;
  const data = current?.data ?? null;
  // 회차를 한 번도 받지 못했으면 어느 회차의 돈인지 모른다.
  const roundsUnknown = rounds.length === 0 && (roundsLoading || roundsError !== null);
  const receivable = useMemo(
    () => (data && !roundsUnknown ? buildReceivable({ rounds, ...data }) : null),
    [data, rounds, roundsUnknown],
  );
  return {
    receivable,
    loading: loading || (roundsUnknown && roundsLoading),
    error: current?.error ?? (roundsUnknown ? roundsError : null),
    retry: useCallback(() => setAttempt((value) => value + 1), []),
  };
}
