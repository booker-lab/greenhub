import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createSourceLoader } from '../test-support/load-source.mjs';

const source = await readFile(new URL('./useSaleRounds.ts', import.meta.url), 'utf8');
const sharedRequestSource = await readFile(
  new URL('../lib/shared-request.ts', import.meta.url),
  'utf8',
);
const sharedRequestCompiled = ts.transpileModule(sharedRequestSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'shared-request.ts',
}).outputText;
/** 호출할 때마다 공유 캐시가 비어 있는 shared-request 모듈을 새로 만든다(테스트끼리 섞이지 않게). */
function freshSharedRequestModule() {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', sharedRequestCompiled)(
    () => {
      throw new Error('shared-request는 다른 모듈을 쓰지 않는다');
    },
    module,
    module.exports,
  );
  return module.exports;
}
// 표시용 오류 문구는 실제 lib/load-error-message를 쓴다(문구 규칙은 그 파일의 테스트가 검증한다).
const loadErrorMessageModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  ts.transpileModule(
    await readFile(new URL('../lib/load-error-message.ts', import.meta.url), 'utf8'),
    {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: 'load-error-message.ts',
    },
  ).outputText,
)(
  () => {
    throw new Error('load-error-message는 다른 모듈을 쓰지 않는다');
  },
  loadErrorMessageModule,
  loadErrorMessageModule.exports,
);
const { CONNECTION_UNSTABLE_MESSAGE } = loadErrorMessageModule.exports;
const SALE_ROUNDS_LOAD_FAILED_MESSAGE = '판매 회차를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';

const roundScheduleLabelModule = createSourceLoader()('@/lib/round-schedule-label');

const testableSource = `${source.replace(
  "import { getApiBaseUrl } from '@/lib/api-base-url';",
  "const getApiBaseUrl = () => 'https://api.example.test';",
)}
export { saleRoundsErrorMessage, createLoadingSaleRoundsState, createEmptySaleRoundsState, createErrorSaleRoundsState, hasRecoverableSaleRoundsData, createRefreshingSaleRoundsState, createStaleSaleRoundsState, resolveSaleRoundsRefreshStart, resolveSaleRoundsRefreshResult, fetchPublicSaleRoundsState, loadPublicSaleRoundsState, fetchPublicSaleRound };`;
const compiled = ts.transpileModule(testableSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: 'useSaleRounds.ts',
}).outputText;
const saleRoundsModule = { exports: {} };
const topLevelSharedRequest = freshSharedRequestModule();
const saleRoundsRequire = (specifier) => {
  if (specifier === 'react') {
    return {
      useCallback: (callback) => callback,
      useEffect: () => {},
      useRef: (initial) => ({ current: initial }),
      useState: (initial) => [initial, () => {}],
    };
  }
  if (specifier === '@/lib/shared-request') return topLevelSharedRequest;
  if (specifier === '@/lib/load-error-message') return loadErrorMessageModule.exports;
  if (specifier === '@/lib/round-schedule-label') return roundScheduleLabelModule;
  throw new Error(`예상하지 못한 회차 모듈 요청: ${specifier}`);
};
new Function('require', 'module', 'exports', compiled)(
  saleRoundsRequire,
  saleRoundsModule,
  saleRoundsModule.exports,
);

const {
  createLoadingSaleRoundsState,
  hasRecoverableSaleRoundsData,
  createStaleSaleRoundsState,
  resolveSaleRoundsRefreshStart,
  resolveSaleRoundsRefreshResult,
  fetchPublicSaleRoundsState,
  loadPublicSaleRoundsState,
  fetchPublicSaleRound,
  saleRoundsErrorMessage,
} = saleRoundsModule.exports;

const originalFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = originalFetch;
});

function round(id, status, orderOpenAt, storeId = 'store-1') {
  return {
    id,
    storeId,
    name: id,
    status,
    closeReason: null,
    cancellation: null,
    schedule: {
      orderOpenAt,
      orderCloseAt: orderOpenAt,
      auctionAt: orderOpenAt,
      deliveryStartAt: orderOpenAt,
      deliveryEndAt: orderOpenAt,
      timezone: 'Asia/Seoul',
    },
    deliveryRegion: {
      id: 'icheon',
      label: '이천시',
      province: '경기도',
      city: '이천시',
      enabled: true,
    },
    limits: {
      maxDeliveryAddresses: 15,
      maxItemQuantity: 30,
    },
    counters: {
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
      heldOrderCount: 0,
    },
    carrotLandingUrl: null,
    cancelledAt: null,
    completedAt: null,
    createdAt: orderOpenAt,
    updatedAt: orderOpenAt,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** 묶음 응답(`?include=items`)의 회차: 상품을 함께 싣는다. */
function withItems(rounds) {
  return rounds.map((item) => ({ ...item, items: [{ id: `${item.id}-item`, roundId: item.id }] }));
}

function isRoundsListUrl(url) {
  return String(url).includes('/sale-rounds/public?');
}

function successFetcherFor(rounds) {
  return async (input) => {
    if (isRoundsListUrl(input)) return jsonResponse({ items: withItems(rounds) });
    return jsonResponse({}, 404);
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** 시험이 끝나면 훅이 걸어 둔 다시 조회 예약을 지운다. 남으면 시험 프로세스가 그만큼 늦게 끝난다. */
const mounted = new Set();
test.afterEach(() => {
  for (const unmount of mounted) unmount();
  mounted.clear();
});

function mountHook({ storeId = 'store-1', fetchImpl }) {
  globalThis.fetch = fetchImpl;
  const sharedRequestModule = freshSharedRequestModule();
  let currentStoreId = storeId;
  const hookModule = { exports: {} };
  const stateSlots = [];
  const refSlots = [];
  const effectSlots = [];
  let cursor = 0;
  let renderScheduled = true;
  let latest = null;

  const scheduleRender = () => {
    renderScheduled = true;
  };

  function useState(initial) {
    const index = cursor++;
    if (stateSlots[index] === undefined) {
      // React처럼 함수 초기값은 호출해 쓴다.
      stateSlots[index] = { value: typeof initial === 'function' ? initial() : initial };
    }
    const slot = stateSlots[index];
    const setState = (next) => {
      const value = typeof next === 'function' ? next(slot.value) : next;
      if (Object.is(value, slot.value)) return;
      slot.value = value;
      scheduleRender();
    };
    return [slot.value, setState];
  }

  function useRef(initial) {
    const index = cursor++;
    if (refSlots[index] === undefined) refSlots[index] = { current: initial };
    return refSlots[index];
  }

  function useCallback(fn) {
    return fn;
  }

  function useEffect(create, deps) {
    const index = cursor++;
    if (effectSlots[index] === undefined) {
      effectSlots[index] = { deps: undefined, cleanup: undefined, hasRun: false };
    }
    effectSlots[index].pendingCreate = create;
    effectSlots[index].pendingDeps = deps;
  }

  const requireForTest = (specifier) => {
    if (specifier === 'react') return { useCallback, useEffect, useRef, useState };
    if (specifier === '@/lib/api-base-url') {
      return { getApiBaseUrl: () => 'https://api.example.test' };
    }
    if (specifier === '@/lib/shared-request') return sharedRequestModule;
    if (specifier === '@/lib/load-error-message') return loadErrorMessageModule.exports;
    if (specifier === '@/lib/round-schedule-label') return roundScheduleLabelModule;
    throw new Error(`예상하지 못한 회차 모듈 요청: ${specifier}`);
  };
  new Function('require', 'module', 'exports', compiled)(
    requireForTest,
    hookModule,
    hookModule.exports,
  );

  function flushEffects() {
    for (const slot of effectSlots) {
      if (!slot || slot.pendingCreate === undefined) continue;
      const prevDeps = slot.deps;
      const nextDeps = slot.pendingDeps;
      const changed =
        !slot.hasRun ||
        prevDeps === undefined ||
        nextDeps === undefined ||
        nextDeps.length !== prevDeps.length ||
        nextDeps.some((dep, i) => !Object.is(dep, prevDeps[i]));
      if (!changed) continue;
      if (typeof slot.cleanup === 'function') {
        const cleanup = slot.cleanup;
        slot.cleanup = undefined;
        cleanup();
      }
      slot.deps = nextDeps;
      slot.hasRun = true;
      const nextCleanup = slot.pendingCreate();
      slot.cleanup = typeof nextCleanup === 'function' ? nextCleanup : undefined;
    }
  }

  function render() {
    cursor = 0;
    renderScheduled = false;
    // biome-ignore lint/correctness/useHookAtTopLevel: React를 모의한 훅 계약 단위 테스트다.
    latest = hookModule.exports.useSaleRounds(currentStoreId);
    flushEffects();
  }

  async function settle(passes = 25) {
    for (let i = 0; i < passes; i += 1) {
      if (renderScheduled) render();
      await new Promise((resolve) => setImmediate(resolve));
      if (renderScheduled) render();
    }
    if (renderScheduled) render();
  }

  const get = () => latest;
  const setStoreId = (next) => {
    currentStoreId = next;
    scheduleRender();
  };
  const unmount = () => {
    for (const slot of effectSlots) {
      if (typeof slot?.cleanup === 'function') slot.cleanup();
    }
  };
  mounted.add(unmount);
  return { get, settle, render, setStoreId, unmount };
}

test('초기 상태는 회차 데이터 없이 loading이다', () => {
  assert.deepEqual(createLoadingSaleRoundsState(), {
    rounds: [],
    currentRound: null,
    pastRounds: [],
    status: 'loading',
    loading: true,
    error: null,
    isEmpty: false,
    isRefreshing: false,
    isStale: false,
  });
});

test('1. initial success: 상품을 포함한 회차 묶음을 한 번만 조회해 현재 회차와 최신순 지난 회차를 제공한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const closed = round('round-closed', 'CLOSED', '2026-07-06T00:00:00.000Z');
  const completed = round('round-completed', 'COMPLETED', '2026-06-29T00:00:00.000Z');
  const requests = [];

  const state = await fetchPublicSaleRoundsState('store-1', async (input) => {
    requests.push(String(input));
    return jsonResponse({ items: withItems([completed, open, closed]) });
  });

  assert.equal(state.status, 'success');
  assert.equal(state.loading, false);
  assert.equal(state.isEmpty, false);
  assert.equal(state.error, null);
  assert.equal(state.isRefreshing, false);
  assert.equal(state.isStale, false);
  assert.equal(state.currentRound?.id, 'round-open');
  assert.deepEqual(
    state.pastRounds.map((item) => item.id),
    ['round-closed', 'round-completed'],
  );
  assert.deepEqual(
    state.rounds.map((item) => item.id),
    ['round-open', 'round-closed', 'round-completed'],
  );
  assert.equal(state.currentRound?.items[0]?.id, 'round-open-item');
  // 회차 수와 상관없이 요청은 한 번이고, 지난 회차는 화면 개수(2)+1개만 받는다.
  assert.deepEqual(requests, [
    'https://api.example.test/stores/store-1/sale-rounds/public?include=items&past=3',
  ]);
  assert.ok(hasRecoverableSaleRoundsData(state));
});

test('지난 회차는 최신 2개만 보여 주고, 마감 회차가 지금 회차가 되어도 지난 회차 2개가 남는다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const past = [
    round('past-1', 'CLOSED', '2026-07-06T00:00:00.000Z'),
    round('past-2', 'COMPLETED', '2026-06-29T00:00:00.000Z'),
    round('past-3', 'COMPLETED', '2026-06-22T00:00:00.000Z'),
  ];

  const withOpen = await fetchPublicSaleRoundsState('store-1', successFetcherFor([open, ...past]));
  assert.equal(withOpen.currentRound?.id, 'round-open');
  assert.deepEqual(
    withOpen.pastRounds.map((item) => item.id),
    ['past-1', 'past-2'],
  );

  const closedOnly = await fetchPublicSaleRoundsState('store-1', successFetcherFor(past));
  assert.equal(closedOnly.currentRound?.id, 'past-1');
  assert.deepEqual(
    closedOnly.pastRounds.map((item) => item.id),
    ['past-2', 'past-3'],
  );
});

test('같은 매장 회차 조회는 화면 사이에서 공유하고, 실패는 공유하지 않으며 fresh는 새로 보낸다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  let calls = 0;
  let fail = true;
  globalThis.fetch = async (input) => {
    calls += 1;
    if (fail) return jsonResponse({}, 503);
    return successFetcherFor([open])(input);
  };

  const failed = await loadPublicSaleRoundsState('store-share');
  assert.equal(failed.status, 'error');
  fail = false;
  const first = await loadPublicSaleRoundsState('store-share');
  const second = await loadPublicSaleRoundsState('store-share');
  assert.equal(first.status, 'success');
  assert.equal(second, first);
  assert.equal(calls, 2, '실패 뒤 한 번 더 보내고, 성공은 공유한다');

  const fresh = await loadPublicSaleRoundsState('store-share', { fresh: true });
  assert.equal(fresh.status, 'success');
  assert.equal(calls, 3);
  await loadPublicSaleRoundsState('store-other');
  assert.equal(calls, 4, '다른 매장은 따로 보낸다');
});

test('목록 밖 회차 하나 조회: 같은 매장·같은 회차만 받고, 없는 회차는 null, 읽지 못하면 던진다', async () => {
  const old = round('round-old', 'COMPLETED', '2026-05-01T00:00:00.000Z');
  const requests = [];
  const found = await fetchPublicSaleRound('store-1', 'round-old', async (input) => {
    requests.push(String(input));
    return jsonResponse({ ...old, items: [] });
  });
  assert.equal(found?.id, 'round-old');
  assert.deepEqual(requests, [
    'https://api.example.test/stores/store-1/sale-rounds/public/round-old',
  ]);

  const otherStore = round('round-old', 'COMPLETED', '2026-05-01T00:00:00.000Z', 'store-2');
  assert.equal(
    await fetchPublicSaleRound('store-1', 'round-old', async () =>
      jsonResponse({ ...otherStore, items: [] }),
    ),
    null,
  );
  assert.equal(
    await fetchPublicSaleRound('store-1', 'round-old', async () => jsonResponse({}, 404)),
    null,
  );
  // 읽지 못한 것은 없는 회차가 아니다.
  for (const fail of [
    async () => {
      throw new Error('network');
    },
    async () => jsonResponse({}, 503),
    async () => jsonResponse({}, 429),
    async () => jsonResponse({ id: 'round-old' }),
  ]) {
    await assert.rejects(fetchPublicSaleRound('store-1', 'round-old', fail));
  }
});

test('2. authoritative empty: 공개 회차가 없으면 empty 상태를 제공한다', async () => {
  const state = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ items: [] }),
  );

  assert.equal(state.status, 'empty');
  assert.equal(state.loading, false);
  assert.equal(state.isEmpty, true);
  assert.equal(state.error, null);
  assert.equal(state.isRefreshing, false);
  assert.equal(state.isStale, false);
  assert.deepEqual(state.rounds, []);
  assert.equal(state.currentRound, null);
  assert.deepEqual(state.pastRounds, []);
  assert.equal(hasRecoverableSaleRoundsData(state), false);
});

test('3. initial failure != empty: 공개 API 실패는 error를 제공하고 empty로 위장하지 않는다', async () => {
  const state = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ message: '일시적인 장애' }, 503),
  );

  assert.equal(state.status, 'error');
  assert.equal(state.loading, false);
  assert.equal(state.isEmpty, false);
  assert.equal(state.isRefreshing, false);
  assert.equal(state.isStale, false);
  // 화면에는 상태 코드("회차 조회 오류: 503") 대신 고객 문구를 넘긴다.
  assert.equal(state.error, SALE_ROUNDS_LOAD_FAILED_MESSAGE);
  assert.deepEqual(state.rounds, []);
  assert.equal(hasRecoverableSaleRoundsData(state), false);
});

test('연결 실패 원문(Failed to fetch 등)은 화면에 내지 않고 연결 안내로 바꾼다', async () => {
  for (const message of ['Failed to fetch', 'Load failed', 'fetch failed']) {
    const state = await fetchPublicSaleRoundsState('store-1', async () => {
      throw new TypeError(message);
    });
    assert.equal(state.status, 'error');
    assert.equal(state.error, CONNECTION_UNSTABLE_MESSAGE);
  }
});

test('공유 조회(loadPublicSaleRoundsState)도 연결 실패 안내를 일반 안내로 덮지 않는다', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const offline = await loadPublicSaleRoundsState('store-offline', { fresh: true });
  assert.equal(offline.status, 'error');
  assert.equal(offline.error, CONNECTION_UNSTABLE_MESSAGE);

  globalThis.fetch = async () => jsonResponse({}, 500);
  const failed = await loadPublicSaleRoundsState('store-offline', { fresh: true });
  assert.equal(failed.error, SALE_ROUNDS_LOAD_FAILED_MESSAGE);
});

test('saleRoundsErrorMessage는 원래 오류를 고객 문구로만 바꾼다', () => {
  assert.equal(saleRoundsErrorMessage(new TypeError('Failed to fetch')), CONNECTION_UNSTABLE_MESSAGE);
  assert.equal(saleRoundsErrorMessage(new Error('회차 조회 오류: 503')), SALE_ROUNDS_LOAD_FAILED_MESSAGE);
  assert.equal(saleRoundsErrorMessage(null), SALE_ROUNDS_LOAD_FAILED_MESSAGE);
});

test('malformed 응답은 정상 empty로 바꾸지 않고 error를 유지한다', async () => {
  const malformedList = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ items: 'not-an-array' }),
  );
  assert.equal(malformedList.status, 'error');
  assert.equal(malformedList.isEmpty, false);
  // 응답 형식 오류 원문은 화면에 내지 않는다.
  assert.equal(malformedList.error, SALE_ROUNDS_LOAD_FAILED_MESSAGE);

  // 상품이 빠진 회차가 섞이면 정상 결과로 보지 않는다.
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const malformedDetail = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ items: [open] }),
  );
  assert.equal(malformedDetail.status, 'error');
  assert.equal(malformedDetail.isEmpty, false);
});

test('판매 중 회차가 없으면 주문 시작이 가장 이른 예정 회차를 선택한다', async () => {
  const now = new Date('2026-07-18T03:00:00.000Z');
  const nearest = round('round-nearest', 'SCHEDULED', '2026-07-19T15:00:00.000Z');
  const later = round('round-later', 'SCHEDULED', '2026-07-26T15:00:00.000Z');

  const state = await fetchPublicSaleRoundsState(
    'store-1',
    successFetcherFor([later, nearest]),
    now,
  );

  assert.equal(state.status, 'success');
  assert.equal(state.currentRound?.id, 'round-nearest');
});

test('서버가 예정이라고 한 회차는 기기 시각이 주문 시작을 지났어도 예정 회차로 남는다', async () => {
  const scheduled = round('round-scheduled', 'SCHEDULED', '2026-07-18T01:00:00.000Z');
  const closed = round('round-closed', 'CLOSED', '2026-07-11T01:00:00.000Z');

  const state = await fetchPublicSaleRoundsState(
    'store-1',
    successFetcherFor([closed, scheduled]),
    new Date('2026-07-18T01:03:00.000Z'),
  );

  assert.equal(state.currentRound?.id, 'round-scheduled');
  assert.equal(state.currentRound?.status, 'SCHEDULED');
  assert.deepEqual(
    state.pastRounds.map((item) => item.id),
    ['round-closed'],
  );
});

test('자리가 모두 찬 이번 회차는 마감 시각 전까지 다음 예정 회차보다 먼저 보인다', async () => {
  const full = {
    ...round('round-full', 'CLOSED', '2026-07-13T01:00:00.000Z'),
    closeReason: 'CAPACITY',
  };
  full.schedule = { ...full.schedule, orderCloseAt: '2026-07-19T15:00:00.000Z' };
  const next = round('round-next', 'SCHEDULED', '2026-07-20T01:00:00.000Z');
  const at = (now) =>
    fetchPublicSaleRoundsState('store-1', successFetcherFor([full, next]), new Date(now));

  assert.equal((await at('2026-07-18T03:00:00.000Z')).currentRound?.id, 'round-full');
  assert.equal((await at('2026-07-19T15:00:00.000Z')).currentRound?.id, 'round-next');
});

test('4. success → refresh start는 이전 데이터를 유지하고 refreshing을 표현한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const previous = await fetchPublicSaleRoundsState('store-1', successFetcherFor([open]));
  assert.equal(previous.status, 'success');

  const started = resolveSaleRoundsRefreshStart(previous);
  assert.equal(started.status, 'refreshing');
  assert.equal(started.isRefreshing, true);
  assert.equal(started.isStale, false);
  assert.equal(started.loading, false);
  assert.equal(started.isEmpty, false);
  assert.equal(started.error, null);
  assert.deepEqual(
    started.rounds.map((item) => item.id),
    ['round-open'],
  );
  assert.equal(started.currentRound?.id, 'round-open');

  const emptyPrevious = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ items: [] }),
  );
  assert.deepEqual(resolveSaleRoundsRefreshStart(emptyPrevious), createLoadingSaleRoundsState());

  const failurePrevious = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({}, 500),
  );
  assert.deepEqual(resolveSaleRoundsRefreshStart(failurePrevious), createLoadingSaleRoundsState());
});

test('5. success → refresh failure는 이전 결과를 보존하고 stale/error를 노출한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const previous = await fetchPublicSaleRoundsState('store-1', successFetcherFor([open]));
  const failed = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({}, 503),
  );
  assert.equal(failed.status, 'error');

  const stale = resolveSaleRoundsRefreshResult(previous, failed);
  assert.equal(stale.status, 'stale');
  assert.equal(stale.isStale, true);
  assert.equal(stale.isRefreshing, false);
  assert.equal(stale.loading, false);
  assert.equal(stale.isEmpty, false);
  assert.notEqual(stale.error, null);
  assert.deepEqual(
    stale.rounds.map((item) => item.id),
    ['round-open'],
  );
  assert.equal(stale.currentRound?.id, 'round-open');

  const withoutPrevious = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ items: [] }),
  );
  const initialFailure = resolveSaleRoundsRefreshResult(withoutPrevious, failed);
  assert.equal(initialFailure.status, 'error');
  assert.equal(initialFailure.isStale, false);
  assert.deepEqual(initialFailure.rounds, []);
});

test('6. success → refresh success는 최신 결과로 교체하고 stale을 해제한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const previous = await fetchPublicSaleRoundsState('store-1', successFetcherFor([open]));
  const stale = createStaleSaleRoundsState(previous, new Error('회차 조회 오류: 503'));
  assert.equal(stale.isStale, true);
  // 원래 오류로 만들어도 화면 문구는 고객 문구이고, 이미 고객 문구인 오류 상태의 error는 그대로 이어 쓴다.
  assert.equal(stale.error, SALE_ROUNDS_LOAD_FAILED_MESSAGE);
  assert.equal(
    createStaleSaleRoundsState(previous, CONNECTION_UNSTABLE_MESSAGE).error,
    CONNECTION_UNSTABLE_MESSAGE,
  );

  const nextOpen = round('round-next', 'OPEN', '2026-07-20T00:00:00.000Z');
  const next = await fetchPublicSaleRoundsState('store-1', successFetcherFor([nextOpen]));
  const replaced = resolveSaleRoundsRefreshResult(stale, next);
  assert.equal(replaced.status, 'success');
  assert.equal(replaced.isStale, false);
  assert.equal(replaced.isRefreshing, false);
  assert.equal(replaced.error, null);
  assert.deepEqual(
    replaced.rounds.map((item) => item.id),
    ['round-next'],
  );
});

test('7. success → refresh authoritative empty는 이전 데이터를 제거한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const previous = await fetchPublicSaleRoundsState('store-1', successFetcherFor([open]));
  const emptied = await fetchPublicSaleRoundsState('store-1', async () =>
    jsonResponse({ items: [] }),
  );
  const resolved = resolveSaleRoundsRefreshResult(previous, emptied);
  assert.equal(resolved.status, 'empty');
  assert.equal(resolved.isEmpty, true);
  assert.equal(resolved.isStale, false);
  assert.deepEqual(resolved.rounds, []);
  assert.equal(resolved.currentRound, null);
});

test('hook: success → refetch 시작은 데이터를 유지하고 refreshing을 노출한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const gate = deferred();
  let listCalls = 0;
  const harness = mountHook({
    storeId: 'store-1',
    fetchImpl: async () => {
      listCalls += 1;
      if (listCalls === 1) return jsonResponse({ items: withItems([open]) });
      return gate.promise;
    },
  });
  await harness.settle();
  assert.equal(harness.get().status, 'success');
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-open'],
  );

  harness.get().refetch();
  await harness.settle(5);
  assert.equal(harness.get().status, 'refreshing');
  assert.equal(harness.get().isRefreshing, true);
  assert.equal(harness.get().loading, false);
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-open'],
  );

  gate.resolve(jsonResponse({ items: [] }));
  await harness.settle();
  assert.equal(harness.get().status, 'empty');
  assert.deepEqual(harness.get().rounds, []);
});

test('hook: success → refresh failure는 stale 데이터를 유지하고 retry를 노출한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  let mode = 'success';
  const harness = mountHook({
    storeId: 'store-1',
    fetchImpl: async (input) => {
      if (mode === 'success') return successFetcherFor([open])(input);
      return jsonResponse({}, 503);
    },
  });
  await harness.settle();
  assert.equal(harness.get().status, 'success');

  mode = 'failure';
  harness.get().refetch();
  await harness.settle();

  assert.equal(harness.get().status, 'stale');
  assert.equal(harness.get().isStale, true);
  assert.equal(harness.get().isEmpty, false);
  assert.notEqual(harness.get().error, null);
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-open'],
  );
  assert.equal(typeof harness.get().refetch, 'function');
});

test('hook: success → refresh success는 데이터를 교체한다', async () => {
  const open = round('round-open', 'OPEN', '2026-07-13T00:00:00.000Z');
  const next = round('round-next', 'OPEN', '2026-07-20T00:00:00.000Z');
  let current = [open];
  const harness = mountHook({
    storeId: 'store-1',
    fetchImpl: async (input) => successFetcherFor(current)(input),
  });
  await harness.settle();
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-open'],
  );

  current = [next];
  harness.get().refetch();
  await harness.settle();

  assert.equal(harness.get().status, 'success');
  assert.equal(harness.get().isStale, false);
  assert.equal(harness.get().error, null);
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-next'],
  );
});

test('8. hook: storeId scope 변경은 이전 store 회차를 stale로 유지하지 않는다', async () => {
  const openA = round('round-a', 'OPEN', '2026-07-13T00:00:00.000Z', 'store-a');
  const openB = round('round-b', 'OPEN', '2026-07-13T00:00:00.000Z', 'store-b');
  const harness = mountHook({
    storeId: 'store-a',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/stores/store-a/')) return successFetcherFor([openA])(input);
      if (url.includes('/stores/store-b/')) return successFetcherFor([openB])(input);
      return jsonResponse({}, 404);
    },
  });
  await harness.settle();
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-a'],
  );

  harness.setStoreId('store-b');
  await harness.settle();

  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-b'],
  );
  assert.equal(harness.get().status, 'success');
  assert.equal(harness.get().isStale, false);
});

test('hook: scope 변경 후 실패는 이전 scope 데이터를 노출하지 않는다', async () => {
  const openA = round('round-a', 'OPEN', '2026-07-13T00:00:00.000Z', 'store-a');
  const harness = mountHook({
    storeId: 'store-a',
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('/stores/store-a/')) return successFetcherFor([openA])(input);
      return jsonResponse({}, 500);
    },
  });
  await harness.settle();
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-a'],
  );

  harness.setStoreId('store-b');
  await harness.settle();

  assert.equal(harness.get().status, 'error');
  assert.equal(harness.get().isStale, false);
  assert.deepEqual(harness.get().rounds, []);
  assert.notEqual(harness.get().error, null);
});

test('9. hook: 늦은 이전 요청은 새 scope/newer refresh를 덮지 않는다', async () => {
  const openA = round('round-a', 'OPEN', '2026-07-13T00:00:00.000Z', 'store-a');
  const openB = round('round-b', 'OPEN', '2026-07-13T00:00:00.000Z', 'store-b');
  const first = deferred();
  const second = deferred();
  let listCalls = 0;
  const harness = mountHook({
    storeId: 'store-a',
    fetchImpl: async () => {
      listCalls += 1;
      if (listCalls === 1) return first.promise;
      return second.promise;
    },
  });
  await harness.settle(5);

  harness.setStoreId('store-b');
  await harness.settle(5);

  second.resolve(jsonResponse({ items: withItems([openB]) }));
  await harness.settle();
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-b'],
  );

  first.resolve(jsonResponse({ items: withItems([openA]) }));
  await harness.settle();

  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-b'],
  );
  assert.equal(harness.get().isStale, false);
});

test('hook: stale refetch 응답은 더 최신 refetch 결과를 덮지 않는다', async () => {
  const openA = round('round-a', 'OPEN', '2026-07-13T00:00:00.000Z');
  const openB = round('round-b', 'OPEN', '2026-07-20T00:00:00.000Z');
  const first = deferred();
  const second = deferred();
  let n = 0;
  const harness = mountHook({
    storeId: 'store-1',
    fetchImpl: async (input) => {
      n += 1;
      if (n === 1) return successFetcherFor([openA])(input);
      if (n === 2) return first.promise;
      return second.promise;
    },
  });
  await harness.settle();
  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-a'],
  );

  harness.get().refetch();
  await harness.settle(5);
  harness.get().refetch();
  await harness.settle(5);

  second.resolve(jsonResponse({ items: withItems([openB]) }));
  await harness.settle();

  first.resolve(jsonResponse({ items: withItems([openA]) }));
  await harness.settle();

  assert.deepEqual(
    harness.get().rounds.map((item) => item.id),
    ['round-b'],
  );
});

test('hook 소스는 request race 보호와 scope 격리를 유지한다', () => {
  assert.match(source, /requestId/);
  assert.match(source, /requestId\.current !== currentRequestId|requestId\.current === currentRequestId/);
  assert.match(source, /scopeRef/);
  assert.match(source, /hasRecoverableSaleRoundsData/);
  assert.match(source, /createRefreshingSaleRoundsState/);
  assert.match(source, /createStaleSaleRoundsState/);
});

const { roundBoundaryRefetchDelay } = saleRoundsModule.exports;
const OPEN_AT = Date.parse('2026-11-01T01:00:00.000Z'); // 11월 1일 10:00 KST
const CLOSE_AT = Date.parse('2026-11-08T15:00:00.000Z'); // 11월 9일 00:00 KST
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (millis) => new Date(millis).toISOString();
const noSpread = () => 0;

function windowRound(id, status, openAt = OPEN_AT, closeAt = CLOSE_AT) {
  const base = round(id, status, iso(openAt));
  return {
    ...base,
    schedule: { ...base.schedule, orderOpenAt: iso(openAt), orderCloseAt: iso(closeAt) },
  };
}

test('판매 예정 회차는 주문 시작 1초 뒤에 0~3초를 흩뿌려 다시 조회한다', () => {
  const rounds = [windowRound('r', 'SCHEDULED')];
  const now = OPEN_AT - 10_000;
  assert.equal(roundBoundaryRefetchDelay(rounds, now, now, noSpread), 11_000);
  assert.equal(
    roundBoundaryRefetchDelay(rounds, now, now, () => 0.5),
    12_500,
  );
  const latest = roundBoundaryRefetchDelay(rounds, now, now, () => 0.999999);
  assert.ok(latest >= 11_000 && latest < 14_000);
  // 기본 흩뿌림도 0~3초 안이다.
  for (let i = 0; i < 20; i += 1) {
    const delay = roundBoundaryRefetchDelay(rounds, now, now);
    assert.ok(delay >= 11_000 && delay < 14_000);
  }
});

test('판매 중 회차는 주문 마감을 기준으로 하고 시간으로 바뀌지 않는 회차는 예약하지 않는다', () => {
  const now = CLOSE_AT - 60_000;
  assert.equal(roundBoundaryRefetchDelay([windowRound('r', 'OPEN')], now, now, noSpread), 61_000);
  for (const status of ['CLOSED', 'COMPLETED', 'CANCELLED', 'DRAFT']) {
    // 마감 사유가 없는 마감은 시간이 지나도 다시 열리지 않는다.
    assert.equal(roundBoundaryRefetchDelay([windowRound('r', status)], now, now, noSpread), null);
  }
  const broken = { ...windowRound('r', 'OPEN'), schedule: { orderOpenAt: 'x', orderCloseAt: 'x' } };
  assert.equal(roundBoundaryRefetchDelay([broken], now, now, noSpread), null);
  assert.equal(roundBoundaryRefetchDelay([], now, now, noSpread), null);
  assert.equal(roundBoundaryRefetchDelay([windowRound('r', 'OPEN')], Number.NaN, now), null);
});

test('24시간보다 먼 경계는 예약하지 않아 setTimeout 상한(약 24.8일)을 넘지 않는다', () => {
  const rounds = [windowRound('r', 'SCHEDULED')];
  const far = OPEN_AT - DAY_MS - 1;
  assert.equal(roundBoundaryRefetchDelay(rounds, far, far, noSpread), null);
  const withinDay = roundBoundaryRefetchDelay(
    rounds,
    OPEN_AT - DAY_MS,
    OPEN_AT - DAY_MS,
    () => 0.999999,
  );
  assert.ok(withinDay !== null && withinDay < 2 ** 31 - 1);
});

test('경계 전에 받은 정보는 경계가 한참 지났어도 1초 뒤 다시 조회한다', () => {
  // 숨은 탭·잠든 기기.
  assert.equal(
    roundBoundaryRefetchDelay(
      [windowRound('r', 'SCHEDULED')],
      OPEN_AT + 3 * 3600_000,
      OPEN_AT - 1,
      noSpread,
    ),
    1000,
  );
});

test('경계 뒤에 받았는데 아직 이전 상태면 2·4·8·15초로 간격을 늘리며 바뀔 때까지 계속 확인한다', () => {
  for (const [status, boundary] of [
    ['SCHEDULED', OPEN_AT],
    ['OPEN', CLOSE_AT],
  ]) {
    const rounds = [windowRound('r', status)];
    const delayAt = (elapsed) =>
      roundBoundaryRefetchDelay(rounds, boundary + elapsed, boundary + elapsed - 100, noSpread);
    assert.equal(delayAt(1500), 2000);
    assert.equal(delayAt(5000), 4000);
    assert.equal(delayAt(12_000), 8000);
    assert.equal(delayAt(25_000), 15_000);
    assert.equal(delayAt(60_000), 15_000);
    assert.equal(delayAt(30 * 60_000), 15_000);
  }
});

test('예정 회차는 주문 시작 5분 전부터 30초마다 확인해 느린 기기 시계에서도 열린 것을 안다', () => {
  const rounds = [windowRound('r', 'SCHEDULED')];
  const delayAt = (until) =>
    roundBoundaryRefetchDelay(rounds, OPEN_AT - until, OPEN_AT - until, noSpread);
  // 5분보다 멀면 5분 전에 첫 확인을 한다.
  assert.equal(delayAt(20 * 60_000), 15 * 60_000);
  assert.equal(delayAt(5 * 60_000), 30_000);
  assert.equal(delayAt(3 * 60_000), 30_000);
  assert.equal(delayAt(10_000), 11_000);
});

test('자리가 모두 찬 회차와 품절 상품이 있는 회차는 마감 시각 전까지 1분마다 확인한다', () => {
  const now = CLOSE_AT - DAY_MS;
  const full = { ...windowRound('full', 'CLOSED'), closeReason: 'CAPACITY' };
  const soldOut = { ...windowRound('open', 'OPEN'), items: [{ status: 'SOLD_OUT' }] };
  const selling = { ...windowRound('open', 'OPEN'), items: [{ status: 'ACTIVE' }] };
  assert.equal(roundBoundaryRefetchDelay([full], now, now, noSpread), 60_000);
  assert.equal(roundBoundaryRefetchDelay([soldOut], now, now, noSpread), 60_000);
  assert.equal(roundBoundaryRefetchDelay([selling], now, now, noSpread), DAY_MS + 1000);
  assert.equal(roundBoundaryRefetchDelay([full], CLOSE_AT, CLOSE_AT, noSpread), null);
  for (const closeReason of ['MANUAL', 'SCHEDULE_ENDED']) {
    assert.equal(roundBoundaryRefetchDelay([{ ...full, closeReason }], now, now, noSpread), null);
  }
});

test('여러 회차 중 가장 가까운 때를 쓴다', () => {
  const now = OPEN_AT - 10_000;
  const rounds = [
    windowRound('later', 'SCHEDULED', OPEN_AT + 3600_000, CLOSE_AT + DAY_MS),
    windowRound('soon', 'SCHEDULED'),
    windowRound('past', 'COMPLETED'),
  ];
  assert.equal(roundBoundaryRefetchDelay(rounds, now, now, noSpread), 11_000);
});

function boundaryServer() {
  const server = { listCalls: 0 };
  const current = () => windowRound('round-open', Date.now() >= CLOSE_AT ? 'CLOSED' : 'OPEN');
  server.fetch = async (input) => {
    if (isRoundsListUrl(input)) {
      server.listCalls += 1;
      return jsonResponse({ items: [{ ...current(), items: [] }] });
    }
    return jsonResponse({}, 404);
  };
  return server;
}

test('hook: 주문 마감이 지나면 새로고침 없이 다시 조회해 마감 상태로 바꾸고 더 부르지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: CLOSE_AT - 10_000 });
  const server = boundaryServer();
  const harness = mountHook({ storeId: 'store-1', fetchImpl: server.fetch });
  await harness.settle();
  assert.equal(harness.get().currentRound?.status, 'OPEN');
  assert.equal(server.listCalls, 1);

  t.mock.timers.tick(10_000);
  await harness.settle();
  assert.equal(server.listCalls, 1, '경계 순간이 아니라 1초 뒤부터 부른다');

  t.mock.timers.tick(4_000);
  await harness.settle();
  assert.equal(server.listCalls, 2);
  assert.equal(harness.get().currentRound?.status, 'CLOSED');
  assert.equal(harness.get().status, 'success');

  t.mock.timers.tick(10 * 60_000);
  await harness.settle();
  assert.equal(server.listCalls, 2);
  harness.unmount();
});

test('hook: 화면을 떠나면 경계 다시 조회 예약을 지운다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: CLOSE_AT - 10_000 });
  const server = boundaryServer();
  const harness = mountHook({ storeId: 'store-1', fetchImpl: server.fetch });
  await harness.settle();
  harness.unmount();

  t.mock.timers.tick(60_000);
  await harness.settle();
  assert.equal(server.listCalls, 1);
});

test('hook: 숨은 탭은 경계 순간에 부르지 않고 화면에 돌아오면 바로 다시 조회한다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: CLOSE_AT - 10_000 });
  const listeners = new Set();
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (type, listener) => type === 'visibilitychange' && listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  t.after(() => {
    delete globalThis.document;
  });
  const server = boundaryServer();
  const harness = mountHook({ storeId: 'store-1', fetchImpl: server.fetch });
  await harness.settle();
  assert.equal(listeners.size, 1);

  globalThis.document.visibilityState = 'hidden';
  t.mock.timers.tick(20_000);
  await harness.settle();
  assert.equal(server.listCalls, 1);

  globalThis.document.visibilityState = 'visible';
  for (const listener of listeners) listener();
  await harness.settle();
  t.mock.timers.tick(4_000);
  await harness.settle();
  assert.equal(server.listCalls, 2);
  assert.equal(harness.get().currentRound?.status, 'CLOSED');

  harness.unmount();
  assert.equal(listeners.size, 0);
});

function visibleDocument(t) {
  const listeners = new Set();
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (type, listener) => type === 'visibilitychange' && listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  t.after(() => {
    delete globalThis.document;
  });
  return (visibilityState) => {
    globalThis.document.visibilityState = visibilityState;
    for (const listener of [...listeners]) listener();
  };
}

function roundsServer(currentRounds) {
  const server = { listCalls: 0 };
  server.fetch = async () => {
    server.listCalls += 1;
    return jsonResponse({ items: currentRounds() });
  };
  return server;
}

async function advance(t, harness, millis, step = 1000) {
  for (let passed = 0; passed < millis; passed += step) {
    t.mock.timers.tick(step);
    await harness.settle(4);
  }
}

for (const [name, skew] of [
  ['3분 빠른', 180_000],
  ['3분 느린', -180_000],
]) {
  test(`hook: 시계가 ${name} 기기에서도 예정을 유지하다가 서버가 열면 판매 중으로 바뀐다`, async (t) => {
    // 기기 시각 = 서버 시각 + skew
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: OPEN_AT - 240_000 + skew });
    visibleDocument(t);
    const serverNow = () => Date.now() - skew;
    const server = roundsServer(() => [
      { ...windowRound('r', serverNow() >= OPEN_AT ? 'OPEN' : 'SCHEDULED'), items: [] },
    ]);
    const harness = mountHook({ storeId: 'store-1', fetchImpl: server.fetch });
    await harness.settle();

    while (serverNow() < OPEN_AT) {
      assert.equal(harness.get().currentRound?.status, 'SCHEDULED');
      await advance(t, harness, 5000, 5000);
    }
    await advance(t, harness, 35_000, 5000);
    assert.equal(harness.get().currentRound?.status, 'OPEN');
    harness.unmount();
  });
}

test('hook: 화면에 돌아왔을 때 읽은 지 30초가 지났으면 회차 상태와 상관없이 바로 다시 읽는다', async (t) => {
  for (const status of ['OPEN', 'CLOSED', 'SCHEDULED']) {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: OPEN_AT - 2 * DAY_MS });
    const setVisibility = visibleDocument(t);
    const server = roundsServer(() => [{ ...windowRound('r', status), items: [] }]);
    const harness = mountHook({ storeId: 'store-1', fetchImpl: server.fetch });
    await harness.settle();
    assert.equal(server.listCalls, 1);

    setVisibility('hidden');
    t.mock.timers.tick(20_000);
    setVisibility('visible');
    await harness.settle();
    assert.equal(server.listCalls, 1, `${status}: 방금 읽었으면 다시 읽지 않는다`);

    setVisibility('hidden');
    t.mock.timers.tick(10_000);
    setVisibility('visible');
    await harness.settle();
    assert.equal(server.listCalls, 2, status);
    harness.unmount();
    t.mock.timers.reset();
  }
});

test('hook: 자리가 모두 찬 회차를 보는 동안 다시 읽어 자리가 나면 판매 중으로 바꾼다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: CLOSE_AT - DAY_MS });
  const setVisibility = visibleDocument(t);
  let full = true;
  const server = roundsServer(() => [
    full
      ? { ...windowRound('r', 'CLOSED'), closeReason: 'CAPACITY', items: [] }
      : { ...windowRound('r', 'OPEN'), items: [] },
  ]);
  const harness = mountHook({ storeId: 'store-1', fetchImpl: server.fetch });
  await harness.settle();

  setVisibility('hidden');
  await advance(t, harness, 5 * 60_000, 10_000);
  assert.equal(server.listCalls, 1, '가려진 동안에는 읽지 않는다');
  setVisibility('visible');
  await harness.settle();
  assert.equal(server.listCalls, 2);
  assert.equal(harness.get().currentRound?.status, 'CLOSED');

  full = false;
  await advance(t, harness, 64_000, 4000);
  assert.equal(server.listCalls, 3);
  assert.equal(harness.get().currentRound?.status, 'OPEN');
  harness.unmount();
});

test('hook: 저절로 다시 읽는 동안과 실패했을 때 보이던 회차를 그대로 두고 다음 때에 다시 읽는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: CLOSE_AT - DAY_MS });
  visibleDocument(t);
  let calls = 0;
  let failing = false;
  let release = null;
  const harness = mountHook({
    storeId: 'store-1',
    fetchImpl: async () => {
      calls += 1;
      if (failing) return jsonResponse({}, 503);
      if (calls === 2) await new Promise((resolve) => (release = resolve));
      return jsonResponse({
        items: [{ ...windowRound('r', 'CLOSED'), closeReason: 'CAPACITY', items: [] }],
      });
    },
  });
  await harness.settle();

  await advance(t, harness, 64_000, 4000);
  assert.equal(calls, 2);
  assert.equal(harness.get().status, 'success', '읽는 중 안내를 띄우지 않는다');
  release();
  await harness.settle();

  failing = true;
  await advance(t, harness, 64_000, 4000);
  assert.equal(calls, 3);
  assert.equal(harness.get().status, 'success');
  assert.equal(harness.get().currentRound?.id, 'r');
  await advance(t, harness, 64_000, 4000);
  assert.equal(calls, 4);
  harness.unmount();
});
