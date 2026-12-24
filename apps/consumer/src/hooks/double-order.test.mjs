import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

// 이미 결제한 줄 모르고 같은 상품을 다시 결제하는 길을 막는지, 가짜 서버·결제창·브라우저 탭으로 처음부터 끝까지 돌려 본다.
// 결제 훅과 저장소 모듈은 실제 코드다. 서버는 `CHECKOUT_ATTEMPT_PAID`·`SAME_ITEM_ORDER_EXISTS` 약속(2026-12-24)대로 답한다.
// 단, 확정이 멈춘 다른 주문이 있으면 요청사항을 바꿔도 `PAYMENT_ON_HOLD`로 답하는 것은 실제 서버가 아직 하지 않는다(#829에 #1025를 합칠 때 넣는다).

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
const HOLD_NOTICE = '결제를 확인하고 있어요. 다시 결제하지 마세요.';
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
  // 앞 결제 확인(POST /payments/orders/:id/check)의 답을 정한다. null이면 결제사 상태대로 답한다.
  const world = { checkAnswer: null, failReads: 0 };

  const respond = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const orderBody = (order) => ({
    id: order.id,
    status: order.status,
    ...(order.paymentOnHold ? { paymentOnHold: true } : {}),
    ...(order.cancellation ? { cancellation: order.cancellation } : {}),
    orderItems: order.body.roundItems.map((line) => ({
      roundItemId: line.roundItemId,
      quantity: line.quantity,
      selectedOptions: (line.optionChoiceIds ?? []).map((choiceId) => ({ choiceId })),
    })),
  });
  const optionKey = (line) =>
    [line.roundItemId, ...[...(line.optionChoiceIds ?? [])].sort()].join();
  const refunding = (order) => ['REQUESTED', 'REFUNDING'].includes(order.cancellation?.status);
  /**
   * 같은 회차 상품·같은 옵션의 다른 주문 가운데 손님이 아직 모르는 것. 취소됐거나 취소 중인 주문은 뺀다.
   * 확인은 확인한 상태에서만 유효하다. 결제 대기로 확인한 주문이 그 뒤 결제됐으면 다시 알린다.
   */
  const sameItemOrders = (roundItems, ownId, acknowledged) =>
    [...orders.values()].flatMap((order) => {
      if (order.id === ownId || order.status === 'CANCELLED' || refunding(order)) return [];
      const paymentState = order.status === 'PENDING' ? 'pending' : 'paid';
      const known = acknowledged.find((it) => it.orderId === order.id)?.paymentState;
      if (known === 'paid' || known === paymentState) return [];
      const ordered = order.body.roundItems.map(optionKey);
      const roundItemIds = roundItems
        .filter((line) => ordered.includes(optionKey(line)))
        .map((line) => line.roundItemId);
      return roundItemIds.length > 0 ? [{ orderId: order.id, paymentState, roundItemIds }] : [];
    });
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(url);
    requests.push(`${init.method ?? 'GET'} ${pathname}`);
    const read = pathname.match(/^\/orders\/([^/]+)$/);
    if (read) {
      if (world.failReads > 0 && --world.failReads === 0) return respond(500, {});
      return respond(200, orderBody(orders.get(read[1])));
    }
    const check = pathname.match(/^\/payments\/orders\/([^/]+)\/check$/);
    if (check) {
      const order = orders.get(check[1]);
      if (world.checkAnswer) return world.checkAnswer(order, respond);
      if (order.status !== 'PENDING') {
        return respond(200, { status: order.status, result: 'not_pending' });
      }
      // 웹훅이 늦어도 서버가 결제사에 직접 물어 확정한다.
      if (!order.charged) return respond(200, { status: 'PENDING', result: 'not_paid' });
      order.status = 'ACCEPTED';
      return respond(200, { status: 'ACCEPTED', result: 'finalized' });
    }
    const body = JSON.parse(init.body);
    posts.push(body);
    if (holdNextOrder) {
      const gate = holdNextOrder;
      holdNextOrder = null;
      const forced = await gate;
      if (forced) return respond(...forced);
    }
    const { clientOrderRequestId, acknowledgedOrders, ...content } = body;
    const existing = orders.get(`order-${clientOrderRequestId}`);
    const onHold = {
      statusCode: 409,
      error: 'Conflict',
      code: 'PAYMENT_ON_HOLD',
      message: HOLD_NOTICE,
    };
    if (existing) {
      if (JSON.stringify(existing.content) !== JSON.stringify(content)) {
        return respond(409, { message: '같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.' });
      }
      if (existing.paymentOnHold) return respond(409, onHold);
      if (existing.status === 'CANCELLED' && !existing.refundUnfinished)
        return respond(409, { code: 'CHECKOUT_ATTEMPT_ENDED' });
      if (existing.status !== 'PENDING') {
        return respond(409, {
          code: 'CHECKOUT_ATTEMPT_PAID',
          message: '이미 결제를 마친 주문이에요. 주문 내역에서 확인해 주세요.',
          orderId: existing.id,
        });
      }
    }
    // 옛 앱처럼 칸이 없으면 이 규칙을 적용하지 않는다. 같은 시도를 이어 쓸 때도 본다.
    const id = `order-${clientOrderRequestId}`;
    const roundItems = (existing?.body ?? body).roundItems;
    // 겹치는 주문의 확정이 멈췄으면 손님이 아는 주문이어도 막는다(#829).
    if (sameItemOrders(roundItems, id, []).some((it) => orders.get(it.orderId).paymentOnHold)) {
      return respond(409, onHold);
    }
    const known = acknowledgedOrders ? sameItemOrders(roundItems, id, acknowledgedOrders) : [];
    if (known.length > 0) {
      return respond(409, {
        statusCode: 409,
        error: 'Conflict',
        code: 'SAME_ITEM_ORDER_EXISTS',
        message: '이미 결제한 상품이에요. 주문 내역에서 확인해 주세요.',
        orders: known,
      });
    }
    if (!existing) orders.set(id, { id, status: 'PENDING', content, body });
    const amount = body.roundItems.reduce((sum, line) => sum + 10_000 * line.quantity, 0);
    return respond(200, { orderId: id, portonePaymentParams: { name: '꽃', amount } });
  };

  /** 새 탭. original을 주면 그 탭을 복제한다(브라우저는 sessionStorage를 그대로 복사한다). */
  function createTab(original) {
    const session = memoryStorage();
    for (const [key, value] of original?.session.values ?? []) session.values.set(key, value);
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

  return Object.assign(world, {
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
  });
}

const paidOrders = (world) =>
  [...world.orders.values()].filter((order) => order.charged).map((order) => order.id);
const UNCHECKED = '앞에 누른 결제를 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.';
const pendingOrder = (orderId) => ({ orderId, paymentState: 'pending' });
const paidOrder = (orderId) => ({ orderId, paymentState: 'paid' });
/** 이미 결제했다고 알리고, 주문과 결제창은 하나로 남는다. */
const assertBlocked = (world, view, itemIds) => {
  assert.deepEqual(view.alreadyPaidItemIds, itemIds);
  assert.equal(view.state, 'idle');
  assert.equal(view.error, null);
  assert.equal(world.windows.length, 1, '두 번째 결제창을 열지 않는다');
  assert.equal(world.orders.size, 1, '두 번째 주문을 만들지 않는다');
};
/** 앞 결제를 확인하지 못해 멈췄다. 새 주문도 결제창도 없고 주문 내역으로 가는 길을 준다. */
const assertStopped = (world, view) => {
  assert.equal(view.state, 'error');
  assert.equal(view.error.message, UNCHECKED);
  assert.equal(view.previousPaymentUnchecked, true);
  assert.equal(view.alreadyPaidItemIds, null);
  assert.equal(world.windows.length, 1, '두 번째 결제창을 열지 않는다');
  assert.equal(world.orders.size, 1, '두 번째 주문을 만들지 않는다');
};

for (const [name, open] of [
  ['같은 탭의 두 번째 결제 화면', (tab) => tab.start([item(1)])],
  [
    '두 번째 화면을 새로고침',
    (tab) => {
      tab.start([item(1)]).leave();
      return tab.openScreen();
    },
  ],
  ['다른 탭', (_tab, world) => world.createTab().start([item(1)])],
]) {
  for (const note of ['', '바꾼 요청사항']) {
    test(`${name}에서 첫 결제가 끝난 뒤 다시 누르면(${note || '같은 내용'}) 주문하지 않고 알린다`, async () => {
      const world = createWorld({ cart: [item(1)] });
      const tab = world.createTab();
      const first = tab.start([item(1)]);
      await first.press();
      first.leave();
      const second = open(tab, world);
      second.note = note;
      await world.windows[0].finish('success');
      assertBlocked(world, await second.press(), ['item-1']);
      assert.equal(paidOrders(world).length, 1);
    });
  }
}

test('이 브라우저에 아무 기록이 없어도(다른 기기) 서버 답만으로 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  await world
    .createTab()
    .start([item(1)])
    .press();
  await world.windows[0].finish('success');
  world.local.values.clear();
  world.setCart([item(1)]);
  assertBlocked(
    world,
    await world
      .createTab()
      .start([item(1)])
      .press(),
    ['item-1'],
  );
  assert.deepEqual(
    world.cart(),
    ['item-1×1'],
    '이 탭에 기록이 없는 주문은 장바구니를 건드리지 않는다',
  );
});

test('결제한 상품이 일부만 겹치면 그 상품만 알리고, 상품이나 옵션이 다르면 그대로 결제한다', async () => {
  const world = createWorld({ cart: [item(1), item(2)] });
  await world
    .createTab()
    .start([item(1)])
    .press();
  await world.windows[0].finish('success');
  assertBlocked(
    world,
    await world
      .createTab()
      .start([item(1), item(2)])
      .press(),
    ['item-1'],
  );
  for (const items of [[item(2)], [item(1, option('blue'))]]) {
    const view = await world.createTab().start(items).press();
    assert.equal(view.alreadyPaidItemIds, null);
    assert.equal(view.state, 'paying');
  }
  assert.equal(world.windows.length, 3);
});

test('회차 주문에는 늘 확인 목록을 보내고, 새 결제를 시작하면 비운다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  const { paymentId } = world.windows[0];
  assert.deepEqual(world.posts[0].acknowledgedOrders, []);
  await world.windows[0].finish('cancel');
  // 요청사항을 바꾸면 새 시도다. 앞 주문이 결제되지 않은 것을 확인하고 한 번 다시 보낸다.
  screen.note = '바꾼 요청';
  const view = await screen.press();
  assert.equal(view.state, 'paying');
  assert.deepEqual(
    world.posts.map((body) => body.acknowledgedOrders),
    [[], [], [pendingOrder(paymentId)]],
  );
  assert.equal(world.posts[1].clientOrderRequestId, world.posts[2].clientOrderRequestId);
  assert.equal(world.orders.size, 2);
  // 새로고침해도 이 결제의 확인 목록은 남고, 새로 시작하면 비운다.
  await tab.openScreen('바꾼 요청').press();
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, [pendingOrder(paymentId)]);
  await tab.start([item(2)]).press();
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, []);
});

test('결과를 못 받은 결제: 내용이 같으면 서버가 시도 ID로, 바뀌었으면 앞 주문을 확인해 알린다', async () => {
  for (const [note, webhook] of [
    ['', true],
    ['바꾼 요청', true],
    ['바꾼 요청', false],
  ]) {
    const world = createWorld({ cart: [item(1), item(2)] });
    const screen = world.createTab().start([item(1)]);
    await screen.press();
    await world.windows[0].finish('error', { charged: true, webhook });
    assert.equal(screen.view().state, 'error');
    screen.note = note;
    assertBlocked(world, await screen.press(), ['item-1']);
    assert.deepEqual(world.cart(), ['item-2×1'], '확인된 그 주문의 것만 뺀다');
  }
});

for (const [name, answer] of [
  ['조회 실패', (_order, respond) => respond(200, { status: 'PENDING', result: 'lookup_failed' })],
  ['방금 조회함', (_order, respond) => respond(200, { status: 'PENDING', result: 'throttled' })],
  ['서버 오류', (_order, respond) => respond(500, {})],
  ['읽을 수 없는 답', (_order, respond) => respond(200, { ok: true })],
  [
    '연결 끊김',
    () => {
      throw new TypeError('Failed to fetch');
    },
  ],
]) {
  for (const [where, open] of [
    ['같은 화면', (_world, screen) => screen],
    ['다른 탭', (world) => world.createTab().start([item(1)])],
  ]) {
    test(`앞 결제를 확인하지 못하면(${name}, ${where}) 새 주문을 만들지 않고 멈춘다`, async () => {
      const world = createWorld({ cart: [item(1)] });
      const first = world.createTab().start([item(1)]);
      await first.press();
      await world.windows[0].finish('error', { charged: true, webhook: false });
      world.checkAnswer = answer;
      const again = open(world, first);
      for (const note of ['바꾼 요청', '또 바꾼 요청']) {
        again.note = note;
        assertStopped(world, await again.press());
      }
      assert.deepEqual(world.cart(), ['item-1×1']);
      // 확인되면 이미 결제했다고 알린다. 돈은 한 번만 나갔다.
      world.checkAnswer = null;
      assertBlocked(world, await again.press(), ['item-1']);
      assert.equal(paidOrders(world).length, 1);
    });
  }
}

test('확인했는데 여전히 결제 대기인 주문은 확인하지 못한 것으로 보고 멈춘다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const screen = world.createTab().start([item(1)]);
  await screen.press();
  await world.windows[0].finish('error');
  world.checkAnswer = (order, respond) =>
    respond(200, { status: order.status, result: 'finalized' });
  screen.note = '바꾼 요청';
  assertStopped(world, await screen.press());
});

for (const [name, hold] of [
  ['서버가 주문 요청을 거절', (_world, order) => Object.assign(order, { paymentOnHold: true })],
  [
    '확인하는 사이 멈춤',
    (world) => {
      world.checkAnswer = (order, respond) => {
        order.paymentOnHold = true;
        return respond(200, { status: 'PENDING', result: 'finalized' });
      };
    },
  ],
]) {
  test(`확정이 멈춘 앞 결제(${name})면 결제창을 열지 않고 같은 시도 ID로 남으며, 풀리면 이미 결제했다고 알린다`, async () => {
    const world = createWorld({ cart: [item(1)] });
    const screen = world.createTab().start([item(1)]);
    await screen.press();
    const order = world.orders.get(world.windows[0].paymentId);
    await world.windows[0].finish('error');
    hold(world, order);
    screen.note = '바꾼 요청';
    for (let i = 0; i < 2; i += 1) {
      const view = await screen.press();
      assert.equal(view.state, 'error');
      assert.equal(view.error.message, HOLD_NOTICE);
      assert.equal(world.orders.size, 1);
      assert.equal(world.windows.length, 1);
    }
    assert.equal(world.posts.at(-1).clientOrderRequestId, world.posts.at(-2).clientOrderRequestId);
    assert.deepEqual(world.cart(), ['item-1×1']);
    Object.assign(order, { paymentOnHold: false, status: 'ACCEPTED' });
    assertBlocked(world, await screen.press(), ['item-1']);
    assert.deepEqual(world.cart(), []);
  });
}

test('확인하는 사이 취소됐거나 취소 중인 앞 주문은 확인 목록에 넣고 한 번 다시 보낸다', async () => {
  for (const change of [
    { status: 'CANCELLED' },
    { status: 'ACCEPTED', cancellation: { status: 'REFUNDING' } },
  ]) {
    const world = createWorld({ cart: [item(1)] });
    const screen = world.createTab().start([item(1)]);
    await screen.press();
    await world.windows[0].finish('cancel');
    world.checkAnswer = (order, respond) => {
      Object.assign(order, change);
      return respond(200, { status: order.status, result: 'not_pending' });
    };
    screen.note = '바꾼 요청';
    assert.equal((await screen.press()).state, 'paying');
    assert.deepEqual(world.posts.at(-1).acknowledgedOrders, [
      pendingOrder(world.windows[0].paymentId),
    ]);
    assert.equal(world.posts.length, 3);
  }
});

test('결제 대기인 앞 주문이 여럿이면 모두 확인하고, 하나라도 확인하지 못하면 멈춘다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tabs = [world.createTab(), world.createTab()];
  await tabs[0].start([item(1)]).press();
  await tabs[1].start([item(1)]).press();
  assert.equal(world.orders.size, 2);
  const [known, unknown] = [...world.orders.keys()];
  world.checkAnswer = (order, respond) =>
    respond(200, { status: 'PENDING', result: order.id === known ? 'not_paid' : 'lookup_failed' });
  const screen = world.createTab().start([item(1)]);
  const view = await screen.press();
  assert.equal(view.error.message, UNCHECKED);
  assert.equal(world.orders.size, 2);
  world.checkAnswer = null;
  assert.equal((await screen.press()).state, 'paying');
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, [known, unknown].map(pendingOrder));
  assert.equal(world.orders.size, 3);
});

test('① 결제되지 않은 것을 확인한 주문이 다시 보내기 직전에 결제되면 새 주문을 만들지 않고 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const screen = world.createTab().start([item(1)]);
  await screen.press();
  const { paymentId } = world.windows[0];
  await world.windows[0].finish('error');
  screen.note = '바꾼 요청';
  world.checkAnswer = (order, respond) => {
    Object.assign(order, { charged: true, status: 'ACCEPTED' });
    return respond(200, { status: 'PENDING', result: 'not_paid' });
  };
  assertBlocked(world, await screen.press(), ['item-1']);
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, [pendingOrder(paymentId)]);
  assert.equal(paidOrders(world).length, 1);
  // 알고 하나 더 사면 결제한 주문으로 고쳐 보낸다.
  await screen.buyAgain();
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, [paidOrder(paymentId)]);
  assert.equal(world.windows.length, 2);
});

test('② 예전 결제 시도로 다시 눌러도, 그사이 다른 탭에서 같은 상품을 결제했으면 결제창을 열지 않고 알린다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const first = world.createTab().start([item(1)]);
  await first.press();
  await world.windows[0].finish('cancel');
  const other = world.createTab().start([item(1)]);
  await other.press();
  await world.windows[1].finish('success');
  const view = await first.press();
  assert.deepEqual(view.alreadyPaidItemIds, ['item-1']);
  assert.equal(world.windows.length, 2, '결제창을 열지 않는다');
  assert.equal(world.posts.at(-1).clientOrderRequestId, world.posts[0].clientOrderRequestId);
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, []);
  assert.equal(paidOrders(world).length, 1);
  // 알고 하나 더 사면 예전 결제 대기 주문을 이어 써 예약을 또 잡지 않는다.
  await first.buyAgain();
  assert.equal(world.windows.length, 3);
  assert.equal(world.windows[2].paymentId, world.windows[0].paymentId);
  assert.equal(world.orders.size, 2);
  assert.deepEqual(world.posts.at(-1).acknowledgedOrders, [paidOrder(world.windows[1].paymentId)]);
});

test('다시 보낸 주문도 거절되면 더 반복하지 않는다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const screen = world.createTab().start([item(1)]);
  await screen.press();
  await world.windows[0].finish('cancel');
  screen.note = '바꾼 요청';
  // 확인하는 사이 다른 탭이 또 주문했다.
  world.checkAnswer = (order, respond) => {
    world.orders.set('order-late', { ...order, id: 'order-late' });
    return respond(200, { status: 'PENDING', result: 'not_paid' });
  };
  const view = await screen.press();
  assert.equal(view.error.message, UNCHECKED);
  assert.equal(world.posts.length, 3);
  assert.equal(world.windows.length, 1);
});

test('알린 뒤 하나 더 결제하기를 고르면 새 주문으로 이어 가고, 닫았다 다시 눌러도 같은 안내로 막지 않는다', async () => {
  for (const note of ['', '바꾼 요청']) {
    const world = createWorld({ cart: [item(1)] });
    const tab = world.createTab();
    const screen = tab.start([item(1)]);
    await screen.press();
    // 같은 내용이면 CHECKOUT_ATTEMPT_PAID, 바꾼 내용이면 SAME_ITEM_ORDER_EXISTS로 알게 된다.
    await world.windows[0].finish('error', { charged: true });
    screen.note = note;
    await screen.press();
    const view = await screen.buyAgain();
    assert.equal(view.alreadyPaidItemIds, null);
    assert.equal(world.orders.size, 2);
    assert.equal(world.windows.length, 2);
    // 결제 상품은 다시 저장돼 결제사에서 돌아와도 이어 갈 수 있다.
    assert.deepEqual(lineText(json(tab.session, 'checkout_cart')), ['item-1×1']);
    await world.windows[1].finish('cancel');
    assert.equal((await screen.press()).alreadyPaidItemIds, null);
    assert.equal(world.orders.size, 2, '방금 만든 결제 대기 주문을 이어 쓴다');
    await world.windows[2].finish('success');
    assert.equal(screen.view().state, 'done');
    assert.equal(paidOrders(world).length, 2);
  }
});

test('새로 담아 하나 더 사면 안내가 한 번 나오고, 고르면 끝까지 결제된다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const tab = world.createTab();
  await tab.start([item(1)]).press();
  await world.windows[0].finish('success');
  world.setCart([item(1)]);
  const again = tab.start([item(1)]);
  assertBlocked(world, await again.press(), ['item-1']);
  await again.buyAgain();
  await world.windows[1].finish('success');
  assert.equal(again.view().state, 'done');
  assert.deepEqual(world.cart(), []);
});

test('취소·환불 중인 주문의 409에는 알리기만 하고 장바구니·결제 상품·기록을 그대로 둔다', async () => {
  for (const change of [
    { cancellation: { status: 'REFUNDING' } },
    { status: 'CANCELLED', refundUnfinished: true },
  ]) {
    const world = createWorld({ cart: [item(1)] });
    const tab = world.createTab();
    const screen = tab.start([item(1)]);
    await screen.press();
    await world.windows[0].finish('error', { charged: true });
    Object.assign(world.orders.get(world.windows[0].paymentId), change);
    assertBlocked(world, await screen.press(), ['item-1']);
    assert.deepEqual(world.cart(), ['item-1×1']);
    assert.ok(tab.session.values.has('checkout_cart'));
  }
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

test('응답 없는 결제의 기록은 그 뒤 다른 결제를 해도 남아, 확인되면 그 주문의 것만 뺀다', async () => {
  const world = createWorld({ cart: [item(1), item(2)] });
  const tab = world.createTab();
  await tab.start([item(1)]).press();
  await world.windows[0].finish('none', { charged: true, webhook: false });
  await tab.start([item(2)]).press();
  await world.windows[1].finish('success');
  assert.deepEqual(world.cart(), ['item-1×1']);
  world.orders.get(world.windows[0].paymentId).status = 'ACCEPTED';
  for (let i = 0; i < 2; i += 1) await tab.readResult(world.windows[0].paymentId);
  assert.deepEqual(world.cart(), []);
});

test('탭 저장소가 막힌 PC에서는 결제창 성공 직후 한 번만 뺀다', async () => {
  const world = createWorld({ cart: [item(1, { quantity: 3 })] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  for (const name of ['getItem', 'setItem', 'removeItem']) {
    tab.session[name] = () => {
      throw new Error('blocked');
    };
  }
  await screen.press();
  await world.windows[0].finish('success');
  assert.equal(screen.view().state, 'done');
  assert.deepEqual(world.cart(), ['item-1×2']);
  await tab.readResult(world.windows[0].paymentId);
  assert.deepEqual(world.cart(), ['item-1×2']);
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

const SETTLED = 'greenhub_settled_orders';

test('결제 직전에 복제한 탭이 같은 주문을 또 정리해도 장바구니는 한 번만 빠지고, 다른 주문은 제대로 빠진다', async () => {
  const world = createWorld({ cart: [item(1, { quantity: 3 })] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  screen.note = '비밀 요청사항';
  await screen.press();
  const copy = world.createTab(tab);
  await world.windows[0].finish('success');
  assert.deepEqual(world.cart(), ['item-1×2']);
  await copy.readResult(world.windows[0].paymentId);
  assert.deepEqual(world.cart(), ['item-1×2']);
  // 이미 뺀 주문 ID만 남긴다.
  assert.deepEqual(json(world.local, SETTLED), [world.windows[0].paymentId]);

  // 알고 하나 더 산 주문은 다른 주문이라 또 빠진다.
  const again = tab.start([item(1)]);
  await again.press();
  await again.buyAgain();
  await world.windows[1].finish('success');
  assert.deepEqual(world.cart(), ['item-1×1']);
});

test('이미 뺀 주문 ID는 최근 20개만 남기고, 저장하지 못하면 탭의 기록만으로 한 번 뺀다', async () => {
  const world = createWorld({ cart: [item(1, { quantity: 3 })] });
  const ids = Array.from({ length: 20 }, (_, i) => `order-old-${i}`);
  world.local.setItem(SETTLED, JSON.stringify(ids));
  await world
    .createTab()
    .start([item(1)])
    .press();
  await world.windows[0].finish('success');
  assert.deepEqual(json(world.local, SETTLED), [...ids.slice(1), world.windows[0].paymentId]);

  for (const broken of ['저장 실패', '깨진 값']) {
    const other = createWorld({ cart: [item(1, { quantity: 3 })] });
    const { setItem } = other.local;
    if (broken === '깨진 값') other.local.setItem(SETTLED, '{깨짐');
    else {
      other.local.setItem = (key, value) => {
        if (key === SETTLED) throw new Error('quota');
        return setItem(key, value);
      };
    }
    const tab = other.createTab();
    await tab.start([item(1)]).press();
    await other.windows[0].finish('success');
    await tab.readResult(other.windows[0].paymentId);
    assert.deepEqual(other.cart(), ['item-1×2'], broken);
  }
});

test('앞 결제를 확인하면서 읽은 주문으로 바로 정리하고, 같은 주문을 두 번 읽지 않는다', async () => {
  const world = createWorld({ cart: [item(1)] });
  const screen = world.createTab().start([item(1)]);
  await screen.press();
  await world.windows[0].finish('error', { charged: true, webhook: false });
  screen.note = '바꾼 요청';
  // 두 번째로 읽으면 실패한다.
  world.failReads = 2;
  assertBlocked(world, await screen.press(), ['item-1']);
  assert.deepEqual(world.cart(), []);
  const read = `GET /orders/${world.windows[0].paymentId}`;
  assert.equal(world.requests.filter((request) => request === read).length, 1);
});

test('결과를 모르는 결제를 같은 주문으로 다시 시도하다 취소해도, 앞 결제가 확인되면 정리한다', async () => {
  const world = createWorld({ cart: [item(1), item(2)] });
  const tab = world.createTab();
  const screen = tab.start([item(1)]);
  await screen.press();
  await world.windows[0].finish('error', { charged: true, webhook: false });
  for (let i = 1; i <= 2; i += 1) {
    await screen.press();
    assert.equal(world.windows[i].paymentId, world.windows[0].paymentId);
    await world.windows[i].finish('cancel');
  }
  world.orders.get(world.windows[0].paymentId).status = 'ACCEPTED';
  await tab.readResult(world.windows[0].paymentId);
  assert.deepEqual(world.cart(), ['item-2×1']);
});
