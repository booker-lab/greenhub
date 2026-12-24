import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const requireFromApp = createRequire(import.meta.url);
const React = requireFromApp('react');
const { renderToStaticMarkup } = requireFromApp('react-dom/server');

const state = { kind: 'browser', cart: [], closed: false };
const stubs = {
  '@/components/Button': {
    Button: ({ variant, size, ...props }) => React.createElement('button', props),
  },
  '@/hooks/useCart': { useCart: () => ({ items: state.cart }) },
  '@/hooks/useInAppBrowser': {
    useInAppBrowser: () => state.kind,
    openInOtherBrowser() {},
    currentExternalOpenUrl: () => 'https://greenlove.co.kr/',
  },
  '@/lib/inapp-browser': {
    isInAppBarClosed: () => state.closed,
    rememberInAppBarClosed() {},
  },
  '@/lib/copy-text': { copyText: async () => true },
};

async function load(path) {
  const compiled = ts.transpileModule(await read(path), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: path,
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (name) => (Object.hasOwn(stubs, name) ? stubs[name] : requireFromApp(name)),
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}

const { default: InAppBrowserBar } = await load('./InAppBrowserBar.tsx');
const { InAppLoginCard, InAppLoginNote } = await load('../app/login/_inapp-guide.tsx');

function render(Component, kind, { cart = [], closed = false, props = {} } = {}) {
  Object.assign(state, { kind, cart, closed });
  return renderToStaticMarkup(React.createElement(Component, props));
}

test('보통 브라우저에서는 띠도 로그인 안내도 아무것도 그리지 않는다', () => {
  for (const Component of [InAppBrowserBar, InAppLoginCard, InAppLoginNote]) {
    assert.equal(render(Component, 'browser', { cart: [{}] }), '');
  }
});

test('첫 화면 띠는 안드로이드 앱 안에서만 보이고, 닫은 뒤에는 보이지 않는다', () => {
  const html = render(InAppBrowserBar, 'android-inapp');
  assert.match(html, /담기 전에 크롬에서 열어 주세요/);
  assert.match(html, /크롬에서 열기/);
  assert.match(html, /aria-label="안내 닫기"/);
  assert.equal(render(InAppBrowserBar, 'android-inapp', { closed: true }), '');
  assert.equal(render(InAppBrowserBar, 'ios-inapp'), '');
  assert.equal(render(InAppBrowserBar, 'kakaotalk'), '');
});

test('상품 상세의 띠는 고정 머리글(52px) 아래로 내려 겹치지 않는다', () => {
  const html = render(InAppBrowserBar, 'android-inapp', { props: { belowFixedHeader: true } });
  assert.match(html, /position:relative;top:52px/);
  assert.doesNotMatch(render(InAppBrowserBar, 'android-inapp'), /top:52px/);
});

test('로그인: 안드로이드 앱 안은 카카오 단추 위에 이유·크롬에서 열기·안 될 때 방법·주소 복사를 둔다', () => {
  const html = render(InAppLoginCard, 'android-inapp');
  assert.match(html, /이 앱 안에서는 카카오톡 로그인이 안 될 수 있어요\./);
  assert.match(html, /크롬에서 열기/);
  assert.match(html, /오른쪽 위 메뉴에서 ‘외부 브라우저로 열기’를 눌러 주세요/);
  assert.match(html, /주소 복사/);
  assert.equal(render(InAppLoginNote, 'android-inapp'), '');
});

test('로그인: 아이폰 앱 안과 카카오톡 안은 카카오 단추 아래에 작은 안내만 둔다', () => {
  for (const kind of ['ios-inapp', 'kakaotalk']) {
    assert.equal(render(InAppLoginCard, kind), '');
    assert.match(render(InAppLoginNote, kind), /주소 복사/);
  }
  assert.match(render(InAppLoginNote, 'ios-inapp'), /Safari에서 열기/);
  assert.doesNotMatch(render(InAppLoginNote, 'ios-inapp'), /다른 브라우저로 열기<\/button>/);
  assert.match(render(InAppLoginNote, 'kakaotalk'), /다른 브라우저로 열기<\/button>/);
});

test('로그인: 장바구니에 담은 것이 있을 때만 다시 담아야 한다고 알린다', () => {
  assert.doesNotMatch(render(InAppLoginCard, 'android-inapp'), /다시 담아/);
  assert.match(
    render(InAppLoginCard, 'android-inapp', { cart: [{}] }),
    /크롬에서는 장바구니에 다시 담아야 해요\./,
  );
  assert.match(
    render(InAppLoginNote, 'kakaotalk', { cart: [{}] }),
    /다른 브라우저에서는 장바구니에 다시 담아야 해요\./,
  );
});

test('화면에 연결한다: 홈은 머리글 앞, 상품 상세는 고정 머리글 아래, 로그인은 카카오 단추 위아래', async () => {
  const home = await read('../app/page.tsx');
  assert.ok(home.indexOf('<InAppBrowserBar />') > -1);
  assert.ok(home.indexOf('<InAppBrowserBar />') < home.indexOf('<HomeHeader />'));

  const detail = await read('../app/products/[id]/page.tsx');
  assert.match(detail, /<InAppBrowserBar belowFixedHeader \/>\s*<ProductDetailClient /);
  // 상품 상세의 고정 머리글 높이가 바뀌면 띠 위치도 함께 바꿔야 한다.
  assert.match(await read('./ProductTopBar.tsx'), /height: 'calc\(52px \+ env\(safe-area-inset-top\)\)'/);

  const form = await read('../app/login/_form.tsx');
  const kakao = form.indexOf("signIn('kakao'");
  assert.ok(form.indexOf('<InAppLoginCard />') > -1 && form.indexOf('<InAppLoginCard />') < kakao);
  assert.ok(form.indexOf('<InAppLoginNote />') > kakao);
});

test('로그인 화면으로 바로 열려도 온 곳을 저장한다', async () => {
  const form = await read('../app/login/_form.tsx');
  assert.match(form, /import \{ captureAcquisition \} from '@\/lib\/acquisition'/);
  assert.match(form, /useEffect\(\(\) => \{\s*captureAcquisition\(\);\s*\}, \[\]\);/);
  // 이미 로그인한 손님을 보내기 전에 저장한다.
  assert.ok(form.indexOf('captureAcquisition();') < form.indexOf('router.replace(signedInRedirectPath'));
});

test('판정은 마운트 뒤에 한다(서버 첫 화면은 보통 브라우저)', async () => {
  const hook = await read('../hooks/useInAppBrowser.ts');
  assert.match(hook, /useSyncExternalStore\(subscribe, getSnapshot, getServerSnapshot\)/);
  assert.match(hook, /function getServerSnapshot\(\): InAppBrowserKind \{\s*return 'browser';/);
  // 온 곳 값은 acquisition.ts가 정한다. 여기서 고정하지 않는다.
  assert.doesNotMatch(hook + (await read('../lib/inapp-browser.ts')), /'carrot'/);
});
