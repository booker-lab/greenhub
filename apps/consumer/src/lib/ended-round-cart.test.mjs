import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';
import { cartItemOf, memoryStorage, serveRounds, testRound } from '../test-support/rounds.mjs';

// 다른 회차 상품이 담긴 장바구니에 담을 때, 끝난 회차일 때만 비우는지 실제 장바구니와 회차 조회로 본다.

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.window;
  delete globalThis.localStorage;
});

const fresh = testRound('new', 'open');
const old = testRound('old', 'ended');
const store = (items) => globalThis.localStorage.setItem('greenhub_cart', JSON.stringify(items));

/** 새 회차 상품 하나를 담는다. meanwhile: 회차를 조회하는 사이 다른 탭이 바꿔 놓는 장바구니. */
async function add(cart, rounds, { meanwhile } = {}) {
  globalThis.window = {};
  globalThis.localStorage = memoryStorage();
  store(cart);
  const calls = serveRounds(rounds);
  const load = createSourceLoader({
    react: { useCallback: (run) => run, useSyncExternalStore: (_subscribe, read) => read() },
    '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
  });
  const { addItem } = load('@/hooks/useCart').useCart();
  const adding = load('@/lib/ended-round-cart').addClearingEndedRound(
    addItem,
    cartItemOf(fresh, { quantity: 1 }),
  );
  if (meanwhile) store(meanwhile);
  const { result, cleared } = await adding;
  const stored = JSON.parse(globalThis.localStorage.getItem('greenhub_cart'));
  return { result, cleared, calls, stored, rounds: stored.map((item) => item.roundId) };
}

test('담긴 것이 끝난 회차 상품뿐이면 비우고 담는다', async () => {
  const { result, cleared, rounds } = await add(
    [cartItemOf(old), cartItemOf(old, { productId: 'p-2', roundItemId: 'old-i2' })],
    { listed: [fresh, old] },
  );
  assert.deepEqual([result.ok, cleared, rounds], [true, true, ['new']]);
});

test('목록에 없는 오래된 회차는 그 회차만 따로 읽어 정한다', async () => {
  const { rounds, calls } = await add([cartItemOf(old)], { listed: [fresh], unlisted: [old] });
  assert.deepEqual(rounds, ['new']);
  assert.ok(calls.some((path) => path.endsWith('/public/old')));
});

test('조회하는 사이 다른 탭에서 바뀐 장바구니는 비우지 않고, 그 장바구니에 평소처럼 담는다', async () => {
  const listed = [fresh, old];
  const other = cartItemOf(fresh, { productId: 'p-2', roundItemId: 'new-i2' });
  const same = await add([cartItemOf(old)], { listed }, { meanwhile: [other] });
  assert.deepEqual([same.cleared, same.stored.length, same.rounds], [false, 2, ['new', 'new']]);

  const third = cartItemOf(testRound('third', 'open'));
  const changed = await add([cartItemOf(old)], { listed }, { meanwhile: [third] });
  assert.equal(changed.result.reason, 'different_round');
  assert.deepEqual([changed.cleared, changed.rounds], [false, ['third']]);
});

test('담긴 회차가 아직 살 수 있으면(열림·예정·자리 참) 거절하고 비우지 않는다', async () => {
  for (const kind of ['open', 'scheduled', 'full']) {
    const { result, cleared, rounds } = await add([cartItemOf(old)], {
      listed: [fresh, testRound('old', kind)],
    });
    assert.equal(result.reason, 'different_round', kind);
    assert.deepEqual([cleared, rounds], [false, ['old']], kind);
  }
});

test('회차를 읽지 못했거나, 찾지 못하거나, 상태나 마감 시각이 빠졌으면 비우지 않는다', async () => {
  const { orderCloseAt: _closeAt, ...schedule } = old.schedule;
  for (const rounds of [
    { down: true },
    { listed: [fresh] },
    { listed: [] },
    { listed: [fresh, { ...old, schedule }] },
    { listed: [fresh, { ...old, status: undefined }] },
  ]) {
    const after = await add([cartItemOf(old)], rounds);
    assert.equal(after.result.reason, 'different_round');
    assert.deepEqual([after.cleared, after.rounds], [false, ['old']]);
  }
});

test('회차가 아닌 예전 판매 상품은 비우지 않는다', async () => {
  const { roundId, roundItemId, roundPrice, ...legacy } = cartItemOf(fresh);
  const { result, calls } = await add([legacy], { listed: [fresh] });
  assert.equal(result.reason, 'incompatible_cart');
  assert.deepEqual(calls, []);
});
