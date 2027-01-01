import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

// 찜·품질 보장·판매자 화면·상품 탭·후기를 실제 코드로 그려, 조회가 실패하거나 끝나기 전에 "없어요"라고 하지 않고
// 다시 시도하면 바로 이어지는지 본다. 가짜 서버의 답만 바꾼다.

process.env.NEXT_PUBLIC_API_URL = 'https://api.example.test';

const STORE = 'store-1';
const product = {
  id: 'p-1',
  storeId: STORE,
  name: '만천홍',
  category: 'orchid',
  isActive: true,
  guaranteed: true,
  price: 9000,
  createdAt: '2026-12-01',
};
const round = {
  id: 'round-1',
  storeId: STORE,
  name: '1월 회차',
  status: 'OPEN',
  schedule: {
    orderOpenAt: '2020-01-01T00:00:00.000Z',
    orderCloseAt: '2099-01-01T00:00:00.000Z',
    auctionAt: '2099-01-01T22:00:00.000Z',
    deliveryEndAt: '2099-01-03T00:00:00.000Z',
  },
  items: [
    {
      id: 'i-1',
      roundId: 'round-1',
      storeId: STORE,
      productId: 'p-1',
      productNameSnapshot: '만천홍',
      roundPrice: 12000,
      status: 'ACTIVE',
      displayOrder: 0,
    },
  ],
};
const profile = {
  id: STORE,
  name: '디어 오키드',
  salesMode: 'round_direct',
  guarantee: { enabled: true, title: '7일 보장', terms: ['시들면 다시 보내요'] },
};

/** down에 든 조회만 실패한다. */
function server(down) {
  return async (input) => {
    const { pathname } = new URL(String(input));
    const kind = pathname.endsWith('/public-profile')
      ? 'profile'
      : pathname.includes('/sale-rounds/')
        ? 'rounds'
        : pathname.endsWith('/reviews')
          ? 'reviews'
          : pathname.startsWith('/products')
            ? 'products'
            : 'other';
    if (down.has(kind)) return { ok: false, status: 500, json: async () => ({}) };
    const body = {
      profile,
      rounds: { items: [round] },
      reviews: pathname.startsWith('/orders/')
        ? [{ id: 'r-1', productId: 'p-1', rating: 5, text: '좋아요', photoUrls: [], hidden: false }]
        : { summary: { count: 0, average: 0 }, items: [] },
      products: pathname === '/products' ? [product] : product,
      other: {},
    }[kind];
    return { ok: true, status: 200, json: async () => body };
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

async function open(path, down, { props = {}, wish = [], features } = {}) {
  globalThis.fetch = server(down);
  globalThis.window = {
    localStorage: {
      getItem: () => JSON.stringify(wish),
      setItem() {},
    },
    location: { pathname: '/', search: '' },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    // 검색은 입력이 멈춘 뒤 주소를 맞춘다. 이 시험은 주소를 보지 않는다.
    setTimeout() {},
    clearTimeout() {},
  };
  const plain = (type) => (all) => ({ type, props: all });
  const { load, mount } = createRenderer({
    'next/link': { __esModule: true, default: plain('a') },
    'next/navigation': {
      notFound: () => {
        throw new Error('notFound');
      },
      useParams: () => ({ storeId: STORE }),
      useRouter: () => ({ push() {}, replace() {}, back() {} }),
      useSearchParams: () => new URLSearchParams({ q: '만천홍' }),
      usePathname: () => '/',
    },
    'next-auth/react': {
      useSession: () => ({ data: null, status: 'unauthenticated' }),
      signIn() {},
    },
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@greenhub/ui/components/textarea': { Textarea: plain('textarea') },
    '@greenhub/ui/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
    '@/components/Button': {
      Button: plain('button'),
      ButtonLink: plain('a'),
      ButtonLabel: plain('span'),
    },
    '@/components/LoadingButton': { LoadingButton: plain('button') },
    '@greenhub/ui/components/progress': { Progress: () => null },
    '@greenhub/ui/components/input': { InputSection: plain('div'), inputClassName: '' },
    '@/components/ProductPhoto': {
      __esModule: true,
      default: () => null,
      PhotoPending: () => null,
    },
    '@/components/ProductTopBar': { __esModule: true, default: () => null },
    '@/components/ResilientImage': {
      __esModule: true,
      default: () => null,
      HideOnErrorImage: () => null,
      PRODUCT_IMAGE_FALLBACK: '',
    },
    '@/components/SiteHeader': { __esModule: true, default: () => null },
    '@/components/DeadlineStrip': { __esModule: true, default: () => null },
    '@/components/HomeRoundHero': { __esModule: true, default: () => null },
    '@/components/DeadlineSection': { __esModule: true, default: () => null },
    '@/components/benchmark/KakaoChannelCta': { __esModule: true, default: () => null },
    './benchmark/KakaoChannelCta': { __esModule: true, default: () => null },
    '@/components/benchmark/ProductRequestBox': { __esModule: true, default: () => null },
    '@/components/benchmark/CardExtras': {
      BenchmarkCardProvider: ({ children }) => children,
      CardDiscount: () => null,
      CardMeta: () => null,
      CardSellerLine: () => null,
      CardWishButton: () => null,
      useBenchmarkCard: () => null,
    },
    './benchmark/CardExtras': {
      BenchmarkCardProvider: ({ children }) => children,
      CardDiscount: () => null,
      CardMeta: () => null,
      CardSellerLine: () => null,
      CardWishButton: () => null,
      useBenchmarkCard: () => null,
    },
    './_components/RoundProductDetail': {
      __esModule: true,
      default: () => plain('div')({ children: '상품 상세 본문' }),
    },
    './_components/ProductActions': { __esModule: true, default: () => null },
    './_components/ProductImages': { __esModule: true, default: () => null },
    './_components/ProductInfo': { __esModule: true, default: () => null },
    '@/components/QuickAddToast': { __esModule: true, default: () => null },
    '@/lib/acquisition': { captureAcquisition() {} },
    '@/hooks/useCart': { useCart: () => ({ addItem: () => ({ ok: true }), items: [] }) },
    '@/lib/features': { isFeatureOn: (key) => (features ?? ALL).has(key) },
    '@/lib/review-photo-encode': { ReviewPhotoEncodeError: class extends Error {} },
  });
  const component = load(path);
  const screen = mount(component.default, props);
  screen.start();
  const text = () =>
    screen
      .nodes()
      .map((node) => (typeof node.props.children === 'object' ? '' : node.text))
      .join('\n');
  return {
    text,
    async ready() {
      for (let i = 0; i < 6; i += 1) {
        await settle();
        screen.nodes();
      }
      return text();
    },
    button: (name) => screen.nodes().find((node) => node.type === 'button' && node.text === name),
    has: (value) => screen.nodes().some((node) => node.text.includes(value)),
  };
}
const ALL = new Set(['wishlist', 'quality-guarantee', 'seller-store', 'reviews']);

const SCREENS = [
  {
    name: '찜',
    path: '@/app/mypage/wishlist/page',
    none: '이번 회차에 찜한 꽃이 없어요.',
    shown: '12,000원',
    fails: ['products', 'rounds'],
    wish: ['p-1'],
  },
  {
    name: '품질 보장',
    path: '@/app/guarantee/page',
    none: '지금은 품질 보장을 운영하지 않아요.',
    shown: '시들면 다시 보내요',
    fails: ['products', 'profile', 'rounds'],
  },
  {
    name: '판매자 화면',
    path: '@/app/store/[storeId]/page',
    none: '지금 열린 회차 상품이 없어요.',
    shown: '12,000원',
    fails: ['profile', 'rounds'],
  },
  {
    name: '상품 탭',
    path: '@/app/category/page',
    none: '공동구매',
    shown: '이번 주 회차',
    fails: ['products', 'profile', 'rounds'],
  },
  {
    // 상품 기본 가격(9,000원)은 회차 판매가가 아니므로 어느 때에도 보이지 않는다.
    name: '검색',
    path: '@/app/search/page',
    none: '9,000원',
    shown: '12,000원',
    fails: ['products', 'profile', 'rounds'],
  },
  {
    name: '홈',
    path: '@/components/HomeProductList',
    none: '준비된 판매 회차가 없어요.',
    shown: '이번 주 판매',
    fails: ['products', 'profile', 'rounds'],
  },
  {
    name: '상품 상세',
    path: '@/app/products/[id]/ProductDetailClient',
    none: '이번 회차에서 판매하지 않는 상품이에요.',
    shown: '상품 상세 본문',
    fails: ['products', 'profile', 'rounds'],
    props: { id: 'p-1', hint: null },
  },
];

for (const { name, path, none, shown, fails, wish, props } of SCREENS) {
  for (const kind of fails) {
    test(`${name}: ${kind} 조회가 실패하면 없다고 하지 않고, 다시 시도하면 내용이 나온다`, async () => {
      const down = new Set([kind]);
      const screen = await open(path, down, { wish, props });
      assert.ok(!screen.has(none), '불러오는 동안 없다고 하지 않는다');
      await screen.ready();
      assert.ok(!screen.has(none), '실패를 없음으로 그리지 않는다');
      const retry = screen.button('다시 시도');
      assert.ok(retry, '다시 시도 버튼이 있다');

      down.clear();
      retry.props.onClick();
      await screen.ready();
      assert.ok(screen.has(shown), '다시 시도한 뒤 내용이 나온다');
      assert.ok(!screen.has(none));
      assert.equal(screen.button('다시 시도'), undefined);
    });
  }
}

for (const { name, path, none, shown, fails, props } of SCREENS.filter(({ name }) =>
  ['홈', '상품 상세'].includes(name),
)) {
  for (const kind of fails) {
    test(`${name}: ${kind} 조회가 실패해도 켜 두면 누르지 않고 돌아온다`, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const down = new Set([kind]);
      const screen = await open(path, down, { props });
      await screen.ready();
      assert.ok(screen.has('그대로 두셔도 저절로 다시 불러와요.'));

      // 아직 돌아오지 않았으면 실패한 채로 다음 차례를 기다린다.
      t.mock.timers.tick(9_000);
      await screen.ready();
      assert.ok(screen.button('다시 시도'));

      down.clear();
      t.mock.timers.tick(16_000);
      await screen.ready();
      assert.ok(screen.has(shown), '저절로 다시 불러온 뒤 내용이 나온다');
      assert.ok(!screen.has(none));
      assert.equal(screen.button('다시 시도'), undefined);
    });
  }
}

test('찜한 꽃이 정말 없을 때만 없다고 한다', async () => {
  const screen = await open('@/app/mypage/wishlist/page', new Set());
  await screen.ready();
  assert.ok(screen.has('이번 회차에 찜한 꽃이 없어요.'));
});

test('주문의 후기: 읽지 못했으면 이미 쓴 후기를 새로 쓰라고 하지 않는다', async () => {
  const down = new Set(['reviews']);
  const props = {
    orderId: 'o-1',
    token: 'token',
    items: [{ id: 'oi-1', productId: 'p-1', productName: '만천홍' }],
  };
  const screen = await open('@/components/benchmark/OrderReviews', down, { props });
  assert.equal(screen.button('후기 쓰기'), undefined);
  await screen.ready();
  assert.equal(screen.button('후기 쓰기'), undefined);
  down.clear();
  screen.button('다시 시도').props.onClick();
  await screen.ready();
  assert.ok(screen.has('★ 5 남김'));
  assert.equal(screen.button('후기 쓰기'), undefined);
});

test('상품의 후기: 읽지 못했으면 빈 구역으로 빼지 않고, 정말 없으면 뺀다', async () => {
  const down = new Set(['reviews']);
  const props = { product, round: null, store: null };
  const screen = await open('@/components/benchmark/DetailExtras', down, { props });
  await screen.ready();
  assert.ok(screen.has('후기를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.'));
  down.clear();
  screen.button('다시 시도').props.onClick();
  await screen.ready();
  assert.ok(!screen.has('후기'));
});
