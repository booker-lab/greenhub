'use client';

import type { OperationIssueActionType } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useVisibleRefresh } from '@/hooks/useVisibleRefresh';
import { apiJson } from '@/lib/api';
import {
  countUnreadableOperationIssues,
  getAllowedOperationAction,
  type OrderOperationIssue,
  RESEND_SMS_NOT_SENT_MESSAGE,
  readOperationIssue,
  readOperationIssueList,
} from '../operation-issues';

interface UseOrderOperationsResult {
  issues: OrderOperationIssue[];
  /** 형식이 깨져 보일 수 없는 기록 수 */
  unreadableCount: number;
  loading: boolean;
  /** 이 주문의 기록을 한 번이라도 읽었는지. false면 빈 목록은 "없음"이 아니라 모르는 것이다. */
  hasLoaded: boolean;
  actionIssueId: string | null;
  error: string | null;
  reload: () => Promise<void>;
  /** 진행 표시와 조치 오류를 건드리지 않고 다시 읽는다. 읽지 못하면 이전 기록을 둔다. */
  refreshQuietly: () => Promise<void>;
  executeAction: (issue: OrderOperationIssue) => Promise<void>;
}

function readExpectedIssue(
  payload: unknown,
  expected: { storeId: string; orderId: string; issueId: string },
) {
  const issue = readOperationIssue(payload);
  if (
    !issue ||
    issue.id !== expected.issueId ||
    issue.storeId !== expected.storeId ||
    issue.orderId !== expected.orderId
  ) {
    throw new Error('운영 기록 응답이 현재 주문과 일치하지 않습니다.');
  }
  return issue;
}

/**
 * 한 주문의 운영 기록. 화면이 보이는 동안 1분마다, 화면에 돌아오면 바로 조용히 다시 읽는다.
 * 조치는 주문 상태도 바꾸므로(환불 재시도가 취소까지 끝냄) 끝나면 성공·실패와 상관없이 onActionSettled를 부른다.
 */
export function useOrderOperations(
  storeId: string | null,
  orderId: string,
  onActionSettled?: () => void,
): UseOrderOperationsResult {
  const { data: session } = useSession();
  const token = session?.user.accessToken ?? '';
  const [issues, setIssues] = useState<OrderOperationIssue[]>([]);
  const [unreadableCount, setUnreadableCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [actionIssueId, setActionIssueId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // 읽기를 시작한 순서와, 그 가운데 더는 반영하지 않을 마지막 순서. 더 늦게 시작한 읽기를 반영했거나 조치를
  // 시작·끝냈으면 그 전에 시작한 읽기는 버린다. 실패한 읽기는 앞선 읽기를 무효로 만들지 않는다.
  const readIdRef = useRef(0);
  const settledReadIdRef = useRef(0);

  const replaceIssue = useCallback((next: OrderOperationIssue) => {
    setIssues((current) =>
      current
        .map((issue) => (issue.id === next.id ? next : issue))
        .sort((left, right) => {
          if (left.status === 'OPEN' && right.status !== 'OPEN') return -1;
          if (left.status !== 'OPEN' && right.status === 'OPEN') return 1;
          return right.updatedAt.localeCompare(left.updatedAt);
        }),
    );
  }, []);

  const read = useCallback(async () => {
    if (!storeId || !orderId || !token) return;
    const readId = ++readIdRef.current;
    // 서버에서 이 주문의 기록만 받는다. orderId를 모르는 이전 API는 쿼리를 무시하므로 아래 필터를 유지한다.
    try {
      const payload = await apiJson(
        `/stores/${encodeURIComponent(storeId)}/operation-issues?orderId=${encodeURIComponent(orderId)}`,
        token,
      );
      const nextIssues = readOperationIssueList(payload, { storeId, orderId });
      if (readId <= settledReadIdRef.current) return;
      settledReadIdRef.current = readId;
      setIssues(nextIssues);
      setUnreadableCount(countUnreadableOperationIssues(payload, { storeId, orderId }));
      setHasLoaded(true);
      setLoadError(null);
    } catch (caught) {
      // 더 새로운 읽기를 이미 반영했으면 앞선 읽기의 실패는 알릴 것이 없다.
      if (readId > settledReadIdRef.current) throw caught;
    }
  }, [orderId, storeId, token]);

  const reload = useCallback(async () => {
    if (!storeId || !orderId || !token) {
      setIssues([]);
      setUnreadableCount(0);
      setHasLoaded(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    try {
      await read();
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : '운영 기록을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [orderId, read, storeId, token]);

  const refreshQuietly = useCallback(() => read().catch(() => {}), [read]);
  useVisibleRefresh(refreshQuietly);

  useEffect(() => {
    void reload();
  }, [reload]);

  const executeAction = useCallback(
    async (issue: OrderOperationIssue) => {
      if (!storeId || !token || issue.orderId !== orderId) return;
      const actionType = getAllowedOperationAction(issue);
      if (!actionType) return;
      const basePath = `/stores/${encodeURIComponent(storeId)}/operation-issues/${encodeURIComponent(issue.id)}`;
      settledReadIdRef.current = readIdRef.current;
      setActionIssueId(issue.id);
      setActionError(null);
      try {
        const refreshedPayload = await apiJson(`${basePath}/refresh`, token, { method: 'POST' });
        const refreshed = readExpectedIssue(refreshedPayload, {
          storeId,
          orderId,
          issueId: issue.id,
        });
        replaceIssue(refreshed);

        if (getAllowedOperationAction(refreshed) !== actionType) {
          setActionError('최신 상태에서 더 이상 실행할 수 없는 조치입니다.');
          return;
        }

        const resultPayload = await apiJson(`${basePath}/actions`, token, {
          method: 'POST',
          body: JSON.stringify({ actionType } satisfies {
            actionType: OperationIssueActionType;
          }),
        });
        const result = readExpectedIssue(resultPayload, {
          storeId,
          orderId,
          issueId: issue.id,
        });
        replaceIssue(result);
        // 문자를 보냈으면 서버가 기록을 닫는다. 열린 채 돌아왔으면 보내지 않은 것이다.
        if (actionType === 'RESEND_SMS' && result.status === 'OPEN') {
          setActionError(RESEND_SMS_NOT_SENT_MESSAGE);
        }
      } catch (caught) {
        try {
          const latestPayload = await apiJson(basePath, token);
          replaceIssue(
            readExpectedIssue(latestPayload, {
              storeId,
              orderId,
              issueId: issue.id,
            }),
          );
        } catch {
          // 원래 조치 오류를 보존한다.
        }
        setActionError(
          caught instanceof Error ? caught.message : '운영 조치를 실행하지 못했습니다.',
        );
      } finally {
        settledReadIdRef.current = readIdRef.current;
        setActionIssueId(null);
        onActionSettled?.();
      }
    },
    [onActionSettled, orderId, replaceIssue, storeId, token],
  );

  return {
    issues,
    unreadableCount,
    loading,
    hasLoaded,
    actionIssueId,
    error: actionError ?? loadError,
    reload,
    refreshQuietly,
    executeAction,
  };
}
