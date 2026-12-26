import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./_callback-url.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: '_callback-url.ts',
}).outputText;

const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled)(
  (specifier) => {
    throw new Error(`unexpected module request in test: ${specifier}`);
  },
  mod,
  mod.exports,
);
const {
  safeCallbackPath,
  isCheckoutCallback,
  isOrderCallback,
  paymentReturnState,
  signedInRedirectPath,
} = mod.exports;

const ORIGIN = 'https://shop.example.test';

test('같은 출처 상대 경로는 경로+쿼리+해시 그대로 허용한다', () => {
  for (const path of [
    '/',
    '/cart',
    '/checkout?from=cart',
    '/checkout?productId=p1&quantity=2&saleType=round',
    '/mypage/orders/abc123',
    '/order/success?orderId=o1#top',
    '/products/x%2Fy',
  ]) {
    assert.equal(safeCallbackPath(path, ORIGIN), path, path);
    assert.equal(safeCallbackPath(path), path, `${path} (출처 미지정)`);
  }
});

test('Auth.js가 만든 같은 출처 절대 주소는 상대 경로로 바꿔 허용한다', () => {
  assert.equal(
    safeCallbackPath(`${ORIGIN}/checkout?productId=p1`, ORIGIN),
    '/checkout?productId=p1',
  );
  assert.equal(safeCallbackPath(`${ORIGIN}/cart#a`, ORIGIN), '/cart#a');
  assert.equal(safeCallbackPath(ORIGIN, ORIGIN), '/');
});

test('출처를 모르면 절대 주소는 거부한다', () => {
  assert.equal(safeCallbackPath(`${ORIGIN}/cart`), '/');
});

test('비어 있거나 문자열이 아니면 홈으로 보낸다', () => {
  for (const value of [null, undefined, '', 123, {}]) {
    assert.equal(safeCallbackPath(value, ORIGIN), '/');
  }
});

test('다른 출처·프로토콜 상대·역슬래시·스킴·제어 문자는 거부한다', () => {
  for (const value of [
    'https://evil.com',
    'https://evil.com/cart',
    'http://shop.example.test/cart', // 프로토콜이 다르면 다른 출처
    'https://shop.example.test.evil.com/cart',
    'https://shop.example.test@evil.com/cart',
    '//evil.com',
    '//evil.com/cart',
    '///evil.com',
    '/\\evil.com',
    '/\\/evil.com',
    '\\\\evil.com',
    '/cart\\..\\..\\evil',
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r\n/evil.com',
    ' /cart',
    'cart',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'mailto:a@b.c',
    '\u0000/cart',
  ]) {
    assert.equal(safeCallbackPath(value, ORIGIN), '/', JSON.stringify(value));
  }
});

test('점과 퍼센트 표기를 정리한 경로에도 같은 기준을 댄다', () => {
  for (const value of [
    '/.//cart',
    '/..//cart',
    '/cart/..//mypage',
    '/%2e//cart',
    '/%2E%2E//cart',
    '/%2Fcart',
    '/cart%5Cmypage',
    '/cart%0A',
    '/%zz',
  ]) {
    assert.equal(safeCallbackPath(value, ORIGIN), '/', value);
    assert.equal(safeCallbackPath(value), '/', `${value} (출처 미지정)`);
    assert.equal(safeCallbackPath(`${ORIGIN}${value}`, ORIGIN), '/', `${value} (절대 주소)`);
  }
  // 정리해도 앱 안의 한 경로로 읽히는 값과, 쿼리에 든 표기는 그대로 둔다.
  for (const value of [
    '/products/p1?round=r1',
    '/cart/../mypage',
    '/products?q=%2F%2Fcart',
    '/products?q=100%25#a//b',
    '/products/%ED%98%B8%EC%A0%91%EB%9E%80',
  ]) {
    assert.equal(safeCallbackPath(value, ORIGIN), value, value);
  }
});

test('너무 긴 주소는 홈으로 보낸다', () => {
  const longest = `/products?q=${'a'.repeat(2048 - '/products?q='.length)}`;
  assert.equal(longest.length, 2048);
  assert.equal(safeCallbackPath(longest, ORIGIN), longest);
  assert.equal(safeCallbackPath(`${longest}a`, ORIGIN), '/');
  assert.equal(safeCallbackPath(`${ORIGIN}${longest}a`, ORIGIN), '/');
});

test('같은 출처 절대 주소라도 역슬래시나 제어 문자가 섞이면 거부한다', () => {
  assert.equal(safeCallbackPath(`${ORIGIN}/\\evil.com`, ORIGIN), '/');
  assert.equal(safeCallbackPath(`${ORIGIN}/\t/evil.com`, ORIGIN), '/');
});

test('주문 흐름 판정: 상대 경로와 같은 출처 절대 주소의 장바구니·결제를 알아본다', () => {
  for (const raw of ['/cart', '/checkout?from=cart', '/cart#top']) {
    assert.equal(isOrderCallback(raw), true, raw);
    assert.equal(isOrderCallback(raw, ORIGIN), true, raw);
  }
  for (const raw of [`${ORIGIN}/cart`, `${ORIGIN}/checkout?from=cart`]) {
    assert.equal(isOrderCallback(raw, ORIGIN), true, raw);
  }
});

test('주문 흐름 판정: 다른 경로·다른 출처·출처 모름은 주문으로 보지 않는다', () => {
  for (const raw of ['/', '/mypage', '/cartoon', '/products/p1', null, undefined, '']) {
    assert.equal(isOrderCallback(raw, ORIGIN), false, String(raw));
  }
  assert.equal(isOrderCallback('https://evil.example/cart', ORIGIN), false);
  assert.equal(isOrderCallback(`${ORIGIN}/cart`), false);
  assert.equal(isOrderCallback('//evil.example/cart', ORIGIN), false);
});

test('결제 화면 판정: 결제로 돌아갈 때만 참이다', () => {
  for (const raw of ['/checkout', '/checkout?from=cart', `${ORIGIN}/checkout?from=cart`]) {
    assert.equal(isCheckoutCallback(raw, ORIGIN), true, raw);
  }
  for (const raw of ['/cart', '/checkouts', '/', null, 'https://evil.example/checkout']) {
    assert.equal(isCheckoutCallback(raw, ORIGIN), false, String(raw));
  }
});

test('결제 복귀 판정: 결제사가 돌려보낸 화면이면 결과를 모르는 것과 실패 표시를 가른다', () => {
  for (const path of [
    '/order/success?paymentId=o1',
    '/order/success?paymentId=o1&transactionType=PAYMENT&txId=t1',
    '/order/success?orderId=o1',
    '/mypage/orders/o1?paymentId=charge-1',
  ]) {
    assert.equal(paymentReturnState(path), 'unknown', path);
    assert.equal(paymentReturnState(`${ORIGIN}${path}`, ORIGIN), 'unknown', path);
  }
  for (const path of [
    '/order/success?paymentId=o1&code=FAILURE_TYPE_PG&message=x',
    '/order/success?code=PAY_PROCESS_CANCELED',
    '/order/success?paymentId=o1&code=',
    '/mypage/orders/o1?paymentId=charge-1&code=PAY_PROCESS_CANCELED',
  ]) {
    assert.equal(paymentReturnState(path), 'failed', path);
    assert.equal(paymentReturnState(`${ORIGIN}${path}`, ORIGIN), 'failed', path);
  }
});

test('결제 복귀 판정: 결제 표시가 없거나 다른 화면·다른 출처면 결제 복귀로 보지 않는다', () => {
  for (const raw of [
    '/order/success',
    '/mypage/orders/o1',
    '/mypage/orders/o1?orderId=o1',
    '/mypage?paymentId=o1',
    '/order/successful?paymentId=o1',
    '/products/p1?paymentId=o1&code=x',
    'https://evil.example/order/success?paymentId=o1',
    '//evil.example/order/success?paymentId=o1',
    '/',
    '',
    null,
    undefined,
  ]) {
    assert.equal(paymentReturnState(raw, ORIGIN), null, String(raw));
  }
  // 출처를 모르는 첫 그리기에서는 절대 주소를 판정하지 않는다.
  assert.equal(paymentReturnState(`${ORIGIN}/order/success?paymentId=o1`), null);
});

test('로그인한 손님은 복귀 주소가 로그인 화면 자신이면 홈으로 보낸다', () => {
  assert.equal(signedInRedirectPath('/login', ORIGIN), '/');
  assert.equal(signedInRedirectPath('/login?callbackUrl=%2Fcart', ORIGIN), '/');
  assert.equal(signedInRedirectPath(`${ORIGIN}/login`, ORIGIN), '/');
  assert.equal(signedInRedirectPath('/cart', ORIGIN), '/cart');
  assert.equal(signedInRedirectPath('/loginx', ORIGIN), '/loginx');
  assert.equal(signedInRedirectPath('https://evil.example/login', ORIGIN), '/');
  assert.equal(signedInRedirectPath(null, ORIGIN), '/');
});
