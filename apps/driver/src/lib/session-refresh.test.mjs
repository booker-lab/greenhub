import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { revalidateSessionToken } from '../../../../packages/shared/src/session-authority.ts';
import {
  isAccessTokenRefreshOverdue,
  probedAccessToken,
  requestSessionRecheck,
  retryReadOnceOnUnauthorized,
  SESSION_KEEPALIVE_INTERVAL_MS,
  SESSION_KEEPALIVE_RETRY_MAX,
  SESSION_KEEPALIVE_RETRY_MS,
  SESSION_REFRESH_TIMEOUT_MS,
  shouldSyncSessionAccessToken,
  startSessionKeepAlive,
} from './session-refresh.ts';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const apiSource = await read('./api.ts');
const authSource = await read('../auth.ts');
const providersSource = await read('../app/providers.tsx');
const boardSource = await read('../app/board/_client.tsx');
const mapSource = await read('../app/map/page.tsx');
const detailSource = await read('../app/board/[orderId]/order-detail.tsx');
const photoCaptureSource = await read('../app/board/[orderId]/photo/photo-capture.tsx');
const holdModalSource = await read('../app/board/[orderId]/_components/DeliveryHoldModal.tsx');

// 가짜 조회: 토큰별로 정한 상태 코드를 돌려주고 호출을 기록한다.
function fakeRead(statusByToken) {
  const calls = [];
  const readOnce = async (token) => {
    calls.push(token);
    return new Response(null, { status: statusByToken[token] ?? 500 });
  };
  return { read: readOnce, calls };
}

function fakeRefresh(result) {
  const state = { calls: 0 };
  const refresh = async () => {
    state.calls += 1;
    if (result instanceof Error) throw result;
    return result;
  };
  return { refresh, state };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('조회 401이면 세션을 한 번 다시 받아 새 토큰으로 한 번만 다시 조회한다', async () => {
  const { read: readOnce, calls } = fakeRead({ expired: 401, fresh: 200 });
  const { refresh, state } = fakeRefresh('fresh');

  const response = await retryReadOnceOnUnauthorized({
    read: readOnce,
    token: 'expired',
    refreshAccessToken: refresh,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['expired', 'fresh']);
  assert.equal(state.calls, 1);
});

test('다시 조회해도 401이면 더 반복하지 않고 그 401을 돌려준다', async () => {
  const { read: readOnce, calls } = fakeRead({ expired: 401, 'still-expired': 401 });
  const { refresh, state } = fakeRefresh('still-expired');

  const response = await retryReadOnceOnUnauthorized({
    read: readOnce,
    token: 'expired',
    refreshAccessToken: refresh,
  });

  assert.equal(response.status, 401);
  assert.deepEqual(calls, ['expired', 'still-expired']);
  assert.equal(state.calls, 1);
});

test('401이 아니면 세션을 다시 받지 않고 그대로 돌려준다', async () => {
  for (const status of [200, 204, 403, 404, 409, 500, 503]) {
    const { read: readOnce, calls } = fakeRead({ token: status });
    const { refresh, state } = fakeRefresh('fresh');

    const response = await retryReadOnceOnUnauthorized({
      read: readOnce,
      token: 'token',
      refreshAccessToken: refresh,
    });

    assert.equal(response.status, status);
    assert.deepEqual(calls, ['token'], `${status}`);
    assert.equal(state.calls, 0, `${status}`);
  }
});

test('세션을 다시 받지 못하면(로그아웃·실패·빈 토큰) 처음 401을 돌려준다', async () => {
  for (const result of [null, undefined, '', 42, new Error('session fetch failed')]) {
    const { read: readOnce, calls } = fakeRead({ expired: 401 });
    const { refresh, state } = fakeRefresh(result);

    const response = await retryReadOnceOnUnauthorized({
      read: readOnce,
      token: 'expired',
      refreshAccessToken: refresh,
    });

    assert.equal(response.status, 401, String(result));
    assert.deepEqual(calls, ['expired'], String(result));
    assert.equal(state.calls, 1, String(result));
  }
});

test('세션 다시 받기가 끝나지 않으면 기한 뒤 처음 401을 돌려준다', async () => {
  const { read: readOnce, calls } = fakeRead({ expired: 401 });

  const response = await retryReadOnceOnUnauthorized({
    read: readOnce,
    token: 'expired',
    refreshAccessToken: () => new Promise(() => {}),
    refreshTimeoutMs: 5,
  });

  assert.equal(response.status, 401);
  assert.deepEqual(calls, ['expired']);
  assert.equal(SESSION_REFRESH_TIMEOUT_MS, 15_000);
});

test('네트워크 오류는 세션을 다시 받지 않고 그대로 던진다', async () => {
  const { refresh, state } = fakeRefresh('fresh');
  await assert.rejects(
    retryReadOnceOnUnauthorized({
      read: async () => {
        throw new TypeError('Failed to fetch');
      },
      token: 'token',
      refreshAccessToken: refresh,
    }),
    TypeError,
  );
  assert.equal(state.calls, 0);
});

test('세션 확인 결과가 다른 쓸 수 있는 토큰일 때만 화면 세션을 갱신한다', () => {
  assert.equal(shouldSyncSessionAccessToken('token-b', 'token-a'), true);
  assert.equal(shouldSyncSessionAccessToken('token-a', undefined), true);
  assert.equal(shouldSyncSessionAccessToken('token-a', 'token-a'), false);
  for (const probed of [null, undefined, '', 0, {}]) {
    assert.equal(shouldSyncSessionAccessToken(probed, 'token-a'), false, String(probed));
  }
});

test('세션 유지: 2분마다 확인하고 새 토큰을 받았을 때만 갱신한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const probes = ['token-a', 'token-b', null];
  let probeCalls = 0;
  let syncCalls = 0;
  const stop = startSessionKeepAlive({
    probeAccessToken: async () => {
      probeCalls += 1;
      return probes.shift();
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {
      syncCalls += 1;
    },
  });

  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS - 1);
  await flush();
  assert.equal(probeCalls, 0);

  // 같은 토큰: 갱신하지 않는다.
  t.mock.timers.tick(1);
  await flush();
  assert.equal(probeCalls, 1);
  assert.equal(syncCalls, 0);

  // jwt callback이 토큰을 갱신했다: 화면 세션을 갱신한다.
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS);
  await flush();
  assert.equal(probeCalls, 2);
  assert.equal(syncCalls, 1);

  // 확인 실패(null): 세션을 건드리지 않는다.
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS);
  await flush();
  assert.equal(probeCalls, 3);
  assert.equal(syncCalls, 1);

  stop();
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS * 3);
  await flush();
  assert.equal(probeCalls, 3);
  assert.equal(SESSION_KEEPALIVE_INTERVAL_MS, 120_000);
});

test('세션 유지: 확인 실패는 무시하고 끝나지 않은 확인과 겹쳐 보내지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let probeCalls = 0;
  let syncCalls = 0;
  let release;
  const stop = startSessionKeepAlive({
    probeAccessToken: () => {
      probeCalls += 1;
      if (probeCalls === 1) return Promise.reject(new Error('offline'));
      return new Promise((resolve) => {
        release = resolve;
      });
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {
      syncCalls += 1;
    },
    intervalMs: 1_000,
    probeTimeoutMs: 60_000,
  });

  t.mock.timers.tick(1_000);
  await flush();
  assert.equal(probeCalls, 1);
  assert.equal(syncCalls, 0);

  // 두 번째 확인이 끝나지 않은 동안에는 다음 주기에 새 확인을 보내지 않는다.
  t.mock.timers.tick(1_000);
  await flush();
  t.mock.timers.tick(1_000);
  await flush();
  assert.equal(probeCalls, 2);

  release('token-b');
  await flush();
  assert.equal(syncCalls, 1);
  t.mock.timers.tick(1_000);
  await flush();
  assert.equal(probeCalls, 3);
  stop();
});

// 토큰을 회전한 응답을 잃어도 서버는 직전 토큰을 60초 동안만 받는다(docs/specs/api/auth.md 회전 유예).
test('세션 유지: 확인이 실패하면 60초 안에 세 번까지 더 확인하고 새 토큰이면 갱신한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  // 마지막 재확인도 유예 안에 시작한다.
  assert.ok(SESSION_KEEPALIVE_RETRY_MS * SESSION_KEEPALIVE_RETRY_MAX < 60_000);
  const probes = [null, 'token-b', null, new Error('offline'), null, null];
  let probeCalls = 0;
  let syncCalls = 0;
  const stop = startSessionKeepAlive({
    probeAccessToken: async () => {
      probeCalls += 1;
      const next = probes.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {
      syncCalls += 1;
    },
  });

  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS);
  await flush();
  assert.equal(probeCalls, 1);
  t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS);
  await flush();
  assert.equal(probeCalls, 2);
  assert.equal(syncCalls, 1);

  // 계속 실패하면 세 번까지만 되풀이하고 다음 주기를 기다린다.
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS - SESSION_KEEPALIVE_RETRY_MS);
  await flush();
  assert.equal(probeCalls, 3);
  for (let i = 1; i <= SESSION_KEEPALIVE_RETRY_MAX; i += 1) {
    t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS);
    await flush();
    assert.equal(probeCalls, 3 + i);
  }
  t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS * 2);
  await flush();
  assert.equal(probeCalls, 3 + SESSION_KEEPALIVE_RETRY_MAX);
  stop();
});

// 서버는 토큰을 바꿨는데 그 응답을 잃으면 Auth.js는 옛 토큰이 든 세션을 정상 응답으로 돌려준다.
test('세션 유지: 갱신할 때가 지난 옛 토큰을 돌려받으면 성공으로 보지 않고 60초 안에 한 번 더 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const startedAt = 1_000_000_000;
  let elapsed = 0;
  const tick = async (ms) => {
    elapsed += ms;
    t.mock.timers.tick(ms);
    // 토큰 지문 계산(crypto)은 걸리는 시간이 일정하지 않으므로 확인이 시작된 뒤 끝날 때까지 기다린다.
    await flush();
    await probing;
    await flush();
  };
  const now = () => startedAt + elapsed;
  let cookie = { accessToken: 'token-a', refreshToken: 'refresh-a', accessTokenExpires: now() };
  let rotatedAt = null;
  const refreshes = [];
  // API: 처음 회전한 응답은 잃고, 유예 60초 안에 같은 토큰이 다시 오면 새 토큰을 준다.
  const refresh = async (token) => {
    refreshes.push(now());
    if (rotatedAt === null) {
      rotatedAt = now();
      return { ...token };
    }
    if (now() - rotatedAt > 60_000) return null;
    return { ...token, accessToken: 'token-b', accessTokenExpires: now() + 55 * 60_000 };
  };
  let current = 'token-a';
  let probing = Promise.resolve(null);
  const probe = async () => {
    cookie = await revalidateSessionToken(cookie, {
      verify: async () => ({ kind: 'ok' }),
      refresh,
      now,
    });
    if (!cookie) return null;
    return probedAccessToken({
      accessToken: cookie.accessToken,
      refreshOverdue: isAccessTokenRefreshOverdue(cookie.accessTokenExpires, now()),
    });
  };
  const stop = startSessionKeepAlive({
    probeAccessToken: () => {
      probing = probe();
      return probing;
    },
    currentAccessToken: () => current,
    syncSession: () => {
      current = cookie.accessToken;
    },
  });
  await tick(SESSION_KEEPALIVE_INTERVAL_MS);
  assert.equal(current, 'token-a');
  await tick(SESSION_KEEPALIVE_RETRY_MS);
  assert.equal(current, 'token-b');
  assert.equal(refreshes.length, 2);
  // 갱신한 뒤에는 토큰이 그대로여도 성공이다(확인을 두 배로 늘리지 않는다).
  await tick(SESSION_KEEPALIVE_INTERVAL_MS * 3);
  assert.equal(refreshes.length, 2);
  stop();
});

test('세션 유지: 화면을 연 세션이 이미 갱신할 때를 넘겼으면 주기를 기다리지 않고 유예 안에 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let probeCalls = 0;
  const start = (refreshOverdue) =>
    startSessionKeepAlive({
      probeAccessToken: async () => {
        probeCalls += 1;
        return null;
      },
      currentAccessToken: () => 'token-a',
      syncSession: () => {},
      refreshOverdue,
    });
  const stop = start(true);
  t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS);
  await flush();
  assert.equal(probeCalls, 1);
  // 계속 실패하면 세 번까지만 확인하고 다음 주기를 기다린다.
  for (let i = 0; i < 4; i += 1) {
    t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS);
    await flush();
  }
  assert.equal(probeCalls, SESSION_KEEPALIVE_RETRY_MAX);
  stop();
  const stopFresh = start(false);
  t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS * 2);
  await flush();
  assert.equal(probeCalls, SESSION_KEEPALIVE_RETRY_MAX);
  stopFresh();
});

test('세션 유지: 다른 곳이 청한 재확인은 하나로 묶고, 되풀이해 청해도 주기마다 세 번까지다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let probeCalls = 0;
  let syncCalls = 0;
  let next = null;
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await flush();
  };
  const stop = startSessionKeepAlive({
    probeAccessToken: async () => {
      probeCalls += 1;
      return next;
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {
      syncCalls += 1;
    },
  });
  // 대기열이 잇달아 청해도 15초 뒤 한 번 확인하고 새 토큰을 화면에 반영한다.
  next = 'token-b';
  requestSessionRecheck();
  requestSessionRecheck();
  await tick(SESSION_KEEPALIVE_RETRY_MS);
  assert.equal(probeCalls, 1);
  assert.equal(syncCalls, 1);

  // 주기 확인의 재확인과 겹치면 하나만 한다. 세 번 모두 실패했으면 다음 주기까지 더 하지 않는다.
  next = null;
  await tick(SESSION_KEEPALIVE_INTERVAL_MS - SESSION_KEEPALIVE_RETRY_MS);
  assert.equal(probeCalls, 2);
  requestSessionRecheck();
  await tick(SESSION_KEEPALIVE_RETRY_MS);
  assert.equal(probeCalls, 3);
  for (let i = 0; i < 4; i += 1) {
    requestSessionRecheck();
    await tick(SESSION_KEEPALIVE_RETRY_MS);
  }
  assert.equal(probeCalls, 2 + SESSION_KEEPALIVE_RETRY_MAX);

  stop();
  requestSessionRecheck();
  await tick(SESSION_KEEPALIVE_INTERVAL_MS);
  assert.equal(probeCalls, 2 + SESSION_KEEPALIVE_RETRY_MAX);
});

test('세션은 갱신할 때가 지났는지를 서버 시각으로 싣고, 확인은 그것으로 성공을 가린다', () => {
  assert.equal(isAccessTokenRefreshOverdue(1_000, 1_000), true);
  assert.equal(isAccessTokenRefreshOverdue(1_001, 1_000), false);
  assert.equal(isAccessTokenRefreshOverdue(undefined, 1_000), false);
  assert.equal(probedAccessToken({ accessToken: 'token-a' }), 'token-a');
  assert.equal(probedAccessToken({ accessToken: 'token-a', refreshOverdue: true }), null);
  assert.equal(probedAccessToken(undefined), null);
  assert.match(
    authSource,
    /if \(isAccessTokenRefreshOverdue\(token\.accessTokenExpires, Date\.now\(\)\)\) \{\s*session\.user\.refreshOverdue = true;/,
  );
  assert.match(
    providersSource,
    /probedAccessToken\(\(await getSession\(\{ broadcast: false \}\)\)\?\.user\)/,
  );
  assert.match(providersSource, /refreshOverdue: refreshOverdueRef\.current/);
});

test('세션 유지: 멈추면 예약한 다시 확인도 보내지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let probeCalls = 0;
  const stop = startSessionKeepAlive({
    probeAccessToken: async () => {
      probeCalls += 1;
      return null;
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {},
  });
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS);
  await flush();
  assert.equal(probeCalls, 1);
  stop();
  t.mock.timers.tick(SESSION_KEEPALIVE_RETRY_MS);
  await flush();
  assert.equal(probeCalls, 1);
});

test('세션 유지: 멈춘 뒤 도착한 확인 결과로는 갱신하지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let release;
  let syncCalls = 0;
  const stop = startSessionKeepAlive({
    probeAccessToken: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
    currentAccessToken: () => 'token-a',
    syncSession: () => {
      syncCalls += 1;
    },
    intervalMs: 1_000,
  });
  t.mock.timers.tick(1_000);
  await flush();
  stop();
  release('token-b');
  await flush();
  assert.equal(syncCalls, 0);
});

// 가짜 화면 보임 상태: hidden을 바꾸고 show()로 다시 보이게 한 것을 알린다.
function fakeVisibility() {
  const state = { hidden: false, listeners: 0 };
  let listener = null;
  return {
    state,
    isHidden: () => state.hidden,
    subscribeVisible: (onVisible) => {
      listener = onVisible;
      state.listeners += 1;
      return () => {
        listener = null;
        state.listeners -= 1;
      };
    },
    show: () => {
      state.hidden = false;
      listener?.();
    },
  };
}

test('세션 유지: 화면이 숨어 있으면 주기 확인을 건너뛰고 다시 보이면 즉시 한 번 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const visibility = fakeVisibility();
  let probeCalls = 0;
  let syncCalls = 0;
  const stop = startSessionKeepAlive({
    probeAccessToken: async () => {
      probeCalls += 1;
      return 'token-b';
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {
      syncCalls += 1;
    },
    isHidden: visibility.isHidden,
    subscribeVisible: visibility.subscribeVisible,
  });
  assert.equal(visibility.state.listeners, 1);

  // 숨은 동안은 몇 주기가 지나도 확인하지 않는다.
  visibility.state.hidden = true;
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS * 3);
  await flush();
  assert.equal(probeCalls, 0);

  // 다시 보이면 주기를 기다리지 않고 바로 확인하고, 새 토큰이면 갱신한다.
  visibility.show();
  await flush();
  assert.equal(probeCalls, 1);
  assert.equal(syncCalls, 1);

  // 보이는 동안은 다시 주기대로 확인한다.
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS);
  await flush();
  assert.equal(probeCalls, 2);

  // 멈추면 복귀 리스너도 풀리고, 이후 복귀·주기로는 확인하지 않는다.
  stop();
  assert.equal(visibility.state.listeners, 0);
  visibility.show();
  t.mock.timers.tick(SESSION_KEEPALIVE_INTERVAL_MS * 2);
  await flush();
  assert.equal(probeCalls, 2);
});

test('세션 유지: 복귀 확인도 끝나지 않은 확인과 겹쳐 보내지 않고 기한이 지나면 다시 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const visibility = fakeVisibility();
  let probeCalls = 0;
  const stop = startSessionKeepAlive({
    probeAccessToken: () => {
      probeCalls += 1;
      return new Promise(() => {});
    },
    currentAccessToken: () => 'token-a',
    syncSession: () => {},
    intervalMs: 60_000,
    probeTimeoutMs: 5_000,
    isHidden: visibility.isHidden,
    subscribeVisible: visibility.subscribeVisible,
  });

  visibility.show();
  await flush();
  assert.equal(probeCalls, 1);

  // 첫 확인이 끝나지 않은 동안 복귀가 또 와도 새 확인을 보내지 않는다.
  visibility.show();
  await flush();
  assert.equal(probeCalls, 1);

  // 확인 기한(settleWithin)이 지나면 겹침 표시가 풀려 다음 복귀 때 다시 확인한다.
  t.mock.timers.tick(5_000);
  await flush();
  visibility.show();
  await flush();
  assert.equal(probeCalls, 2);
  stop();
});

test('apiRead는 GET으로 고정되고 세션을 다시 받아 401 조회를 한 번만 다시 보낸다', () => {
  const at = apiSource.indexOf('export function apiRead');
  assert.ok(at !== -1, 'apiRead가 있어야 한다');
  const block = apiSource.slice(at);
  assert.match(block, /retryReadOnceOnUnauthorized\(\{/);
  assert.match(block, /apiFetch\(path, readToken, \{ \.\.\.options, method: 'GET' \}\)/);
  assert.match(block, /await getSession\(\)/);
  // 조회 옵션에는 method·body가 없다.
  assert.match(apiSource, /ApiReadOptions = Pick<ApiFetchOptions, 'signal' \| 'timeoutMs'>/);
});

test('기사 주문 조회는 apiRead를 쓰고 명령은 apiFetch로 한 번만 보낸다', () => {
  assert.match(
    boardSource,
    /apiRead\('\/driver\/orders', token, \{ signal: controller\.signal \}\)/,
  );
  assert.match(mapSource, /apiRead\('\/driver\/orders', token, \{ signal: controller\.signal \}\)/);
  // 상세 조회·명령 뒤 확인 조회·사진 실패 뒤 상태 조회 모두 조회 경로다.
  // 상세 조회(readDetail)는 화면 정리 때 취소할 수 있도록 signal을 함께 넘긴다.
  assert.equal(
    (
      detailSource.match(
        /apiRead\(`\/driver\/orders\/\$\{encodeURIComponent\(orderId\)\}`, token\)/g,
      ) ?? []
    ).length,
    1,
  );
  assert.equal(
    (
      detailSource.match(
        /apiRead\(`\/driver\/orders\/\$\{encodeURIComponent\(orderId\)\}`, token, \{\s*signal,\s*\}\)/g,
      ) ?? []
    ).length,
    1,
  );
  assert.match(
    photoCaptureSource,
    /apiRead\(`\/driver\/orders\/\$\{encodeURIComponent\(orderId\)\}`, token\)/,
  );
  // 모든 apiRead 호출은 기사 조회(/driver/orders 목록·상세, 배송 목록의 /driver/summary 요약)뿐이다.
  for (const source of [
    boardSource,
    mapSource,
    detailSource,
    photoCaptureSource,
    holdModalSource,
  ]) {
    for (const call of source.match(/apiRead\([^,]*,/g) ?? []) {
      assert.match(call, /^apiRead\(['`]\/driver\/(?:orders|summary['`])/, call);
    }
  }
  assert.match(
    boardSource,
    /apiRead\('\/driver\/summary', token, \{ signal: controller\.signal \}\)/,
  );
  // 명령(PATCH·POST)은 apiFetch로 한 번 보내며 apiRead로 감싸지 않는다(배송 목록의 한 번에 수거 포함).
  for (const source of [boardSource, detailSource, photoCaptureSource, holdModalSource]) {
    const commandCount = (source.match(/method: '(?:PATCH|POST)'/g) ?? []).length;
    const commandCalls = [
      ...source.matchAll(/(\w+)\(\s*`[^`]*`,\s*(?:liveTokenRef\.current \?\? )?token,\s*\{\s*method: '(?:PATCH|POST)'/g),
    ];
    assert.ok(commandCount > 0);
    assert.equal(commandCalls.length, commandCount);
    for (const [, callee] of commandCalls) assert.equal(callee, 'apiFetch');
  }
  assert.doesNotMatch(holdModalSource, /apiRead\(/);
});

test('세션 유지는 refetchInterval 대신 실패를 무시하는 확인으로 한다', () => {
  assert.match(providersSource, /<SessionKeepAlive \/>/);
  assert.match(providersSource, /startSessionKeepAlive\(\{/);
  assert.match(providersSource, /getSession\(\{ broadcast: false \}\)/);
  assert.match(providersSource, /void updateRef\.current\(\)/);
  assert.doesNotMatch(providersSource, /refetchInterval=/);
  // 숨은 화면에서는 주기 확인을 건너뛰고, 다시 보이면 즉시 확인하며 리스너를 정리한다.
  assert.match(providersSource, /isHidden: \(\) => document\.visibilityState === 'hidden'/);
  assert.match(providersSource, /addEventListener\('visibilitychange', handleVisibility\)/);
  assert.match(providersSource, /removeEventListener\('visibilitychange', handleVisibility\)/);
});

test('첫 화면 세션은 proxy가 확인한 값을 쓰고 세션 유지·토큰 오류 로그아웃은 그대로다', async () => {
  const layoutSource = await read('../app/layout.tsx');
  const proxySource = await read('../proxy.ts');
  // layout은 auth()를 다시 부르지 않는다(이미 회전된 refresh token 재사용 위험·API 왕복 추가).
  assert.doesNotMatch(layoutSource, /from '@\/auth'|\bauth\(\)/);
  assert.match(
    layoutSource,
    /decodeInitialSession\(requestHeaders\.get\(INITIAL_SESSION_HEADER\)\)/,
  );
  assert.match(layoutSource, /<Providers session=\{initialSession\}>/);
  // proxy는 브라우저가 보낸 헤더를 지우고, 기사 역할을 확인한 뒤에만 세션을 싣는다.
  assert.match(proxySource, /requestHeaders\.delete\(INITIAL_SESSION_HEADER\);/);
  const gate = proxySource.slice(proxySource.indexOf('const authGate = auth('));
  assert.ok(
    gate.indexOf("session.user.role !== 'driver'") <
      gate.indexOf('continueWithCsp(request, session)'),
  );
  // Providers는 받은 세션을 SessionProvider 첫 값으로만 넘긴다. 주기 조회는 여전히 쓰지 않는다.
  // SessionProvider의 복귀 확인도 실패하면 세션을 지우므로 끈다. 복귀 확인은 SessionKeepAlive가 한다.
  assert.match(
    providersSource,
    /<SessionProvider session=\{session\} refetchOnWindowFocus=\{false\}>/,
  );
  assert.doesNotMatch(providersSource, /refetchInterval=/);
  assert.match(
    providersSource,
    /if \(session\?\.user\?\.tokenError\) \{\s*signOut\(\{ callbackUrl: sessionEndedLoginUrl\(\) \}\);/,
  );
  assert.match(
    providersSource,
    /if \(status !== 'authenticated'\) return;\s*return startSessionKeepAlive/,
  );
  // next-auth SessionProvider는 session prop이 있으면 첫 조회를 건너뛴다(undefined만 직접 조회).
  // 판올림으로 이 규칙이 바뀌면 첫 화면이 다시 /api/auth/session을 기다리므로 여기서 잡는다.
  const nextAuthReact = await readFile(new URL(import.meta.resolve('next-auth/react')), 'utf8');
  assert.match(nextAuthReact, /const hasInitialSession = props\.session !== undefined;/);
  assert.match(nextAuthReact, /React\.useState\(!hasInitialSession\)/);
  assert.match(nextAuthReact, /if \(storageEvent \|\| __NEXTAUTH\._session === undefined\)/);
});
