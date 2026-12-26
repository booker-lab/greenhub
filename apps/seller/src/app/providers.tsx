'use client';

import {
  probedAccessToken,
  readSession,
  recheckSessionAfterRejection,
  startSessionKeepAlive,
  watchApiAuthorityRejections,
} from '@greenhub/shared';
import type { Session } from 'next-auth';
import { SessionProvider, signOut, useSession } from 'next-auth/react';
import { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { AppToaster } from '@/components/AppToaster';
import { useFirebaseAuth } from '@/hooks/useFirebaseAuth';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { claimRoundWork } from '@/lib/round-work';

const FirebaseReadyContext = createContext<{ ready: boolean; request: () => void }>({
  ready: false,
  request: () => {},
});

/**
 * Firestore 구독·Storage 업로드를 쓰는 화면이 부른다. 처음 부르면 Firebase SDK를 불러와 로그인하고,
 * 로그인이 끝났는지(ready)를 돌려준다. 부르지 않는 화면은 Firebase SDK를 받지 않는다(PERF-5).
 */
export function useFirebaseReady() {
  const { ready, request } = useContext(FirebaseReadyContext);
  useEffect(() => {
    request();
  }, [request]);
  return ready;
}

function TokenErrorGuard({ children }: { children: React.ReactNode }) {
  const { data: session } = useSession();
  const { firebaseReady, requestFirebase } = useFirebaseAuth();
  const firebase = useMemo(
    () => ({ ready: firebaseReady, request: requestFirebase }),
    [firebaseReady, requestFirebase],
  );
  useEffect(() => {
    if (session?.user?.tokenError) {
      signOut({ callbackUrl: '/login' });
    }
  }, [session?.user?.tokenError]);
  return <FirebaseReadyContext.Provider value={firebase}>{children}</FirebaseReadyContext.Provider>;
}

// 세션이 끝난 것 같을 때(API 거절·정상인 빈 응답) 세션을 update({})(POST, jwt 콜백 trigger 'update')로 다시 받아
// 60초 검증 재사용 없이 바로 API로 검증한다. 폐기된 세션이면 jwt 콜백이 null을 돌려 세션 쿠키가 지워진다.
// 인자 없는 update()는 GET이라 재사용 구간에 걸리므로 빈 객체를 넘긴다(jwt 콜백은 그 값을 토큰에 넣지 않는다).
// update()는 null이면 화면 세션을 바꾸지 않으므로, 세션 조회로 정말 끝났는지 확인해 로그아웃시킨다.
function recheckSession(update: ReturnType<typeof useSession>['update']) {
  return recheckSessionAfterRejection({
    update: () => update({}),
    fetchImpl: (input, init) => window.fetch(input, init),
    signOut: () => signOut({ callbackUrl: '/login' }),
  });
}

// 주문·준비 화면을 켜 둔 동안 2분마다 세션을 다시 확인해 jwt callback이 API 토큰을 만료 전에
// 갱신하게 한다. SessionProvider의 refetchInterval은 확인이 한 번만 실패해도(약한 전파) 세션을
// 비로그인으로 바꾸므로 쓰지 않는다. 창 복귀 확인(refetchOnWindowFocus)도 같은 까닭으로 끈다. 실패하면 세션을
// 그대로 두고 15초 간격으로 세 번까지, 연결이 돌아오면 바로 더 확인하고, 새 토큰을 받았을 때만 update()로 바꾼다.
// 숨은 탭에서는 주기 확인을 건너뛰고, 다시 보이게 되면 즉시 1회 확인한다. 서버가 정상으로 답했는데 세션이 없으면
// (다른 탭의 로그아웃 알림을 놓친 경우 등) API가 거절했을 때와 같은 재확인을 거쳐 로그아웃시킨다.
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
      probeAccessToken: async () => {
        const read = await readSession<Session>((input, init) => window.fetch(input, init));
        if (read.kind === 'empty') {
          void recheckSession(updateRef.current);
        }
        return read.kind === 'session' ? probedAccessToken(read.session.user) : null;
      },
      currentAccessToken: () => accessTokenRef.current,
      refreshOverdue: refreshOverdueRef.current,
      syncSession: () => {
        void updateRef.current();
      },
      isHidden: () => document.visibilityState === 'hidden',
      subscribeVisible: (onVisible) => {
        const handleVisibility = () => {
          if (document.visibilityState === 'visible') onVisible();
        };
        document.addEventListener('visibilitychange', handleVisibility);
        return () => document.removeEventListener('visibilitychange', handleVisibility);
      },
    });
    return stop;
  }, [status]);

  return null;
}

// 화면의 API 요청이 거절(401/403)되면 세션이 끝났는지 다시 확인한다.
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
          void recheckSession(updateRef.current);
        },
      }),
    [],
  );
  return null;
}

// 다른 계정으로 들어오면 이전 계정이 이 기기에 적어 둔 회차 메모(산 개수·포장 체크)를 지운다.
// 전파가 약해 세션 확인이 한 번 실패한 것(비로그인으로 보임)만으로는 지우지 않는다.
function RoundWorkOwner() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  useEffect(() => {
    if (userId) claimRoundWork(userId);
  }, [userId]);
  return null;
}

// session은 루트 layout이 넘긴 proxy 확인 세션이다. 있으면 첫 화면에서 /api/auth/session을 다시
// 조회하지 않는다. 없으면(undefined) 예전처럼 SessionProvider가 직접 조회한다.
export default function Providers({
  children,
  session,
}: {
  children: React.ReactNode;
  session?: Session;
}) {
  return (
    <AppToaster>
      <SessionProvider session={session} refetchOnWindowFocus={false}>
        <SessionKeepAlive />
        <SessionAuthorityRecheck />
        <RoundWorkOwner />
        <TokenErrorGuard>{children}</TokenErrorGuard>
      </SessionProvider>
    </AppToaster>
  );
}
