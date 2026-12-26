// 화면 확인용 가짜 API 서버.
// 앱별 fixture 모듈(fixtures/<app>.mjs)의 조회 경로만 응답하고, 외부로 나가는 코드는 없다.
// 쓰기 요청(POST/PATCH/PUT/DELETE, /auth/* 제외)은 기록하고, fixture에 같은 메서드 경로가 있으면 그 응답을,
// 없으면 200 {}을 돌려준다(예: 장바구니 검증처럼 화면이 응답 내용을 읽는 POST).
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { shiftFixedDates } from './phone-dates.mjs';

/** 휴대폰 미리보기 로그인이 유지되는 시간(초). 서버를 다시 띄우면 비밀값이 바뀌어 그 전에 끝난다. */
export const LOGIN_MAX_AGE = 7 * 24 * 60 * 60;

/** 로그인 뒤 돌아갈 앱 주소. next가 앱 안 주소일 때만 쓰고 그 밖에는 첫 화면이다. */
function returnUrl(appUrl, next) {
  const home = new URL('/', appUrl);
  if (!next?.startsWith('/')) return home.href;
  const target = new URL(next, home);
  return target.origin === home.origin ? target.href : home.href;
}

/**
 * @param {object} opts
 * @param {number} opts.port
 * @param {string[]} opts.hosts 바인딩할 주소(루프백·Tailscale 등 명시한 곳만)
 * @param {string[]} opts.allowedOrigins CORS 허용 origin(앱 dev 서버 주소)
 * @param {{ user: object, routes: Array<[string, RegExp, Function]> }} opts.fixtures
 * @param {Array<{ file: string, pathname: string }>} [opts.photos] 사진 주소 경로에 답할 로컬 파일(photos.mjs)
 * @param {string} opts.logFile 요청 기록(JSON lines)
 * @param {(() => string) | null} [opts.firebaseToken] 있으면 /auth/firebase-token이 이 값(Auth 에뮬레이터용
 *   커스텀 토큰)을 평문으로 돌려준다. 앱은 응답을 res.text()로 읽어 signInWithCustomToken에 넘긴다.
 * @param {{ host: string, cert: string, key: string } | null} [opts.tls] 있으면 같은 처리기를 이 주소의 HTTPS로도
 *   연다(운영 빌드 하네스 start.mjs --prod: 운영 빌드는 HTTPS·비루프백 이름의 API 주소만 받는다).
 *   하네스 내부 조회(/__log·/__scenario)는 그대로 hosts의 HTTP로 한다.
 * @param {{ appUrl: string, cookieName: string, createCookie: () => Promise<string> } | null} [opts.browserLogin]
 *   있으면 브라우저로 여는 로그인·로그아웃 주소(/__login·/__logout)를 연다. 휴대폰 미리보기(start.mjs --phone) 전용.
 */
export function startMockApi({
  port,
  hosts,
  allowedOrigins,
  fixtures,
  photos = [],
  logFile,
  firebaseToken = null,
  tls = null,
  browserLogin = null,
}) {
  const log = [];
  const record = (entry) => {
    const line = { at: new Date().toISOString(), ...entry };
    log.push(line);
    try {
      fs.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
    } catch {
      /* 기록 실패는 무시 */
    }
  };

  const corsHeaders = (req) => {
    const origin = req.headers.origin;
    if (!origin || !allowedOrigins.includes(origin)) return {};
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      Vary: 'Origin',
    };
  };

  const send = (req, res, status, body, delayMs = 0) => {
    const go = () => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders(req),
      });
      const text = body === undefined ? '' : JSON.stringify(body);
      const base = browserLogin?.fixedDates;
      res.end(base ? shiftFixedDates(text, base) : text);
    };
    if (delayMs) setTimeout(go, delayMs);
    else go();
  };

  const readBody = (req) =>
    new Promise((resolve) => {
      let data = '';
      req.on('data', (c) => {
        data += c;
      });
      req.on('end', () => resolve(data));
    });

  let { user, routes, scenarioRoutes = {} } = fixtures;
  // 화면별 상황(scenario): 캡처 스크립트가 /__scenario로 고르면 그 경로들을 기본 경로 앞에 끼운다.
  let scenario = [];

  async function handler(req, res) {
    const url = new URL(req.url, `http://localhost:${port}`);
    const p = url.pathname;
    const m = req.method;

    if (m === 'OPTIONS') {
      res.writeHead(204, {
        ...corsHeaders(req),
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization',
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }

    // 하네스 내부 조회용 — 요청 기록
    if (p === '/__log' && m === 'GET') return send(req, res, 200, log);
    if (p === '/__log/reset' && m === 'POST') {
      log.length = 0;
      return send(req, res, 200, { ok: true });
    }
    if (p === '/__scenario' && m === 'POST') {
      const name = url.searchParams.get('name') || '';
      if (name && !scenarioRoutes[name])
        return send(req, res, 400, { message: `없는 상황: ${name}` });
      scenario = name ? scenarioRoutes[name] : [];
      return send(req, res, 200, { ok: true, scenario: name || null });
    }

    // 휴대폰 미리보기 첫 목록: 앱과 상황을 골라 연다.
    if (browserLogin?.startPage && m === 'GET' && p === '/__start') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      return res.end(browserLogin.startPage());
    }

    // 휴대폰 미리보기 로그인·로그아웃: 세션 쿠키를 심거나 지우고 앱으로 돌려보낸다.
    // 쿠키는 포트를 가리지 않으므로 가짜 API가 심어도 같은 주소의 앱이 읽는다.
    // /__open?id=<화면>은 그 화면의 상황을 고른 뒤 같은 방법으로 들어간다(로그인 화면만 로그아웃하고 연다).
    if (browserLogin && m === 'GET' && ['/__login', '/__logout', '/__open'].includes(p)) {
      const appHost = new URL(browserLogin.appUrl).hostname;
      const requested = new URL(`http://${req.headers.host}`);
      // 앱과 다른 주소(127.0.0.1 등)로 열었으면 앱 주소로 옮긴 뒤 심는다. 쿠키는 심은 주소에만 남는다.
      if (requested.hostname !== appHost) {
        res.writeHead(302, { Location: `http://${appHost}:${port}${p}${url.search}` });
        return res.end();
      }
      const screen =
        p === '/__open'
          ? browserLogin.screens?.find((item) => item.id === url.searchParams.get('id'))
          : null;
      if (p === '/__open' && !screen) return send(req, res, 404, { message: '없는 화면' });
      // 오래 켜 둔 미리보기도 일정이 지금 기준이 되게 들어올 때마다 자료를 새로 만든다.
      const fresh = await browserLogin.refreshFixtures?.();
      if (fresh) ({ user, routes, scenarioRoutes = {} } = fresh);
      if (p !== '/__logout') {
        const name = screen ? screen.scenario : browserLogin.defaultScenario;
        scenario = (name && scenarioRoutes[name]) || [];
      }
      const login = screen ? !screen.path.startsWith('/login') : p === '/__login';
      const value = login ? await browserLogin.createCookie() : '';
      record({ kind: 'auth', method: m, path: p });
      res.writeHead(302, {
        Location: returnUrl(browserLogin.appUrl, screen?.path ?? url.searchParams.get('next')),
        'Set-Cookie': `${browserLogin.cookieName}=${value}; Path=/; Max-Age=${login ? LOGIN_MAX_AGE : 0}; HttpOnly; SameSite=Lax`,
        'Cache-Control': 'no-store',
      });
      return res.end();
    }

    // fixture 상품 사진(Firebase Storage 다운로드 주소와 같은 경로). 없는 사진은 아래에서 missing으로 남는다.
    const photo = m === 'GET' && photos.find((item) => item.pathname === p);
    if (photo) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(photo.file));
    }

    const body = m === 'GET' || m === 'HEAD' ? '' : await readBody(req);

    // ── 화면별 상황(scenario)이 고른 경로는 기본 인증 응답보다 먼저 본다(예: 로그인 실패) ──
    for (const [method, pattern, handle] of scenario) {
      if (method !== m) continue;
      const match = p.match(pattern);
      if (!match) continue;
      const out = handle({ url, params: match.slice(1).map(decodeURIComponent), body });
      const status = out.status ?? 200;
      const kind = p.startsWith('/auth/') ? 'auth' : m !== 'GET' && m !== 'HEAD' ? 'write' : 'read';
      record({ kind, method: m, path: p, query: url.search, status });
      return send(req, res, status, out.body, out.delay ?? 0);
    }

    // ── 인증: 어떤 계정·비밀번호든 fixture 사용자로 로그인된다 ──
    if (p === '/auth/login' && m === 'POST') {
      record({ kind: 'auth', method: m, path: p });
      return send(req, res, 200, {
        accessToken: 'mock-access-token',
        refreshToken: 'mock-refresh-token',
        user,
      });
    }
    if (p === '/auth/session' && m === 'GET') {
      return send(req, res, 200, { id: user.id, role: user.role, storeId: user.storeId });
    }
    if (p === '/auth/refresh' && m === 'POST') {
      record({ kind: 'auth', method: m, path: p });
      return send(req, res, 200, {
        accessToken: 'mock-access-token',
        refreshToken: 'mock-refresh-token',
      });
    }
    if (p === '/auth/firebase-token' && m === 'GET') {
      if (firebaseToken) {
        record({ kind: 'auth', method: m, path: p });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', ...corsHeaders(req) });
        return res.end(firebaseToken());
      }
      // 에뮬레이터 없이 띄운 앱은 Firebase 로그인 자체를 시작하지 않게 실패로 응답한다.
      return send(req, res, 503, { message: '하네스: firebase-token 미지원' });
    }

    // ── fixture 경로 표에서 같은 메서드의 첫 일치 ──
    const isWrite = m !== 'GET' && m !== 'HEAD';
    for (const [method, pattern, handle] of [...scenario, ...routes]) {
      if (method !== m) continue;
      const match = p.match(pattern);
      if (!match) continue;
      const out = handle({ url, params: match.slice(1).map(decodeURIComponent), body });
      const status = out.status ?? 200;
      record({
        kind: isWrite ? 'write' : 'read',
        method: m,
        path: p,
        query: url.search,
        status,
        // 쓰기 요청 본문은 작업 전·후 동작 비교(parity.mjs)에 쓴다.
        ...(isWrite ? { body: body.slice(0, 4000) } : {}),
      });
      return send(req, res, status, out.body, out.delay ?? 0);
    }

    // ── fixture에 없는 쓰기 요청: 기록만 하고 200 ──
    if (isWrite) {
      record({ kind: 'write', method: m, path: p, query: url.search, body: body.slice(0, 4000) });
      return send(req, res, 200, {});
    }

    // 휴대폰 미리보기는 눌러 보며 돌아다닌다. 기본 자료에 없는 조회는 다른 상황에 있는 정상 응답으로 채운다.
    if (browserLogin?.screens) {
      for (const [method, pattern, handle] of Object.values(scenarioRoutes).flat()) {
        const match = method === m && p.match(pattern);
        if (!match) continue;
        const out = handle({ url, params: match.slice(1).map(decodeURIComponent), body });
        if ((out.status ?? 200) >= 400) continue;
        record({ kind: 'read', method: m, path: p, query: url.search, status: 200 });
        return send(req, res, 200, out.body);
      }
    }

    record({ kind: 'missing', method: m, path: p, query: url.search, status: 404 });
    return send(req, res, 404, { message: `하네스 fixture 없음: ${p}` });
  }

  const servers = hosts.map((host) =>
    http
      .createServer(handler)
      .on('error', (e) => console.error(`[mock-api] ${host}:${port} 바인딩 실패: ${e.message}`))
      .listen(port, host),
  );
  if (tls) {
    servers.push(
      https
        .createServer({ cert: tls.cert, key: tls.key }, handler)
        .on('error', (e) =>
          console.error(`[mock-api] https ${tls.host}:${port} 바인딩 실패: ${e.message}`),
        )
        .listen(port, tls.host),
    );
  }
  return {
    log,
    close: () => {
      for (const s of servers) s.close();
    },
  };
}
