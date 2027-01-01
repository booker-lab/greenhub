import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../test-support/render.mjs';

// 장바구니를 실제 코드로 그려, 상품이 바뀐 뒤 초점이 갈 곳과 읽어 주는 곳을 본다. 저장소와 화면 부품만 대역이다.

test.afterEach(() => {
  delete globalThis.window;
  delete globalThis.localStorage;
});

const tag = (name) => (props) => ({ type: name, props, key: undefined });
const cartItem = (n, change = {}) => ({
  productId: `product-${n}`,
  name: `호접란 ${n}`,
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

function openCart(items, { round = null } = {}) {
  const stored = new Map([['greenhub_cart', JSON.stringify(items)]]);
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  };
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: tag('a') },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    'next-auth/react': { useSession: () => ({ data: null, status: 'loading' }), signIn() {} },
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
    '@/components/DeadlineStrip': { __esModule: true, default: () => null },
    '@/components/EmptyStateIcon': { __esModule: true, default: () => null },
    '@/components/PageFrame': {
      __esModule: true,
      default: ({ action, children }) => [action, children],
      PURCHASE_BAR: '',
      TITLE_STYLE: {},
      TWO_COLUMNS: '',
    },
    '@/hooks/useSaleRounds': {
      useSaleRounds: () => ({ rounds: round ? [round] : [], currentRound: round, refetch() {} }),
      usePublicSaleRound: () => ({ status: 'idle', round: null }),
    },
    '@/lib/features': { isFeatureOn: () => false },
  });
  const view = mount(load('@/app/cart/page').default, {});
  const focused = [];
  const target = (name) => ({ focus: () => focused.push(name) });
  let nodes = [];
  // 화면에 있는 상품 이름과 빈 장바구니 안내를 초점을 받을 요소로 잇는다.
  const list = {
    querySelectorAll: () =>
      nodes.filter((node) => 'data-cart-item-name' in node.props).map((node) => target(node.text)),
  };
  const redraw = () => {
    nodes = view.update({});
    for (const node of nodes) {
      if (!node.props.ref || typeof node.props.ref !== 'object') continue;
      node.props.ref.current = node.type === 'p' ? target(node.text) : list;
    }
    return nodes;
  };
  view.start();
  redraw();
  return {
    focused,
    nodes: redraw,
    press(find) {
      redraw().find((node) => node.type === 'button' && find(node)).props.onClick();
      // 요소가 새로 생긴 뒤에 초점을 받는 브라우저처럼, 저장된 장바구니로 먼저 목록을 맞춘다.
      const left = JSON.parse(stored.get('greenhub_cart'));
      nodes = nodes.filter(
        (node) =>
          !('data-cart-item-name' in node.props) || left.some((item) => item.name === node.text),
      );
      redraw();
    },
  };
}

const remove = (n) => (node) => node.props['aria-label'] === `호접란 ${n} 삭제`;

test('상품을 지우면 다음 상품으로, 마지막 상품을 지우면 앞 상품으로 초점이 간다', () => {
  const cart = openCart([cartItem(1), cartItem(2), cartItem(3)]);
  assert.deepEqual(cart.focused, [], '처음 열 때는 옮기지 않는다');
  cart.press(remove(1));
  assert.deepEqual(cart.focused, ['호접란 2']);
  cart.press(remove(3));
  assert.deepEqual(cart.focused, ['호접란 2', '호접란 2']);
  // 수량을 바꿀 때는 누른 버튼에 그대로 있다.
  cart.press((node) => node.props['aria-label'] === '호접란 2 수량 늘리기');
  assert.equal(cart.focused.length, 2);
});

test('바뀐 수량은 읽어 준다', () => {
  const cart = openCart([cartItem(1, { quantity: 4 })]);
  const live = cart.nodes().filter((node) => node.props['aria-live'] === 'polite');
  assert.deepEqual(
    live.map((node) => node.text),
    ['4'],
  );
});

test('문구 택을 고른 줄에만 문구를 결제 화면에서 적는다고 알린다', () => {
  const option = { optionChoiceIds: ['tag'], optionLabel: '문구 택: 달기', optionPriceDelta: 0 };
  const view = openCart([cartItem(1, { ...option, asksTagText: true }), cartItem(2, option)]);
  const notes = view.nodes().filter((node) => node.text === '문구는 결제 화면에서 적어요');
  assert.equal(notes.filter((node) => node.type === 'p').length, 1);
});
