import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { resolveSellerAppOrigin } = createSourceLoader()('@/lib/seller-app-origin');
const PRODUCTION = 'https://seller.greenlove.co.kr';

test('값이 없으면 운영 판매자 앱 출처다', () => {
  assert.equal(resolveSellerAppOrigin(undefined), PRODUCTION);
  assert.equal(resolveSellerAppOrigin(''), PRODUCTION);
});

test('화면 확인 도구의 로컬·Tailscale·https 출처만 받는다', () => {
  for (const origin of [
    'http://127.0.0.1:3202',
    'http://localhost:3202',
    'http://100.68.1.2:3302',
    'http://farm-pc.tail1234.ts.net:3302',
    'https://seller-preview.example.test',
  ]) {
    assert.equal(resolveSellerAppOrigin(origin), origin);
  }
});

test('허용하지 않는 주소와 출처가 아닌 글자는 무시한다', () => {
  for (const value of [
    '*',
    'null',
    'http://seller.greenlove.co.kr',
    'http://192.168.0.2:3202',
    'http://100.128.0.1:3202',
    'http://127.0.0.1.evil.test',
    'http://localhost.evil.test',
    'https://evil.test/',
    'https://evil.test/path',
    'https://user@evil.test',
    'https://a.test https://b.test',
    "https://a.test; script-src 'unsafe-inline'",
    'https://a.test\nX-Other: 1',
    'javascript:alert(1)',
    'https://*.evil.test',
  ]) {
    assert.equal(resolveSellerAppOrigin(value), PRODUCTION, value);
  }
});
