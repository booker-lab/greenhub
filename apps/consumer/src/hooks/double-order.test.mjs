import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

// 이미 결제한 줄 모르고 같은 상품을 다시 결제하는 길을 막는지, 가짜 서버·결제창·브라우저 탭으로 처음부터 끝까지 돌려 본다.
// 결제 훅과 저장소 모듈은 실제 코드다. 서버는 `CHECKOUT_ATTEMPT_PAID` 약속(2026-12-24)대로 답한다.

const environment = {
  NEXT_PUBLIC_API_URL: 'https://api.example.test',
  NEXT_PUBLIC_PORTONE_STORE_ID: 'portone-store',
  NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY: 'kakao-channel',
};
const original = { fetch: globalThis.fetch, env: {} };
for (const [key, value] of Object.entries(environment)) {
  original.env[key] = process.env[key];
  process.env[key] = value;
}
test.after(() => {
  globalThis.fetch = original.fetch;
  for (const [key, value] of Object.entries(original.env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  for (const name of ['window', 'localStorage', 'sessionStorage']) delete globalThis[name];
});

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
const memoryStorage = () => {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
};
const json = (storage, key) => JSON.parse(storage.getItem(key) ?? 'null');

const CART = 'greenhub_cart';
const DRAFT = 'greenhub_checkout_draft';
const ATTEMPT = 'greenhub:checkout-attempt:v1';

const item = (n, extra = {}) => ({
  productId: `product-${n}`,
  name: `상품 ${n}`,
  price: 10_000 + (extra.optionPriceDelta ?? 0),
  image: '',
  quantity: 1,
  saleType: 'normal',
  deliveryMethod: 'direct',
  storeId: 'store-1',
  roundId: 'round-1',
  roundItemId: `item-${n}`,
  roundPrice: 10_000,
  ...extra,
});
const option = (id) => ({ optionChoiceIds: [id], optionLabel: id, optionPriceDelta: 0 });
const lineText = (items) =>
  (items ?? []).map(
    (entry) =>
      `${entry.roundItemId}${entry.optionChoiceIds ? `(${entry.optionChoiceIds})` : ''}×${entry.quantity}`,
  );

/** 가짜 서버·결제창·브라우저 하나. 탭마다 sessionStorage가 따로이고 localStorage는 함께 쓴다. */
function createWorld({ cart = [] } = {}) {
  const local = memoryStorage();
  local.setItem(CART, JSON.stringify(cart));
  const orders = new Map();
  const windows = [];
  const posts = [];
  const requests = [];
  let holdNextOrder = null;

  const respond = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const orderBody = (order) => ({
    id: order.id,
    status: order.status,
    ...(order.paymentOnHold ? { paymentOnHold: true } : {}),
    orderItems: order.body.roundItems.map((line) => ({
      roundItemId: line.roundItemId,
      quantity: line.quantity,
      selectedOptions: (line.optionChoiceIds ?? []).map((choiceId) => ({ choiceId })),
    })),
  });
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    requests.push(`${init.method ?? 'GET'} ${pathname}`);
    const read = pathname.match(/^\/orders\/([^/]+)$/);
    if (read) return respond(200, orderBody(orders.get(read[1])));
    const check = pathname.match(/^\/payments\/orders\/([^/]+)\/check$/);
    if (check) {
      const order = orders.get(check[1]);
      // 웹훅이 늦어도 서버가 결제사에 직접 물어 확정한다.
      if (order.charged && order.status === 'PENDING') order.status = 'ACCEPTED';
      return respond(200, { status: order.status });
    }
    const body = JSON.parse(init.body);
    posts.push(body);
    if (holdNextOrder) {
      const gate = holdNextOrder;
      holdNextOrder = null;
      const forced = await gate;
      if (forced) return respond(...forced);
    }
    const { clientOrderRequestId, ...content } = body;
    const existing = orders.get(`order-${clientOrderRequestId}`);
    if (existing) {
      if (JSON.stringify(existing.content) !== JSON.stringify(content)) {
        return respond(409, { message: '같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.' });
      }
      if (existing.status === 'CANCELLED') return respond(409, { code: 'CHECKOUT_ATTEMPT_ENDED' });
      if (existing.status !== 'PENDING') {
        return respond(409, {
          code: 'CHECKOUT_ATTEMPT_PAID',
          message: '이미 결제를 마친 주문이에요. 주문 내역에서 확인해 주세요.',
          orderId: existing.id,
        });
      }
    }
    const id = `order-${clientOrderRequestId}`;
    if (!existing) orders.set(id, { id, status: 'PENDING', content, body });
    const amount = body.roundItems.reduce((sum, line) => sum + 10_000 * line.quantity, 0);
    return respond(200, { orderId: id, portonePaymentParams: { name: '꽃', amount } });
  };

  function createTab() {
    const session = memoryStorage();
    let hooks = null;
    const react = {
      useState: (initial) => {
        const index = hooks.at++;
        hooks.slots[index] ??= { value: typeof initial === 'function' ? initial() : initial };
        const slot = hooks.slots[index];
        return [
          slot.value,
          (next) => {
            slot.value = typeof next === 'function' ? next(slot.value) : next;
          },
        ];
      },
      useRef: (initial) => {
        const index = hooks.at++;
        hooks.slots[index] ??= { current: initial };
        return hooks.slots[index];
      },
      useEffect: (effect) => hooks.mounting && hooks.effects.push(effect),
      useLayoutEffect: (effect) => hooks.mounting && hooks.effects.push(effect),
      useCallback: (callback) => callback,
      useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    };
    const load = createSourceLoader({
      react,
      '@portone/browser-sdk/v2': {
        requestPayment: ({ paymentId }) =>
          new Promise((resolve, reject) => {
            const order = orders.get(paymentId);
            windows.push({
              paymentId,
              /** charged: 결제사에서 돈이 나갔다. 화면이 받는 응답은 따로 고른다. */
              finish: async (
                response,
                { charged = response === 'success', webhook = charged } = {},
              ) => {
                use();
                if (charged) order.charged = true;
                if (webhook) order.status = 'ACCEPTED';
                if (response === 'success') resolve({ paymentId, transactionType: 'PAYMENT' });
                else if (response === 'cancel')
                  resolve({ code: 'FAILURE_TYPE_PG', message: '결제를 취소' });
                else if (response === 'none') resolve(undefined);
                else reject(new Error('window'));
                await settle();
              },
            });
          }),
      },
    });
    const listeners = new Map();
    const browserWindow = {
      location: { origin: 'https://shop.example', pathname: '/checkout', search: '?from=cart' },
      sessionStorage: session,
      addEventListener: (type, listener) =>
        listeners.set(type, [...(listeners.get(type) ?? []), listener]),
      removeEventListener: () => {},
    };
    function use() {
      globalThis.window = browserWindow;
      globalThis.sessionStorage = session;
      globalThis.localStorage = local;
    }

    /** 장바구니의 결제 버튼·바로 구매를 눌러 결제를 시작한다. */
    function start(items) {
      use();
      let starter = null;
      try {
        starter = load('@/lib/checkout-start');
      } catch {
        // 결제 시작 기록이 없던 코드에서는 결제 상품만 저장했다.
      }
      if (starter) starter.startCheckout(items);
      else session.setItem('checkout_cart', JSON.stringify(items));
      session.setItem(
        DRAFT,
        JSON.stringify({ version: 2, cartKey: `round-1:${items.map((i) => i.roundItemId)}` }),
      );
      return openScreen();
    }

    /** 결제 화면을 (다시) 연다. */
    function openScreen(note = '') {
      use();
      const items = json(session, 'checkout_cart');
      const own = { at: 0, slots: [], effects: [], mounting: true };
      const screen = { note };
      const render = () => {
        use();
        hooks = own;
        own.at = 0;
        screen.current = load('@/hooks/usePayment').usePayment({
          storeId: 'store-1',
          orderRequest: {
            deliveryAddress: { address: '경기도 이천시', addressDetail: '', zipCode: '' },
            deliveryPhone: '010-1234-5678',
            ...(screen.note ? { requestNote: screen.note } : {}),
          },
          roundItems: items,
          accessToken: 'token',
          paymentMethod: 'kakaopay',
        });
        own.mounting = false;
        return screen.current;
      };
      render();
      const cleanups = own.effects.map((effect) => effect());
      screen.leave = () => {
        for (const cleanup of cleanups) cleanup?.();
      };
      screen.press = async () => {
        void render().requestPayment();
        await settle();
        return render();
      };
      screen.buyAgain = async () => {
        void render().buyAgain();
        await settle();
        return render();
      };
      screen.view = render;
      return screen;
    }

    /** 결과 화면이 서버에서 이 주문을 읽었다. */
    async function readResult(orderId) {
      use();
      const response = await fetch(`https://api.example.test/orders/${orderId}`);
      load('@/lib/paid-checkout-cleanup').settleConfirmedOrder(await response.json());
    }
    return { session, load, use, start, openScreen, readResult };
  }

  return {
    local,
    orders,
    windows,
    posts,
    requests,
    createTab,
    cart: () => lineText(json(local, CART)),
    setCart: (items) => local.setItem(CART, JSON.stringify(items)),
    holdOrder: () => {
      let release;
      holdNextOrder = new Promise((resolve) => {
        release = async (forced) => {
          resolve(forced);
          await settle();
        };
      });
      return release;
    },
  };
}

const paidOrders = (world) =>
  [...world.orders.values()].filter((order) => order.charged).map((order) => order.id);
const assertBlocked = (world, view, itemIds) => {
  assert.deepEqual(view.alreadyPaidItemIds, itemIds);
  assert.equal(view.state, 'idle');
  assert.equal(view.error, null);
  assert.equal(world.windows.length, 1, '두 번째 결제창을 열지 않는다');
  assert.equal(world.orders.size, 1, '두 번째 주문을 만들지 않는다');
};

test('같은 탭: 결제창을 연 뒤 떠나 두 번째 결제 화면을 열었는데 첫 결제가 끝났으면, 다시 눌러도 주문하지 않고 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const first = tab.start([item(1)]);
  await first.press();
  first.leave();
  const second = tab.start([item(1)]);
  await world.windows[0].finish('success');
  assertBlocked(world, await second.press(), ['item-1']);
});

test('같은 탭: 두 번째 화면에서 요청사항을 바꿔 눌러도 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const first = tab.start([item(1)]);
  await first.press();
  first.leave();
  const second = tab.start([item(1)]);
  second.note = '문 앞에 두세요';
  await world.windows[0].finish('success');
  assertBlocked(world, await second.press(), ['item-1']);
});

test('같은 탭: 두 번째 화면을 새로고침해도 결제를 시작한 때를 기준으로 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const first = tab.start([item(1)]);
  await first.press();
  first.leave();
  tab.start([item(1)]).leave();
  await world.windows[0].finish('success');
  assertBlocked(world, await tab.openScreen().press(), ['item-1']);
});

test('다른 탭: 먼저 열어 둔 결제 화면은 그 뒤 다른 탭에서 같은 상품을 결제했으면 알린다', async () => {
  const world = createWorld({ cart: [item(1), item(2)] });
  const [one, two] = [world.createTab(), world.createTab()];
  const waiting = two.start([item(1), item(2)]);
  waiting.note = '다른 요청사항';
  const paying = one.start([item(1)]);
  await paying.press();
  await world.windows[0].finish('success');
  assertBlocked(world, await waiting.press(), ['item-1']);
});

test('다른 탭: 주문을 만드는 사이 같은 상품의 결제가 끝나면 결제창을 열지 않고 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const [one, two] = [world.createTab(), world.createTab()];
  const waiting = two.start([item(1)]);
  const paying = one.start([item(1)]);
  await paying.press();
  const release = world.holdOrder();
  await waiting.press();
  await world.windows[0].finish('success');
  two.use();
  await release();
  const view = waiting.view();
  assert.deepEqual(view.alreadyPaidItemIds, ['item-1']);
  assert.equal(world.windows.length, 1);
});

test('주문을 만든 뒤에 알린 화면에서 하나 더 사기를 고르면, 방금 만든 결제 대기 주문을 이어 써 예약을 또 잡지 않는다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const other = world.createTab().start([item(1)]);
  await other.press();
  const screen = world.createTab().start([item(1)]);
  const release = world.holdOrder();
  await screen.press();
  await world.windows[0].finish('success');
  screen.view();
  await release();
  assert.deepEqual(screen.view().alreadyPaidItemIds, ['item-1']);
  assert.equal(world.orders.size, 2);
  await screen.buyAgain();
  assert.equal(world.orders.size, 2, '주문을 또 만들지 않는다');
  assert.equal(world.windows.length, 2);
  assert.notEqual(world.windows[1].paymentId, world.windows[0].paymentId);
});

test('서버가 이미 결제한 시도라고 답하면(결과를 못 받은 결제) 새 주문을 만들지 않고 알리며 그 주문의 것을 정리한다', async () => {
  const world = createWorld({ cart: [item(1), item(2)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  await world.windows[0].finish('error', { charged: true });
  assert.equal(screen.view().state, 'error');
  const view = await screen.press();
  assertBlocked(world, view, ['item-1']);
  assert.equal(world.posts.length, 2);
  assert.equal(world.posts[0].clientOrderRequestId, world.posts[1].clientOrderRequestId);
  assert.deepEqual(world.cart(), ['item-2×1']);
});

test('결과를 못 받은 결제 뒤 요청사항을 바꿔 눌러도, 서버에서 앞 주문의 결제를 확인하고 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  await world.windows[0].finish('error', { charged: true, webhook: false });
  screen.note = '바꾼 요청';
  assertBlocked(world, await screen.press(), ['item-1']);
  assert.deepEqual(world.cart(), []);
});

test('결과를 못 받은 결제가 확정이 멈춘 주문이면(paymentOnHold), 요청사항을 바꿔 눌러도 새로 주문하지 않고 기록도 남긴다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  const order = world.orders.get(world.windows[0].paymentId);
  await world.windows[0].finish('error');
  order.paymentOnHold = true;
  for (const note of ['바꾼 요청', '또 바꾼 요청']) {
    screen.note = note;
    const view = await screen.press();
    assert.equal(view.state, 'error');
    assert.equal(view.error.message, '결제를 확인하고 있어요. 다시 결제하지 마세요.');
    assert.equal(world.orders.size, 1);
    assert.equal(world.windows.length, 1);
  }
  assert.deepEqual(world.cart(), ['item-1×1']);
  // 멈춤이 풀려 결제가 확정되면 이미 결제했다고 알리고 그때 정리한다.
  order.paymentOnHold = false;
  order.status = 'ACCEPTED';
  assertBlocked(world, await screen.press(), ['item-1']);
  assert.deepEqual(world.cart(), []);
});

test('알린 뒤 손님이 하나 더 사겠다고 고르면 새 주문으로 이어 가고, 그 결제도 끝까지 간다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const first = tab.start([item(1)]);
  await first.press();
  first.leave();
  const second = tab.start([item(1)]);
  await world.windows[0].finish('success');
  await second.press();
  const view = await second.buyAgain();
  assert.equal(view.alreadyPaidItemIds, null);
  assert.equal(world.orders.size, 2);
  assert.equal(world.windows.length, 2);
  // 결제창을 닫고 다시 눌러도 같은 안내로 또 막지 않고 같은 주문을 이어 쓴다.
  await world.windows[1].finish('cancel');
  assert.equal((await second.press()).alreadyPaidItemIds, null);
  assert.equal(world.orders.size, 2);
  await world.windows[2].finish('success');
  assert.equal(second.view().state, 'done');
  assert.equal(paidOrders(world).length, 2);
});

test('서버가 이미 결제했다고 답한 화면에서도 하나 더 사기를 고르면 새 시도로 주문한다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  await world.windows[0].finish('error', { charged: true });
  await screen.press();
  await screen.buyAgain();
  assert.equal(world.orders.size, 2);
  assert.equal(world.windows.length, 2);
  // 결제 상품은 다시 저장돼 결제사에서 돌아와도 이어 갈 수 있다.
  assert.deepEqual(lineText(json(tab.session, 'checkout_cart')), ['item-1×1']);
});

for (const [name, end] of [
  ['화면에서 바로 성공', async (world) => world.windows[0].finish('success')],
  [
    '모바일 복귀 뒤 서버 확인',
    async (world, tab) => {
      const order = world.orders.get(world.windows[0].paymentId);
      order.charged = true;
      order.status = 'ACCEPTED';
      await tab.readResult(order.id);
    },
  ],
]) {
  test(`결제를 마친 뒤(${name}) 새로 담아 같은 내용으로 하나 더 사면 아무 안내 없이 결제된다`, async () => {
    const world = createWorld({ cart: [item(1)] });
    const tab = world.createTab();
    const first = tab.start([item(1)]);
    await first.press();
    await end(world, tab);
    first.leave();
    assert.deepEqual(world.cart(), []);

    world.setCart([item(1)]);
    const again = tab.start([item(1)]);
    const view = await again.press();
    assert.ok(!view.alreadyPaidItemIds);
    assert.equal(world.posts.length, 2, '거절 없이 한 번에 주문한다');
    assert.equal(world.windows.length, 2);
    await world.windows[1].finish('success');
    assert.equal(again.view().state, 'done');
    assert.deepEqual(world.cart(), []);
  });
}

test('다른 탭에서 결제한 뒤에 새로 연 결제 화면, 다른 상품·다른 옵션의 결제 화면은 막지 않는다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const [one, two] = [world.createTab(), world.createTab()];
  const other = two.start([item(2)]);
  const otherOption = world.createTab().start([item(1, option('red'))]);
  const paying = one.start([item(1)]);
  await paying.press();
  await world.windows[0].finish('success');
  for (const screen of [other, otherOption, two.start([item(1)])]) {
    const view = await screen.press();
    assert.ok(!view.alreadyPaidItemIds);
    assert.equal(view.state, 'paying');
  }
  assert.equal(world.windows.length, 4);
});

test('취소·만료로 끝난 시도는 지금처럼 새 주문으로 이어진다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const screen = world.createTab().start([item(1)]);
  await screen.press();
  await world.windows[0].finish('cancel');
  world.orders.get(world.windows[0].paymentId).status = 'CANCELLED';
  const view = await screen.press();
  assert.ok(!view.alreadyPaidItemIds);
  assert.equal(world.orders.size, 2);
  assert.equal(world.windows.length, 2);
});

for (const [name, during, left] of [
  ['같은 상품을 더 담음', [item(1, { quantity: 3 })], ['item-1×2']],
  ['다른 옵션으로 바꿔 담음', [item(1, option('blue'))], ['item-1(blue)×1']],
  ['다른 상품을 담음', [item(1), item(2)], ['item-2×1']],
  ['그대로 둠', [item(1)], []],
]) {
  test(`결제하는 사이 장바구니가 바뀌면(${name}) 결제한 옵션의 결제한 수량만 뺀다`, async () => {
    const world = createWorld({ cart: [item(1)] });
    const screen = world.createTab().start([item(1)]);
    await screen.press();
    world.setCart(during);
    await world.windows[0].finish('success');
    assert.deepEqual(world.cart(), left);
  });
}

test('늦게 끝난 첫 결제는 새로 시작한 결제의 상품과 입력값을 지우지 않는다(같은 상품을 더 담아 시작한 경우 포함)', async () => {
  for (const items of [[item(2)], [item(1, { quantity: 2 })], [item(1)]]) {
    const world = createWorld({ cart: [item(1)] });
    const tab = world.createTab();
    const first = tab.start([item(1)]);
    await first.press();
    first.leave();
    tab.start(items);
    await world.windows[0].finish('success');
    assert.deepEqual(lineText(json(tab.session, 'checkout_cart')), lineText(items));
    assert.ok(tab.session.values.has(DRAFT));
  }
});

test('결과를 모르는 응답은 정리하지 않고, 결과 화면이 서버에서 결제를 확인했을 때 그 주문의 것만 한 번 정리한다', async () => {
  const world = createWorld({ cart: [item(1, { quantity: 2 }), item(2)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  await world.windows[0].finish('none', { charged: true, webhook: false });
  assert.equal(screen.view().state, 'done');
  const { paymentId } = world.windows[0];

  // 서버가 아직 모르면 그대로 둔다.
  await tab.readResult(paymentId);
  assert.deepEqual(world.cart(), ['item-1×2', 'item-2×1']);
  assert.ok(tab.session.values.has('checkout_cart'));

  world.orders.get(paymentId).status = 'ACCEPTED';
  await tab.readResult(paymentId);
  const after = () => [world.cart(), [...tab.session.values.keys()].sort()];
  assert.deepEqual(after(), [['item-1×1', 'item-2×1'], []]);
  // 다시 읽어도 또 빼지 않는다.
  await tab.readResult(paymentId);
  assert.deepEqual(after(), [['item-1×1', 'item-2×1'], []]);
});

test('결과를 모르는 결제가 취소·보류로 확인되거나 다른 주문을 읽으면 정리하지 않는다', async () => {
  for (const change of [{ status: 'CANCELLED' }, { status: 'ACCEPTED', paymentOnHold: true }]) {
    const world = createWorld({ cart: [item(1)] });
    const tab = world.createTab();
    const screen = tab.start([item(1)]);
    await screen.press();
    await world.windows[0].finish('none');
    Object.assign(world.orders.get(world.windows[0].paymentId), change);
    await tab.readResult(world.windows[0].paymentId);
    assert.deepEqual(world.cart(), ['item-1×1']);
    assert.ok(tab.session.values.has('checkout_cart'));
  }
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  await tab.start([item(1)]).press();
  await world.windows[0].finish('none');
  const other = {
    ...world.orders.get(world.windows[0].paymentId),
    id: 'other',
    status: 'ACCEPTED',
  };
  world.orders.set('other', other);
  await tab.readResult('other');
  assert.deepEqual(world.cart(), ['item-1×1']);
});

test('떠난 화면의 늦은 거절은 그사이 새로 시작한 결제의 시도 기록을 지우지 않는다', async () => {
  const world = createWorld({ cart: [item(1), item(2)] });
  const tab = world.createTab();
  const first = tab.start([item(1)]);
  const release = world.holdOrder();
  await first.press();
  first.leave();
  const second = tab.start([item(2)]);
  await second.press();
  const attempt = json(tab.session, ATTEMPT);
  assert.equal(attempt.id, world.posts[1].clientOrderRequestId);
  await release([409, { message: '재고가 부족해요.' }]);
  assert.deepEqual(json(tab.session, ATTEMPT), attempt);
});

test('결제 기록에는 상품 줄·주문 ID·시각만 있고, 두 시간이 지나거나 로그아웃하면 쓰지 않는다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  screen.note = '비밀 요청사항';
  await screen.press();
  await world.windows[0].finish('success');
  const purchases = tab.load('@/lib/checkout-purchase');
  const raw = world.local.getItem(purchases.PAID_PURCHASES_STORAGE_KEY);
  const [record] = JSON.parse(raw);
  assert.deepEqual(Object.keys(record).sort(), ['lines', 'orderId', 'paidAt']);
  assert.deepEqual(record.lines, [{ roundItemId: 'item-1', optionChoiceIds: [], quantity: 1 }]);
  assert.doesNotMatch(raw, /비밀|이천|010/);
  assert.equal(purchases.readPaidPurchases(record.paidAt + 1).length, 1);
  assert.equal(
    purchases.readPaidPurchases(record.paidAt + purchases.PAID_PURCHASES_TTL_MS + 1).length,
    0,
  );
  purchases.clearPaidPurchases();
  assert.equal(world.local.values.has(purchases.PAID_PURCHASES_STORAGE_KEY), false);
});
