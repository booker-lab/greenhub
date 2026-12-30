'use client';

import { recheckSessionAfterRejection, watchApiAuthorityRejections } from '@greenhub/shared';
import type { Session } from 'next-auth';
import { getSession, SessionProvider, signOut, useSession } from 'next-auth/react';
import { useEffect, useRef } from 'react';
import { PendingPhotoUploader } from '@/app/board/[orderId]/photo/pending-photo-uploader';
import { AppToaster } from '@/components/app-toaster';
import { DeliverySheetKeeper } from '@/components/delivery-sheet-keeper';
import { useFirebaseAuth } from '@/hooks/useFirebaseAuth';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { buildDriverLoginPath } from '@/lib/login-redirect';
import { probedAccessToken, startSessionKeepAlive } from '@/lib/session-refresh';

// 세션이 끝나 로그아웃시킬 때 보낼 로그인 화면 주소. 보던 화면 경로를 callbackUrl로 싣고
// "로그인이 끝났어요" 안내(reason=expired)를 붙인다. 로그인 화면 자신 등 허용하지 않는 경로는 싣지 않는다.
function sessionEndedLoginUrl(): string {
  return buildDriverLoginPath({
    returnPath: `${window.location.pathname}${window.location.search}`,
    sessionEnded: true,
  });
}

function TokenErrorGuard({ children }: { children: React.ReactNode }) {
  const { data: session } = useSession();
  useFirebaseAuth();
  useEffect(() => {
    if (session?.user?.tokenError) {
      signOut({ callbackUrl: sessionEndedLoginUrl() });
    }
  }, [session?.user?.tokenError]);
  return <>{children}</>;
}

// 앱을 켜 둔 동안 2분마다 세션을 다시 확인해 jwt callback이 API 토큰을 만료 전에 갱신하게 한다.
// 화면이 숨어 있는 동안(잠금·앱 전환)은 확인을 건너뛰고, 다시 보이면 즉시 한 번 확인한다.
// SessionProvider의 refetchInterval은 확인이 한 번만 실패해도(약한 전파) 세션을 비로그인으로 바꾸고
// 그 뒤 다시 확인하지 않아 쓰지 않는다. 실패하면 세션을 그대로 두고 15초 간격으로 세 번까지, 연결이 돌아오면 바로 더 확인하고,
// 새 토큰을 받았을 때만 화면 세션을 update()로 바꾼다(update는 실패하면 기존 세션을 그대로 둔다).
// 다른 앱에 다녀올 때 SessionProvider가 하는 확인(refetchOnWindowFocus)도 같은 까닭으로 끈다. 신호 없이 돌아오면
// 로그인 안내로 바뀌어 촬영을 잇지 못한다. 정말 끝난 세션은 API가 거절할 때 아래 SessionAuthorityRecheck가 로그아웃시킨다.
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
    return startSessionKeepAlive({
      probeAccessToken: async () => probedAccessToken((await getSession({ broadcast: false }))?.user),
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
            signOut: () => signOut({ callbackUrl: sessionEndedLoginUrl() }),
          });
        },
      }),
    [],
  );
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
        {/* 배송 완료 사진 업로드 대기열: 앱이 열려 있는 동안 같은 키·같은 사진으로 다시 올린다(Y3). */}
        <PendingPhotoUploader />
        {/* 휴대폰에 받아 둔 배송표를 지울 때 지운다(Q149). */}
        <DeliverySheetKeeper />
        <TokenErrorGuard>{children}</TokenErrorGuard>
      </SessionProvider>
    </AppToaster>
  );
}
