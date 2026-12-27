import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test, { beforeEach } from 'node:test';
import { createSourceLoader } from '../../../test-support/load-source.mjs';
import { createRenderer } from '../../../test-support/render.mjs';

const SELLER = 'https://seller.greenlove.co.kr';
const UPDATE = 'greenhub:product-preview-update';
const requireFromApp = createRequire(new URL('../../../../package.json', import.meta.url));

const features = { isFeatureOn: () => true };
// 미리보기는 아무것도 조회하지 않는다. 조회하는 훅을 부르면 바로 실패한다.
const noHooks = new Proxy({}, { get: (_, name) => () => assert.fail(`${String(name)} 호출`) });
const stubs = {
  '@/lib/features': features,
  '@/hooks/useBenchmark': noHooks,
  '@/hooks/useProducts': noHooks,
  '@/hooks/useCart': noHooks,
  '@/hooks/useVisibleCartCount': noHooks,
  'next/navigation': noHooks,
};

const FULL = {
  product: {
    name: 'K9',
    price: 30000,
    images: ['https://img.test/1.jpg', 'https://img.test/2.jpg', 'https://img.test/3.jpg'],
    photoByKind: { whole: 'https://img.test/1.jpg', packed: 'https://img.test/3.jpg' },
    pickCriteria: ['꽃대가 두 줄기인 화분'],
    size: { heightCm: 60, potDiameterCm: 12 },
    selection: { stemType: '쌍대', bloomCondition: 'half' },
  },
  variety: { intro: '흰 꽃이에요.', careGuide: { watering: '일주일에 한 번' }, occasions: [] },
  roundNote: null,
  storeName: '디어 오키드',
};

// ── 그린 모양 ──
const React = requireFromApp('react');
const { renderToStaticMarkup } = requireFromApp('react-dom/server');
const icon = () => null;
const loadStatic = createSourceLoader({
  ...stubs,
  'next/link': { __esModule: true, default: (props) => React.createElement('a', props) },
  'lucide-react': new Proxy({}, { get: () => icon }),
  '@/components/Button': {
    Button: ({ children }) => React.createElement('button', { type: 'button' }, children),
  },
  '@/components/LoadingButton': {
    LoadingButton: ({ children }) => React.createElement('button', { type: 'button' }, children),
  },
  '@/components/ResilientImage': {
    __esModule: true,
    default: ({ src, alt }) => React.createElement('img', { src, alt }),
  },
  '@/components/SiteHeader': { __esModule: true, default: () => assert.fail('머리를 그렸다') },
});
const { PreviewDetail } = loadStatic('@/app/preview/product/ProductPreview');
const draw = (data) => renderToStaticMarkup(React.createElement(PreviewDetail, { data }));

test('손님 상세와 같은 구역을 그리고 날짜 안내는 한 번만 쓴다', () => {
  const html = draw(FULL);
  let from = 0;
  for (const text of [
    'aria-label="상품 상세 미리보기"',
    '미리보기예요. 구매 버튼은 눌리지 않아요.',
    '예시 사진',
    '전체 사진 보기',
    'K9</h1>',
    '30,000원',
    '약 60cm',
    '날짜는 회차에 넣으면 나와요.',
    '30,000원',
    '바로 구매',
    '이렇게 골라 보내드려요',
    '받아 보시는 크기',
    '이렇게 도착해요',
    '아침 경매',
    '같은 날, 포장',
    '문 앞 도착',
    'K9은 이런 꽃이에요',
    '반쯤 핀 상태',
    '오래 보는 법',
    '누가 고르나요',
    '디어 오키드',
    '주문 전에 확인해 주세요',
    '상품 정보 고시',
  ]) {
    const at = html.indexOf(text, from);
    assert.ok(at >= 0, `"${text}"이(가) 없거나 순서가 달라요`);
    from = at + text.length;
  }
  assert.equal(html.match(/날짜는 회차에/g).length, 1);
  assert.doesNotMatch(html, /주문 마감<|판매 예정|품절/);
});

test('비어 있으면 이름 자리만 두고 가격 줄과 빈 구역을 뺀다', () => {
  const html = draw({
    product: { name: ' ', price: 0, images: [] },
    variety: null,
    roundNote: null,
    storeName: null,
  });
  assert.match(html, /상품 이름<\/h1>/);
  assert.match(html, /사진 준비 중/);
  // 재배송비 금액은 늘 있는 고지라 상품 가격 줄과 구분한다.
  assert.doesNotMatch(
    html.replace('재배송비 10,000원', ''),
    /\d원|이런 꽃이에요|이렇게 골라|받아 보시는 크기|누가 고르나요/,
  );
  assert.match(html, /이렇게 도착해요/);
});

test('다른 화면으로 가는 링크가 없고, 구매 버튼은 inert 안에만 있다', () => {
  for (const data of [FULL, { ...FULL, product: { ...FULL.product, price: 0 } }]) {
    const html = draw(data);
    assert.doesNotMatch(html, /<a[\s>]|<form/);
    const bar = html.match(
      /<div inert="">[\s\S]*?바로 구매(?:<\/span>)*<\/button><\/div><\/div><\/div><\/div>/,
    )?.[0];
    assert.ok(bar, '구매 줄이 inert가 아니다');
    // 나머지 버튼은 사진 고르기뿐이다.
    const outside = [...html.replace(bar, '').matchAll(/<button[^>]*>/g)].map(([tag]) => tag);
    assert.equal(outside.length, 3);
    for (const tag of outside) assert.match(tag, /사진 보기"/);
  }
});

// ── 값 받기 ──
let page;
function openPreview({ framed = true } = {}) {
  const sent = [];
  const listeners = new Set();
  const parent = { postMessage: (message, target) => sent.push([message, target]) };
  const window = {
    location: { hash: '' },
    addEventListener: (type, listener) => type === 'message' && listeners.add(listener),
    removeEventListener: (type, listener) => type === 'message' && listeners.delete(listener),
  };
  window.parent = framed ? parent : window;
  globalThis.window = window;
  const image = ({ src, alt }) => ({ type: 'img', props: { src, alt } });
  const { load, mount } = createRenderer({
    ...stubs,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: () => icon }),
    '@/components/Button': { Button: ({ children }) => ({ type: 'button', props: { children } }) },
    '@/components/LoadingButton': {
      LoadingButton: ({ children }) => ({ type: 'button', props: { children } }),
    },
    '@/components/ResilientImage': { __esModule: true, default: image },
    '@/components/SiteHeader': { __esModule: true, default: icon },
  });
  const screen = mount(load('@/app/preview/product/ProductPreview').default, {});
  screen.start();
  const send = (data, { origin = SELLER, source = parent, type = UPDATE } = {}) => {
    for (const listener of listeners) listener({ origin, source, data: { type, data } });
  };
  const text = () => screen.nodes()[0].text;
  return { sent, send, text, nodes: screen.nodes, parent };
}
beforeEach(() => {
  page = undefined;
  globalThis.fetch = () => assert.fail('미리보기가 요청을 보냈다');
});

test('뜨면 판매자 앱 출처로만 준비됐다고 알리고, 받은 값을 그린다', () => {
  page = openPreview();
  assert.deepEqual(page.sent, [[{ type: 'greenhub:product-preview-ready' }, SELLER]]);
  assert.equal(page.text(), '미리보기를 준비하고 있어요');
  page.send(FULL);
  assert.match(page.text(), /K9.*30,000원/);
  page.send({ ...FULL, product: { ...FULL.product, name: 'K9 큰 화분' } });
  assert.match(page.text(), /K9 큰 화분/);
});

test('다른 출처, 부모가 아닌 창, 모르는 메시지는 버린다', () => {
  page = openPreview();
  for (const from of [
    { origin: 'https://evil.test' },
    { origin: 'https://seller.greenlove.co.kr.evil.test' },
    { origin: 'http://seller.greenlove.co.kr' },
    { origin: 'null' },
    { source: {} },
    { source: null },
    { type: 'greenhub:product-preview-ready' },
  ]) {
    page.send(FULL, from);
    assert.equal(page.text(), '미리보기를 준비하고 있어요', JSON.stringify(from));
  }
  page.send({ product: null });
  assert.equal(page.text(), '미리보기를 준비하고 있어요');
});

test('iframe이 아니라 직접 열면 안내 한 줄만 보이고 아무 신호도 보내지 않는다', () => {
  page = openPreview({ framed: false });
  assert.equal(page.text(), '판매자 화면에서 여는 미리보기예요');
  assert.deepEqual(page.sent, []);
  page.send(FULL);
  assert.equal(page.text(), '판매자 화면에서 여는 미리보기예요');
});

test('고른 사진은 값을 다시 받거나 앞에 사진이 늘어도 그대로다', () => {
  page = openPreview();
  page.send(FULL);
  const thumbs = () =>
    page
      .nodes()
      .filter(
        ({ type, props }) => type === 'button' && /사진 보기$/.test(props['aria-label'] ?? ''),
      );
  const chosen = () =>
    thumbs().find(({ props }) => props['aria-current'] === 'true').props['aria-label'];
  thumbs()[1].props.onClick();
  assert.equal(chosen(), '포장 사진 보기');
  page.send({ ...FULL, product: { ...FULL.product, name: 'K' } });
  assert.equal(chosen(), '포장 사진 보기');
  const images = [...FULL.product.images, 'https://img.test/4.jpg'];
  const photoByKind = { ...FULL.product.photoByKind, closeup: 'https://img.test/4.jpg' };
  page.send({ ...FULL, product: { ...FULL.product, images, photoByKind } });
  assert.deepEqual(
    thumbs().map(({ props }) => props['aria-label']),
    ['전체 사진 보기', '가까이 사진 보기', '포장 사진 보기', '4번째 사진 보기'],
  );
  assert.equal(chosen(), '포장 사진 보기');
});

test('검색에 나오지 않는다', async () => {
  const source = await readFile(new URL('./page.tsx', import.meta.url), 'utf8');
  assert.match(source, /robots: \{ index: false, follow: false \}/);
  // robots.txt로 막으면 검색엔진이 noindex를 읽지 못하므로 막지 않고, 사이트맵에도 넣지 않는다.
  for (const name of ['robots', 'sitemap']) {
    const file = await readFile(new URL(`../../${name}.ts`, import.meta.url), 'utf8');
    assert.doesNotMatch(file, /preview\/|'\/preview/, name);
  }
});

test('그리다 오류가 나면 머리·링크·조회 없이 다시 보기만 보인다', () => {
  const { default: PreviewError } = loadStatic('@/app/preview/product/error');
  const html = renderToStaticMarkup(
    React.createElement(PreviewError, { error: new Error('x'), retry() {} }),
  );
  assert.match(html, /미리보기를 그리지 못했어요/);
  assert.match(html, /<button[^>]*>다시 보기<\/button>/);
  assert.doesNotMatch(html, /<a |고객센터/);
});
