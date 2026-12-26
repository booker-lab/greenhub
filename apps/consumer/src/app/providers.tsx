'use client';

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from 'next-auth';
import { getSession, SessionContext, SessionProvider, useSession, signOut } from 'next-auth/react';
import {
  probedAccessToken,
  recheckSessionAfterRejection,
  startSessionKeepAlive,
  watchApiAuthorityRejections,
} from '@greenhub/shared';
import AccountBoundary from '@/components/AccountBoundary';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { buildSessionExpiredLoginUrl } from '@/lib/session-login';
import {
  nextSessionView,
  startSessionRecovery,
  UNREAD_SESSION,
  watchSessionReads,
  type SessionView,
} from '@/lib/session-recovery';

// 세션이 끝나면 로그인 화면으로 보내되, 보던 화면을 복귀 주소로 싣고 만료 이유를 알린다.
function signOutExpired() {
  return signOut({
    callbackUrl: buildSessionExpiredLoginUrl(window.location.pathname, window.location.search),
  });
}

function TokenErrorGuard({ children }: { children: React.ReactNode }) {
  const { data: session } = useSession();
  useEffect(() => {
    if (session?.user?.tokenError) {
      signOutExpired();
    }
  }, [session?.user?.tokenError]);
  return <>{children}</>;
}

function subscribeVisible(onVisible: () => void) {
  const handleVisibility = () => {
    if (document.visibilityState === 'visible') onVisible();
  };
  document.addEventListener('visibilitychange', handleVisibility);
  return () => document.removeEventListener('visibilitychange', handleVisibility);
}

function subscribeWake(onWake: () => void) {
  const unsubscribeVisible = subscribeVisible(onWake);
  window.addEventListener('online', onWake);
  return () => {
    unsubscribeVisible();
    window.removeEventListener('online', onWake);
  };
}

// SessionProvider는 세션 조회 실패도 비로그인으로 알리므로, 조회 응답을 직접 판정한 로그인 상태를 useSession에
// 대신 준다(lib/session-recovery.ts). 첫 조회가 실패하면 비로그인 대신 loading으로 두고 다시 확인해, 새로고침하지
// 않아도 화면이 이어진다. 자식 effect가 먼저 돌므로 SessionProvider의 첫 조회도 지켜본다.
function SessionRecovery({ children }: { children: React.ReactNode }) {
  const provided = useContext(SessionContext);
  const [view, setView] = useState<SessionView<Session>>(UNREAD_SESSION);
  const update = provided?.update;
  const updateRef = useRef(update);
  updateRef.current = update;

  useEffect(
    () =>
      watchSessionReads<Session>({
        target: window,
        onRead: (read) => setView((current) => nextSessionView(current, read)),
      }),
    [],
  );

  useEffect(() => {
    if (view.status !== 'recovering') return;
    return startSessionRecovery({
      recover: async () => updateRef.current?.(),
      isHidden: () => document.visibilityState === 'hidden',
      subscribeWake,
    });
  }, [view.status]);

  const value = useMemo((): typeof provided => {
    if (!update) return undefined;
    if (view.status === 'authenticated') {
      return { data: view.session, status: 'authenticated', update };
    }
    const status = view.status === 'unauthenticated' ? 'unauthenticated' : 'loading';
    return { data: null, status, update };
  }, [update, view]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

// 로그인한 동안 2분마다, 그리고 화면이 다시 보일 때 세션을 확인해 API 토큰이 만료되기 전에 갱신되게 한다.
// 실패하면 화면 세션은 그대로 두고 15초 간격으로 세 번까지, 연결이 돌아오면 바로 더 확인한다
// (@greenhub/shared session-keepalive).
// SessionProvider의 창 복귀 확인(refetchOnWindowFocus)은 이것이 대신한다.
function SessionKeepAlive() {
  const { data: session, status, update } = useSession();
  const accessTokenRef = useRef(session?.user?.accessToken);
  accessTokenRef.current = session?.user?.accessToken;
  const refreshOverdueRef = useRef(false);
  refreshOverdueRef.current = session?.user?.refreshOverdue === true;
  const updateRef = useRef(update);
  updateRef.current = update;

  useEffect(() => {
    if (status !== 'authenticated') return;
    const { stop } = startSessionKeepAlive({
      probeAccessToken: async () =>
        probedAccessToken((await getSession({ broadcast: false }))?.user),
      currentAccessToken: () => accessTokenRef.current,
      refreshOverdue: refreshOverdueRef.current,
      syncSession: () => {
        void updateRef.current();
      },
      isHidden: () => document.visibilityState === 'hidden',
      subscribeVisible,
    });
    return stop;
  }, [status]);

  return null;
}

// 화면의 API 요청이 거절(401/403)되면 세션을 update({})(POST, jwt 콜백 trigger 'update')로 다시 받아
// 60초 검증 재사용 없이 바로 API로 검증한다. 폐기된 세션이면 jwt 콜백이 null을 돌려 세션 쿠키가 지워진다.
// 인자 없는 update()는 GET이라 재사용 구간에 걸리므로 빈 객체를 넘긴다(jwt 콜백은 그 값을 토큰에 넣지 않는다).
// update()는 null이면 화면 세션을 바꾸지 않으므로, 세션 조회로 정말 끝났는지 확인해 로그아웃시킨다.
function SessionAuthorityRecheck() {
  const { update } = useSession();
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(
    () =>
      watchApiAuthorityRejections({
        target: window,
        apiOrigin: new URL(getApiBaseUrl()).origin,
        onRejected: () => {
          void recheckSessionAfterRejection({
            update: () => updateRef.current({}),
            fetchImpl: (input, init) => window.fetch(input, init),
            signOut: signOutExpired,
          });
        },
      }),
    [],
  );
  return null;
}

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider refetchOnWindowFocus={false}>
      <SessionRecovery>
        <SessionKeepAlive />
        <SessionAuthorityRecheck />
        <TokenErrorGuard>
          <AccountBoundary>{children}</AccountBoundary>
        </TokenErrorGuard>
      </SessionRecovery>
    </SessionProvider>
  );
}
