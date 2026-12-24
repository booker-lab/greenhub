'use client';

import { useEffect, useRef } from 'react';
import { SessionProvider, useSession, signOut } from 'next-auth/react';
import { recheckSessionAfterRejection, watchApiAuthorityRejections } from '@greenhub/shared';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { clearPaidPurchases } from '@/lib/checkout-purchase';
import { buildSessionExpiredLoginUrl } from '@/lib/session-login';

// 세션이 끝나면 로그인 화면으로 보내되, 보던 화면을 복귀 주소로 싣고 만료 이유를 알린다.
function signOutExpired() {
  return signOut({
    callbackUrl: buildSessionExpiredLoginUrl(window.location.pathname, window.location.search),
  });
}

function TokenErrorGuard({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  // 로그아웃(다른 탭·세션 만료 포함)하면 이 브라우저에 남긴 결제 기록을 지운다.
  useEffect(() => {
    if (status === 'unauthenticated') clearPaidPurchases();
  }, [status]);
  useEffect(() => {
    if (session?.user?.tokenError) {
      signOutExpired();
    }
  }, [session?.user?.tokenError]);
  return <>{children}</>;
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
    <SessionProvider>
      <SessionAuthorityRecheck />
      <TokenErrorGuard>{children}</TokenErrorGuard>
    </SessionProvider>
  );
}
