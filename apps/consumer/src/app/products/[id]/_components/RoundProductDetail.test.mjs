import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createSourceLoader } from '../../../../test-support/load-source.mjs';

const requireFromApp = createRequire(new URL('../../../../../package.json', import.meta.url));
const React = requireFromApp('react');
const { renderToStaticMarkup } = requireFromApp('react-dom/server');

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

const marker = (name) => (props) =>
  React.createElement('div', { 'data-stub': name }, props?.children ?? null);
const icons = new Proxy({}, { get: (_, name) => marker(String(name)) });

// 순서와 표시 여부를 정하는 파일은 실제 코드로, 조회·담기를 하는 부품은 표시만 남기는 대역으로 그린다.
const features = new Set();
const STORE = {
  id: 's-1',
  name: '디어 오키드',
  intro: '매주 경매에서 고르는 꽃집',
  story: '온실에서 하루 쉬게 해요.',
};
const load = createSourceLoader({
  'lucide-react': icons,
  'next/navigation': { useRouter: () => ({ push() {}, back() {} }) },
  'next/link': {
    __esModule: true,
    default: ({ children, ...props }) => React.createElement('a', props, children),
  },
  '@/components/Button': { ButtonLink: ({ render, children }) => React.cloneElement(render, {}, children) },
  '@/components/ResilientImage': {
    __esModule: true,
    default: ({ src, alt }) => React.createElement('img', { src, alt }),
  },
  '@/components/SiteHeader': { __esModule: true, default: marker('SiteHeader') },
  '@/components/benchmark/DetailExtras': {
    __esModule: true,
    default: marker('DetailExtras'),
    ProductNoticeSection: marker('ProductNoticeSection'),
  },
  '@/components/benchmark/PanelExtras': { __esModule: true, default: marker('PanelExtras') },
  '@/hooks/useBenchmark': { useStoreProfile: () => STORE },
  '@/hooks/useCart': { useCart: () => ({ itemCount: 0 }) },
  '@/hooks/useVisibleCartCount': { cartBadgeLabel: String },
  '@/lib/features': { isFeatureOn: (key) => features.has(key) },
  '@/lib/nav-back': { readBackNavigationContext() {}, resolveBackAction() {} },
  './ProductActions': { __esModule: true, default: marker('ProductActions') },
});

const RoundProductDetail = load('@/app/products/[id]/_components/RoundProductDetail').default;

function renderDetail({
  product,
  variety,
  roundItem = {},
  state = 'current',
  isPurchasable = true,
  sellingNow,
}) {
  return renderToStaticMarkup(
    React.createElement(RoundProductDetail, {
      product: { id: 'p-1', storeId: 's-1', name: '만천홍', images: [], ...product },
      variety,
      roundProduct: {
        round: {
          id: 'r-1',
          status: 'OPEN',
          schedule: {
            orderOpenAt: '2099-01-01T00:00:00.000Z',
            orderCloseAt: '2099-01-10T15:00:00.000Z',
            auctionAt: '2099-01-11T23:00:00.000Z',
            deliveryEndAt: '2099-01-13T00:00:00.000Z',
          },
          items: [],
        },
        item: {
          id: 'i-1',
          roundId: 'r-1',
          productId: 'p-1',
          productNameSnapshot: '만천홍',
          roundPrice: 12000,
          ...roundItem,
        },
        state,
        isPurchasable,
      },
      sellingNow,
    }),
  );
}

const fullProduct = {
  id: 'p-1',
  images: ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'],
  photoByKind: {
    whole: '1.jpg',
    closeup: '2.jpg',
    scale: '3.jpg',
    packed: '4.jpg',
    placed: '5.jpg',
  },
  size: { heightCm: 60, potDiameterCm: 12, bloomCount: 14 },
  varietyId: 'v-1',
  pickCriteria: ['꽃대 2대, 곧게 선 것', '진분홍 계열'],
  selection: {
    bloomCondition: 'half',
    fragrance: 'light',
    careLevel: 'easy',
    colors: ['핑크'],
    bundleUnit: '1대',
    stemType: '쌍대',
  },
  colors: ['핑크'],
  careGuide: {
    watering: '상품 물 주기 글',
    light: '상품 빛 글',
    temperature: '상품 온도 글',
    repotting: '상품 분갈이 글',
  },
  content: { headline: 'AI 헤드라인', description: 'AI 설명' },
};

const fullVariety = {
  id: 'v-1',
  name: '만천홍',
  bloomDuration: '60~90일',
  intro: '진분홍 꽃잎이 풍성한 품종이에요.',
  careGuide: {
    watering: '도감 물 주기 글',
    light: '도감 빛 글',
    temperature: '도감 온도 글',
  },
  occasions: ['parents', 'interior'],
};

/** html 안에서 글자들이 이 순서로 나오는지 본다. */
function assertOrder(html, texts) {
  let from = 0;
  for (const text of texts) {
    const at = html.indexOf(text, from);
    assert.ok(at >= 0, `"${text}"이(가) 없거나 순서가 달라요`);
    from = at + text.length;
  }
}

test('모든 칸을 채우면 정해진 순서로 구역과 그 구역의 사진을 그린다', () => {
  features.add('size-info').add('seller-store');
  const html = renderDetail({
    product: fullProduct,
    variety: fullVariety,
    roundItem: { roundNote: '이번 회차는 넉넉히 준비했어요.' },
  });
  features.clear();

  assertOrder(html, [
    '예시 사진',
    ...['전체', '가까이', '크기', '포장', '집에서'].map((name) => `aria-label="${name} 사진 보기"`),
    '<h1',
    '12,000원',
    '약 60cm',
    '2대',
    '약 14송이',
    '이번 회차는 넉넉히 준비했어요.',
    '디어 오키드 · 이번 회차 한마디',
    // 문서 순서는 요약 다음이 구매지만, 휴대폰 화면에서는 고르는 기준이 구매보다 위에 온다(아래 order-*).
    '주문 마감',
    'data-stub="ProductActions"',
    '이렇게 골라 보내드려요',
    'src="2.jpg"',
    '꽃대 2대, 곧게 선 것',
    '진분홍 계열',
    '사진은 예시예요. ',
    '받아 보시는 크기',
    'src="3.jpg"',
    'role="img"',
    '500ml 물병 옆에 두면 이만해요.',
    '이렇게 도착해요',
    'src="4.jpg"',
    '1월 12일(월) 오전 8시, 경매',
    '같은 날, 포장',
    '1월 13일(화) 오전 9시까지, 문 앞',
    '도착하면 문 앞 사진을 볼 수 있어요',
    '만천홍은 이런 꽃이에요',
    'src="5.jpg"',
    '진분홍 꽃잎이 풍성한 품종이에요.',
    '부모님 선물',
    '꽃 핀 정도',
    '60~90일',
    'data-stub="DetailExtras"',
    '오래 보는 법',
    '도감 물 주기 글',
    '누가 고르나요',
    '8년 차 난 농부가 꽃 상태를 직접 보고 골라요.',
    '매주 경매에서 고르는 꽃집',
    '경기도 이천시 백사면',
    '주문 전에 확인해 주세요',
    '경기 이천 직접배송',
    '기상 상황에 따른 배송 연기',
    '재배송비 10,000원',
    '청약철회 제한 안내',
    'data-stub="ProductNoticeSection"',
  ]);
  assert.match(html, /order-4[^>]*>.*data-stub="ProductActions"/s);
  assert.match(html, /order-3[^>]*><section aria-labelledby="pick-criteria-title"/);
  // 그림은 글로도 읽힌다.
  assert.match(
    html,
    /aria-label="키 약 60cm, 화분 지름 약 12cm인 화분을 높이 약 21cm인 500ml 물병 옆에/,
  );

  assert.doesNotMatch(html, /상품 물 주기 글/);
  // 겹치는 줄과 확인되지 않은 말, AI 문구는 보이지 않는다(Q2·Q95).
  assert.doesNotMatch(html, /출하 형태|판매 단위|색상|월요일 경매 당일 매입|눌리지 않게/);
  assert.doesNotMatch(html, /AI 헤드라인|AI 설명/);
});

test('사진 한 장뿐이고 글이 없으면 그 구역만 빼고, 도착 과정과 고지는 남긴다', () => {
  features.add('size-info').add('seller-store');
  const html = renderDetail({
    product: { images: ['1.jpg'] },
    variety: { name: '', bloomDuration: '', intro: ' ', careGuide: {}, occasions: [] },
    roundItem: { roundNote: '   ' },
  });
  features.clear();
  for (const hidden of [
    '사진 보기',
    '이렇게 골라 보내드려요',
    '한마디',
    '받아 보시는 크기',
    '이런 꽃이에요',
    '오래 보는 법',
    '꽃대',
  ]) {
    assert.equal(html.includes(hidden), false, `${hidden}: 비었는데 남았어요`);
  }
  assertOrder(html, [
    'src="1.jpg"',
    '12,000원',
    '이렇게 도착해요',
    '누가 고르나요',
    '주문 전에 확인해 주세요',
    '경기 이천 직접배송',
    '기상 상황에 따른 배송 연기',
    '청약철회 제한 안내',
  ]);
  // 사진은 큰 사진 한 장뿐이다.
  assert.equal(html.match(/<img/g).length, 1);

  // 도감 글만 있으면 꽃 소개만 더 나온다.
  const introOnly = renderDetail({
    product: {},
    variety: { intro: '소개 글만 있어요.', careGuide: {}, occasions: [] },
  });
  assertOrder(introOnly, ['만천홍은 이런 꽃이에요', '소개 글만 있어요.']);
  assert.doesNotMatch(introOnly, /오래 보는 법|이럴 때 좋아요/);
  // 사진이 없으면 "사진 준비 중"이고 예시 사진 표시를 달지 않는다.
  assert.match(introOnly, /사진 준비 중/);
  assert.doesNotMatch(introOnly, /예시 사진/);
});

test('운영 상품처럼 꽃대 수만 알면 상자 대신 "꽃대 2대" 한 줄로 쓰고 AI 문구는 보이지 않는다', () => {
  features.add('size-info');
  const html = renderDetail({
    product: {
      images: ['1.jpg'],
      selection: {
        stemType: '쌍대',
        fragrance: 'none',
        bloomCondition: 'half',
        careLevel: 'normal',
      },
      content: { headline: 'AI 헤드라인', description: 'AI 설명' },
    },
    variety: null,
  });
  features.clear();
  const line = html.match(/<p[^>]*>꽃대 <span[^>]*>2대<\/span><\/p>/);
  assert.ok(line);
  assertOrder(html, ['12,000원', line[0], '주문 마감', '꽃 핀 정도', '반쯤 핀 상태', '보통']);
  assert.doesNotMatch(html, /<dt[^>]*>꽃대|받아 보시는 크기|AI 헤드라인|AI 설명/);
});

test('기능이 꺼져 있으면 크기 값과 가게 소개를 보이지 않고, 크기 사진과 연락처는 남긴다', () => {
  const html = renderDetail({ product: fullProduct, variety: fullVariety });
  assert.doesNotMatch(html, /약 60cm|약 14송이|500ml|매주 경매에서 고르는 꽃집|판매자 화면 보기/);
  assertOrder(html, ['받아 보시는 크기', 'src="3.jpg"', '누가 고르나요', '010-']);
});

test('도감 관리법이 비면 상품의 기존 관리법을 보여 준다', () => {
  const html = renderDetail({
    product: {
      careGuide: {
        watering: '상품 물 주기 글',
        light: '상품 빛 글',
        temperature: '상품 온도 글',
        repotting: '상품 분갈이 글',
      },
    },
    variety: {
      intro: '',
      careGuide: { watering: '   ', light: '', temperature: '' },
      occasions: [],
    },
    roundItem: {},
  });

  assert.match(html, /오래 보는 법/);
  assert.match(html, /상품 물 주기 글/);
  assert.match(html, /상품 빛 글/);
  assert.match(html, /상품 온도 글/);
  assert.match(html, /상품 분갈이 글/);
  assert.doesNotMatch(html, /도감/);
});

test('품절·마감이면 도착일 앞에 이유를 붙이고 구매할 수 없는 상태로 표시한다', () => {
  const soldOut = renderDetail({
    product: {},
    variety: null,
    state: 'sold_out',
    isPurchasable: false,
  });
  assert.match(soldOut, /<strong[^>]*>품절<\/strong>/);
  assert.match(soldOut, /data-round-state="sold_out" data-round-purchasable="false"/);
  const closed = renderDetail({
    product: {},
    variety: null,
    state: 'closed',
    isPurchasable: false,
  });
  assert.match(closed, /<strong[^>]*>판매 마감<\/strong>/);
  const open = renderDetail({ product: {}, variety: null });
  assert.doesNotMatch(open, /<strong/);
});

test('지운 스위치 값(product-detail-restructure)이 환경 변수에 남아 있어도 다른 기능은 그대로 켜진다', () => {
  const { FEATURE_KEYS, parseFeatureFlags } = requireFromApp('@greenhub/shared');
  assert.equal(FEATURE_KEYS.includes('product-detail-restructure'), false);
  assert.deepEqual([...parseFeatureFlags('product-detail-restructure,reviews')], ['reviews']);
});

test('회차 상품은 스위치 없이 늘 새 화면이고 AI 문구(content)를 읽지 않는다', async () => {
  const clientSource = await read('../ProductDetailClient.tsx');
  assert.match(clientSource, /<RoundProductDetail\s+product=\{product\}/);
  assert.doesNotMatch(clientSource, /isFeatureOn/);
  const names = [
    'RoundProductDetail',
    'RoundDetailSections',
    'RoundPurchasePanel',
    'RoundSellerInfo',
  ];
  const sources = await Promise.all([
    ...names.map((name) => read(`./${name}.tsx`)),
    read('../_lib/product-detail-sections.ts'),
  ]);
  for (const source of [clientSource, ...sources]) {
    assert.doesNotMatch(source, /\.content\b/);
  }
});

test('끝난 회차인데 같은 상품을 파는 회차가 있으면 구매 자리 맨 위에 그 회차로 가는 카드를 둔다', () => {
  const closed = { product: fullProduct, variety: fullVariety, state: 'closed', isPurchasable: false };
  const sellingNow = {
    notice: '지금 2월 2일 배송 회차에서 팔고 있어요',
    price: 40000,
    href: '/products/p-1?round=r-2',
  };
  assertOrder(renderDetail({ ...closed, sellingNow }), [
    '12,000원',
    sellingNow.notice,
    '40,000원',
    'href="/products/p-1?round=r-2"',
    '보러 가기',
    '주문부터 배송까지',
    'data-stub="ProductActions"',
  ]);
  assert.doesNotMatch(renderDetail({ ...closed, sellingNow: { ...sellingNow, price: null } }), /그 회차 가격/);
  assert.doesNotMatch(renderDetail(closed), /보러 가기/);
});
