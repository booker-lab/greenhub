import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

// 문구 택: 결제 화면을 실제 코드로 그려 글을 적고 결제까지 누른다. 서버·결제창·화면 부품만 대역이다.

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

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const settle = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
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

const cartItem = (n, change = {}) => ({
  productId: `product-${n}`,
  name: ['', '빅립', '만천홍'][n],
  price: 10000,
  image: '',
  quantity: 1,
  saleType: 'normal',
  deliveryMethod: 'direct',
  storeId: 'store-1',
  roundId: 'round-1',
  roundItemId: `item-${n}`,
  roundPrice: 10000,
  ...change,
});
const withTag = (n, quantity) =>
  cartItem(n, {
    quantity,
    price: 13000,
    optionChoiceIds: ['tag'],
    optionLabel: '문구 택: 달기',
    optionPriceDelta: 3000,
    asksTagText: true,
  });
const round = {
  id: 'round-1',
  storeId: 'store-1',
  status: 'OPEN',
  closeReason: null,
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
    roundPrice: 10000,
    status: 'ACTIVE',
  })),
};
const CONFIRM = '주문 상품·수량·회차 가격을 확인했어요(필수)';
const SAME = '모든 화분에 같은 문구로';

/** 브라우저 탭 하나. openCheckout을 다시 부르면 결제사 화면에서 돌아와 새로 그린 것과 같다. */
function createTab() {
  const session = memoryStorage();
  const posts = [];
  const windows = [];
  const listeners = [];
  let redraw = null;
  globalThis.localStorage = memoryStorage();
  globalThis.sessionStorage = session;
  globalThis.window = {
    location: { origin: 'https://shop.test', pathname: '/checkout', search: '?from=cart' },
    addEventListener: (type, run) => type === 'pageshow' && listeners.push(run),
    removeEventListener() {},
    setTimeout: () => 0,
    clearTimeout() {},
    sessionStorage: session,
  };
  globalThis.fetch = async (_url, init = {}) => {
    const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (init.method !== 'POST') return reply(tab.paidOrder ?? {});
    if (tab.paidOrder) {
      posts.push(init.body);
      const { id } = tab.paidOrder;
      return reply({ code: 'CHECKOUT_ATTEMPT_PAID', message: '이미 결제', orderId: id }, 409);
    }
    posts.push(init.body);
    const { roundItems, clientOrderRequestId } = JSON.parse(init.body);
    const amount = roundItems.reduce(
      (sum, line) => sum + (line.optionChoiceIds ? 13000 : 10000) * line.quantity,
      0,
    );
    return reply({
      orderId: `order-${clientOrderRequestId}`,
      portonePaymentParams: { name: '꽃', amount },
    });
  };

  async function openCheckout(items, userId = 'user-1') {
    // 앞 화면의 마지막 입력까지 그려 저장하게 한 뒤 떠난다.
    redraw?.();
    session.setItem('checkout_cart', JSON.stringify(items));
    const router = { push() {}, replace() {} };
    const auth = {
      data: { user: { id: userId, accessToken: 'token', name: '손님' } },
      status: 'authenticated',
    };
    const saleRounds = { rounds: [round], currentRound: round, status: 'success', error: null, refetch() {} };
    const { load, mount } = createRenderer({
      'next/link': { __esModule: true, default: tag('a') },
      'next/script': { __esModule: true, default: () => null },
      'next/navigation': {
        useRouter: () => router,
        useSearchParams: () => new URLSearchParams('from=cart'),
      },
      'next-auth/react': { useSession: () => auth, signIn() {} },
      '@greenhub/ui/components/alert': { Alert: tag('div'), AlertDescription: tag('div') },
      '@greenhub/ui/components/checkbox': { Checkbox: 'Checkbox' },
      '@greenhub/ui/components/field': { Field: 'div', FieldDescription: 'p', FieldLabel: 'label' },
      '@greenhub/ui/components/input': { Input: 'Input' },
      '@greenhub/ui/components/textarea': { Textarea: 'Textarea' },
      '@greenhub/ui/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
      '@portone/browser-sdk/v2': {
        requestPayment: () => {
          if (!tab.holdWindow) return { code: 'FAILURE_TYPE_PG', message: '결제를 취소' };
          return new Promise((resolve) => windows.push(resolve));
        },
      },
      '@/components/ProductPhoto': { __esModule: true, default: () => null },
      '@/components/Button': { Button: tag('button') },
      '@/components/LoadingButton': { LoadingButton: 'PayButton' },
      '@/components/PaymentMethodPicker': { __esModule: true, default: () => null },
      '@/components/RoundFullNotice': { __esModule: true, default: () => null },
      '@/components/PageFrame': { __esModule: true, default: tag('main'), PURCHASE_BAR: '', SECTION_TITLE: '', TITLE_STYLE: {}, TWO_COLUMNS: '' },
      '@/components/benchmark/PackageLabelFields': {
        __esModule: true,
        default: () => null,
        EMPTY_PACKAGE_LABEL: { enabled: false, text: '' },
        packageLabelPayload: () => null,
      },
      '@/components/benchmark/GiftFields': {
        __esModule: true,
        default: () => null,
        EMPTY_GIFT: { enabled: false },
        giftPayload: () => null,
      },
      '@/hooks/useSaleRounds': { useSaleRounds: () => saleRounds },
      '@/lib/features': { isFeatureOn: () => false },
    });
    const view = mount(load('@/app/checkout/page').default, {});
    view.start();
    await settle();
    const nodes = () => view.update({});
    redraw = nodes;
    /** 화분 묶음마다 이름과 두 입력칸, 칸 아래 안내. */
    const pots = () => {
      const all = nodes();
      const byId = (id) => all.find((node) => node.props.id === id);
      return all
        .filter((node) => node.props.role === 'group')
        .map((group) => {
          const at = all.indexOf(group);
          const next = all.findIndex((node, i) => i > at && node.props.role === 'group');
          const inside = all.slice(at, next < 0 ? undefined : next);
          const labelled = (text) => inside.find((node) => node.type === 'label' && node.text === text);
          const field = (text) => {
            const { htmlFor } = labelled(text).props;
            const { props } = inside.find((node) => node.type === 'Input' && node.props.id === htmlFor);
            const described = props['aria-describedby'].split(' ').map((id) => byId(id).text);
            return {
              props,
              value: props.value,
              count: described.at(-1),
              error: props['aria-invalid'] ? described[0] : null,
              write: (value) => props.onChange({ currentTarget: { value } }),
              leave: () => props.onBlur({ currentTarget: { value: props.value } }),
            };
          };
          return {
            label: byId(group.props['aria-labelledby']).text,
            main: field('큰 줄'),
            sub: field('작은 줄 (선택)'),
          };
        });
    };
    const checkbox = (label) =>
      nodes().find((node) => node.type === 'Checkbox' && node.props.label === label);
    const input = (match) => nodes().find((node) => node.type === 'Input' && match(node.props)).props;
    return {
      nodes,
      load,
      pots,
      /** 뒤로 와 화면이 메모리에서 그대로 복원됐다. 그사이 결제 상품이 바뀌어 있다. */
      restore(next) {
        nodes();
        session.setItem('checkout_cart', JSON.stringify(next));
        for (const run of listeners) run({ persisted: true });
        nodes();
      },
      signOut() {
        auth.data = null;
        auth.status = 'unauthenticated';
        nodes();
      },
      checkbox,
      /** 입력 칸을 담은 단이 잠겼는지. 택·주소·결제 수단·확인 체크가 모두 그 안에 있어야 한다. */
      locked() {
        const column = nodes().find((node) => 'inert' in node.props);
        for (const text of ['어디로 보낼까요', '무엇으로 결제할까요', '주문 전에 꼭 읽어 주세요']) {
          assert.ok(column.text.includes(text), text);
        }
        return column.props.inert;
      },
      check: (label, on = true) => checkbox(label).props.onCheckedChange(on),
      blockers: () => nodes().filter((node) => node.type === 'li' && node.text.startsWith('·')).map((node) => node.text.slice(2)),
      titles: () => nodes().filter((node) => node.type === 'h2').map((node) => node.text),
      /** 택 문구 말고 나머지 조건을 채운다. 주소는 직접 적는다. */
      fillRest() {
        nodes().find((node) => node.type === 'button' && node.text.includes('직접 입력하기')).props.onClick();
        input((props) => props.maxLength && props.placeholder !== '상세 주소').onChange({
          target: { value: '경기도 이천시 중리천로 1' },
        });
        input((props) => props.type === 'tel').onChange({ target: { value: '010-1234-5678' } });
        checkbox(CONFIRM).props.onCheckedChange(true);
      },
      async pay() {
        nodes().find((node) => node.type === 'PayButton').props.onClick();
        await settle();
      },
    };
  }
  const tab = { openCheckout, posts, session, windows, holdWindow: false, paidOrder: null };
  return tab;
}

const strip = (body) => body.replace(/"clientOrderRequestId":"[^"]+"/, '"clientOrderRequestId":"ID"');
const REST_BEFORE =
  '"saleType":"normal","deliveryMethod":"direct","deliveryAddress":{"address":"경기도 이천시 중리천로 1","addressDetail":"","zipCode":""},"deliveryPhone":"010-1234-5678","requestedDeliveryDate":"2999-01-02"';

test('택이 없는 상품은 문구 칸이 없고 요청이 전과 글자까지 같다', async () => {
  const tab = createTab();
  const plainOption = { optionChoiceIds: ['pot'], optionLabel: '화분: 백자', optionPriceDelta: 3000, price: 13000 };
  const screen = await tab.openCheckout([cartItem(1, { ...plainOption, quantity: 2 }), cartItem(2)]);
  assert.deepEqual(screen.pots(), []);
  assert.deepEqual(screen.titles(), ['주문 정보', '어디로 보낼까요', '무엇으로 결제할까요', '주문 전에 꼭 읽어 주세요']);
  assert.ok(!screen.nodes().some((node) => node.text.includes('새길')));
  screen.fillRest();
  assert.ok(!('tagTexts' in JSON.parse(tab.session.getItem('greenhub_checkout_draft'))));
  await screen.pay();
  assert.deepEqual(tab.posts.map(strip), [
    `{"productId":"product-1","quantity":2,${REST_BEFORE},"roundId":"round-1","roundItems":[{"roundItemId":"item-1","quantity":2,"optionChoiceIds":["pot"]},{"roundItemId":"item-2","quantity":1}],"clientOrderRequestId":"ID","acknowledgedOrders":[]}`,
  ]);
});

test('화분이 하나면 상품 이름만 쓰고, 처음에는 빨갛지 않다가 적은 뒤나 결제를 누른 뒤에 알린다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 1)]);
  assert.deepEqual(screen.titles().slice(0, 3), ['주문 정보', '택에 새길 문구', '어디로 보낼까요']);
  const pot = () => screen.pots()[0];
  assert.equal(screen.pots().length, 1);
  assert.equal(pot().label, '빅립');
  assert.equal(screen.checkbox(SAME), undefined);
  assert.deepEqual([pot().main.error, pot().sub.error, pot().main.count], [null, null, '글자 수 0/10']);
  // 한글 조합이 끊기지 않게 글자 수로 막지 않는다.
  assert.equal(pot().main.props.maxLength, undefined);

  await screen.pay();
  assert.equal(pot().main.error, '택 문구의 큰 줄을 적어 주세요.');
  assert.equal(pot().sub.error, null);
  assert.equal(screen.blockers()[0], '택 문구의 큰 줄을 적어 주세요.');
  assert.match(screen.blockers()[1], /배송지/);

  pot().main.write('가'.repeat(11));
  assert.deepEqual([pot().main.value.length, pot().main.count], [11, '글자 수 11/10']);
  assert.equal(pot().main.error, '택 문구의 큰 줄은 10자까지 쓸 수 있어요.');
  pot().main.write('사랑해💐');
  assert.match(pot().main.error, /새길 수 없는 글자가 있어요: 💐/);
  screen.fillRest();
  assert.equal(screen.blockers().length, 1);
  await screen.pay();
  assert.deepEqual(tab.posts, []);

  pot().main.write(' 사랑해 ');
  assert.deepEqual([pot().main.error, pot().main.count], [null, '글자 수 3/10']);
  assert.deepEqual(screen.blockers(), []);
  await screen.pay();
  assert.deepEqual(JSON.parse(tab.posts[0]).roundItems, [
    { roundItemId: 'item-1', quantity: 1, optionChoiceIds: ['tag'], tagTexts: [{ main: '사랑해', sub: '' }] },
  ]);
});

test('적었다가 지운 큰 줄은 결제를 누르기 전에도 비었다고 알린다', async () => {
  const screen = await createTab().openCheckout([withTag(1, 2)]);
  screen.pots()[0].main.write('축');
  screen.pots()[0].main.write('');
  assert.deepEqual(
    screen.pots().map((pot) => pot.main.error),
    ['택 문구의 큰 줄을 적어 주세요.', null],
  );
});

test('문구가 다르면 화분마다, 같은 문구로를 켜면 한 묶음을 모든 화분에 싣는다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 2), cartItem(2)]);
  screen.fillRest();
  assert.deepEqual(screen.pots().map((pot) => pot.label), ['빅립 1번째 화분', '빅립 2번째 화분']);
  assert.equal(screen.checkbox(SAME).props.checked, false);
  screen.pots()[0].main.write('엄마 사랑해');
  assert.deepEqual(screen.blockers(), ['빅립 2번째 화분: 택 문구의 큰 줄을 적어 주세요.']);
  screen.pots()[1].main.write('아빠 사랑해');
  screen.pots()[1].sub.write('늘 건강하세요');
  await screen.pay();
  const sent = () => JSON.parse(tab.posts.at(-1)).roundItems;
  assert.deepEqual(sent()[0].tagTexts, [
    { main: '엄마 사랑해', sub: '' },
    { main: '아빠 사랑해', sub: '늘 건강하세요' },
  ]);
  assert.equal('tagTexts' in sent()[1], false);

  screen.check(SAME);
  assert.deepEqual(screen.pots().map((pot) => [pot.label, pot.main.value]), [['화분 2개 모두', '엄마 사랑해']]);
  await screen.pay();
  assert.deepEqual(sent()[0].tagTexts.map((text) => text.main), ['엄마 사랑해', '엄마 사랑해']);
  screen.check(SAME, false);
  assert.deepEqual(screen.pots().map((pot) => pot.main.value), ['엄마 사랑해', '아빠 사랑해']);
});

test('같은 글로 다시 누르면 같은 결제 시도, 글을 고치면 다른 주문이다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 1)]);
  screen.fillRest();
  screen.pots()[0].main.write('축 개업');
  await screen.pay();
  await screen.pay();
  screen.pots()[0].main.write('축 결혼');
  await screen.pay();
  const [first, again, edited] = tab.posts.map((body) => JSON.parse(body).clientOrderRequestId);
  assert.equal(first, again);
  assert.notEqual(first, edited);
});

test('결제사 화면에서 돌아오면 글이 남아 있고, 화분 수가 줄면 남은 화분의 글만, 계정이 바뀌면 지운다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 3)]);
  screen.fillRest();
  for (const [i, text] of ['하나', '둘', '셋'].entries()) screen.pots()[i].main.write(text);
  await screen.pay();
  const mains = (view) => view.pots().map((pot) => pot.main.value);
  assert.deepEqual(mains(await tab.openCheckout([withTag(1, 3)])), ['하나', '둘', '셋']);
  assert.deepEqual(mains(await tab.openCheckout([withTag(1, 2)])), ['하나', '둘']);
  assert.deepEqual(mains(await tab.openCheckout([withTag(1, 3)])), ['하나', '둘', '']);
  assert.deepEqual(mains(await tab.openCheckout([withTag(1, 2)], 'user-2')), ['', '']);
  assert.deepEqual(mains(await tab.openCheckout([withTag(1, 2)])), ['', '']);
});

test('결제를 처리하는 동안 입력을 잠그고, 결제창을 닫으면 다시 고칠 수 있다', async () => {
  const tab = createTab();
  tab.holdWindow = true;
  const screen = await tab.openCheckout([withTag(1, 1)]);
  screen.fillRest();
  screen.pots()[0].main.write('축 개업');
  assert.equal(screen.locked(), false);
  await screen.pay();
  assert.equal(tab.windows.length, 1);
  assert.equal(screen.locked(), true);
  tab.windows[0]({ code: 'FAILURE_TYPE_PG', message: '결제를 취소' });
  await settle();
  assert.equal(screen.locked(), false);

  // 결제가 끝나면 완료 화면으로 옮겨 갈 때까지 잠가 두고, 적던 글은 남기지 않는다.
  await screen.pay();
  tab.windows[1]({ paymentId: 'x', transactionType: 'PAYMENT' });
  await settle();
  assert.equal(screen.locked(), true);
  assert.equal(tab.session.getItem('greenhub_checkout_draft'), null);
  const next = await tab.openCheckout([withTag(1, 1), withTag(2, 1)]);
  assert.deepEqual(next.pots().map((pot) => pot.main.value), ['', '']);
});

test('칸에서 나오면 실제로 새겨질 글을 보이고, 적는 중에는 바꾸지 않는다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 1)]);
  const main = () => screen.pots()[0].main;
  main().write('A  B… ');
  assert.equal(main().value, 'A  B… ');
  main().leave();
  assert.equal(main().value, 'A B...');
  // 넘친 글은 나와도 자르지 않는다.
  main().write('가'.repeat(12));
  main().leave();
  assert.equal(main().value.length, 12);
  main().write('A  B… ');
  const restored = await tab.openCheckout([withTag(1, 1)]);
  assert.equal(restored.pots()[0].main.value, 'A B...');
});

test('장바구니가 달라지면 같은 꽃의 글도 되살리지 않고 빈 칸으로 시작한다', async () => {
  const mains = (screen) => screen.pots().map((pot) => pot.main.value);
  // 빅립 두 개에 같은 문구를 적은 뒤 만천홍만 새로 산다.
  const tab = createTab();
  const lips = await tab.openCheckout([withTag(1, 2)]);
  lips.check(SAME);
  lips.pots()[0].main.write('축 개업');
  const other = await tab.openCheckout([withTag(2, 1)]);
  assert.deepEqual(mains(other), ['']);
  assert.equal(tab.session.getItem('greenhub_checkout_draft'), null);

  // 두 꽃을 주문해 두고 주문 상세에서 이어 결제했다. 그 꽃 하나를 다시 산다.
  const again = createTab();
  const both = await again.openCheckout([withTag(1, 1), withTag(2, 1)]);
  both.fillRest();
  both.pots()[0].main.write('빅립 글');
  both.pots()[1].main.write('만천홍 글');
  await both.pay();
  assert.equal(again.posts.length, 1);
  assert.deepEqual(mains(await again.openCheckout([withTag(2, 1)])), ['']);
});

test('화면이 그대로 복원된 사이 장바구니가 달라졌으면 택 문구를 비우고, 같으면 남긴다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 2)]);
  screen.check(SAME);
  screen.pots()[0].main.write('축 개업');
  screen.restore([withTag(1, 1)]);
  assert.deepEqual(screen.pots().map((pot) => pot.main.value), ['축 개업']);
  screen.restore([withTag(2, 1)]);
  assert.deepEqual(screen.pots().map((pot) => [pot.label, pot.main.value]), [['만천홍', '']]);
});

test('같은 문구로 적은 뒤 옵션만 바꿔 택을 다른 꽃에 달면 그 글이 옮겨 가지 않는다', async () => {
  const mains = (screen) => screen.pots().map((pot) => [pot.label, pot.main.value]);
  const lips = [withTag(1, 2), cartItem(2)];
  const other = [cartItem(1, { quantity: 2 }), withTag(2, 1)];
  const write = async () => {
    const tab = createTab();
    const screen = await tab.openCheckout(lips);
    screen.check(SAME);
    screen.pots()[0].main.write('영희');
    return { tab, screen };
  };
  // 다시 열 때도, 화면이 메모리에서 그대로 복원된 때도 같다.
  const { tab } = await write();
  assert.deepEqual(mains(await tab.openCheckout([...lips].reverse())), [['화분 2개 모두', '영희']]);
  assert.deepEqual(mains(await tab.openCheckout(other)), [['만천홍', '']]);
  const { screen } = await write();
  screen.restore([...lips].reverse());
  assert.deepEqual(mains(screen), [['화분 2개 모두', '영희']]);
  screen.restore(other);
  assert.deepEqual(mains(screen), [['만천홍', '']]);
});

test('앞 주문을 주문 상세에서 이어서 결제했으면 같은 꽃을 또 살 때 앞 글이 채워지지 않는다', async () => {
  // PC는 결제창이 성공을 답하면, 휴대폰은 돌아온 화면이 결제된 주문을 읽으면 정리한다.
  const pc = (screen, orderId, lines) =>
    screen
      .load('@/lib/paid-checkout-cleanup')
      .settlePaidPurchase({ orderId, attemptId: null, lines }, true);
  const phone = (screen, orderId, lines, session) => {
    const redirect = screen.load('@/lib/payment-redirect');
    const pending = { paymentId: orderId, lines, retryPath: null, now: Date.now() };
    redirect.savePendingOrderPayment(session, redirect.createPendingOrderPayment(pending));
    screen
      .load('@/lib/paid-checkout-cleanup')
      .settleConfirmedOrder({ id: orderId, status: 'ACCEPTED', orderItems: [] });
  };
  for (const finish of [pc, phone]) {
    const tab = createTab();
    const first = await tab.openCheckout([withTag(1, 1)]);
    first.fillRest();
    first.pots()[0].main.write('엄마 사랑해');
    await first.pay();
    const id = `order-${JSON.parse(tab.posts[0]).clientOrderRequestId}`;
    // 장바구니의 결제 버튼을 다시 눌러 새 결제로 열었다가 떠난다.
    first.load('@/lib/checkout-start').startCheckout([withTag(1, 1)]);
    const second = await tab.openCheckout([withTag(1, 1)]);
    assert.equal(second.pots()[0].main.value, '엄마 사랑해', finish.name);
    const { purchaseLines } = second.load('@/lib/checkout-purchase');
    finish(second, id, purchaseLines([withTag(1, 1)]), tab.session);
    const third = await tab.openCheckout([withTag(1, 1)]);
    assert.equal(third.pots()[0].main.value, '', finish.name);
    // 배송지는 지금 규칙대로 남는다.
    assert.ok(third.nodes().some((node) => String(node.props.value ?? '').includes('이천시')));
  }
});

test('글을 적다가 지난 주문의 상세를 열어 보고 와도 적던 글이 남는다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 1)]);
  screen.pots()[0].main.write('엄마 사랑해');
  screen.nodes();
  // 주문 상세는 결제된 주문을 읽을 때마다 정리를 부른다. 이 탭에서 결제하던 주문이 아니다.
  screen
    .load('@/lib/paid-checkout-cleanup')
    .settleConfirmedOrder({ id: 'order-last-month', status: 'DELIVERED', orderItems: [] });
  const again = await tab.openCheckout([withTag(1, 1)]);
  assert.equal(again.pots()[0].main.value, '엄마 사랑해');
});

test('결제가 끝난 뒤 완료 화면으로 옮겨 가기 전에 로그인이 끝나도 지운 입력값을 다시 남기지 않는다', async () => {
  const tab = createTab();
  tab.holdWindow = true;
  const screen = await tab.openCheckout([withTag(1, 1)]);
  screen.fillRest();
  screen.pots()[0].main.write('축 개업');
  const draft = () => tab.session.getItem('greenhub_checkout_draft');
  await screen.pay();
  assert.match(draft(), /축 개업/);
  tab.windows[0]({ paymentId: 'x', transactionType: 'PAYMENT' });
  await settle();
  screen.nodes();
  assert.equal(draft(), null);
  screen.signOut();
  assert.equal(draft(), null);
});

test('이미 결제한 주문이라고 알게 되면 지운 입력값을 다시 남기지 않는다', async () => {
  const tab = createTab();
  const screen = await tab.openCheckout([withTag(1, 1)]);
  screen.fillRest();
  screen.pots()[0].main.write('축 개업');
  await screen.pay();
  const id = `order-${JSON.parse(tab.posts[0]).clientOrderRequestId}`;
  tab.paidOrder = { id, status: 'ACCEPTED', orderItems: [] };
  await screen.pay();
  screen.nodes();
  assert.equal(tab.posts.length, 2);
  assert.ok(screen.nodes().some((node) => node.props['data-testid'] === 'checkout-already-paid'));
  assert.equal(tab.session.getItem('greenhub_checkout_draft'), null);
});
