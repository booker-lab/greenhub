import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const requireFromApp = createRequire(new URL('../../../../../package.json', import.meta.url));
const React = requireFromApp('react');
const { renderToStaticMarkup } = requireFromApp('react-dom/server');
const jsxRuntime = requireFromApp('react/jsx-runtime');

const transpile = (source, fileName) =>
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName,
  }).outputText;

const sharedStub = {
  LIGHT_LABELS: { bright: '밝은 곳', medium: '반그늘', low: '그늘에서도' },
  PLACEMENT_LABELS: { living: '거실', office: '사무실', bedroom: '침실', store: '매장·개업' },
  VARIETY_OCCASION_LABELS: {
    celebration: '개업·승진 축하',
    parents: '부모님 선물',
    interior: '거실·현관 장식',
    condolence: '조문·근조',
    holiday: '명절 선물',
    companion: '반려식물',
    housewarming: '집들이',
    anniversary: '생일·기념일',
  },
};

const read = (relative) => readFile(new URL(relative, import.meta.url), 'utf8');

const marker = (name) => (props) =>
  React.createElement('div', { 'data-stub': name }, props?.children ?? null);
const icons = new Proxy({}, { get: (_, name) => marker(String(name)) });

// 순서와 표시 여부를 정하는 파일은 실제 코드로, 조회·담기를 하는 부품은 표시만 남기는 대역으로 그린다.
const sources = {
  '@/components/HandwrittenNote': await read('../../../../components/HandwrittenNote.tsx'),
  '@/lib/dogam-label': await read('../../../../lib/dogam-label.ts'),
  '@/lib/round-items': await read('../../../../lib/round-items.ts'),
  '@/lib/round-schedule-label': await read('../../../../lib/round-schedule-label.ts'),
  '@/lib/round-close-step': await read('../../../../lib/round-close-step.ts'),
  '../_lib/product-detail-sections': await read('../_lib/product-detail-sections.ts'),
  './RoundPurchasePanel': await read('./RoundPurchasePanel.tsx'),
  './RoundDetailSections': await read('./RoundDetailSections.tsx'),
  './RoundDetailFrame': await read('./RoundDetailFrame.tsx'),
  './RoundProductDetail': await read('./RoundProductDetail.tsx'),
};
const stubs = {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  '@greenhub/shared': sharedStub,
  'lucide-react': icons,
  'next/navigation': { useRouter: () => ({ push() {}, back() {} }) },
  '@/components/SiteHeader': { default: marker('SiteHeader') },
  '@/components/benchmark/DetailExtras': { default: marker('DetailExtras') },
  '@/components/benchmark/PanelExtras': { default: marker('PanelExtras') },
  '@/hooks/useCart': { useCart: () => ({ itemCount: 0 }) },
  '@/hooks/useVisibleCartCount': { cartBadgeLabel: String },
  '@/hooks/useProducts': { useStore: () => ({ store: { name: '디어 오키드' } }) },
  '@/lib/nav-back': { readBackNavigationContext() {}, resolveBackAction() {} },
  './ProductActions': { default: marker('ProductActions') },
  './RoundProductPhotos': { default: marker('RoundProductPhotos') },
  './RoundSellerInfo': { default: marker('RoundSellerInfo') },
};

const cache = new Map();
function load(specifier) {
  if (Object.hasOwn(stubs, specifier)) return stubs[specifier];
  if (cache.has(specifier)) return cache.get(specifier);
  const source = sources[specifier];
  if (!source) throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
  const module = { exports: {} };
  new Function('require', 'module', 'exports', transpile(source, `${specifier}.tsx`))(
    load,
    module,
    module.exports,
  );
  cache.set(specifier, module.exports);
  return module.exports;
}

const RoundProductDetail = load('./RoundProductDetail').default;

function renderDetail({ product, variety, roundItem = {}, state = 'current', isPurchasable = true }) {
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
            auctionAt: '2099-01-11T22:00:00.000Z',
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
    }),
  );
}

const fullProduct = {
  id: 'p-1',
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

test('새 구성은 정해진 순서로 구역을 그리고 필수 고지와 품종 표시를 보여 준다', () => {
  const html = renderDetail({
    product: fullProduct,
    variety: fullVariety,
    roundItem: { roundNote: '이번 회차는 넉넉히 준비했어요.' },
  });

  const headings = [
    'data-stub="RoundProductPhotos"',
    '12,000원',
    '디어 오키드 · 만천홍 한마디',
    'data-stub="ProductActions"',
    '이렇게 골라 보내드려요',
    '이 꽃의 모습',
    '품종 소개',
    '이럴 때 좋아요',
    '키우는 법',
    '언제 받나요',
  ];
  const positions = headings.map((heading) => html.indexOf(heading));
  assert.ok(positions.every((position) => position >= 0), `빠진 구역: ${JSON.stringify(positions)}`);
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    positions,
    '새 구성 구역 순서가 계획과 달라요',
  );

  // 문서 순서는 요약 다음이 구매지만, 휴대폰 화면에서는 고르는 기준이 구매보다 위에 온다.
  assert.match(html, /order-4[^>]*>.*data-stub="ProductActions"/s);
  assert.match(html, /order-3[^>]*><section aria-labelledby="pick-criteria-title"/);

  assert.match(html, /꽃대 2대, 곧게 선 것/);
  assert.match(html, /진분홍 계열/);
  assert.match(html, /이번 회차는 넉넉히 준비했어요\./);
  assert.match(html, /개화 상태/);
  assert.match(html, /만천홍/);
  assert.match(html, /도감 물 주기 글/);
  assert.doesNotMatch(html, /상품 물 주기 글/);
  assert.match(html, /부모님 선물/);
  assert.match(html, /거실·현관 장식/);
  // 필수 고지 3종은 새 구성에서도 그대로 보인다.
  assert.match(html, /경기 이천 직접배송/);
  assert.match(html, /기상 상황에 따른 배송 연기/);
  assert.match(html, /청약철회 제한 안내/);
  // AI 문구(content)는 새 구성에서 보여 주지 않는다(Q2).
  assert.doesNotMatch(html, /AI 헤드라인/);
  assert.doesNotMatch(html, /AI 설명/);
});

test('칸이 비면 그 구역만 빼고 언제 받나요와 필수 고지는 남긴다', () => {
  const html = renderDetail({
    product: {},
    variety: { name: '', bloomDuration: '', intro: ' ', careGuide: {}, occasions: [] },
    roundItem: { roundNote: '   ' },
  });

  for (const hidden of [
    '이렇게 골라 보내드려요',
    '한마디',
    '이 꽃의 모습',
    '품종 소개',
    '키우는 법',
    '이럴 때 좋아요',
  ]) {
    assert.equal(html.includes(hidden), false, `${hidden} 구역이 비었는데 남았어요`);
  }
  assert.match(html, /언제 받나요/);
  assert.match(html, /경기 이천 직접배송/);
  assert.match(html, /기상 상황에 따른 배송 연기/);
  assert.match(html, /청약철회 제한 안내/);

  // 도감 글만 있고 관리법·이럴 때 좋아요가 없으면 소개만 남는다.
  const introOnly = renderDetail({
    product: {},
    variety: { intro: '소개 글만 있어요.', careGuide: {}, occasions: [] },
    roundItem: {},
  });
  assert.match(introOnly, /품종 소개/);
  assert.match(introOnly, /소개 글만 있어요\./);
  assert.doesNotMatch(introOnly, /키우는 법/);
  assert.doesNotMatch(introOnly, /이럴 때 좋아요/);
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

  assert.match(html, /키우는 법/);
  assert.match(html, /상품 물 주기 글/);
  assert.match(html, /상품 빛 글/);
  assert.match(html, /상품 온도 글/);
  assert.match(html, /상품 분갈이 글/);
  assert.doesNotMatch(html, /도감/);
});

test('품절·마감이면 도착일 앞에 이유를 붙이고 구매할 수 없는 상태로 표시한다', () => {
  const soldOut = renderDetail({ product: {}, variety: null, state: 'sold_out', isPurchasable: false });
  assert.match(soldOut, /<strong[^>]*>품절<\/strong>/);
  assert.match(soldOut, /data-round-state="sold_out" data-round-purchasable="false"/);
  const closed = renderDetail({ product: {}, variety: null, state: 'closed', isPurchasable: false });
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
  const photosSource = await read('./RoundProductPhotos.tsx');
  assert.match(clientSource, /<RoundProductDetail\s+product=\{product\}/);
  assert.doesNotMatch(clientSource, /isFeatureOn/);
  for (const source of [clientSource, ...Object.values(sources)]) {
    assert.doesNotMatch(source, /\.content\b/);
  }
  assert.match(photosSource, /예시 사진/);
  // 사진이 없으면 다른 사진 대신 난초 선 그림을 둔다.
  assert.match(photosSource, /images\.length === 0/);
  assert.match(photosSource, /<PhotoPending/);
});
