import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';
import { cartItemOf, memoryStorage, plainText, serveRounds, testRound } from '../../test-support/rounds.mjs';

// 지난 회차에 담아 둔 장바구니를 실제 코드로 그린다. 장바구니·회차 조회는 실제 코드이고 서버 응답과 화면 부품만 대역이다.

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  delete globalThis.window;
  delete globalThis.localStorage;
});

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const MEMBER = {
  data: { user: { id: 'user-1', accessToken: 'token' } },
  status: 'authenticated',
};
const GUEST = { data: null, status: 'unauthenticated' };
const old = testRound('old', 'ended');
const CLEAR = '비우고 이번 회차 보기';

async function openCart({ session = MEMBER, orders = [], cart = [cartItemOf(old)], cleared = false, ...rounds }) {
  serveRounds({
    ...rounds,
    other: (path) => {
      const reply = (body, status) => ({ ok: status < 400, status, json: async () => body });
      if (path === '/orders') return reply(orders, 200);
      if (path.endsWith('/payment-resume')) {
        return reply({ orderId: 'order-1', portonePaymentParams: { name: '난', amount: 60000 } }, 200);
      }
      return reply({ message: '주문이 마감된 회차입니다.' }, 409);
    },
  });
  const pushes = [];
  const router = { push: (path) => pushes.push(path) };
  globalThis.window = { setTimeout: () => 0, clearTimeout() {}, addEventListener() {}, removeEventListener() {} };
  globalThis.localStorage = memoryStorage({ greenhub_cart: JSON.stringify(cart) });
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: tag('a') },
    'next/navigation': { useRouter: () => router },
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
    '@/components/EmptyStateIcon': { __esModule: true, default: () => null },
    '@/components/PageFrame': {
      __esModule: true,
      default: tag('main'),
      PURCHASE_BAR: '',
      TITLE_STYLE: {},
      TWO_COLUMNS: '',
    },
    '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
    '@/lib/features': { isFeatureOn: (key) => key === 'guest-cart' },
  });
  if (cleared) load('@/lib/ended-round-cart').leavePastRoundClearedNotice();
  const view = mount(load('@/app/cart/page').default, {});
  view.start();
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    view.update({});
  }
  // 바뀐 수량을 잠시 뒤에 확인하는 타이머까지 기다린다.
  await new Promise((resolve) => setTimeout(resolve, 400));
  view.update({});
  await new Promise((resolve) => setTimeout(resolve, 10));
  return {
    pushes,
    text: () =>
      plainText(
        view
          .update({})
          .map((node) => node.text)
          .join('\n'),
      ),
    button: (label) =>
      view.update({}).find((node) => node.type === 'button' && node.text.trim() === label),
    cart: () => JSON.parse(globalThis.localStorage.getItem('greenhub_cart')),
  };
}

test('끝난 회차 상품이 남았고 새 회차가 열렸으면 마감이라고 하지 않고, 비우고 새 회차로 가게 한다', async () => {
  for (const session of [MEMBER, GUEST]) {
    const view = await openCart({ session, listed: [testRound('new', 'open'), old] });
    assert.match(view.text(), /지난 회차에 담은 상품이에요/);
    assert.match(view.text(), /배송 회차 주문을 받고 있어요/);
    assert.doesNotMatch(view.text(), /마감|결제 대상에서|총 결제 금액|로그인하고 주문하기/);
    assert.equal(view.cart().length, 1, '누르기 전에는 비우지 않는다');
    view.button(CLEAR).props.onClick();
    assert.deepEqual(view.cart(), []);
    assert.deepEqual(view.pushes, ['/']);
  }
});

test('새 회차가 예정이면 언제 열리는지 말하고, 목록에 없는 오래된 회차도 같다', async () => {
  const next = testRound('new', 'scheduled');
  for (const rounds of [{ listed: [next, old] }, { listed: [next], unlisted: [old] }]) {
    const view = await openCart(rounds);
    assert.match(view.text(), /지난 회차에 담은 상품이에요/);
    assert.match(view.text(), /배송 회차가 .+에 열려요/);
    assert.ok(view.button(CLEAR));
  }
});

test('새 회차 자리가 모두 찼어도 이번 회차가 마감됐다고 하지 않고 그 회차로 가게 한다', async () => {
  const view = await openCart({ listed: [testRound('new', 'full'), old] });
  assert.match(view.text(), /지난 회차에 담은 상품이에요/);
  assert.match(view.text(), /배송 회차는 지금 자리가 모두 찼어요\. 자리가 나면 다시 열려요\./);
  assert.doesNotMatch(view.text(), /마감/);
  assert.ok(view.button(CLEAR));
});

test('화면을 열어 둔 사이 다른 탭에서 새 회차 상품을 담았으면, 비우기를 눌러도 그 상품은 남는다', async () => {
  const fresh = testRound('new', 'open');
  const view = await openCart({ listed: [fresh, old] });
  const { onClick } = view.button(CLEAR).props;
  globalThis.localStorage.setItem('greenhub_cart', JSON.stringify([cartItemOf(fresh)]));
  onClick();
  assert.deepEqual(
    view.cart().map((item) => item.roundId),
    ['new'],
  );
  assert.deepEqual(view.pushes, ['/']);
});

test('비우기를 저장하지 못해도 담긴 것을 그대로 두고 새 회차로 간다', async () => {
  const view = await openCart({ listed: [testRound('new', 'open'), old] });
  globalThis.localStorage.setItem = () => {
    throw new Error('저장소가 막힘');
  };
  view.button(CLEAR).props.onClick();
  assert.equal(view.cart().length, 1);
  assert.deepEqual(view.pushes, ['/']);
});

test('예정 회차와 자리가 찬 회차가 함께 있으면 옮겨 갈 홈이 보이는 회차를 말한다', async () => {
  const view = await openCart({
    listed: [testRound('next', 'scheduled'), testRound('new', 'full'), old],
  });
  assert.match(view.text(), /지금 자리가 모두 찼어요/);
  assert.doesNotMatch(view.text(), /에 열려요/);
});

test('담긴 회차의 마감 시각이나 상태를 읽을 수 없으면 비우라고 하지 않는다', async () => {
  const { orderCloseAt: _closeAt, ...schedule } = old.schedule;
  for (const broken of [{ ...old, schedule }, { ...old, status: undefined }]) {
    const view = await openCart({ listed: [testRound('new', 'open'), broken] });
    assert.equal(view.button(CLEAR), undefined);
  }
});

test('갈 회차가 없거나, 담긴 회차가 자리 참이거나, 회차를 읽지 못했으면 지금처럼 둔다', async () => {
  const none = await openCart({ listed: [old] });
  assert.match(none.text(), /이번 회차 주문이 마감됐어요/);
  const full = testRound('old', 'full');
  const views = [
    none,
    await openCart({ listed: [testRound('new', 'scheduled'), full] }),
    await openCart({ down: true }),
    await openCart({ listed: [testRound('new', 'open')] }),
  ];
  for (const view of views) {
    assert.doesNotMatch(view.text(), /지난 회차에 담은/);
    assert.equal(view.button(CLEAR), undefined);
    assert.equal(view.cart().length, 1);
  }
});

test('끝난 회차에 결제를 기다리는 내 주문이 있으면 비우라고 하지 않고 그 결제로 보낸다', async () => {
  const view = await openCart({
    listed: [testRound('new', 'scheduled'), old],
    orders: [
      {
        id: 'order-1',
        storeId: 's-1',
        roundId: 'old',
        status: 'PENDING',
        orderItems: [{ roundItemId: 'old-i1', quantity: 2 }],
      },
    ],
  });
  assert.match(view.text(), /결제를 마치지 않은 주문이 있어요/);
  assert.equal(view.button(CLEAR), undefined);
});

test('새 회차 상품을 담으며 지난 회차 상품을 비우고 왔으면 한 번 알린다', async () => {
  const fresh = testRound('new', 'open');
  const options = { listed: [fresh, old], cart: [cartItemOf(fresh)] };
  assert.match((await openCart({ ...options, cleared: true })).text(), /지난 회차 상품은 비웠어요/);
  assert.doesNotMatch((await openCart(options)).text(), /지난 회차 상품은 비웠어요/);
});
