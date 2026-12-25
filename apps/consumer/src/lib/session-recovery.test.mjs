import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');

async function load() {
  const compiled = ts.transpileModule(await read('./session-recovery.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', compiled)(
    module,
    module.exports,
    createRequire(import.meta.url),
  );
  return module.exports;
}

const SESSION_PATH = '/api/auth/session';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const user = (accessToken, extra = {}) => ({ user: { id: 'c1', accessToken, ...extra } });

/** 세션 요청의 응답을 시험이 정하는 창. */
function createWindow() {
  const calls = [];
  const target = {
    location: { origin: 'https://shop.example.test' },
    fetch: (input, init) =>
      new Promise((resolve, reject) => {
        calls.push({ input, init, resolve, reject });
        init?.signal?.addEventListener('abort', () => reject(init.signal.reason));
      }),
  };
  return { target, calls };
}

async function watch(options = {}) {
  const { watchSessionReads } = await load();
  const { target, calls } = createWindow();
  const original = target.fetch;
  const reads = [];
  const stop = watchSessionReads({ target, onRead: (r) => reads.push(r), ...options });
  return { target, calls, reads, stop, original };
}

test('세션 조회: 정상 응답의 세션, 정상인 빈 응답, 조회 실패를 가른다', async () => {
  const cases = [
    ['세션', (call) => call.resolve(json(user('t1'))), { kind: 'session', session: user('t1') }],
    ['빈 응답(null)', (call) => call.resolve(json(null)), { kind: 'empty' }],
    ['빈 응답({})', (call) => call.resolve(json({})), { kind: 'empty' }],
    ['네트워크 오류', (call) => call.reject(new TypeError('Failed to fetch')), { kind: 'failed' }],
    ['5xx', (call) => call.resolve(json(null, 503)), { kind: 'failed' }],
    ['사용자 없는 오류 본문', (call) => call.resolve(json({ error: 'x' })), { kind: 'failed' }],
    ['JSON이 아닌 응답', (call) => call.resolve(new Response('<html>')), { kind: 'failed' }],
  ];
  for (const [name, answer, expected] of cases) {
    const { target, calls, reads } = await watch();
    const response = target.fetch(SESSION_PATH, { headers: {} }).catch(() => null);
    answer(calls[0]);
    const received = await response;
    // 부른 쪽이 응답을 받기 전에 판정이 끝나 있고, 본문도 그대로 읽을 수 있다.
    assert.deepEqual(reads, [expected], name);
    if (received) assert.equal(received.bodyUsed, false, name);
  }
});

test('세션 조회: 답이 없으면 기한에 끊고 실패로 본다', async () => {
  const { target, reads } = await watch({ timeoutMs: 10 });
  await assert.rejects(target.fetch(SESSION_PATH, { headers: {} }));
  assert.deepEqual(reads, [{ kind: 'failed' }]);
});

test('세션 조회: 다른 요청은 건드리지 않고, 갱신 요청(POST)은 세션을 받았을 때만 쓴다', async () => {
  const { target, calls, reads } = await watch();
  const init = { method: 'POST', body: '{}' };
  void target.fetch('/api/auth/csrf');
  void target.fetch('https://api.example.test/api/auth/session');
  const ended = target.fetch(SESSION_PATH, init);
  assert.equal(calls[0].init, undefined);
  assert.equal(calls[1].init, undefined);
  assert.equal(calls[2].init, init);
  calls[2].resolve(json(null));
  await ended;
  assert.deepEqual(reads, []);
  const renewed = target.fetch(SESSION_PATH, init);
  calls[3].resolve(json(user('t2')));
  await renewed;
  assert.deepEqual(reads, [{ kind: 'session', session: user('t2') }]);
});

test('세션 조회: 먼저 보낸 조회가 늦게 끝나도 나중 조회의 결과를 덮지 않는다', async () => {
  const { target, calls, reads } = await watch();
  const older = target.fetch(SESSION_PATH, {});
  const newer = target.fetch(SESSION_PATH, {});
  calls[1].resolve(json(null));
  await newer;
  calls[0].resolve(json(user('old')));
  await older;
  assert.deepEqual(reads, [{ kind: 'empty' }]);
});

test('세션 조회: 멈추면 원래 fetch로 되돌리고, 다른 코드가 감싼 뒤면 판정만 그만둔다', async () => {
  const first = await watch();
  first.stop();
  assert.equal(first.target.fetch, first.original);

  const second = await watch();
  const inner = second.target.fetch;
  const outer = (input, init) => inner(input, init);
  second.target.fetch = outer;
  second.stop();
  assert.equal(second.target.fetch, outer);
  const response = outer(SESSION_PATH, {});
  second.calls[0].resolve(json(null));
  await response;
  assert.deepEqual(second.reads, []);
});

test('화면 세션: 조회 실패는 로그아웃이 아니다', async () => {
  const { nextSessionView, UNREAD_SESSION } = await load();
  const signedIn = nextSessionView(UNREAD_SESSION, { kind: 'session', session: user('t1') });
  assert.deepEqual(signedIn, { status: 'authenticated', session: user('t1') });
  // 로그인한 화면은 실패해도 그대로다.
  assert.equal(nextSessionView(signedIn, { kind: 'failed' }), signedIn);
  // 첫 조회가 실패하면 비로그인이 아니라 확인 중으로 남는다.
  const recovering = nextSessionView(UNREAD_SESSION, { kind: 'failed' });
  assert.deepEqual(recovering, { status: 'recovering', session: null });
  assert.equal(nextSessionView(recovering, { kind: 'failed' }), recovering);
  assert.deepEqual(
    nextSessionView(recovering, { kind: 'session', session: user('t1') }).status,
    'authenticated',
  );
});

test('화면 세션: 정상인 빈 응답은 바로 비로그인이고, 그 뒤 실패는 되살리지 않는다', async () => {
  const { nextSessionView, UNREAD_SESSION } = await load();
  const signedIn = nextSessionView(UNREAD_SESSION, { kind: 'session', session: user('t1') });
  const ended = nextSessionView(signedIn, { kind: 'empty' });
  assert.deepEqual(ended, { status: 'unauthenticated', session: null });
  assert.equal(nextSessionView(ended, { kind: 'failed' }), ended);
  assert.equal(nextSessionView(ended, { kind: 'empty' }), ended);
  assert.equal(nextSessionView(UNREAD_SESSION, { kind: 'empty' }).status, 'unauthenticated');
});

test('화면 세션: 같은 사용자·토큰을 다시 받으면 화면을 다시 그리지 않고, 바뀌면 따른다', async () => {
  const { nextSessionView, UNREAD_SESSION } = await load();
  const signedIn = nextSessionView(UNREAD_SESSION, {
    kind: 'session',
    session: { ...user('t1'), expires: '2027-01-01' },
  });
  assert.equal(
    nextSessionView(signedIn, {
      kind: 'session',
      session: { ...user('t1'), expires: '2027-01-02' },
    }),
    signedIn,
  );
  for (const session of [user('t2'), user('t1', { id: 'c2' }), user('t1', { tokenError: true })]) {
    assert.equal(nextSessionView(signedIn, { kind: 'session', session }).session, session);
  }
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

async function recovery(t, delaysMs) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { startSessionRecovery } = await load();
  const state = { calls: 0, hidden: false, settle: null, wake: null, unsubscribed: false };
  state.stop = startSessionRecovery({
    recover: () => {
      state.calls += 1;
      return new Promise((resolve) => {
        state.settle = resolve;
      });
    },
    isHidden: () => state.hidden,
    subscribeWake: (onWake) => {
      state.wake = onWake;
      return () => {
        state.unsubscribed = true;
      };
    },
    delaysMs,
  });
  state.advance = async (ms) => {
    t.mock.timers.tick(ms);
    await flush();
  };
  state.fail = async () => {
    state.settle();
    await flush();
  };
  return state;
}

test('되살리기: 짧은 간격을 다 쓴 뒤에도 화면이 보이는 동안은 30초마다 계속 확인한다', async (t) => {
  const state = await recovery(t, [1_000, 3_000]);
  await state.advance(999);
  assert.equal(state.calls, 0);
  await state.advance(1);
  assert.equal(state.calls, 1);
  // 앞 확인이 끝나기 전에는 겹쳐 보내지 않는다.
  await state.advance(60_000);
  assert.equal(state.calls, 1);
  await state.fail();
  await state.advance(3_000);
  assert.equal(state.calls, 2);
  for (let calls = 3; calls <= 12; calls += 1) {
    await state.fail();
    await state.advance(29_999);
    assert.equal(state.calls, calls - 1);
    await state.advance(1);
    assert.equal(state.calls, calls);
  }
});

test('되살리기: 짧은 간격을 다 쓴 뒤 화면이 숨으면 쉬고, 다시 보이면 바로 이어 간다', async (t) => {
  const state = await recovery(t, [1_000]);
  state.hidden = true;
  // 짧은 간격의 확인은 숨어 있어도 한다. 잃은 갱신 응답은 60초 안에만 되찾을 수 있다.
  await state.advance(1_000);
  assert.equal(state.calls, 1);
  await state.fail();
  await state.advance(30_000);
  await state.advance(600_000);
  assert.equal(state.calls, 1);
  state.hidden = false;
  state.wake();
  assert.equal(state.calls, 2);
  await state.fail();
  await state.advance(1_000);
  await state.fail();
  await state.advance(30_000);
  assert.equal(state.calls, 4);
});

test('되살리기: 연결이 돌아오거나 화면이 다시 보이면 바로, 처음 간격부터 다시 확인한다', async (t) => {
  const state = await recovery(t, [1_000]);
  await state.advance(1_000);
  await state.fail();
  await state.advance(10_000);
  assert.equal(state.calls, 1);
  state.wake();
  assert.equal(state.calls, 2);
  // 확인하는 동안 다시 깨어나면 겹치지 않고, 실패하면 이어서 확인한다.
  state.wake();
  assert.equal(state.calls, 2);
  await state.fail();
  await state.advance(1_000);
  assert.equal(state.calls, 3);
});

test('되살리기: 멈추면 예약한 확인과 깨움을 모두 거둔다', async (t) => {
  const state = await recovery(t, [1_000]);
  state.stop();
  await state.advance(10_000);
  state.wake();
  assert.equal(state.calls, 0);
  assert.equal(state.unsubscribed, true);
});

test('되살리기: 조회마다 한도까지 매달려도 잃은 갱신 응답을 되찾을 60초 안에 세 번 다시 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const { startSessionRecovery, watchSessionReads } = await load();
  const startedAt = [];
  // 답이 없는 서버. 조회는 watchSessionReads의 대기 한도가 끊을 때만 끝난다.
  const target = {
    location: { origin: 'https://shop.example.test' },
    fetch: (_input, init) => {
      startedAt.push(Date.now());
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });
    },
  };
  let stop = null;
  const recover = () => target.fetch(SESSION_PATH);
  watchSessionReads({
    target,
    onRead: () => {
      stop ??= startSessionRecovery({
        recover,
        isHidden: () => false,
        subscribeWake: () => () => {},
      });
    },
  });
  void recover().catch(() => {});
  for (let second = 0; second < 90; second += 1) {
    t.mock.timers.tick(1_000);
    await flush();
  }
  stop();
  assert.deepEqual(startedAt, [0, 16_000, 34_000, 56_000, 86_000]);
  assert.equal(startedAt.slice(1).filter((at) => at < 60_000).length, 3);
});

test('소비자 앱 연결: 화면은 판정한 세션을 쓰고, 로그인한 동안만 세션을 유지한다', async () => {
  const providers = await read('../app/providers.tsx');
  assert.match(providers, /<SessionProvider refetchOnWindowFocus=\{false\}>\s*<SessionRecovery>/);
  assert.doesNotMatch(providers, /refetchInterval=/);
  assert.match(providers, /<SessionContext\.Provider value=\{value\}>/);
  assert.match(providers, /if \(view\.status !== 'recovering'\) return;/);
  assert.match(
    providers,
    /startSessionRecovery\(\{[^}]*isHidden: \(\) => document\.visibilityState === 'hidden'/,
  );
  assert.match(providers, /addEventListener\('online', onWake\)/);
  assert.match(providers, /removeEventListener\('online', onWake\)/);
  assert.match(providers, /<SessionKeepAlive \/>/);
  assert.match(providers, /if \(status !== 'authenticated'\) return;/);
  assert.match(
    providers,
    /probedAccessToken\(\(await getSession\(\{ broadcast: false \}\)\)\?\.user\)/,
  );
  assert.match(providers, /refreshOverdue: refreshOverdueRef\.current/);
  assert.match(providers, /isHidden: \(\) => document\.visibilityState === 'hidden'/);
  assert.match(providers, /return stop;/);
});

test('소비자 앱 연결: 세션은 갱신할 때가 지났는지를 서버 시각으로 싣는다', async () => {
  assert.match(
    await read('../auth.ts'),
    /if \(isAccessTokenRefreshOverdue\(token\.accessTokenExpires, Date\.now\(\)\)\) \{\s*session\.user\.refreshOverdue = true;/,
  );
});
