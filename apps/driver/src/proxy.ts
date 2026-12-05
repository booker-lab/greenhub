import { type NextFetchEvent, type NextRequest, NextResponse } from 'next/server';
import type { Session } from 'next-auth';
import { DRIVER_ADMIN_ACCOUNT_ERROR } from '@/app/login/login-notice';
import { auth } from '@/auth';
import { buildContentSecurityPolicy, createCspNonce } from '@/lib/content-security-policy';
import { encodeInitialSession, INITIAL_SESSION_HEADER } from '@/lib/initial-session';
import {
  buildDriverLoginPath,
  DRIVER_DEFAULT_RETURN_PATH,
  DRIVER_LOGIN_PATH,
  hasAuthSessionCookie,
  resolveDriverReturnPath,
} from '@/lib/login-redirect';

// 요청마다 nonce를 만들어 요청 헤더로 넘긴다. Next는 요청의 CSP 헤더에서 nonce를 읽어
// 자기 스크립트에 붙이고, 인라인 스크립트를 둘 때는 x-nonce를 읽어 붙인다.
// 응답에는 같은 정책을 강제(Content-Security-Policy)로 보낸다. 위반은 막고 /api/csp-report로도 보고된다.
// Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어쓰므로, 문서 응답의 CSP는 반드시 이 nonce 정책이어야 한다
// (next.config는 문서에 CSP를 걸지 않는다, 2026-12-05 BACKLOG CSP-ENFORCE).
// 기사 세션을 확인한 보호 경로는 그 세션을 요청 헤더로 넘겨 루트 layout이 SessionProvider의
// 첫 값으로 쓰게 한다(화면이 /api/auth/session을 한 번 더 기다리지 않는다). 브라우저가 보낸 같은
// 이름의 헤더는 언제나 지운다.
function continueWithCsp(request: NextRequest, session?: Session): NextResponse {
  const nonce = createCspNonce();
  const policy = buildContentSecurityPolicy({
    nonce,
    nodeEnv: process.env.NODE_ENV,
    apiUrl: process.env.NEXT_PUBLIC_API_URL,
    firebaseAuthDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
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

// 로그인 검사는 아래 config.matcher의 앞 세 경로(이전 matcher)에서만 한다.
const AUTH_PATH_PREFIXES = ['/board', '/map', '/profile'];

function isAuthGatedPath(pathname: string): boolean {
  return AUTH_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// auth() 래퍼로 감싸야 proxy에서 토큰이 갱신될 때 새 세션 쿠키가 응답에 실린다.
// 인자 없이 `await auth()`를 부르면 갱신된 쿠키가 버려져 다음 요청이 이미 회전된
// refresh token을 다시 보내고, API가 이를 재사용으로 보고 세션을 폐기한다.
const authGate = auth((request) => {
  const session = request.auth;

  // 세션 객체가 있어도 필수 필드(role)가 없으면 로그인하지 않은 것으로 본다.
  // 보던 화면 경로를 callbackUrl로 실어 다시 로그인하면 그 화면으로 돌아가게 한다. 세션 쿠키가
  // 있었는데 세션이 없으면(폐기·만료) 로그인 화면이 "로그인이 끝났어요" 안내를 보이게 한다.
  if (!session?.user?.role) {
    const loginPath = buildDriverLoginPath({
      returnPath: `${request.nextUrl.pathname}${request.nextUrl.search}`,
      sessionEnded: hasAuthSessionCookie(request.cookies.getAll().map((cookie) => cookie.name)),
    });
    return NextResponse.redirect(new URL(loginPath, request.url));
  }

  // 기사 앱은 기사(driver) 역할만 받는다(2026-10-04 결정). 로그인과 jwt callback이 먼저
  // 걸러내지만, 이미 쿠키에 남은 관리자 세션도 기사 화면에 들이지 않고 로그인 안내로 보낸다.
  if (session.user.role !== 'driver') {
    const url = new URL('/login', request.url);
    if (session.user.role === 'admin') {
      url.searchParams.set('error', DRIVER_ADMIN_ACCOUNT_ERROR);
    }
    return NextResponse.redirect(url);
  }

  return continueWithCsp(request, session);
});

// 이미 로그인한 기사가 로그인 화면을 열면 callbackUrl(같은 출처 앱 경로만) 또는 /board로 보낸다.
// 로그인 화면(서버 컴포넌트)에서 인자 없이 `await auth()`로 세션을 읽으면 위 경고처럼 갱신된
// 쿠키가 버려지므로, 같은 auth() 래퍼로 감싸 갱신된 쿠키를 리다이렉트·통과 응답 모두에 싣는다.
// callbackUrl이 로그인 화면 자신이면 `/board`로 바꿔 자기 순환(`/login?callbackUrl=%2Flogin`)을 막는다.
// 세션이 없거나 기사가 아니면(관리자 쿠키는 jwt callback이 지운다) 로그인 화면을 그대로 보인다.
const loginGate = auth((request) => {
  const session = request.auth;
  // 토큰 오류 세션은 화면의 TokenErrorGuard가 로그아웃시키는 중이므로 보내지 않는다.
  if (session?.user?.role === 'driver' && !session.user.tokenError) {
    const target = new URL(
      resolveDriverReturnPath(request.nextUrl.searchParams.get('callbackUrl')),
      request.url,
    );
    // 이 리다이렉트는 Auth.js redirect callback을 거치지 않으므로 출처를 한 번 더 고정한다(이중 방어).
    const sameOrigin = target.origin === request.nextUrl.origin;
    return NextResponse.redirect(
      sameOrigin ? target : new URL(DRIVER_DEFAULT_RETURN_PATH, request.url),
    );
  }
  return continueWithCsp(request);
});

type AuthGateContext = Parameters<typeof authGate>[1];

// auth.ts가 NextAuth 설정을 요청마다 만드는 함수로 넘기므로(로그아웃 시각 표시, withSignedOutMarker)
// auth(콜백) 래퍼는 함수가 아니라 함수를 담은 Promise를 돌려준다(next-auth 지연 설정). 부를 때 기다린다.
export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const { pathname } = request.nextUrl;
  // auth()는 두 번째 인자를 위 콜백에 그대로 넘길 뿐 쓰지 않는다.
  if (pathname === DRIVER_LOGIN_PATH) {
    return (await loginGate)(request, event as unknown as AuthGateContext);
  }
  // 로그인 검사가 없는 경로에서는 세션을 읽거나 갱신하지 않는다.
  if (!isAuthGatedPath(pathname)) return continueWithCsp(request);
  return (await authGate)(request, event as unknown as AuthGateContext);
}

export const config = {
  matcher: [
    // 로그인 검사 경로(이전 matcher 그대로). 프리페치 요청도 이전처럼 검사한다.
    '/board/:path*',
    '/map/:path*',
    '/profile/:path*',
    // 그 밖의 페이지 문서에는 CSP nonce만 붙인다(/login은 위 loginGate가 기사 세션만 확인한다).
    // API, Next 내부 경로, 확장자가 있는 정적 파일(sw.js·workbox-*.js·manifest.json·아이콘·글꼴 등)과
    // 프리페치 요청은 제외한다.
    {
      source: '/((?!api/|_next/|.*\\.\\w+$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
