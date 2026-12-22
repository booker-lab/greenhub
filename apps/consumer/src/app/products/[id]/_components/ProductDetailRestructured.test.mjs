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

const sectionSources = {
  '@/lib/dogam-label': await read('../../../../lib/dogam-label.ts'),
  '@/lib/round-schedule-label': await read('../../../../lib/round-schedule-label.ts'),
  '@/lib/round-close-step': await read('../../../../lib/round-close-step.ts'),
  '../_lib/product-detail-sections': await read('../_lib/product-detail-sections.ts'),
  './RoundPurchasePanel': await read('./RoundPurchasePanel.tsx'),
  './RestructuredDetailSections': await read('./RestructuredDetailSections.tsx'),
};

const sectionCache = new Map();
function loadSectionModule(specifier) {
  if (specifier === '@greenhub/shared') return sharedStub;
  if (specifier === 'react') return React;
  if (specifier === 'react/jsx-runtime') return jsxRuntime;
  if (sectionCache.has(specifier)) return sectionCache.get(specifier);
  const source = sectionSources[specifier];
  if (!source) throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
  const module = { exports: {} };
  const fileName =
    specifier.includes('RoundPurchasePanel') || specifier.includes('RestructuredDetailSections')
      ? `${specifier}.tsx`
      : `${specifier}.ts`;
  new Function('require', 'module', 'exports', transpile(source, fileName))(
    loadSectionModule,
    module,
    module.exports,
  );
  sectionCache.set(specifier, module.exports);
  return module.exports;
}

const { resolveProductDetailSections } = loadSectionModule('../_lib/product-detail-sections');
const RestructuredDetailSections = loadSectionModule('./RestructuredDetailSections').default;

function renderSections({ product, variety, roundItem, deliveryEndAt = null }) {
  const sections = resolveProductDetailSections({ product, variety, roundItem });
  return renderToStaticMarkup(
    React.createElement(RestructuredDetailSections, { sections, deliveryEndAt }),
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
  const html = renderSections({
    product: fullProduct,
    variety: fullVariety,
    roundItem: { roundNote: '이번 회차는 넉넉히 준비했어요.' },
  });

  const headings = [
    '이렇게 골라 보내드려요',
    '이번 회차 한마디',
    '이 꽃의 모습',
    '품종 소개',
    '키우는 법',
    '이럴 때 좋아요',
    '언제 받나요',
  ];
  const positions = headings.map((heading) => html.indexOf(heading));
  assert.ok(positions.every((position) => position >= 0), `빠진 구역: ${JSON.stringify(positions)}`);
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    positions,
    '새 구성 구역 순서가 계획과 달라요',
  );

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
  const html = renderSections({
    product: {},
    variety: { name: '', bloomDuration: '', intro: ' ', careGuide: {}, occasions: [] },
    roundItem: { roundNote: '   ' },
  });

  for (const hidden of [
    '이렇게 골라 보내드려요',
    '이번 회차 한마디',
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
  const introOnly = renderSections({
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
  const html = renderSections({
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

const featureState = { on: false };
const marker = (name) => (props) =>
  React.createElement('div', { 'data-stub': name }, props?.children ?? null);

const clientStubs = {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  'next/link': {
    default: (props) => React.createElement('a', { href: props.href }, props.children),
  },
  'next/navigation': {
    notFound() {},
    usePathname: () => '/',
    useRouter: () => ({ push() {}, replace() {} }),
    useSearchParams: () => new URLSearchParams(),
  },
  '@greenhub/shared': { normalizeSalesMode: (value) => value },
  '@/components/Button': { Button: marker('Button'), ButtonLink: marker('ButtonLink') },
  '@/components/benchmark/DetailExtras': { default: marker('DetailExtras') },
  '@/components/benchmark/PanelExtras': { default: marker('PanelExtras') },
  '@/components/ProductTopBar': { default: marker('ProductTopBar') },
  '@/hooks/useSaleRounds': {
    loadPublicSaleRoundsState: async () => ({}),
    saleRoundsErrorMessage: () => '',
    usePublicSaleRound: () => ({ status: 'idle', round: null }),
    useSaleRounds: () => ({ status: 'loading' }),
  },
  '@/lib/acquisition': { captureAcquisition() {} },
  '@/lib/api-base-url': { getApiBaseUrl: () => 'http://api.test' },
  '@/lib/features': {
    isFeatureOn: (key) => featureState.on && key === 'product-detail-restructure',
  },
  '@/lib/public-store-profile': {
    classifyStoreProfileFailure: () => 'error',
    fetchPublicStoreProfile: async () => ({ salesMode: 'round_direct' }),
  },
  '@/lib/round-product-state': {
    resolveRoundProductAvailability: () => ({ state: 'current', isPurchasable: true }),
  },
  './_components/ProductActions': { default: marker('ProductActions') },
  './_components/ProductDetailRestructured': { default: marker('ProductDetailRestructured') },
  './_components/ProductImages': { default: marker('ProductImages') },
  './_components/ProductInfo': { default: marker('ProductInfo') },
  './_components/RoundPurchasePanel': {
    default: marker('RoundPurchasePanel'),
    RoundPurchaseNotices: marker('RoundPurchaseNotices'),
  },
};

const clientSource = await read('../ProductDetailClient.tsx');
const clientModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  transpile(clientSource, 'ProductDetailClient.tsx'),
)(
  (specifier) => {
    if (Object.hasOwn(clientStubs, specifier)) return clientStubs[specifier];
    return requireFromApp(specifier);
  },
  clientModule,
  clientModule.exports,
);
const { ProductDetailContent } = clientModule.exports;

const productFixture = {
  id: 'p-1',
  storeId: 's-1',
  name: '만천홍',
  images: [],
  price: 10000,
  varietyId: 'v-1',
};
const varietyFixture = { id: 'v-1', name: '만천홍' };
const roundProductFixture = {
  round: {
    id: 'r-1',
    schedule: { deliveryEndAt: '2027-01-12T00:00:00.000Z' },
    items: [],
  },
  item: { id: 'i-1', roundId: 'r-1', productId: 'p-1', roundPrice: 12000 },
  state: 'current',
  isPurchasable: true,
};

test('스위치가 꺼져 있으면 기존 화면 구성을 그대로 그리고 새 구성은 쓰지 않는다', () => {
  featureState.on = false;
  const html = renderToStaticMarkup(
    React.createElement(ProductDetailContent, {
      product: productFixture,
      variety: varietyFixture,
      roundProduct: roundProductFixture,
    }),
  );

  assert.doesNotMatch(html, /data-stub="ProductDetailRestructured"/);
  assert.match(html, /data-stub="ProductImages"/);
  assert.match(html, /data-stub="RoundPurchasePanel"/);
  assert.match(html, /data-stub="ProductInfo"/);
  assert.match(html, /data-stub="DetailExtras"/);
  assert.match(html, /data-stub="RoundPurchaseNotices"/);
  assert.match(html, /data-stub="ProductActions"/);
});

test('스위치가 켜져 있으면 회차 상품 상세를 새 구성으로 그린다', () => {
  featureState.on = true;
  const html = renderToStaticMarkup(
    React.createElement(ProductDetailContent, {
      product: productFixture,
      variety: varietyFixture,
      roundProduct: roundProductFixture,
    }),
  );

  assert.match(html, /data-stub="ProductDetailRestructured"/);
  assert.doesNotMatch(html, /data-stub="ProductInfo"/);
  assert.doesNotMatch(html, /data-stub="RoundPurchaseNotices"/);
});

test('새 구성 파일은 예시 사진 표시·견본 대체·기존 관리 안내 억제를 연결하고 content를 그리지 않는다', async () => {
  const restructuredSource = await read('./ProductDetailRestructured.tsx');
  const sectionsSource = await read('./RestructuredDetailSections.tsx');
  const imagesSource = await read('./ProductImages.tsx');
  const detailExtrasSource = await read('../../../../components/benchmark/DetailExtras.tsx');

  assert.match(restructuredSource, /showSampleLabel/);
  assert.match(restructuredSource, /hideCare/);
  assert.match(restructuredSource, /<RoundPurchasePanel/);
  assert.match(restructuredSource, /<ProductActions product=\{product\} roundProduct=\{roundProduct\} \/>/);
  assert.match(restructuredSource, /resolveProductDetailSections/);
  assert.doesNotMatch(restructuredSource, /product\.content/);
  assert.doesNotMatch(restructuredSource, /ProductInfo/);

  assert.match(sectionsSource, /<RoundPurchaseNotices deliveryEndAt=\{deliveryEndAt\} \/>/);
  assert.match(imagesSource, /showSampleLabel/);
  assert.match(imagesSource, /예시 사진/);
  assert.match(detailExtrasSource, /hideCare/);
  assert.match(detailExtrasSource, /isFeatureOn\('care-guide'\) && !hideCare/);

  // 기존 화면 구성을 유지하는 조건 분기가 ProductDetailClient에 남아 있다.
  assert.match(clientSource, /isFeatureOn\('product-detail-restructure'\)/);
  assert.match(clientSource, /<ProductDetailRestructured product=\{product\} variety=\{variety\} roundProduct=\{roundProduct\} \/>/);
  assert.match(clientSource, /<ProductInfo product=\{product\} variety=\{variety\} showSummary=\{!roundProduct\} \/>/);
  assert.match(
    clientSource,
    /\{roundProduct && \(\s*<RoundPurchaseNotices deliveryEndAt=\{roundProduct\.round\.schedule\.deliveryEndAt\} \/>\s*\)\}/,
  );
});
