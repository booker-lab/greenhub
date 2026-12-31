import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';
import { cartItemOf, memoryStorage, serveRounds, testRound } from '../../test-support/rounds.mjs';

const plain = (type) => (props) => ({ type, props });

test('배송이 끝난 주문의 "관리법 보기"는 상품 화면이 그려진 뒤 관리법 자리로 옮긴다', () => {
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    'next-auth/react': { useSession: () => ({ data: null }) },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/components/Button': { Button: plain('button') },
    '@/components/LoadingButton': { LoadingButton: plain('button') },
    '@/components/PageFrame': { SECTION_TITLE: '', TITLE_STYLE: {} },
    '@/components/ResilientImage': { __esModule: true, default: () => null },
    '@/hooks/useCart': { useCart: () => ({ addItem() {} }) },
    '@/hooks/useSaleRounds': { useSaleRounds: () => ({ currentRound: null }) },
    '@/lib/features': { isFeatureOn: (key) => key === 'care-guide' },
    './OrderReviews': { __esModule: true, default: () => null },
    './RoundProductPhotos': { DETAIL_PHOTO_SIZES: '' },
    './SizeDrawing': { __esModule: true, default: () => null },
  });
  const order = mount(load('@/components/benchmark/OrderDetailExtras').default, {
    orderId: 'o-1',
    storeId: 's-1',
    status: 'DELIVERED',
    isRoundOrder: true,
    items: [{ id: 'oi-1', productName: '만천홍' }],
    extras: {
      items: [{ id: 'oi-1', productId: 'p-1', quantity: 1, optionLabel: null }],
      gift: null,
      packageLabel: null,
    },
  });
  const link = order.start().find((node) => node.type === 'a');
  assert.match(link.text, /관리법 보기/);
  const { hash, pathname } = new URL(link.props.href, 'https://shop.example.test');
  assert.equal(pathname, '/products/p-1');

  const { CareGuide } = load('@/app/products/[id]/_components/RoundDetailSections');
  const guide = { rows: [{ key: 'watering', label: '물 주기', text: '열흘에 한 번' }] };
  const openProduct = (at) => {
    const scrolled = [];
    globalThis.window = { location: { hash: at } };
    globalThis.document = {
      getElementById: (id) => ({ scrollIntoView: () => scrolled.push(id) }),
    };
    const nodes = mount(CareGuide, { guide }).start();
    const title = nodes.find((node) => node.type === 'h2');
    return { scrolled, titleId: title.props.id };
  };
  const linked = openProduct(hash);
  assert.equal(hash, `#${linked.titleId}`);
  assert.deepEqual(linked.scrolled, [linked.titleId]);
  // 주소에 자리가 없거나 다른 자리면 옮기지 않는다.
  assert.deepEqual(openProduct('').scrolled, []);
  assert.deepEqual(openProduct('#reviews-title').scrolled, []);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** 다시 주문하기. 옵션 확인의 답이 오는 때와 누르는 때만 바꾼다. */
function openReorder(t, { addResult = { ok: true }, ordered = [1, 2], rounds } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const answers = [];
  const cart = [];
  const visits = [];
  const roundItem = (n) => ({
    id: `item-${n}`,
    roundId: 'round-1',
    storeId: 's-1',
    productId: `p-${n}`,
    productNameSnapshot: `상품 ${n}`,
    roundPrice: 10000,
    status: 'ACTIVE',
  });
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': { useRouter: () => ({ push: (href) => visits.push(href) }) },
    'next-auth/react': { useSession: () => ({ data: null }) },
    '@/components/Button': { Button: plain('button') },
    '@/components/LoadingButton': {
      LoadingButton: ({ loading, disabled, ...props }) => ({
        type: 'button',
        props: { ...props, disabled: loading || disabled, 'aria-busy': loading || undefined },
      }),
    },
    '@/components/PageFrame': { SECTION_TITLE: '', TITLE_STYLE: {} },
    '@/hooks/useCart': {
      useCart: () => ({
        addItem: (input) => {
          if (addResult.ok) cart.push([input.roundItemId, input.quantity]);
          return addResult;
        },
      }),
    },
    '@/hooks/useSaleRounds': {
      saleRoundsErrorMessage: () => '판매 회차를 불러오지 못했어요.',
      useSaleRounds: () =>
        rounds ?? {
          status: 'success',
          currentRound: { id: 'round-1', status: 'OPEN', items: [roundItem(1), roundItem(2)] },
        },
    },
    '@/lib/features': { isFeatureOn: (key) => key === 'reorder' },
    '@/lib/round-quick-add-options': {
      fetchNeedsOptionChoice: () =>
        new Promise((resolve, reject) => answers.push({ resolve, reject })),
    },
    './OrderReviews': { __esModule: true, default: () => null },
  });
  const screen = mount(load('@/components/benchmark/OrderDetailExtras').default, {
    orderId: 'o-1',
    storeId: 's-1',
    status: 'DELIVERED',
    isRoundOrder: true,
    items: ordered.map((n) => ({ id: `oi-${n}`, productName: `상품 ${n}` })),
    extras: {
      items: ordered.map((n) => ({
        id: `oi-${n}`,
        productId: `p-${n}`,
        quantity: n === 1 ? 1 : 3,
        optionLabel: null,
      })),
      gift: null,
      packageLabel: null,
    },
  });
  screen.start();
  const button = () => screen.nodes().find((node) => node.type === 'button');
  return {
    cart,
    visits,
    answers,
    button,
    links: () =>
      screen
        .nodes()
        .filter((node) => node.type === 'a')
        .map((node) => [node.text.trim(), node.props.href]),
    text: () =>
      screen
        .nodes()
        .map((node) => node.text)
        .join(' '),
    // 다시 그리기 전에 이어진 누름도 받아야 하므로, 화면이 버튼을 꺼도 같은 처리기를 부른다.
    press: () => void button().props.onClick(),
    settle: async (kind, value) => {
      for (const answer of answers.splice(0)) answer[kind](value);
      await tick();
    },
    pass: async (ms) => {
      t.mock.timers.tick(ms);
      await tick();
    },
  };
}

test('다시 주문하기는 옵션 확인을 기다리는 동안 다시 눌러도 한 번만 담고, 그동안 처리 중으로 보인다', async (t) => {
  const order = openReorder(t);
  const first = order.button().props.onClick;
  void first();
  void first();
  assert.equal(order.button().props['aria-busy'], true);
  await order.pass(1500);
  order.press();
  assert.equal(order.answers.length, 2);
  await order.settle('resolve', false);
  assert.deepEqual(order.cart, [
    ['item-1', 1],
    ['item-2', 3],
  ]);
  assert.deepEqual(order.visits, ['/cart']);
  // 장바구니로 옮겨 가는 동안에도 다시 담지 않는다.
  await order.pass(1500);
  order.press();
  await order.settle('resolve', false);
  assert.equal(order.cart.length, 2);
});

test('다시 주문하기는 담지 못하면 이유를 알리고, 잠시 뒤 다시 누를 수 있다', async (t) => {
  const order = openReorder(t);
  order.press();
  await order.settle('resolve', true);
  assert.match(order.text(), /옵션을 골라야 하는 상품 2개/);
  // 확인이 바로 끝나도 잇달아 누른 두 번째는 받지 않는다.
  await order.pass(300);
  order.press();
  assert.equal(order.answers.length, 0);
  await order.pass(400);
  assert.equal(order.button().props.disabled, false);

  // 옵션 확인이 실패해도 버튼이 멈추지 않는다.
  order.press();
  await order.settle('reject', new Error('연결 끊김'));
  assert.match(order.text(), /장바구니에 담지 못했어요/);
  await order.pass(700);
  assert.equal(order.button().props.disabled, false);
  order.press();
  await order.settle('resolve', false);
  assert.deepEqual(order.visits, ['/cart']);
});

test('다시 주문할 상품이 옵션을 골라야 하는 것 하나뿐이면 바로 그 상품 화면으로 보낸다', async (t) => {
  const order = openReorder(t, { ordered: [1] });
  order.press();
  await order.settle('resolve', true);
  assert.deepEqual(order.visits, ['/products/p-1?round=round-1']);
  assert.deepEqual(order.cart, []);
});

test('다시 주문에서 다 담지 못하면 옵션을 고를 상품과, 담긴 것이 있으면 장바구니로 가는 링크를 둔다', async (t) => {
  const order = openReorder(t);
  order.press();
  const [first, second] = order.answers.splice(0);
  first.resolve(false);
  second.resolve(true);
  await order.settle('resolve');
  assert.match(order.text(), /1개 상품을 담았어요\. 화분 등 옵션을 골라야 하는 상품 1개/);
  assert.deepEqual(order.links(), [
    ['상품 2 옵션 고르기 →', '/products/p-2?round=round-1'],
    ['장바구니로 가기 →', '/cart'],
  ]);
  assert.deepEqual(order.visits, []);

  // 다시 누르면 앞 안내와 링크를 지운다.
  await order.pass(700);
  order.press();
  assert.deepEqual(order.links(), []);
  await order.settle('resolve', true);
  assert.deepEqual(
    order.links().map(([, href]) => href),
    ['/products/p-1?round=round-1', '/products/p-2?round=round-1'],
  );
});

test('이미 산 옵션·선물·포장 라벨은 기능 스위치를 모두 꺼도 주문 상세에 남는다', () => {
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    'next-auth/react': { useSession: () => ({ data: null }) },
    '@/components/Button': { Button: plain('button') },
    '@/components/LoadingButton': { LoadingButton: plain('button') },
    '@/components/PageFrame': { SECTION_TITLE: '', TITLE_STYLE: {} },
    '@/hooks/useCart': { useCart: () => ({ addItem() {} }) },
    '@/hooks/useSaleRounds': { useSaleRounds: () => ({ currentRound: null }) },
    '@/lib/features': { isFeatureOn: () => false },
    './OrderReviews': { __esModule: true, default: () => null },
  });
  const Extras = load('@/components/benchmark/OrderDetailExtras').default;
  const text = (extras) =>
    mount(Extras, {
      orderId: 'o-1',
      storeId: 's-1',
      status: 'ACCEPTED',
      isRoundOrder: true,
      items: [{ id: 'oi-1', productName: '만천홍' }],
      extras: {
        items: [{ id: 'oi-1', productId: 'p-1', quantity: 1, optionLabel: null }],
        gift: null,
        packageLabel: null,
        ...extras,
      },
    })
      .start()
      .map((node) => node.text)
      .join(' ');
  const items = [{ id: 'oi-1', productId: 'p-1', quantity: 1, optionLabel: '화분: 백자' }];
  assert.match(text({ items, packageLabel: '축하해요' }), /만천홍 · 화분: 백자.*포장 라벨 · 축하해요/);
  const gift = { recipientName: '이난초', recipientPhone: '', senderName: '김그린', cardMessage: '' };
  assert.match(text({ gift, packageLabel: '김그린' }), /받는 분 · 이난초.*보내는 분 · 김그린.*포장 라벨로 붙여요/);
  // 문구 택은 화분마다 새긴 글을 옵션 아래에 보인다. 서버가 준 주문을 화면이 읽는 그대로 넣는다.
  const { readOrderBenchmarkExtras } = load('@/app/mypage/orders/[id]/_detail');
  const ordered = (tagTexts) =>
    readOrderBenchmarkExtras({
      orderItems: [
        {
          productId: 'p-1',
          roundItemId: 'oi-1',
          quantity: 2,
          selectedOptions: [{ groupName: '문구 택', choiceLabel: '달기' }],
          tagTexts,
        },
      ],
    });
  assert.match(
    text(ordered([{ main: '생일 축하해', sub: '늘 건강하세요' }, { main: '축 개업', sub: '' }])),
    /만천홍 · 문구 택: 달기 1번째 화분 택 문구 · 생일 축하해 \(작은 줄: 늘 건강하세요\) 2번째 화분 택 문구 · 축 개업(?! \()/,
  );
  assert.match(text(ordered([{ main: '축 개업', sub: '' }])), /달기 택 문구 · 축 개업/);
  for (const none of [undefined, [], [{ main: 1 }]]) {
    assert.equal('tagTexts' in ordered(none).items[0], false);
  }
  // 남길 기록이 없으면 빈 상자를 그리지 않는다.
  assert.equal(text({}).trim(), '');
});

test('다시 주문 자리는 회차를 읽은 뒤에만 상품이 없다고 말하고, 예정 회차에 있으면 주문 시작 시각을 알린다', (t) => {
  const label = (rounds) => {
    const order = openReorder(t, { rounds });
    t.mock.timers.reset();
    return order;
  };
  const none = { currentRound: null, rounds: [], error: null };
  const loading = label({ ...none, status: 'loading' }).button();
  assert.equal(loading.text, '회차를 확인하고 있어요');
  assert.equal(loading.props.disabled, true);
  assert.equal(label({ ...none, status: 'empty' }).button().text, '다음 회차를 준비하고 있어요');

  const next = {
    status: 'SCHEDULED',
    schedule: { orderOpenAt: '2099-01-17T01:00:00.000Z' },
    items: [1, 2].map((n) => ({ productId: `p-${n}`, status: 'ACTIVE' })),
  };
  const scheduled = label({ ...none, status: 'success', currentRound: next, rounds: [next] }).button();
  assert.equal(scheduled.text, '1월 17일(토) 오전 10시부터 다시 주문할 수 있어요');
  assert.equal(scheduled.props.disabled, true);

  let retried = 0;
  const failed = label({
    ...none,
    status: 'error',
    error: '연결이 불안정해요. 잠시 후 다시 시도해 주세요.',
    refetch: () => {
      retried += 1;
    },
  });
  assert.match(failed.text(), /연결이 불안정해요/);
  assert.doesNotMatch(failed.text(), /같은 상품이 없어요|준비하고 있어요/);
  failed.press();
  assert.equal(retried, 1);
});

test('다시 주문하기도 끝난 회차 상품은 비우고 담고, 비우지 않으면 비우라는 말과 장바구니로 가는 길을 준다', async (t) => {
  const originalFetch = globalThis.fetch;
  // 앞 시험이 남긴 문서 대역에는 화면 복귀를 듣는 기능이 없다.
  delete globalThis.document;
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete globalThis.localStorage;
    delete globalThis.window;
  });
  const fresh = testRound('new', 'open');
  async function reorderWith(kind) {
    const old = testRound('old', kind);
    serveRounds({ listed: [fresh, old] });
    globalThis.window = {};
    globalThis.localStorage = memoryStorage({ greenhub_cart: JSON.stringify([cartItemOf(old)]) });
    const visits = [];
    const { load, mount } = createRenderer({
      'next/link': { __esModule: true, default: plain('a') },
      'next/navigation': { useRouter: () => ({ push: (href) => visits.push(href) }) },
      'next-auth/react': { useSession: () => ({ data: null }) },
      '@/components/Button': { Button: plain('button') },
      '@/components/LoadingButton': { LoadingButton: plain('button') },
      '@/components/PageFrame': { SECTION_TITLE: '', TITLE_STYLE: {} },
      '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
      '@/lib/features': { isFeatureOn: (key) => key === 'reorder' },
      '@/lib/round-quick-add-options': { fetchNeedsOptionChoice: async () => false },
      './OrderReviews': { __esModule: true, default: () => null },
    });
    const screen = mount(load('@/components/benchmark/OrderDetailExtras').default, {
      orderId: 'o-1',
      storeId: 's-1',
      status: 'DELIVERED',
      isRoundOrder: true,
      items: [{ id: 'oi-1', productName: '만천홍' }],
      extras: {
        items: [{ id: 'oi-1', productId: 'p-1', quantity: 1, optionLabel: null }],
        gift: null,
        packageLabel: null,
      },
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
    screen.start();
    await settle();
    screen
      .update({})
      .find((node) => node.type === 'button')
      .props.onClick();
    await settle();
    const nodes = screen.update({});
    return {
      visits,
      text: nodes.map((node) => node.text).join(' '),
      links: nodes.filter((node) => node.type === 'a').map((node) => node.props.href),
      cart: JSON.parse(globalThis.localStorage.getItem('greenhub_cart')).map((it) => it.roundId),
      cleared: load('@/lib/ended-round-cart').takePastRoundClearedNotice(),
    };
  }

  const ended = await reorderWith('ended');
  assert.deepEqual([ended.cart, ended.visits, ended.cleared], [['new'], ['/cart'], true]);

  const full = await reorderWith('full');
  assert.deepEqual([full.cart, full.visits, full.cleared], [['old'], [], false]);
  assert.match(full.text, /기존 장바구니를 비운 뒤/);
  assert.deepEqual(full.links, ['/cart']);
});
