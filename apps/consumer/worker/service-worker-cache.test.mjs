import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const API = 'https://api.example.test';
const APP = 'https://shop.example.test';

async function loadConfigModule() {
  const configUrl = new URL('../next.config.ts', import.meta.url);
  const source = await readFile(configUrl, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: 'next.config.ts',
  }).outputText;
  const module = { exports: {} };
  const previous = {
    api: process.env.NEXT_PUBLIC_API_URL,
    project: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    bucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  };
  process.env.NEXT_PUBLIC_API_URL = `${API}/`;
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'green-test';
  delete process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
  try {
    new Function('require', 'module', 'exports', compiled)(
      createRequire(configUrl),
      module,
      module.exports,
    );
  } finally {
    for (const [key, name] of [
      ['api', 'NEXT_PUBLIC_API_URL'],
      ['project', 'NEXT_PUBLIC_FIREBASE_PROJECT_ID'],
      ['bucket', 'NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET'],
    ]) {
      if (previous[key] === undefined) delete process.env[name];
      else process.env[name] = previous[key];
    }
  }
  return module.exports;
}

const { getPathMatch } = createRequire(import.meta.url)(
  'next/dist/shared/lib/router/utils/path-match',
);
const {
  networkOnlyRuntimeCaching,
  precacheExclude,
  BASE_CSP_HEADER_SOURCE,
  default: nextConfig,
} = await loadConfigModule();

test('연결이 돌아와도 보던 화면을 새로 열지 않는다', async () => {
  // next-pwa는 이 값을 화면에 넣는 등록 코드의 __PWA_RELOAD_ON_ONLINE__로 바꾼다. 기본값이 켬이라 꺼 둔 값을 고정한다.
  const source = await readFile(new URL('../next.config.ts', import.meta.url), 'utf8');
  assert.match(source, /\breloadOnOnline: false,/);
});

test('서비스워커를 설치할 때 앱 코드·스타일·글꼴을 미리 받지 않는다', () => {
  // workbox는 산출물 이름(static/…)과 이 규칙을 맞춰 본다.
  const excluded = (name) => precacheExclude.some((pattern) => pattern.test(name));
  for (const name of [
    'static/chunks/app/checkout/page-0574b4575e08a7a6.js',
    'static/css/31f5e3d812f0c8b1.css',
    'static/media/PretendardVariable.subset.0.1a2b3c4d.woff2',
    'static/media/Nunito-ExtraBold-latin.cac5ced1.woff2',
  ]) {
    assert.ok(excluded(name), name);
  }
});

test('보안 헤더와 이미지 최적화 허용 범위를 고정한다', async () => {
  assert.equal(nextConfig.poweredByHeader, false);
  assert.deepEqual(
    nextConfig.images.remotePatterns.map(({ pathname }) => pathname),
    ['/v0/b/green-test.appspot.com/o/**', '/v0/b/green-test.firebasestorage.app/o/**'],
  );
  const rules = await nextConfig.headers();
  // 모든 경로 공통 보안 헤더에는 CSP가 없고, CSP는 proxy가 nonce를 다는 동적 화면을 뺀 경로에만 붙는다
  // (src/proxy.test.mjs "next.config 강제 CSP 경로").
  const [common, cspRule] = rules;
  assert.equal(common.source, '/(.*)');
  assert.equal(
    common.headers.some(({ key }) => key === 'Content-Security-Policy'),
    false,
  );
  assert.equal(cspRule.source, BASE_CSP_HEADER_SOURCE);
  const csp = cspRule.headers.find(({ key }) => key === 'Content-Security-Policy')?.value ?? '';
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.doesNotMatch(csp, /script-src|style-src|connect-src|default-src|form-action/);
});

const COMMON_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
};
const BASE_CSP = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

/** 이 경로의 응답에 붙는 헤더. Vercel은 대소문자를 가리고 next start는 가리지 않는다. */
async function headersFor(path, { sensitive }) {
  const result = {};
  for (const { source, headers } of await nextConfig.headers()) {
    if (
      getPathMatch(source, { removeUnnamedParams: true, strict: true, sensitive })(path) === false
    )
      continue;
    for (const { key, value } of headers) result[key] = value;
  }
  return result;
}

test('판매자 앱의 틀 안에 뜨는 것은 /preview/product 하나이고 나머지 경로의 헤더는 그대로다', async () => {
  for (const sensitive of [true, false]) {
    const at = (path) => headersFor(path, { sensitive });
    // proxy가 nonce CSP를 다는 화면에는 강제 CSP가 없다.
    for (const path of [
      '/login',
      '/cart',
      '/mypage',
      '/mypage/orders/o-1',
      '/checkout',
      '/checkout/success',
      '/order/success',
    ]) {
      assert.deepEqual(await at(path), COMMON_HEADERS, path);
    }
    for (const path of [
      '/',
      '/products/x',
      '/category',
      '/privacy',
      '/api/auth/session',
      '/_next/static/chunks/main.js',
      '/sw.js',
      '/login/extra',
      '/preview',
      '/preview/',
      '/preview/product/',
      '/preview/product/x',
      '/preview/products',
      '/x/preview/product',
      '//preview/product',
      '/preview%2Fproduct',
      '/%70review/product',
    ]) {
      assert.deepEqual(
        await at(path),
        { ...COMMON_HEADERS, 'Content-Security-Policy': BASE_CSP },
        path,
      );
    }
    const { 'X-Frame-Options': _dropped, ...rest } = COMMON_HEADERS;
    assert.deepEqual(await at('/preview/product'), {
      ...rest,
      'Content-Security-Policy':
        "object-src 'none'; base-uri 'self'; frame-ancestors https://seller.greenlove.co.kr",
    });
  }
  // 대소문자가 다른 주소는 없는 화면이다. 운영(Vercel)에서는 다른 경로와 헤더가 같다.
  assert.deepEqual(await headersFor('/Preview/Product', { sensitive: true }), {
    ...COMMON_HEADERS,
    'Content-Security-Policy': BASE_CSP,
  });
});

function matchingRule(href, headers = {}) {
  const url = new URL(href);
  const request = new Request(href, { headers });
  const sameOrigin = url.origin === APP;
  return networkOnlyRuntimeCaching.find(({ urlPattern }) =>
    urlPattern instanceof RegExp ? urlPattern.test(href) : urlPattern({ url, request, sameOrigin }),
  );
}

test('API·인증·세션·배송 사진 요청은 NetworkOnly 규칙이 먼저 잡는다', () => {
  const cases = [
    [`${API}/auth/me`],
    [`${API}/users/me/addresses`],
    [`${API}/orders/my?limit=20`],
    ['https://other-api.example.test/notifications/me', { Authorization: 'Bearer t' }],
    [`${APP}/api/auth/session`],
    // 판매자 앱 안에 뜨는 미리보기 화면은 캐시하지 않는다.
    [`${APP}/preview/product`],
    [`${APP}/preview/product?_rsc=1`],
    [
      'https://storage.googleapis.com/bucket/orders/o1/p1.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=abc',
    ],
    [
      'https://firebasestorage.googleapis.com/v0/b/green-test.appspot.com/o/deliveryPhotos%2Fo1_1.jpg?alt=media&token=t',
    ],
  ];
  for (const [href, headers] of cases) {
    const rule = matchingRule(href, headers);
    assert.ok(rule, `${href} 규칙 없음`);
    assert.equal(rule.handler, 'NetworkOnly', href);
  }
});

test('같은 출처 /api/* 규칙은 기본 "apis" 캐시 규칙을 대체한다', () => {
  assert.equal(matchingRule(`${APP}/api/auth/session`).options.cacheName, 'apis');
});

test('정적 자산·공개 상품 이미지는 NetworkOnly 규칙에 걸리지 않아 기본 캐시 규칙을 따른다', () => {
  for (const href of [
    `${APP}/_next/static/chunks/main.js`,
    `${APP}/_next/static/media/PretendardVariable.subset.0.1a2b3c4d.woff2`,
    'https://firebasestorage.googleapis.com/v0/b/green-test.appspot.com/o/products%2Fa.jpg?alt=media',
  ]) {
    assert.equal(matchingRule(href), undefined, href);
  }
});

test('새 서비스워커 활성화 때 이전 개인 응답 런타임 캐시를 지운다', async () => {
  const source = await readFile(new URL('./index.js', import.meta.url), 'utf8');
  const listeners = new Map();
  const deleted = [];
  const self = {
    addEventListener: (type, listener) => listeners.set(type, listener),
    caches: {
      delete: async (name) => {
        deleted.push(name);
        return true;
      },
    },
  };
  vm.runInNewContext(source, { self });

  let pending;
  listeners.get('activate')({
    waitUntil: (promise) => {
      pending = promise;
    },
  });
  await pending;

  assert.deepEqual(deleted.sort(), ['apis', 'cross-origin', 'pages-rsc', 'pages-rsc-prefetch']);
});
