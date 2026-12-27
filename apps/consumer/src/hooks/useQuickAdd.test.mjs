import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';
import { cartItemOf, memoryStorage, serveRounds, testRound } from '../test-support/rounds.mjs';

// 바로 담기를 실제 훅으로 돌린다. 옵션 확인의 답이 오는 때와 누르는 때만 바꾼다.

const item = (id) => ({ id, roundId: 'round-1', productId: `p-${id}`, productNameSnapshot: id });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function open(t, { needsOption = false, addResult = { ok: true } } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = [];
  const cart = [];
  const visits = [];
  const { load, mount } = createRenderer({
    'next/navigation': { useRouter: () => ({ push: (href) => visits.push(href) }) },
    '@/hooks/useCart': {
      useCart: () => ({
        addItem: (input) => {
          if (addResult.ok) cart.push(input.roundItemId);
          return addResult;
        },
      }),
    },
    '@/lib/round-quick-add-options': {
      fetchNeedsOptionChoice: () =>
        new Promise((resolve) => answers.push(() => resolve(needsOption))),
    },
  });
  const { useQuickAdd } = load('@/hooks/useQuickAdd');
  let quick;
  const screen = mount(function Screen() {
    quick = useQuickAdd();
    return null;
  }, {});
  screen.start();
  const now = () => {
    screen.nodes();
    return quick;
  };
  return {
    now,
    cart,
    visits,
    answers,
    answer: async () => {
      for (const reply of answers.splice(0)) reply();
      await tick();
    },
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await tick();
    },
  };
}

test('옵션 확인을 기다리는 동안 다시 눌러도 하나만 담고, 그동안 처리 중으로 보인다', async (t) => {
  const quick = open(t);
  quick.now().quickAdd(item('a'));
  assert.deepEqual([...quick.now().pendingIds], ['a']);
  await quick.pass(1500);
  quick.now().quickAdd(item('a'));
  assert.equal(quick.answers.length, 1);
  await quick.answer();
  assert.deepEqual(quick.cart, ['a']);
  assert.equal(quick.now().toast.message, '장바구니에 담았어요');
  assert.deepEqual([...quick.now().pendingIds], []);
});

test('확인이 바로 끝나도 잇달아 누른 두 번째는 받지 않고, 잠시 뒤에는 하나 더 담을 수 있다', async (t) => {
  const quick = open(t);
  quick.now().quickAdd(item('a'));
  await quick.answer();
  assert.deepEqual(quick.cart, ['a']);
  await quick.pass(300);
  quick.now().quickAdd(item('a'));
  await quick.answer();
  assert.deepEqual(quick.cart, ['a']);
  await quick.pass(400);
  quick.now().quickAdd(item('a'));
  await quick.answer();
  assert.deepEqual(quick.cart, ['a', 'a']);
});

test('처리 중인 상품만 잠그고 다른 상품은 바로 담는다', async (t) => {
  const quick = open(t);
  quick.now().quickAdd(item('a'));
  quick.now().quickAdd(item('b'));
  assert.deepEqual([...quick.now().pendingIds], ['a', 'b']);
  await quick.answer();
  assert.deepEqual(quick.cart, ['a', 'b']);
});

test('옵션을 골라야 하면 담지 않고 상품 화면으로 보내고, 담지 못하면 이유를 알린다', async (t) => {
  const option = open(t, { needsOption: true });
  option.now().quickAdd(item('a'));
  await option.answer();
  assert.deepEqual(option.cart, []);
  assert.deepEqual(option.visits, ['/products/p-a?round=round-1']);
  t.mock.timers.reset();

  const failed = open(t, { addResult: { ok: false, reason: 'different_round', items: [] } });
  failed.now().quickAdd(item('a'));
  await failed.answer();
  assert.equal(failed.now().toast.tone, 'error');
  assert.match(failed.now().toast.message, /같은 회차 상품만/);
});

test('담긴 것이 끝난 회차 상품뿐이면 비우고 담았다고 알리고, 회차를 모르면 거절하고 남긴다', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.localStorage;
    delete globalThis.window;
  });
  const old = testRound('old', 'ended');
  const fresh = testRound('new', 'open');
  async function addWith(rounds, { full = false } = {}) {
    serveRounds(rounds);
    globalThis.window = {};
    globalThis.localStorage = memoryStorage({ greenhub_cart: JSON.stringify([cartItemOf(old)]) });
    const { load, mount } = createRenderer({
      'next/navigation': { useRouter: () => ({ push() {} }) },
      '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
      '@/lib/round-quick-add-options': { fetchNeedsOptionChoice: async () => false },
    });
    if (full) {
      const { setItem } = globalThis.localStorage;
      globalThis.localStorage.setItem = (key, value) => {
        if (value !== '[]') throw new Error('저장 공간이 모자람');
        setItem(key, value);
      };
    }
    const { useQuickAdd } = load('@/hooks/useQuickAdd');
    let quick;
    const screen = mount(function Screen() {
      quick = useQuickAdd();
      return null;
    }, {});
    screen.start();
    await quick.quickAdd(fresh.items[0]);
    screen.nodes();
    const cart = JSON.parse(globalThis.localStorage.getItem('greenhub_cart'));
    return { toast: quick.toast, rounds: cart.map((entry) => entry.roundId) };
  }

  const cleared = await addWith({ listed: [fresh, old] });
  assert.deepEqual(cleared.rounds, ['new']);
  assert.equal(cleared.toast.tone, 'success');
  assert.equal(cleared.toast.message, '장바구니에 담았어요. 지난 회차 상품은 비웠어요');

  const unknown = await addWith({ down: true });
  assert.deepEqual(unknown.rounds, ['old']);
  assert.equal(unknown.toast.tone, 'error');

  const unsaved = await addWith({ listed: [fresh, old] }, { full: true });
  assert.deepEqual(unsaved.rounds, ['old']);
  assert.equal(unsaved.toast.message, '장바구니에 담지 못했어요. 다시 시도해 주세요.');
});

test('홈·상품 탭·찜·장바구니 추천이 같은 훅으로 담는다', async () => {
  for (const path of [
    '../components/HomeProductList.tsx',
    '../app/category/page.tsx',
    '../app/mypage/wishlist/page.tsx',
    '../components/benchmark/CartExtras.tsx',
  ]) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.match(source, /useQuickAdd\(/, path);
    assert.doesNotMatch(source, /fetchNeedsOptionChoice|addItem\(/, path);
  }
});
