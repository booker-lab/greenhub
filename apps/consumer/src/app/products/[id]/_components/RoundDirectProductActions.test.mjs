import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../../../test-support/render.mjs';
import { cartItemOf, serveRounds, testRound } from '../../../../test-support/rounds.mjs';

// 회차 상품의 수량·담기·구매를 실제 코드로 그려 눌러 본다. 장바구니도 실제 useCart와 브라우저 저장소(대역)를 쓴다.

test.afterEach(() => {
  delete globalThis.window;
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
});

const tag = (name) => (props) => ({ type: name, props, key: undefined });

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

function open({ state = 'current', status = 'OPEN', item = {}, product = {}, features = [], session = { user: { id: 'u1' } }, sellingNowHref } = {}) {
  globalThis.localStorage = storage();
  globalThis.sessionStorage = storage();
  const listeners = new Map();
  globalThis.window = {
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener() {},
    dispatchEvent() {},
    location: { pathname: '/products/p1', search: '' },
  };
  const pushes = [];
  const stubs = {
    'next/navigation': { useRouter: () => ({ push: (path) => pushes.push(path) }) },
    'next-auth/react': {
      useSession: () => ({
        data: session,
        status: session ? 'authenticated' : 'unauthenticated',
      }),
      signIn: async () => {
        throw new Error('로그인 화면을 열지 못함');
      },
    },
    'next/link': { __esModule: true, default: tag('a') },
    '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
    '@/components/Button': {
      Button: tag('button'),
      ButtonLink: ({ render, children }) => ({
        type: 'a',
        props: { ...render.props, children },
      }),
    },
    '@/components/LoadingButton': { LoadingButton: tag('button') },
    '@/components/ConfirmDialog': {
      ConfirmDialog: ({ state: dialog, content, onConfirm, onClose }) =>
        dialog === 'closed' || !content
          ? null
          : [
              { type: 'h2', props: { children: content.title }, key: 'title' },
              { type: 'p', props: { children: JSON.stringify(content) }, key: 'body' },
              { type: 'button', props: { children: '닫기', onClick: onClose }, key: 'close' },
              {
                type: 'button',
                props: { children: content.confirmLabel, onClick: onConfirm },
                key: 'ok',
              },
            ],
    },
    '@/components/benchmark/OptionSheet': {
      __esModule: true,
      default: (props) => ({ type: 'option-sheet', props, key: undefined }),
    },
    '@/components/benchmark/KakaoChannelCta': {
      __esModule: true,
      default: ({ title = '주문이 열리면' }) => ({ type: 'aside', props: { children: title } }),
    },
    '@/hooks/useBenchmark': {
      useRestockSubscriptions: () => ({ ids: new Set(), toggle: async () => 'on' }),
      useRoundWishlist: () => ({ ids: new Set(), toggle() {} }),
    },
    '@/lib/features': { isFeatureOn: (key) => features.includes(key) },
  };
  const { load, mount } = createRenderer(stubs);
  load('react').useSyncExternalStore = (_subscribe, snapshot) => snapshot();
  const roundItem = {
    id: 'i1',
    roundId: 'r1',
    storeId: 's1',
    productId: 'p1',
    roundPrice: 30000,
    status: 'ACTIVE',
    ...item,
  };
  const view = mount(load('@/app/products/[id]/_components/RoundDirectProductActions').default, {
    product: { id: 'p1', name: 'K9', storeId: 's1', images: [], price: 1, ...product },
    roundProduct: {
      item: roundItem,
      state,
      isPurchasable: state === 'current' && status === 'OPEN',
      round: { status },
    },
    sellingNowHref,
  });
  view.start();
  const nodes = () => view.update({});
  const button = (text) =>
    nodes().find(
      (node) =>
        node.type === 'button' && (node.text.trim() === text || node.props['aria-label'] === text),
    );
  return {
    pushes,
    load,
    /** 브라우저가 이 화면을 뒤로 가기로 다시 보인 것처럼 알린다. */
    pageShow: (persisted) => listeners.get('pageshow')({ persisted }),
    nodes,
    button,
    /** 화면이 다시 그려지기 전에 같은 버튼을 잇달아 누른다. */
    press(text, times = 1) {
      const { onClick } = button(text).props;
      for (let i = 0; i < times; i += 1) onClick();
    },
    text: () => nodes().map((node) => node.text).join('\n'),
    sheet: () => nodes().find((node) => node.type === 'option-sheet'),
    cart: () => JSON.parse(globalThis.localStorage.getItem('greenhub_cart') ?? '[]'),
  };
}

test('다음 회차 알림 신청은 마감·품절 상품에만 보인다', () => {
  const features = ['restock-alert', 'open-alert', 'wishlist'];
  const label = '다음 회차에 다시 보고 싶어요';
  assert.ok(open({ state: 'closed', status: 'CLOSED', features }).button(label));
  assert.ok(open({ state: 'sold_out', features }).button(label));

  const scheduled = open({ status: 'SCHEDULED', features });
  assert.equal(scheduled.button(label), undefined);
  assert.match(scheduled.text(), /주문이 열리면/);
  assert.doesNotMatch(scheduled.text(), /다음 회차/);

  for (const view of [open({ state: 'full', status: 'CLOSED', features }), open({ features })]) {
    assert.equal(view.button(label), undefined);
    assert.doesNotMatch(view.text(), /주문이 열리면/);
  }
});

test('자리가 찬 상품에는 다음 회차 소식을 볼 채널 안내를 두고, 살 수 있는 상품에는 찜이 있을 때만 둔다', () => {
  const news = /다음 회차 소식은 카카오톡 채널에 올려요/;
  assert.match(open({ state: 'full', status: 'CLOSED', features: ['open-alert'] }).text(), news);
  assert.doesNotMatch(open({ state: 'full', status: 'CLOSED' }).text(), news);
  assert.doesNotMatch(open({ features: ['open-alert'] }).text(), news);
});

test('자리가 모두 찬 회차의 구매 버튼은 꺼진 채 자리가 찼다고 말한다', () => {
  const view = open({ state: 'full', status: 'CLOSED' });
  assert.equal(view.button('자리가 찼어요').props.disabled, true);
  assert.equal(view.button('장바구니').props.disabled, true);
  assert.doesNotMatch(view.text(), /마감/);
});

test('장바구니를 잇달아 눌러도 한 번만 담고, 화면이 바뀔 때까지 처리 중을 보인다', () => {
  const view = open();
  view.press('장바구니', 2);
  assert.deepEqual(
    view.cart().map((item) => item.quantity),
    [1],
  );
  assert.deepEqual(view.pushes, ['/cart']);
  assert.equal(view.button('장바구니').props.loading, true);
  view.press('장바구니');
  view.press('30,000원 바로 구매');
  assert.equal(view.cart()[0].quantity, 1);
  assert.deepEqual(view.pushes, ['/cart']);
});

test('바로 구매를 잇달아 눌러도 결제 화면으로 한 번만 가고 장바구니에는 담지 않는다', () => {
  const view = open();
  view.press('30,000원 바로 구매', 2);
  assert.deepEqual(view.pushes, ['/checkout?from=cart']);
  assert.equal(view.button('30,000원 바로 구매').props.loading, true);
  assert.equal(view.button('장바구니').props.disabled, true);
  assert.deepEqual(view.cart(), []);
});

test('담지 못하면 까닭을 보이고 다시 누를 수 있다', () => {
  const view = open({ item: { roundPrice: -1 } });
  view.press('장바구니');
  assert.match(view.text(), /장바구니에 담지 못했어요/);
  assert.equal(view.button('장바구니').props.loading, false);
  assert.deepEqual(view.pushes, []);
});

test('뒤로 와 화면이 그대로 복원되면 다시 누를 수 있다', () => {
  const view = open();
  view.press('30,000원 바로 구매');
  view.pageShow(false);
  assert.equal(view.button('30,000원 바로 구매').props.loading, true);
  view.pageShow(true);
  assert.equal(view.button('30,000원 바로 구매').props.loading, false);
  view.press('30,000원 바로 구매');
  assert.equal(view.pushes.length, 2);
});

test('결제 정보를 저장하지 못하거나 로그인 화면을 열지 못하면 까닭을 보이고 다시 누를 수 있다', async () => {
  const blocked = open();
  globalThis.sessionStorage.setItem = () => {
    throw new Error('저장소가 막힘');
  };
  blocked.press('30,000원 바로 구매');
  assert.match(blocked.text(), /결제 정보를 저장하지 못했어요/);
  assert.equal(blocked.button('30,000원 바로 구매').props.loading, false);

  const loggedOut = open({ session: null });
  loggedOut.press('30,000원 바로 구매');
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(loggedOut.text(), /로그인 화면을 열지 못했어요/);
  assert.equal(loggedOut.button('30,000원 바로 구매').props.loading, false);
});

test('수량 옆에 한 분당 살 수 있는 개수를 적고 그 위로 올리지 못한다', () => {
  const view = open({ item: { saleLimitQuantity: 5 } });
  assert.match(view.text(), /한 분당 3개까지/);
  for (let i = 0; i < 6; i += 1) view.press('수량 늘리기');
  assert.equal(view.button('수량 늘리기').props.disabled, true);
  view.press('장바구니');
  assert.equal(view.cart()[0].quantity, 3);
});

test('살 수 있는 개수를 모르거나 지금 살 수 없으면 개수 문구를 두지 않는다', () => {
  assert.doesNotMatch(open().text(), /한 분당/);
  const closed = open({ state: 'closed', status: 'CLOSED', item: { saleLimitQuantity: 5 } });
  assert.doesNotMatch(closed.text(), /한 분당/);
});

test('옵션 시트에도 같은 상한을 넘긴다', () => {
  const view = open({
    item: { saleLimitQuantity: 5 },
    product: { options: [{ id: 'g', name: '화분', choices: [{ id: 'w', label: '흰', priceDelta: 0 }] }] },
    features: ['option-sheet'],
  });
  assert.equal(view.sheet().props.personLimit, 3);
});

const potOptions = [
  {
    id: 'pot',
    name: '화분',
    choices: [
      { id: 'white', label: '흰 화분', priceDelta: 0 },
      { id: 'black', label: '검정 화분', priceDelta: 8000 },
    ],
  },
];
const white = { choiceIds: ['white'], label: '화분: 흰 화분', priceDelta: 0 };
const black = { choiceIds: ['black'], label: '화분: 검정 화분', priceDelta: 8000 };

/** 흰 화분을 하나 담아 둔 채로 같은 상품 화면을 연 상태. */
function openWithWhitePot() {
  const view = open({ product: { options: potOptions }, features: ['option-sheet'] });
  const stored = {
    productId: 'p1',
    name: 'K9',
    price: 30000,
    image: '',
    quantity: 1,
    saleType: 'normal',
    deliveryMethod: 'direct',
    storeId: 's1',
    roundId: 'r1',
    roundItemId: 'i1',
    roundPrice: 30000,
    optionChoiceIds: ['white'],
    optionLabel: '화분: 흰 화분',
    optionPriceDelta: 0,
  };
  globalThis.localStorage.setItem('greenhub_cart', JSON.stringify([stored]));
  return view;
}

test('담아 둔 상품을 다른 옵션으로 담으면 바꾸기 전에 확인받는다', () => {
  const view = openWithWhitePot();
  view.sheet().props.onConfirm(black, 1, 'cart');
  assert.match(view.text(), /담아 둔 옵션을 바꿀까요\?/);
  assert.match(view.text(), /화분: 흰 화분, 1개/);
  assert.match(view.text(), /화분: 검정 화분, 2개/);
  assert.match(view.text(), /76,000원/);
  assert.deepEqual(view.cart()[0].optionChoiceIds, ['white'], '확인 전에는 바꾸지 않는다');

  view.press('닫기');
  assert.doesNotMatch(view.text(), /담아 둔 옵션을/);
  assert.equal(view.cart()[0].quantity, 1);
  assert.deepEqual(view.pushes, []);

  view.sheet().props.onConfirm(black, 1, 'cart');
  view.press('바꿔 담기', 2);
  assert.deepEqual(view.cart()[0].optionChoiceIds, ['black']);
  assert.equal(view.cart()[0].quantity, 2);
  assert.deepEqual(view.pushes, ['/cart']);
});

test('같은 옵션으로 다시 담거나 바로 구매할 때는 묻지 않는다', () => {
  const same = openWithWhitePot();
  same.sheet().props.onConfirm(white, 1, 'cart');
  assert.equal(same.cart()[0].quantity, 2);
  assert.deepEqual(same.pushes, ['/cart']);

  const buy = openWithWhitePot();
  buy.sheet().props.onConfirm(black, 1, 'buy');
  assert.deepEqual(buy.pushes, ['/checkout?from=cart']);
  assert.deepEqual(buy.cart()[0].optionChoiceIds, ['white']);
});

test('장바구니에 끝난 회차 상품만 있으면 비우고 담은 뒤 장바구니에 알림을 남기고, 모르면 거절하고 남긴다', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const old = testRound('old', 'ended', { storeId: 's1' });
  const held = JSON.stringify([cartItemOf(old, { storeId: 's1' })]);

  const view = open();
  globalThis.localStorage.setItem('greenhub_cart', held);
  serveRounds({ listed: [old] });
  view.press('장바구니', 2);
  assert.equal(view.button('장바구니').props.loading, true);
  await settle();
  assert.deepEqual(
    view.cart().map((item) => [item.roundId, item.quantity]),
    [['r1', 1]],
  );
  assert.deepEqual(view.pushes, ['/cart']);
  const { takePastRoundClearedNotice } = view.load('@/lib/ended-round-cart');
  assert.equal(takePastRoundClearedNotice(), true);
  assert.equal(takePastRoundClearedNotice(), false);

  const unknown = open();
  globalThis.localStorage.setItem('greenhub_cart', held);
  serveRounds({ down: true });
  unknown.press('장바구니');
  await settle();
  assert.deepEqual(
    unknown.cart().map((item) => item.roundId),
    ['old'],
  );
  assert.deepEqual(unknown.pushes, []);
  assert.match(unknown.text(), /기존 장바구니를 비운 뒤/);
  assert.equal(unknown.button('장바구니').props.loading, false);
});

test('자리가 모두 찬 회차에는 담기지 않고, 장바구니의 지난 회차 상품도 비워지지 않는다', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const old = testRound('old', 'ended', { storeId: 's1' });
  const view = open({ state: 'full', status: 'CLOSED' });
  globalThis.localStorage.setItem(
    'greenhub_cart',
    JSON.stringify([cartItemOf(old, { storeId: 's1' })]),
  );
  const calls = serveRounds({ listed: [old] });
  view.press('장바구니');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(
    view.cart().map((item) => item.roundId),
    ['old'],
  );
  assert.deepEqual([calls, view.pushes], [[], []]);
});

test('끝난 회차 상품을 다른 회차에서 팔면 구매 버튼이 그 회차로 보내고, 다음 회차 알림 신청은 두지 않는다', () => {
  const closed = { state: 'closed', status: 'CLOSED', features: ['restock-alert'] };
  const view = open({ ...closed, sellingNowHref: '/products/p1?round=r2' });
  const link = view.nodes().find((node) => node.type === 'a');
  assert.equal(link.text, '이번 회차에서 보기');
  assert.equal(link.props.href, '/products/p1?round=r2');
  assert.equal(view.button('주문 마감'), undefined);
  assert.equal(view.button('다음 회차에 다시 보고 싶어요'), undefined);
  assert.equal(open(closed).button('주문 마감').props.disabled, true);
});

test('끝난 회차인지 조회하는 사이 다른 탭에서 같은 상품을 다른 옵션으로 담았으면, 합치지 않고 확인받는다', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const old = testRound('old', 'ended', { storeId: 's1' });
  const view = openWithWhitePot();
  const whitePot = globalThis.localStorage.getItem('greenhub_cart');
  globalThis.localStorage.setItem(
    'greenhub_cart',
    JSON.stringify([cartItemOf(old, { storeId: 's1' })]),
  );
  serveRounds({ listed: [old] });
  view.sheet().props.onConfirm(black, 1, 'cart');
  globalThis.localStorage.setItem('greenhub_cart', whitePot);
  await new Promise((resolve) => setTimeout(resolve, 5));

  assert.match(view.text(), /담아 둔 옵션을 바꿀까요\?/);
  assert.equal(globalThis.localStorage.getItem('greenhub_cart'), whitePot);
  assert.deepEqual(view.pushes, []);
  view.press('바꿔 담기');
  assert.deepEqual(view.cart()[0].optionChoiceIds, ['black']);
  assert.deepEqual(view.pushes, ['/cart']);
});

test('옵션 변경 창을 연 사이 담아 둔 것이 바뀌면 담지 않고 새 내용으로 다시 묻고, 사라졌으면 그냥 담는다', () => {
  const view = openWithWhitePot();
  view.sheet().props.onConfirm(black, 1, 'cart');
  assert.match(view.text(), /76,000원/);
  const [held] = view.cart();
  globalThis.localStorage.setItem('greenhub_cart', JSON.stringify([{ ...held, quantity: 2 }]));
  view.press('바꿔 담기');
  assert.deepEqual([view.cart()[0].optionChoiceIds, view.cart()[0].quantity], [['white'], 2]);
  assert.deepEqual(view.pushes, []);
  assert.match(view.text(), /화분: 흰 화분, 2개/);
  assert.match(view.text(), /114,000원/);
  view.press('바꿔 담기');
  assert.deepEqual([view.cart()[0].optionChoiceIds, view.cart()[0].quantity], [['black'], 3]);
  assert.deepEqual(view.pushes, ['/cart']);

  const gone = openWithWhitePot();
  gone.sheet().props.onConfirm(black, 1, 'cart');
  globalThis.localStorage.setItem('greenhub_cart', '[]');
  gone.press('바꿔 담기');
  assert.deepEqual([gone.cart()[0].optionChoiceIds, gone.cart()[0].quantity], [['black'], 1]);
  assert.deepEqual(gone.pushes, ['/cart']);
});

test('장바구니를 저장하지 못하면 담긴 것을 그대로 두고, 까닭을 알리고 다시 누를 수 있다', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const old = testRound('old', 'ended', { storeId: 's1' });
  for (const held of [[], [cartItemOf(old, { storeId: 's1' })]]) {
    const view = open();
    globalThis.localStorage.setItem('greenhub_cart', JSON.stringify(held));
    // 저장 공간이 모자란 브라우저: 비우기는 되고 담기는 안 된다.
    const { setItem } = globalThis.localStorage;
    globalThis.localStorage.setItem = (key, value) => {
      if (value !== '[]') throw new Error('저장 공간이 모자람');
      setItem(key, value);
    };
    serveRounds({ listed: [old] });
    view.press('장바구니');
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(
      view.cart().map((item) => item.roundId),
      held.map((item) => item.roundId),
    );
    assert.match(view.text(), /장바구니에 담지 못했어요\. 다시 시도해 주세요\./);
    assert.equal(view.button('장바구니').props.loading, false);
    assert.deepEqual(view.pushes, []);
    assert.equal(view.load('@/lib/ended-round-cart').takePastRoundClearedNotice(), false);
  }
});

test('문구 택을 고르면 장바구니와 바로 구매 모두 문구를 받는 줄로 넘긴다', () => {
  const product = { options: [{ id: 'g', name: '문구 택', choices: [] }] };
  const selection = { choiceIds: ['tag'], label: '문구 택: 달기', priceDelta: 3000 };
  const picked = (extra, intent) => {
    const view = open({ features: ['option-sheet'], product });
    view.sheet().props.onConfirm({ ...selection, ...extra }, 2, intent);
    return intent === 'cart'
      ? view.cart()[0]
      : JSON.parse(globalThis.sessionStorage.getItem('checkout_cart'))[0];
  };
  for (const intent of ['cart', 'buy']) {
    const line = picked({ asksTagText: true }, intent);
    assert.equal(line.asksTagText, true);
    assert.equal(line.quantity, 2);
    assert.equal('asksTagText' in picked({}, intent), false);
  }
});
