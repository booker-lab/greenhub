import { type NextFetchEvent, type NextRequest, NextResponse } from 'next/server';
import type { Session } from 'next-auth';
import { auth } from '@/auth';
import { ADMIN_HOME_PATH, isAdminPath, isPureAdmin } from '@/lib/admin-landing';
import { buildContentSecurityPolicy, createCspNonce } from '@/lib/content-security-policy';
import { encodeInitialSession, INITIAL_SESSION_HEADER } from '@/lib/initial-session';
import { safeCallbackPath } from '@/lib/login-callback';

// 요청마다 nonce를 만들어 요청 헤더로 넘긴다. Next는 요청의 CSP 헤더에서 nonce를 읽어 자기 스크립트에 붙인다.
// 응답에는 같은 정책을 강제(Content-Security-Policy)로 보낸다. 위반은 막고 /api/csp-report로도 보고된다.
// Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어쓰므로, 문서 응답의 CSP는 반드시 이 nonce 정책이어야 한다
// (next.config는 문서에 CSP를 걸지 않는다, 2026-12-05 BACKLOG CSP-ENFORCE).
// 판매자 세션을 확인한 보호 경로는 그 세션을 요청 헤더로 넘겨 루트 layout이 SessionProvider의
// 첫 값으로 쓰게 한다(화면이 /api/auth/session을 한 번 더 기다리지 않는다). 브라우저가 보낸 같은
// 이름의 헤더는 언제나 지운다.
function continueWithCsp(request: NextRequest, session?: Session): NextResponse {
  const nonce = createCspNonce();
  const policy = buildContentSecurityPolicy({
    nonce,
    nodeEnv: process.env.NODE_ENV,
    apiUrl: process.env.NEXT_PUBLIC_API_URL,
    firebaseAuthDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    consumerAppOrigin: process.env.NEXT_PUBLIC_CONSUMER_APP_ORIGIN,
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', policy);
  requestHeaders.delete(INITIAL_SESSION_HEADER);
  if (session) requestHeaders.set(INITIAL_SESSION_HEADER, encodeInitialSession(session));
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

// 로그인 검사 대상은 이전 matcher와 같은 식으로 고른다(config.matcher의 첫 항목과 같다).
// 판매자 초대 링크(/invite/[token])는 로그인 전에 여는 화면이라 검사하지 않는다.
// 서비스워커 파일(sw.js·workbox-*.js·사용자 정의 worker-*.js)도 로그아웃 상태에서 새 서비스워커를
// 설치할 때 받아야 하므로 검사하지 않는다.
const AUTH_GATED_PATH =
  /^\/(?!login|invite\/|api|_next\/static|_next\/image|favicon.ico|manifest.json|icons|sw.js|workbox-.*\.js|worker-.*\.js)/;

// auth() 래퍼로 감싸야 proxy에서 토큰이 갱신될 때 새 세션 쿠키가 응답에 실린다.
// 인자 없이 `await auth()`를 부르면 갱신된 쿠키가 버려져 다음 요청이 이미 회전된
// refresh token을 다시 보내고, API가 이를 재사용으로 보고 세션을 폐기한다.
const authGate = auth((request) => {
  const session = request.auth;
  const { pathname } = request.nextUrl;

  // 미로그인 → /login 리다이렉트. 세션 객체가 있어도 필수 필드(role)가 없으면 미로그인으로 본다.
  // 열려던 경로는 callbackUrl로 넘겨 로그인 뒤 돌아오게 한다(첫 화면 '/'와 안전하지 않은 값은 넘기지 않는다).
  if (!session?.user?.role) {
    const loginUrl = new URL('/login', request.url);
    const callback = safeCallbackPath(`${pathname}${request.nextUrl.search}`);
    if (callback && callback !== '/') loginUrl.searchParams.set('callbackUrl', callback);
    return NextResponse.redirect(loginUrl);
  }

  const isAdmin = session.user.role === 'admin';

  // 프로필 미완성(storeId 없음) → /onboarding 강제 이동 (admin 제외)
  if (!isAdmin && !session.user.storeId && pathname !== '/onboarding') {
    return NextResponse.redirect(new URL('/onboarding', request.url));
  }

  // 순수 어드민(store 없음)이 /onboarding 접근 시 /admin으로 이동.
  // 겸직 계정(admin + storeId)은 자기 store 프로필 수정이 필요하므로 제외 (#CL-52)
  if (isAdmin && !session.user.storeId && pathname === '/onboarding') {
    return NextResponse.redirect(new URL(ADMIN_HOME_PATH, request.url));
  }

  // storeId 있어도 /onboarding 재접근 허용 — 설정 > 사업자 정보 수정 경로

  // 순수 어드민이 판매자 화면(/orders 등)에 들어오면 관리자 콘솔로 보낸다. 가게가 없어
  // 판매자 화면은 빈 화면·오류만 보인다. 겸직 계정은 판매자 화면을 그대로 쓴다.
  if (isPureAdmin(session.user) && !isAdminPath(pathname)) {
    return NextResponse.redirect(new URL(ADMIN_HOME_PATH, request.url));
  }

  return continueWithCsp(request, session);
});

type AuthGateContext = Parameters<typeof authGate>[1];

// auth.ts가 NextAuth 설정을 요청마다 만드는 함수로 넘기므로(로그아웃 시각 표시, withSignedOutMarker)
// auth(콜백) 래퍼는 함수가 아니라 함수를 담은 Promise를 돌려준다(next-auth 지연 설정). 부를 때 기다린다.
export async function proxy(request: NextRequest, event: NextFetchEvent) {
  // 로그인 화면처럼 검사 대상이 아닌 경로에서는 세션을 읽거나 갱신하지 않는다.
  if (!AUTH_GATED_PATH.test(request.nextUrl.pathname)) return continueWithCsp(request);
  // auth()는 두 번째 인자를 위 콜백에 그대로 넘길 뿐 쓰지 않는다.
  return (await authGate)(request, event as unknown as AuthGateContext);
}

export const config = {
  matcher: [
    // 로그인 검사 경로(이전 matcher 그대로). 프리페치 요청도 이전처럼 검사한다.
    '/((?!login|invite/|api|_next/static|_next/image|favicon.ico|manifest.json|icons|sw.js|workbox-.*\\.js|worker-.*\\.js).*)',
    // 그 밖의 페이지 문서(/login 등)에는 CSP nonce만 붙인다. API, Next 내부 경로, 확장자가
    // 있는 정적 파일과 프리페치 요청은 제외한다.
    {
      source: '/((?!api/|_next/|.*\\.\\w+$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
