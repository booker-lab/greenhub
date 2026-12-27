import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

// 마지막 자리를 내 결제 대기 주문이 잡고 있을 때 장바구니와 결제 화면을 실제 코드로 그려 본다.
// 서버 응답과 화면 부품만 대역이다.

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.window;
  delete globalThis.sessionStorage;
});

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const cartItem = (n) => ({
  productId: `product-${n}`,
  name: `호접란 ${n}`,
  price: 10000 * n,
  image: '',
  quantity: 1,
  saleType: 'normal',
  deliveryMethod: 'direct',
  storeId: 'store-1',
  roundId: 'round-1',
  roundItemId: `item-${n}`,
  roundPrice: 10000 * n,
});
const closedRound = {
  id: 'round-1',
  storeId: 'store-1',
  status: 'CLOSED',
  closeReason: 'CAPACITY',
  schedule: {
    orderOpenAt: '2020-01-01T00:00:00.000Z',
    orderCloseAt: '2999-01-01T00:00:00.000Z',
    auctionAt: '2999-01-01T07:00:00.000Z',
    deliveryStartAt: '2999-01-01T15:00:00.000Z',
    deliveryEndAt: '2999-01-02T00:00:00.000Z',
    timezone: 'Asia/Seoul',
  },
  items: [1, 2].map((n) => ({
    id: `item-${n}`,
    roundId: 'round-1',
    storeId: 'store-1',
    productId: `product-${n}`,
    roundPrice: 10000 * n,
    status: 'ACTIVE',
  })),
};
const openRound = { ...closedRound, status: 'OPEN', closeReason: null };
const endedRound = { ...closedRound, closeReason: 'SCHEDULE_ENDED' };
const myPendingOrder = {
  id: 'order-1',
  storeId: 'store-1',
  roundId: 'round-1',
  status: 'PENDING',
  orderItems: [{ roundItemId: 'item-1', quantity: 1 }],
};

/** soldOut: 장바구니 확인이 거절하는 회차 상품. orders: 내 주문 목록. */
function serve({ orders, soldOut = [], soldOutMessage = '회차 상품 수량이 마감되었습니다.' }) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    calls.push(`${init.method ?? 'GET'} ${path}`);
    const reply = (body, status = 200) => ({
      ok: status < 400,
      status,
      json: async () => body,
    });
    if (path === '/orders') return reply(orders);
    if (path.endsWith('/payment-resume')) {
      return reply({ orderId: 'order-1', portonePaymentParams: { name: '난', amount: 10000 } });
    }
    if (path.endsWith('/validate-cart')) {
      const lines = JSON.parse(init.body).roundItems;
      if (lines.some((line) => soldOut.includes(line.roundItemId))) {
        return reply({ message: soldOutMessage }, 409);
      }
      const items = lines.map(({ roundItemId, quantity }) => {
        const item = cartItem(Number(roundItemId.slice(5)));
        return {
          roundItemId,
          productId: item.productId,
          quantity,
          unitPrice: item.price,
          subtotalAmount: item.price * quantity,
        };
      });
      return reply({
        ok: true,
        salesMode: 'round_direct',
        roundId: 'round-1',
        items,
        itemQuantityTotal: items.reduce((sum, it) => sum + it.quantity, 0),
        totalAmount: items.reduce((sum, it) => sum + it.subtotalAmount, 0),
      });
    }
    return reply({});
  };
  return calls;
}

const session = {
  data: { user: { id: 'user-1', accessToken: 'token', name: '손님' } },
  status: 'authenticated',
};

function open(page, { items, round, stubs = {} }) {
  const pushes = [];
  const storage = new Map([['checkout_cart', JSON.stringify(items)]]);
  const sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  globalThis.sessionStorage = sessionStorage;
  globalThis.window = {
    location: { origin: 'https://shop.test', pathname: '/', search: '' },
    addEventListener() {},
    removeEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
    sessionStorage,
  };
  const saleRounds = {
    rounds: [round],
    currentRound: round,
    pastRounds: [],
    status: 'success',
    error: null,
    isRefreshing: false,
    isStale: false,
    refetches: 0,
    refetch() {
      saleRounds.refetches += 1;
    },
  };
  const router = { push: (path) => pushes.push(path), replace() {} };
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: tag('a') },
    'next/script': { __esModule: true, default: () => null },
    'next/navigation': {
      useRouter: () => router,
      useSearchParams: () => new URLSearchParams('from=cart'),
    },
    'next-auth/react': { useSession: () => session, signIn() {} },
    'lucide-react': { ShoppingBag: () => null },
    '@greenhub/ui/components/alert': { Alert: tag('div') },
    '@greenhub/ui/components/badge': { Badge: tag('span') },
    '@greenhub/ui/components/status-dot': { StatusDot: tag('span') },
    '@/components/ProductPhoto': { __esModule: true, default: () => null },
    '@/components/Button': { Button: tag('button'), ButtonLabel: tag('span'), ButtonLink: tag('a') },
    '@/components/benchmark/CartExtras': {
      CartArrivalLine: () => null,
      CartUpsell: () => null,
      IcheonPrecheck: () => null,
    },
    '@/components/benchmark/GiftFields': { EMPTY_GIFT: { enabled: false }, giftPayload: () => null },
    '@/components/benchmark/PackageLabelFields': {
      EMPTY_PACKAGE_LABEL: { enabled: false, text: '' },
      packageLabelPayload: () => null,
    },
    '@/components/DeadlineStrip': {
      __esModule: true,
      default: function DeadlineStrip({ deadline }) {
        return { type: 'div', props: { children: deadline.label } };
      },
    },
    '@/components/EmptyStateIcon': { __esModule: true, default: () => null },
    '@/components/PageFrame': {
      __esModule: true,
      default: tag('main'),
      PURCHASE_BAR: '',
      TITLE_STYLE: {},
      TWO_COLUMNS: '',
    },
    '@/hooks/useSaleRounds': {
      useSaleRounds: () => saleRounds,
      usePublicSaleRound: () => ({ status: 'idle', round: null }),
    },
    ...stubs,
  });
  const view = mount(load(page).default, {});
  view.start();
  const redraw = () => view.update({});
  return {
    pushes,
    storage,
    redraw,
    saleRounds,
    /** 회차를 새로 읽은 것처럼 바꾼다. */
    setRound(next) {
      saleRounds.rounds = [next];
      saleRounds.currentRound = next;
    },
    has: (text) => redraw().some((node) => node.text.includes(text)),
    buttons: () =>
      redraw()
        .filter((node) => node.type === 'button')
        .map((node) => node.text.trim()),
    press: (text) =>
      redraw()
        .find((node) => node.type === 'button' && node.text.trim() === text)
        .props.onClick(),
    async wait() {
      for (let i = 0; i < 4; i += 1) {
        await settle();
        redraw();
      }
    },
  };
}

async function openCart(options) {
  const { items } = options;
  const calls = serve(options);
  const view = open('@/app/cart/page', {
    items,
    round: options.round ?? closedRound,
    stubs: {
      '@/hooks/useCart': {
        isRoundCartItem: (item) => typeof item?.roundItemId === 'string',
        useCart: () => ({ items, updateQuantity() {}, removeItem() {}, clearCart() {} }),
        useCartReady: () => true,
      },
      '@/lib/features': { isFeatureOn: (key) => options.features?.includes(key) ?? false },
    },
  });
  await view.wait();
  return { ...view, calls };
}

test('장바구니: 내 결제 대기 주문이 자리를 잡고 있으면 마감 대신 이어서 결제하기로 보낸다', async () => {
  const view = await openCart({
    items: [cartItem(1)],
    orders: [myPendingOrder],
    soldOut: ['item-1'],
  });
  assert.ok(view.has('결제를 마치지 않은 주문이 있어요.'));
  assert.ok(view.has('결제를 기다리고 있어요'));
  for (const text of ['마감됐어요', '구매할 수 없어요', '결제 대상에서']) {
    assert.ok(!view.has(text), text);
  }
  // 하단 버튼 하나가 이어서 결제하기이고 금액은 그 주문의 금액이다. 새 결제를 시작하지 않는다.
  assert.equal(view.buttons().filter((label) => label === '이어서 결제하기').length, 1);
  assert.ok(view.has('10,000원'));
  view.press('이어서 결제하기');
  assert.deepEqual(view.pushes, ['/mypage/orders/order-1']);
});

test('장바구니: 다른 상품은 그대로 결제할 수 있고, 잡아 둔 상품만 이어서 결제한다', async () => {
  const view = await openCart({
    items: [cartItem(1), cartItem(2)],
    orders: [myPendingOrder],
    soldOut: ['item-1'],
    round: { ...closedRound, status: 'OPEN', closeReason: null },
  });
  assert.ok(view.buttons().includes('이어서 결제하기'));
  assert.ok(view.buttons().includes('1개 상품 한 번에 결제'));
  assert.ok(!view.has('결제 대상에서'));
});

test('장바구니: 회차에서 품절로 보여도 내 주문이 잡아 둔 상품에는 품절 표시를 달지 않는다', async () => {
  const round = {
    ...closedRound,
    status: 'OPEN',
    closeReason: null,
    items: closedRound.items.map((item) => ({ ...item, status: 'SOLD_OUT' })),
  };
  const held = await openCart({
    items: [cartItem(1)],
    orders: [myPendingOrder],
    soldOut: ['item-1'],
    round,
  });
  assert.ok(held.has('결제를 기다리고 있어요'));
  assert.ok(!held.has('품절'));

  const gone = await openCart({ items: [cartItem(1)], orders: [], soldOut: ['item-1'], round });
  assert.ok(gone.has('품절'));
});

test('장바구니: 내 결제 대기 주문이 없으면 지금처럼 마감을 알리고, 살 수 있으면 주문을 조회하지 않는다', async () => {
  const closed = await openCart({
    items: [cartItem(1)],
    orders: [],
    soldOut: ['item-1'],
    round: endedRound,
  });
  assert.ok(closed.has('이번 회차 주문이 마감됐어요.'));
  assert.ok(closed.has('결제 대상에서 빠졌어요.'));
  assert.ok(!closed.buttons().includes('이어서 결제하기'));

  const sellable = await openCart({
    items: [cartItem(1)],
    orders: [myPendingOrder],
    round: { ...closedRound, status: 'OPEN', closeReason: null },
  });
  assert.ok(sellable.buttons().includes('1개 상품 한 번에 결제'));
  assert.ok(!sellable.calls.includes('GET /orders'));
});

async function openCheckout(options, payment = {}) {
  const calls = serve(options);
  const forms = [];
  const view = open('@/app/checkout/page', {
    items: [cartItem(1)],
    round: options.round ?? closedRound,
    stubs: {
      '@/hooks/usePayment': {
        usePayment: () => ({ state: 'idle', orderId: null, error: null, ...payment }),
      },
      './_components/CheckoutForm': {
        __esModule: true,
        default: (props) => {
          forms.push(props);
          return { type: 'form', props: { children: props.closedNotice } };
        },
      },
    },
  });
  await view.wait();
  view.redraw();
  return { ...view, calls, form: () => forms.at(-1) };
}

test('결제 화면: 마감으로 보여도 내 결제 대기 주문이 있으면 이어서 결제하기로 보낸다', async () => {
  const view = await openCheckout({ orders: [myPendingOrder] });
  assert.ok(view.has('결제를 마치지 않은 주문이 있어요.'));
  assert.ok(!view.has('이번 회차 주문이 마감됐어요.'));
  // 새 주문은 만들 수 없다. 같은 주문의 결제만 이어 간다.
  assert.equal(view.form().canPay, false);
  view.press('이어서 결제하기');
  assert.deepEqual(view.pushes, ['/mypage/orders/order-1']);
});

test('결제 화면: 결제 대기 주문이 없거나 이미 결제한 상품이면 마감 안내를 그대로 보인다', async (t) => {
  globalThis.localStorage = { getItem: () => JSON.stringify([cartItem(1)]) };
  t.after(() => {
    delete globalThis.localStorage;
  });
  for (const orders of [[], [myPendingOrder, { ...myPendingOrder, id: 'paid', status: 'ACCEPTED' }]]) {
    const view = await openCheckout({ orders, round: endedRound });
    assert.ok(view.has('이번 회차 주문이 마감됐어요.'));
    assert.deepEqual(view.buttons(), ['장바구니로 가기', '홈으로']);
  }
});

test('결제 화면: 열린 회차에서 자리가 없다고 거절됐을 때도 내 주문이 잡은 자리면 이어서 결제하게 한다', async () => {
  const round = { ...closedRound, status: 'OPEN', closeReason: null };
  const error = { kind: 'failed', message: '회차 상품 수량이 마감되었습니다.' };
  const mine = await openCheckout({ orders: [myPendingOrder], round }, { state: 'error', error });
  assert.ok(mine.has('결제를 마치지 않은 주문이 있어요.'));
  assert.equal(mine.form().error, null);
  const none = await openCheckout({ orders: [], round }, { state: 'error', error });
  assert.equal(none.form().error, error);
  // 다른 오류는 주문을 찾지 않는다.
  const other = await openCheckout(
    { orders: [myPendingOrder], round },
    { state: 'error', error: { kind: 'canceled', message: '결제를 취소했어요.' } },
  );
  assert.ok(!other.calls.includes('GET /orders'));
});

const KEPT = '앞 주문은 처음 적은 내용 그대로예요.';
const REORDER = '바꾸려면 주문 상세에서 그 주문을 취소하고 다시 주문해 주세요.';

test('결제 화면: 1인 상한에 내 결제 대기 주문이 걸리면 그 주문으로 보내고, 못 찾으면 서버 문장을 그대로 둔다', async () => {
  const round = { ...closedRound, status: 'OPEN', closeReason: null };
  const head = "'상품 1' 상품은 이번 회차에 한 분당 5개까지 주문할 수 있어요. 결제 중이거나 이미 주문한 수량(3개)이 있어 2개까지만 더 주문할 수 있어요.";
  const held = {
    kind: 'failed',
    message: `${head} 결제를 마치지 않은 이전 결제 시도는 15분 안에 자동으로 풀려요.`,
  };
  const mine = await openCheckout({ orders: [myPendingOrder], round }, { state: 'error', error: held });
  assert.ok(mine.has('결제를 마치지 않은 주문이 있어요.'));
  assert.ok(mine.has(KEPT));
  assert.ok(mine.has(REORDER));
  assert.equal(mine.form().error, null);
  assert.equal(mine.form().canPay, false);
  mine.press('이어서 결제하기');
  assert.deepEqual(mine.pushes, ['/mypage/orders/order-1']);

  const none = await openCheckout({ orders: [], round }, { state: 'error', error: held });
  assert.equal(none.form().error, held);
  // 결제한 수량만으로 상한에 닿았으면 주문을 찾지 않는다.
  const paidOnly = { kind: 'failed', message: head };
  const paid = await openCheckout(
    { orders: [myPendingOrder], round },
    { state: 'error', error: paidOnly },
  );
  assert.equal(paid.form().error, paidOnly);
  assert.ok(!paid.calls.includes('GET /orders'));
});

test('결제 화면: 상품이나 수량을 바꿔야 하는 안내에는 바꾸러 갈 곳을 둔다', async (t) => {
  const cart = JSON.stringify([cartItem(1)]);
  globalThis.localStorage = { getItem: () => cart, setItem() {}, removeItem() {} };
  t.after(() => {
    delete globalThis.localStorage;
  });
  const limit = "'상품 1' 상품은 이번 회차에 한 분당 5개까지 주문할 수 있어요. 수량을 줄여 다시 시도해 주세요.";
  const openWith = (message, round = openRound) =>
    openCheckout(
      { orders: [], round },
      message ? { state: 'error', error: { kind: 'failed', message } } : {},
    );
  for (const message of [limit, '회차 상품 수량이 마감되었습니다.']) {
    const { errorAction } = (await openWith(message)).form();
    assert.equal(errorAction.props.children, '장바구니로 가기', message);
  }
  const other = await openWith('주문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
  assert.equal(other.form().errorAction, undefined);

  const changed = await openWith(null, { ...openRound, items: [] });
  assert.match(changed.form().error.message, /장바구니에서 바뀐 내용을 다시 확인해 주세요/);
  assert.equal(changed.form().errorAction.props.children, '장바구니로 가기');
  changed.form().errorAction.props.onClick();
  assert.deepEqual(changed.pushes, ['/cart']);
});

test('결제 화면: 앞 주문이 고치기 전 내용이라고 늘 알리고, 다시 주문할 수 있을 때만 취소하고 다시 주문하라고 한다', async () => {
  // 자리가 차서 닫힌 회차는 취소하면 자리가 풀려 다시 열린다.
  const full = await openCheckout({ orders: [myPendingOrder] });
  assert.ok(full.has(KEPT) && full.has(REORDER));
  for (const round of [
    { ...closedRound, closeReason: 'MANUAL' },
    {
      ...closedRound,
      closeReason: 'SCHEDULE_ENDED',
      schedule: { ...closedRound.schedule, orderCloseAt: '2020-01-02T00:00:00.000Z' },
    },
  ]) {
    const closed = await openCheckout({ orders: [myPendingOrder], round });
    assert.ok(closed.has(KEPT), round.closeReason);
    assert.ok(!closed.has(REORDER), round.closeReason);
  }
  const cart = await openCart({
    items: [cartItem(1)],
    orders: [myPendingOrder],
    soldOut: ['item-1'],
  });
  assert.ok(cart.has('결제를 마치지 않은 주문이 있어요.') && !cart.has(KEPT));
});

test('결제 화면: 로그인이 끝나면 다시 로그인하게 하고, 그 뒤에 적은 내용까지 돌아와도 남는다', async (t) => {
  const signedIn = { ...session };
  t.after(() => Object.assign(session, signedIn));
  const round = { ...closedRound, status: 'OPEN', closeReason: null };
  const view = await openCheckout({ orders: [], round });
  Object.assign(globalThis.window.location, { pathname: '/checkout', search: '?from=cart' });
  assert.equal(view.form().onLogin, undefined);
  view.form().onDeliveryPhoneChange('010-1234-5678');
  await view.wait();

  Object.assign(session, { data: undefined, status: 'loading' });
  await view.wait();
  assert.equal(view.form().onLogin, undefined, '확인하는 동안에는 끝났다고 하지 않는다');

  Object.assign(session, { data: null, status: 'unauthenticated' });
  await view.wait();
  view.form().onRequestNoteChange('문 앞에 놓아 주세요');
  await view.wait();
  view.form().onLogin();
  assert.deepEqual(view.pushes, ['/login?callbackUrl=%2Fcheckout%3Ffrom%3Dcart&reason=expired']);
  const draft = JSON.parse(view.storage.get('greenhub_checkout_draft'));
  assert.equal(draft.ownerId, 'user-1');
  assert.equal(draft.deliveryPhone, '010-1234-5678');
  assert.equal(draft.requestNote, '문 앞에 놓아 주세요');

  // 다른 계정으로 돌아오면 앞 계정의 입력을 남기지 않는다.
  Object.assign(session, {
    data: { user: { id: 'user-2', accessToken: 'token-2', name: '다른 손님' } },
    status: 'authenticated',
  });
  await view.wait();
  assert.equal(view.form().onLogin, undefined);
  assert.equal(view.form().deliveryPhone, '');
  assert.equal(view.form().requestNote, '');
});

test('결제 화면: 바로 구매로 와 장바구니가 비어 있으면 장바구니 대신 상품 화면으로 보낸다', async (t) => {
  let cart = [];
  globalThis.localStorage = { getItem: () => JSON.stringify(cart), setItem() {}, removeItem() {} };
  t.after(() => {
    delete globalThis.localStorage;
  });
  const closed = await openCheckout({ orders: [], round: endedRound });
  assert.deepEqual(closed.buttons(), ['상품 다시 보기', '홈으로']);
  closed.press('상품 다시 보기');
  assert.deepEqual(closed.pushes, ['/products/product-1']);
  const full = await openCheckout({ orders: [] });
  assert.deepEqual(full.buttons(), ['다시 확인', '상품 다시 보기']);
  assert.ok(!full.has('담은 상품은'));
  full.press('상품 다시 보기');
  assert.deepEqual(full.pushes, ['/products/product-1']);
  const pending = await openCheckout({ orders: [myPendingOrder] });
  assert.deepEqual(pending.buttons(), ['이어서 결제하기', '상품 다시 보기']);

  const changed = { ...closedRound, status: 'OPEN', closeReason: null, items: [] };
  const direct = await openCheckout({ orders: [], round: changed });
  assert.equal(
    direct.form().error.message,
    '상품·가격·회차 정보가 바뀌어 결제할 수 없어요. 상품을 다시 골라 주세요.',
  );
  cart = [cartItem(1)];
  const fromCart = await openCheckout({ orders: [], round: changed });
  assert.equal(
    fromCart.form().error.message,
    '상품·가격·회차 정보가 바뀌어 결제할 수 없어요. 장바구니에서 바뀐 내용을 다시 확인해 주세요.',
  );
});

test('장바구니: 자리가 모두 찬 회차는 마감이라고 하지 않고, 담은 상품이 남아 있다고 말하며 다시 확인할 수 있다', async () => {
  const view = await openCart({
    items: [cartItem(1)],
    orders: [],
    soldOut: ['item-1'],
    soldOutMessage: '현재 주문 가능한 회차가 아닙니다.',
  });
  assert.ok(view.has('지금은 자리가 모두 찼어요'));
  assert.ok(view.has('담은 상품은 그대로 남아 있어요.'));
  assert.ok(view.has('자리가 찼어요.결제 대상에서 빠졌어요.'));
  // 같은 말은 위 안내가 한 번만 알린다. 상품 옆 글은 보이기만 한다.
  assert.deepEqual(
    view
      .redraw()
      .filter((node) => ['alert', 'status'].includes(node.props.role))
      .filter((node) => /자리가/.test(node.text))
      .map((node) => node.props['data-testid']),
    ['round-full-notice'],
  );
  assert.ok(!view.has('마감'));
  assert.ok(view.buttons().includes('자리가 찼어요'));

  const checks = () => view.calls.filter((call) => call.endsWith('/validate-cart')).length;
  const before = checks();
  view.press('다시 확인');
  await view.wait();
  assert.equal(view.saleRounds.refetches, 1);
  assert.equal(checks(), before + 1);
});

test('장바구니: 자리가 나 회차가 다시 열리면 누르지 않아도 상품을 다시 확인해 결제할 수 있게 한다', async () => {
  const soldOut = ['item-1'];
  const view = await openCart({ items: [cartItem(1)], orders: [], soldOut });
  assert.ok(view.has('지금은 자리가 모두 찼어요'));

  soldOut.length = 0;
  view.setRound(openRound);
  await view.wait();
  assert.ok(!view.has('지금은 자리가 모두 찼어요'));
  assert.ok(view.buttons().includes('1개 상품 한 번에 결제'));
});

test('장바구니: 상품 확인은 마감인데 가진 회차 정보가 열려 있으면 회차를 한 번 새로 읽는다', async () => {
  const view = await openCart({
    items: [cartItem(1)],
    orders: [],
    soldOut: ['item-1'],
    soldOutMessage: '현재 주문 가능한 회차가 아닙니다.',
    round: openRound,
  });
  assert.equal(view.saleRounds.refetches, 1);
  view.setRound({ ...closedRound });
  await view.wait();
  assert.ok(view.has('지금은 자리가 모두 찼어요'));
  assert.equal(view.saleRounds.refetches, 1);
});

test('장바구니: 수량이 모자란다는데 가진 회차 정보가 판매 중이면 회차를 새로 읽고, 품절이 풀리면 저절로 다시 확인한다', async () => {
  const soldOut = ['item-1'];
  const view = await openCart({ items: [cartItem(1)], orders: [], soldOut, round: openRound });
  assert.ok(view.has('요청한 수량을 구매할 수 없어요.'));
  assert.equal(view.saleRounds.refetches, 1);

  const soldOutItems = openRound.items.map((item) => ({ ...item, status: 'SOLD_OUT' }));
  view.setRound({ ...openRound, items: soldOutItems });
  await view.wait();
  assert.ok(view.has('품절'));
  assert.equal(view.saleRounds.refetches, 1, '품절로 읽은 뒤에는 더 읽지 않는다');

  soldOut.length = 0;
  view.setRound(openRound);
  await view.wait();
  assert.ok(view.buttons().includes('1개 상품 한 번에 결제'));
});

test('장바구니: 회차는 판매 중인데 상품 확인이 거절되면 다시 확인할 수 있고, 마감된 회차에는 두지 않는다', async () => {
  for (const soldOutMessage of [
    '현재 주문 가능한 회차가 아닙니다.',
    '회차 상품 수량이 마감되었습니다.',
  ]) {
    const soldOut = ['item-1'];
    const view = await openCart({
      items: [cartItem(1)],
      orders: [],
      soldOut,
      soldOutMessage,
      round: openRound,
    });
    soldOut.length = 0;
    view.press('다시 확인');
    await view.wait();
    assert.ok(view.buttons().includes('1개 상품 한 번에 결제'), soldOutMessage);
  }

  const ended = await openCart({
    items: [cartItem(1)],
    orders: [],
    soldOut: ['item-1'],
    soldOutMessage: '현재 주문 가능한 회차가 아닙니다.',
    round: endedRound,
  });
  assert.ok(!ended.buttons().includes('다시 확인'));
  assert.ok(ended.buttons().includes('주문 마감'));
});

test('장바구니: 화면을 연 채 로그인이 끝나면 다시 로그인하게 하고, 마감된 회차에는 두지 않는다', async (t) => {
  const signedIn = { ...session };
  t.after(() => Object.assign(session, signedIn));
  Object.assign(session, { data: null, status: 'unauthenticated' });
  const openLoggedOut = async (round) => {
    const view = await openCart({ items: [cartItem(1)], orders: [], round });
    Object.assign(globalThis.window.location, { pathname: '/cart' });
    return view;
  };
  // 자리가 모두 찼어도 내 결제 대기 주문이 잡은 자리일 수 있어 로그인할 길을 둔다.
  for (const round of [openRound, closedRound]) {
    const view = await openLoggedOut(round);
    assert.ok(view.has('로그인이 끝났어요.'));
    assert.ok(!view.has('확인 완료'));
    view.press('다시 로그인');
    assert.deepEqual(view.pushes, ['/login?callbackUrl=%2Fcart&reason=expired']);
  }
  const ended = await openLoggedOut(endedRound);
  assert.ok(ended.buttons().includes('주문 마감'));
  assert.ok(!ended.buttons().includes('다시 로그인'));
});

test('비회원 장바구니: 주문할 수 없는 까닭을 자리 참과 마감으로 나눠 말한다', async (t) => {
  const signedIn = { ...session };
  t.after(() => Object.assign(session, signedIn));
  Object.assign(session, { data: null, status: 'unauthenticated' });
  const openGuest = (round) =>
    openCart({ items: [cartItem(1)], orders: [], round, features: ['guest-cart'] });
  const full = await openGuest(closedRound);
  assert.ok(full.has('자리가 모두 차서 지금은 주문할 수 없어요.'));
  assert.ok(!full.has('마감'));
  const ended = await openGuest(endedRound);
  assert.ok(ended.has('이번 회차 주문이 마감돼서 지금은 주문할 수 없어요.'));
  for (const view of [full, ended]) assert.ok(!view.has('로그인이 끝났어요.'));
});

test('결제 화면: 자리가 모두 찬 회차는 마감과 나눠 안내하고, 자리가 나면 결제 버튼이 다시 켜진다', async (t) => {
  const cart = JSON.stringify([cartItem(1)]);
  globalThis.localStorage = { getItem: () => cart, setItem() {}, removeItem() {} };
  t.after(() => {
    delete globalThis.localStorage;
  });
  const view = await openCheckout({ orders: [] });
  assert.ok(view.has('지금은 자리가 모두 찼어요'));
  assert.ok(view.has('담은 상품은 그대로 남아 있어요.'));
  assert.ok(!view.has('마감됐어요'));
  assert.deepEqual(view.buttons(), ['다시 확인', '장바구니로 가기']);
  view.press('다시 확인');
  assert.equal(view.saleRounds.refetches, 1);

  view.setRound(openRound);
  await view.wait();
  assert.equal(view.form().closedNotice, undefined);
});

test('결제 화면: 회차 때문에 거절되면 회차를 새로 읽어 자리 참인지 마감인지 말한다', async () => {
  const refused = {
    roundOrderClosed: true,
    error: { kind: 'failed', message: '이번 회차 주문이 마감됐어요.' },
  };
  const full = await openCheckout({ orders: [], round: openRound }, refused);
  assert.equal(full.saleRounds.refetches, 1);
  full.setRound(closedRound);
  await full.wait();
  assert.ok(full.has('지금은 자리가 모두 찼어요'));

  const ended = await openCheckout({ orders: [], round: openRound }, refused);
  ended.setRound(endedRound);
  await ended.wait();
  assert.ok(ended.has('이번 회차 주문이 마감됐어요.'));

  const reopened = await openCheckout({ orders: [], round: openRound }, refused);
  reopened.setRound({ ...openRound });
  await reopened.wait();
  assert.equal(reopened.form().closedNotice, undefined);
  assert.equal(
    reopened.form().error.message,
    '지금은 주문할 수 있어요. 결제 버튼을 한 번 더 눌러 주세요.',
  );
  assert.notEqual(reopened.form().error.kind, 'failed', '실패를 알리는 빨강 면에 두지 않는다');
});
