import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { type NextFetchEvent, NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  session: null as null | { user: { role?: string; tokenError?: boolean } },
  authPaths: [] as string[],
}));

// auth() 래퍼는 세션을 request.auth에 싣고 콜백을 부른다. 테스트는 세션만 바꿔 끼운다.
vi.mock('@/auth', () => ({
  auth:
    (handler: (request: NextRequest & { auth: unknown }, ctx: unknown) => unknown) =>
    async (request: NextRequest, ctx: unknown) => {
      state.authPaths.push(request.nextUrl.pathname);
      return handler(Object.assign(request, { auth: state.session }), ctx);
    },
}));
// vitest에는 '@/' 별칭 설정이 없어 같은 모듈로 잇는다.
vi.mock('@/lib/content-security-policy', () => import('./lib/content-security-policy'));
vi.mock('@/app/login/login-notice', () => import('./app/login/login-notice'));
vi.mock('@/lib/initial-session', () => import('./lib/initial-session'));
vi.mock('@/lib/login-redirect', () => import('./lib/login-redirect'));

const { config, proxy } = await import('./proxy');
const { decodeInitialSession, encodeInitialSession, INITIAL_SESSION_HEADER } = await import(
  './lib/initial-session'
);

const event = {} as NextFetchEvent;

async function run(path: string, headers?: Record<string, string>): Promise<Response> {
  const response = await proxy(
    new NextRequest(`https://driver.example.test${path}`, { headers }),
    event,
  );
  if (!response) throw new Error('proxy returned no response');
  return response;
}

function nonceOf(response: Response): string {
  const policy = response.headers.get('content-security-policy') ?? '';
  const match = policy.match(/'nonce-([A-Za-z0-9+/=]+)'/);
  if (!match) throw new Error(`nonce missing in: ${policy}`);
  return match[1];
}

beforeEach(() => {
  state.session = null;
  state.authPaths = [];
});

describe('기사 proxy 로그인 검사', () => {
  it('로그인하지 않은 사용자를 보호 경로에서 보던 경로(callbackUrl)를 실어 /login으로 보낸다', async () => {
    const cases: Array<[string, string]> = [
      // 기본 복귀 경로(/board)는 싣지 않는다.
      ['/board', 'https://driver.example.test/login'],
      [
        '/board/order-1/photo',
        'https://driver.example.test/login?callbackUrl=%2Fboard%2Forder-1%2Fphoto',
      ],
      [
        '/board?tab=delivering',
        'https://driver.example.test/login?callbackUrl=%2Fboard%3Ftab%3Ddelivering',
      ],
      ['/map', 'https://driver.example.test/login?callbackUrl=%2Fmap'],
      ['/profile', 'https://driver.example.test/login?callbackUrl=%2Fprofile'],
    ];
    for (const [path, location] of cases) {
      const response = await run(path);
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(location);
    }
    expect(state.authPaths).toEqual([
      '/board',
      '/board/order-1/photo',
      '/board',
      '/map',
      '/profile',
    ]);
  });

  it('세션 쿠키가 있었는데 세션이 없으면(폐기·만료) 로그인 만료 안내(reason=expired)를 붙인다', async () => {
    for (const cookie of [
      'authjs.session-token=stale',
      '__Secure-authjs.session-token=stale',
      '__Secure-authjs.session-token.0=a; __Secure-authjs.session-token.1=b',
    ]) {
      const response = await run('/board/order-1', { cookie });
      expect(response.headers.get('location')).toBe(
        'https://driver.example.test/login?reason=expired&callbackUrl=%2Fboard%2Forder-1',
      );
    }
    // 세션과 무관한 쿠키만 있으면 처음 여는 것으로 본다.
    const response = await run('/board/order-1', { cookie: 'authjs.csrf-token=x' });
    expect(response.headers.get('location')).toBe(
      'https://driver.example.test/login?callbackUrl=%2Fboard%2Forder-1',
    );
  });

  it('남아 있는 관리자 세션은 로그인 안내로 보낸다', async () => {
    state.session = { user: { role: 'admin' } };
    expect((await run('/board')).headers.get('location')).toBe(
      'https://driver.example.test/login?error=AdminAccount',
    );
  });

  it('로그인한 기사는 그대로 통과하며 CSP nonce가 요청 헤더로 넘어간다', async () => {
    state.session = { user: { role: 'driver' } };
    const response = await run('/board');
    expect(response.headers.get('location')).toBeNull();
    const nonce = nonceOf(response);
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
    expect(response.headers.get('x-middleware-request-content-security-policy')).toContain(
      `'nonce-${nonce}'`,
    );
  });

  it('공개 경로는 세션을 읽지 않고 리다이렉트하지 않는다', async () => {
    for (const path of ['/', '/boards', '/login-help']) {
      const response = await run(path);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('x-middleware-next')).toBe('1');
    }
    expect(state.authPaths).toEqual([]);
  });
});

describe('기사 proxy 로그인 화면', () => {
  it('세션이 없으면 auth() 래퍼로 세션만 확인하고 로그인 화면을 그대로 보인다', async () => {
    const response = await run('/login?reason=expired&callbackUrl=%2Fmap');
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-next')).toBe('1');
    // 세션 확인(토큰 갱신 포함)은 auth() 래퍼 안에서만 한다(갱신된 쿠키가 응답에 실린다).
    expect(state.authPaths).toEqual(['/login']);
  });

  it('로그인한 기사는 허용된 callbackUrl, 아니면 /board로 보낸다', async () => {
    state.session = { user: { role: 'driver' } };
    const cases: Array<[string, string]> = [
      ['/login', 'https://driver.example.test/board'],
      ['/login?callbackUrl=%2Fboard%2Forder-1', 'https://driver.example.test/board/order-1'],
      ['/login?callbackUrl=%2Fmap%3Fday%3Dtoday', 'https://driver.example.test/map?day=today'],
      // 자기 순환·다른 출처·API 경로는 /board로 바꾼다.
      ['/login?callbackUrl=%2Flogin', 'https://driver.example.test/board'],
      [
        '/login?callbackUrl=%2Flogin%3FcallbackUrl%3D%252Flogin',
        'https://driver.example.test/board',
      ],
      ['/login?callbackUrl=https%3A%2F%2Fevil.example', 'https://driver.example.test/board'],
      ['/login?callbackUrl=%2F%2Fevil.example', 'https://driver.example.test/board'],
      // 점 세그먼트를 정리하면 `//evil.example`이 되는 값도 다른 출처로 보내지 않는다.
      ['/login?callbackUrl=%2F.%2F%2Fevil.example', 'https://driver.example.test/board'],
      ['/login?callbackUrl=%2F..%2F%2Fevil.example', 'https://driver.example.test/board'],
      ['/login?callbackUrl=%2F%252e%252e%2F%2Fevil.example', 'https://driver.example.test/board'],
      ['/login?callbackUrl=%2Fboard%2F..%2F%2Fevil.example', 'https://driver.example.test/board'],
      ['/login?callbackUrl=%2Fapi%2Fauth%2Fsignout', 'https://driver.example.test/board'],
    ];
    for (const [path, location] of cases) {
      const response = await run(path);
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(location);
    }
  });

  it('기사가 아닌 세션이나 토큰 오류 세션은 로그인 화면에 머문다', async () => {
    for (const session of [
      { user: { role: 'admin' } },
      { user: {} },
      { user: { role: 'driver', tokenError: true } },
    ]) {
      state.session = session;
      const response = await run('/login?error=AdminAccount');
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('x-middleware-next')).toBe('1');
    }
  });
});

describe('기사 proxy 첫 화면 세션 전달', () => {
  const driverSession = {
    user: { id: 'driver-1', name: '김기사', role: 'driver', accessToken: 'access-1' },
    expires: '2099-01-01T00:00:00.000Z',
  };
  const forged = encodeInitialSession({
    user: { id: 'other', role: 'driver', accessToken: 'forged' },
    expires: '2099-01-01T00:00:00.000Z',
  } as never);
  const passedSession = (response: Response) =>
    response.headers.get(`x-middleware-request-${INITIAL_SESSION_HEADER}`);

  it('보호 경로에서 확인한 기사 세션을 그대로 layout에 넘긴다(브라우저가 보낸 값은 덮어쓴다)', async () => {
    state.session = driverSession;
    for (const path of ['/board', '/board/order-1', '/map', '/profile']) {
      const response = await run(path, { [INITIAL_SESSION_HEADER]: forged });
      expect(decodeInitialSession(passedSession(response))).toEqual(driverSession);
    }
  });

  it('신호가 없을 때 대신 보일 배송표 화면에는 로그인한 기사의 세션을 넣지 않는다(휴대폰에 미리 받아 두는 문서다)', async () => {
    state.session = driverSession;
    const response = await run('/offline-sheet', { [INITIAL_SESSION_HEADER]: forged });
    expect(response.status).toBe(200);
    expect(passedSession(response)).toBeNull();
  });

  it('공개 경로에서는 세션을 넘기지 않고 브라우저가 보낸 같은 이름의 헤더도 지운다', async () => {
    state.session = driverSession;
    const response = await run('/', { [INITIAL_SESSION_HEADER]: forged });
    expect(passedSession(response)).toBeNull();
    expect(response.headers.get('x-middleware-override-headers')).not.toContain(
      INITIAL_SESSION_HEADER,
    );
    expect(state.authPaths).toEqual([]);
  });

  it('로그인 화면을 보일 때도 세션을 넘기지 않고 브라우저가 보낸 같은 이름의 헤더를 지운다', async () => {
    state.session = null;
    const response = await run('/login', { [INITIAL_SESSION_HEADER]: forged });
    expect(passedSession(response)).toBeNull();
    expect(response.headers.get('x-middleware-override-headers')).not.toContain(
      INITIAL_SESSION_HEADER,
    );
  });

  it('로그인 안내로 보내는 경우에는 세션을 넘기지 않는다', async () => {
    state.session = { user: { role: 'admin' } };
    const response = await run('/board', { [INITIAL_SESSION_HEADER]: forged });
    expect(response.status).toBe(307);
    expect(passedSession(response)).toBeNull();
  });
});

describe('기사 proxy CSP 헤더', () => {
  // 2026-12-05 강제 전환(BACKLOG CSP-ENFORCE). Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어쓰므로
  // 문서 응답의 강제 CSP는 요청 헤더로 넘긴 nonce 정책과 같아야 Next가 스크립트에 nonce를 붙인다.
  it('강제 CSP 헤더에 요청마다 새 nonce를 싣고 요청 헤더로 넘긴 정책과 같다', async () => {
    const first = await run('/login');
    const second = await run('/login');
    expect(nonceOf(first)).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(nonceOf(first)).not.toBe(nonceOf(second));
    const policy = first.headers.get('content-security-policy');
    expect(policy).toContain("'strict-dynamic'");
    expect(policy).toContain('report-uri /api/csp-report');
    expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
    expect(first.headers.get('content-security-policy-report-only')).toBeNull();
  });
});

describe('기사 proxy matcher', () => {
  const matches = (url: string, headers?: Record<string, string>) =>
    unstable_doesMiddlewareMatch({ config, url, headers });

  it('보호 경로와 공개 페이지에서 실행된다', () => {
    for (const path of ['/', '/login', '/board', '/board/order-1', '/map', '/profile']) {
      expect(matches(path)).toBe(true);
    }
  });

  it('보호 경로는 이전처럼 프리페치에서도 실행되고, 공개 페이지 프리페치에서는 실행되지 않는다', () => {
    expect(matches('/board', { 'next-router-prefetch': '1' })).toBe(true);
    expect(matches('/login', { 'next-router-prefetch': '1' })).toBe(false);
  });

  it('API, Next 정적 파일, 서비스워커, 매니페스트, 아이콘에서는 실행되지 않는다', () => {
    for (const path of [
      '/api/csp-report',
      '/api/auth/session',
      '/_next/static/chunks/main.js',
      '/_next/image?url=x',
      '/favicon.ico',
      '/sw.js',
      '/workbox-1a2b3c.js',
      '/manifest.json',
      '/icons/icon-192x192.png',
    ]) {
      expect(matches(path)).toBe(false);
    }
  });
});

// 2026-12-05 BACKLOG CSP-ENFORCE: Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어쓴다. next.config가 화면
// 문서에 Content-Security-Policy를 걸면 proxy가 넘긴 nonce 정책이 지워져 Next가 스크립트에 nonce를 붙이지 못한다.
// 그래서 next.config의 강제 CSP는 proxy가 문서로 보지 않는 경로에만 걸린다.
const source = readFileSync(join(__dirname, '../next.config.ts'), 'utf8');
const block = source.slice(source.indexOf('const NON_DOCUMENT_HEADER_SOURCES'));
const sources = [...block.slice(0, block.indexOf('];')).matchAll(/'([^']+)'/g)].map((m) =>
  m[1].replace(/\\\\/g, '\\'),
);
const matchesCspSource = (path: string) =>
  sources.some((pattern) => getPathMatch(pattern, { removeUnnamedParams: true })(path) !== false);

describe('next.config 강제 CSP 경로', () => {
  it('next.config의 Content-Security-Policy는 문서가 아닌 경로 목록에만 붙는다', () => {
    expect(sources.length).toBeGreaterThan(0);
    const securityHeadersBlock = source.slice(
      source.indexOf('const securityHeaders = ['),
      source.indexOf('];', source.indexOf('const securityHeaders = [')),
    );
    expect(securityHeadersBlock).not.toContain('Content-Security-Policy');
    expect(source).toMatch(
      /NON_DOCUMENT_HEADER_SOURCES\.map\(\(source\) => \(\{ source, headers: \[nonDocumentCspHeader\] \}\)\)/,
    );
  });

  it('화면 문서 경로에는 붙지 않고 proxy가 nonce 정책을 단다', () => {
    for (const path of ['/', '/login', '/board', '/board/order-1', '/map', '/profile']) {
      expect(matchesCspSource(path), path).toBe(false);
      expect(unstable_doesMiddlewareMatch({ config, url: path }), path).toBe(true);
    }
  });

  it('API·Next 내부·확장자 있는 정적 파일에는 붙고 proxy는 실행되지 않는다', () => {
    for (const path of [
      '/api/csp-report',
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/sw.js',
      '/manifest.json',
      '/favicon.ico',
      '/icons/icon-192x192.png',
    ]) {
      expect(matchesCspSource(path), path).toBe(true);
      expect(unstable_doesMiddlewareMatch({ config, url: path }), path).toBe(false);
    }
  });
});
