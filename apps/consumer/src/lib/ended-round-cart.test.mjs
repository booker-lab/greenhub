import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';
import { cartItemOf, serveRounds, testRound } from '../test-support/rounds.mjs';

// 다른 회차 상품이 담긴 장바구니에 담을 때, 끝난 회차일 때만 비우는지 실제 장바구니 규칙과 회차 조회로 본다.

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const fresh = testRound('new', 'open');

/** 담은 뒤의 장바구니와 결과. */
async function add(cart, rounds) {
  const calls = serveRounds(rounds);
  const load = createSourceLoader({
    '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
  });
  const { addCartItem } = load('@/hooks/useCart');
  const { addAfterEndedRound } = load('@/lib/ended-round-cart');
  let stored = cart;
  const addItem = (item, endedRoundId) => {
    const result = addCartItem(stored, item, endedRoundId);
    if (result.ok) stored = result.items;
    return result;
  };
  const refused = addItem(cartItemOf(fresh, { quantity: 1 }));
  assert.equal(refused.ok, false);
  const result = await addAfterEndedRound(addItem, cartItemOf(fresh, { quantity: 1 }), refused);
  return { result, calls, rounds: stored.map((item) => item.roundId) };
}

test('담긴 것이 끝난 회차 상품뿐이면 비우고 담는다', async () => {
  const old = testRound('old', 'ended');
  const { result, rounds } = await add(
    [cartItemOf(old), cartItemOf(old, { productId: 'p-2', roundItemId: 'old-i2' })],
    { listed: [fresh, old] },
  );
  assert.equal(result.ok && result.clearedEndedRound, true);
  assert.deepEqual(rounds, ['new']);
});

test('목록에 없는 오래된 회차는 그 회차만 따로 읽어 정한다', async () => {
  const old = testRound('old', 'ended');
  const { rounds, calls } = await add([cartItemOf(old)], { listed: [fresh], unlisted: [old] });
  assert.deepEqual(rounds, ['new']);
  assert.ok(calls.some((path) => path.endsWith('/public/old')));
});

test('담긴 회차가 아직 살 수 있으면(열림·예정·자리 참) 거절하고 비우지 않는다', async () => {
  for (const kind of ['open', 'scheduled', 'full']) {
    const old = testRound('old', kind);
    const { result, rounds } = await add([cartItemOf(old)], { listed: [fresh, old] });
    assert.equal(result.reason, 'different_round', kind);
    assert.deepEqual(rounds, ['old'], kind);
  }
});

test('회차를 읽지 못했거나 찾지 못하면 비우지 않는다', async () => {
  const old = testRound('old', 'ended');
  for (const rounds of [{ down: true }, { listed: [fresh] }, { listed: [] }]) {
    const after = await add([cartItemOf(old)], rounds);
    assert.equal(after.result.reason, 'different_round');
    assert.deepEqual(after.rounds, ['old']);
  }
});

test('회차가 아닌 예전 판매 상품은 비우지 않는다', async () => {
  const { roundId, roundItemId, roundPrice, ...legacy } = cartItemOf(fresh);
  const { result, calls } = await add([legacy], { listed: [fresh] });
  assert.equal(result.reason, 'incompatible_cart');
  assert.deepEqual(calls, []);
});
