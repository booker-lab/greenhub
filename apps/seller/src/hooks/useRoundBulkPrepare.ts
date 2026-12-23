'use client';

import type { Order } from '@greenhub/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type BulkPrepareOutcome,
  type BulkPrepareTarget,
  listBulkPrepareTargets,
  runBulkPrepare,
} from '@/lib/round-orders';
import { requestOrderStatusChange } from './useOrderStatusUpdate';

export interface RoundBulkPrepare {
  /** 준비 시작을 보낼 결제 완료 주문. */
  targets: BulkPrepareTarget[];
  confirming: boolean;
  openConfirm: () => void;
  closeConfirm: () => void;
  progress: { done: number; total: number } | null;
  running: boolean;
  outcomes: BulkPrepareOutcome[] | null;
  start: () => Promise<void>;
}

/**
 * 한 회차의 결제 완료 주문을 한꺼번에 준비 시작한다. 회차 상세와 오늘 화면이 함께 쓴다.
 * 확인창을 거쳐 주문마다 기존 단건 요청을 차례로 보낸다.
 */
export function useRoundBulkPrepare({
  storeId,
  accessToken,
  roundOrders,
  onDone,
}: {
  storeId: string | null;
  accessToken: string | null;
  /** 이 회차의 주문만 넘긴다. */
  roundOrders: readonly Order[];
  /** 요청을 모두 보낸 뒤(성공·실패 상관없이) 목록을 다시 받는다. */
  onDone: () => void;
}): RoundBulkPrepare {
  const tokenRef = useRef<string | null>(accessToken);
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcomes, setOutcomes] = useState<BulkPrepareOutcome[] | null>(null);
  // 방금 준비 시작한 주문 — 목록을 다시 받기 전에 같은 주문을 또 보내지 않게 대상에서 뺀다.
  const [preparedIds, setPreparedIds] = useState<ReadonlySet<string>>(() => new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    tokenRef.current = accessToken;
  }, [accessToken]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const targets = useMemo(
    () => listBulkPrepareTargets(roundOrders).filter((target) => !preparedIds.has(target.id)),
    [roundOrders, preparedIds],
  );
  const running = progress !== null;

  const start = async () => {
    if (!storeId || running || targets.length === 0) return;
    const batch = targets;
    setConfirming(false);
    setOutcomes(null);
    setProgress({ done: 0, total: batch.length });
    const results = await runBulkPrepare(
      batch,
      (orderId) => {
        const token = tokenRef.current;
        if (!token) throw new Error('로그인 정보를 확인할 수 없어요. 다시 로그인해 주세요.');
        // 단건 상세의 회차 주문 준비 시작과 같은 요청(preparedAt 없이 PREPARING).
        return requestOrderStatusChange(storeId, orderId, token, 'PREPARING');
      },
      {
        onProgress: (done, total) => {
          if (mountedRef.current) setProgress({ done, total });
        },
        shouldContinue: () => mountedRef.current,
      },
    );
    if (!mountedRef.current) return;
    setPreparedIds((current) => {
      const next = new Set(current);
      for (const outcome of results) if (outcome.ok) next.add(outcome.id);
      return next;
    });
    setProgress(null);
    setOutcomes(results);
    onDone();
  };

  return {
    targets,
    confirming,
    openConfirm: () => setConfirming(true),
    closeConfirm: () => setConfirming(false),
    progress,
    running,
    outcomes,
    start,
  };
}
