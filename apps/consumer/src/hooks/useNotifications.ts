'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import type { Notification } from '@greenhub/shared';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { customerLoadErrorMessage } from '@/lib/load-error-message';

const API_URL = getApiBaseUrl();
const LEGACY_READ_KEY = 'gh_read_notifications';

function readKeyFor(userId: string): string {
  return `${LEGACY_READ_KEY}:${userId}`;
}

function parseIdArray(raw: string | null): Set<string> | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string'));
  } catch {
    return new Set();
  }
}

function getReadIdsFor(userId: string): Set<string> {
  try {
    const scoped = parseIdArray(localStorage.getItem(readKeyFor(userId)));
    if (scoped !== null) return scoped;
    const legacy = parseIdArray(localStorage.getItem(LEGACY_READ_KEY));
    const ids = legacy ?? new Set<string>();
    try {
      localStorage.setItem(readKeyFor(userId), JSON.stringify([...ids]));
    } catch {
      // ignore migration write failure: in-memory ids still apply
    }
    return ids;
  } catch {
    return new Set();
  }
}

/**
 * 읽음 ID를 저장한다. 서버 목록(serverIds)을 이번 scope에서 한 번이라도 받았으면 그 목록에
 * 있는 ID만 남겨 저장 목록이 끝없이 커지지 않게 한다. 아직 받지 못했으면(null) 지우지 않는다.
 */
function saveReadIdsFor(userId: string, ids: Set<string>, serverIds: Set<string> | null) {
  const kept = serverIds ? [...ids].filter((id) => serverIds.has(id)) : [...ids];
  try {
    localStorage.setItem(readKeyFor(userId), JSON.stringify(kept));
  } catch {
    // ignore
  }
}

interface UseNotificationsResult {
  notifications: Notification[];
  readIds: Set<string>;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  markAllRead: () => void;
  markRead: (id: string) => void;
}

export function useNotifications(): UseNotificationsResult {
  const { data: session, status } = useSession();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // 최신 요청 식별자: cleanup된 이전 effect의 stale 응답이 최신 결과를 덮지 않게 한다.
  const requestSequenceRef = useRef(0);
  // 지금 가진 알림을 읽은 손님. 로그인이 끝나거나 바뀌면 비우고, 같은 손님의 로그인이 갱신된 것이면 두고 다시 읽는다.
  const prevScopeRef = useRef<string | null>(null);
  // 현재 scope에서 마지막으로 성공한 서버 목록의 ID. 아직 성공한 적 없으면 null(저장 시 정리 안 함).
  const serverIdsRef = useRef<Set<string> | null>(null);
  const userId = session?.user?.id;
  const token = session?.user?.accessToken;
  const scopeKey = userId && token ? userId : null;

  const refetch = useCallback(() => {
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    // tick은 의도적인 수동 refetch 트리거다: 아래 void 참조로 effect와 명시적으로 연결한다.
    void tick;
    if (!userId || !token || !scopeKey) {
      prevScopeRef.current = null;
      serverIdsRef.current = null;
      setNotifications([]);
      setReadIds(new Set());
      setError(null);
      setLoading(false);
      return;
    }

    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      serverIdsRef.current = null;
      setNotifications([]);
      setError(null);
      setReadIds(getReadIdsFor(userId));
    }

    const requestId = requestSequenceRef.current + 1;
    requestSequenceRef.current = requestId;
    let cancelled = false;
    setLoading(true);

    async function fetchNotifications() {
      try {
        const res = await fetch(`${API_URL}/notifications/me`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled || requestSequenceRef.current !== requestId) return;
        if (!res.ok) throw new Error(`조회 오류: ${res.status}`);
        const data = await res.json();
        if (cancelled || requestSequenceRef.current !== requestId) return;
        // 성공만 상태를 교체한다: error clear + 정상 empty([])도 성공으로 확정한다.
        const items: Notification[] = data.items ?? [];
        serverIdsRef.current = new Set(items.map((item) => item.id));
        setNotifications(items);
        setError(null);
        setLoading(false);
      } catch (e: unknown) {
        if (cancelled || requestSequenceRef.current !== requestId) return;
        // 실패는 기존 성공 데이터를 삭제하지 않는다: notifications 유지, error만 교체한다.
        // previous success + refresh failure는 stale list + failure로 표현된다.
        // 화면에는 상태 코드·브라우저 원문 대신 고객 문구를 넘긴다.
        setError(customerLoadErrorMessage(e, '알림을'));
        setLoading(false);
      }
    }

    fetchNotifications();
    return () => {
      cancelled = true;
    };
  }, [userId, token, scopeKey, tick]);

  const markRead = useCallback(
    (id: string) => {
      const userId = session?.user?.id;
      if (!userId) return;
      setReadIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        saveReadIdsFor(userId, next, serverIdsRef.current);
        return next;
      });
    },
    [session?.user?.id],
  );

  const markAllRead = useCallback(() => {
    const userId = session?.user?.id;
    if (!userId) return;
    setReadIds((prev) => {
      const next = new Set(prev);
      notifications.forEach((notification) => {
        next.add(notification.id);
      });
      saveReadIdsFor(userId, next, serverIdsRef.current);
      return next;
    });
  }, [notifications, session?.user?.id]);

  // 로그인이 바뀐 첫 그리기에는 아직 앞 손님의 알림을 가지고 있다. 위에서 비우기 전에도 돌려주지 않는다.
  if (prevScopeRef.current !== scopeKey) {
    return {
      notifications: [],
      readIds: new Set(),
      loading: scopeKey !== null,
      error: null,
      refetch,
      markAllRead,
      markRead,
    };
  }
  return {
    notifications,
    readIds,
    // 로그인을 확인하는 동안에는 알림이 없는 것이 아니라 아직 모르는 것이다.
    loading: loading || status === 'loading',
    error,
    refetch,
    markAllRead,
    markRead,
  };
}
