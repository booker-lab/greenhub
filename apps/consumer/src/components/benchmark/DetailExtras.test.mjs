import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./DetailExtras.tsx', import.meta.url), 'utf8');
const detailDirectory = '../../app/products/[id]/_components';
const readDetail = (name) =>
  readFileSync(new URL(`${detailDirectory}/${name}.tsx`, import.meta.url), 'utf8');

test('상품 정보 고시 칸은 기능 토글 검사 없이 항상 그린다', () => {
  const line = readDetail('RoundDetailContent')
    .split('\n')
    .find((row) => row.includes('<ProductNoticeSection'));
  assert.ok(line, '회차 상품 상세가 ProductNoticeSection을 그려야 한다');
  // `{조건 && <ProductNoticeSection …` 처럼 조건을 걸면 줄이 태그로 시작하지 않는다.
  assert.match(line.trim(), /^<ProductNoticeSection /, '고시 칸에 조건을 걸면 안 된다');
  // 생산자 칸이 비었을 때 쓸 매장명도 토글과 상관없이 읽는다.
  assert.match(readDetail('RoundProductDetail'), /useStoreProfile\(product\.storeId \?\? null\)/);
  assert.match(line, /storeName=\{store\?\.name \?\? null\}/);
});

test('고시는 접힌 칸으로 그리고 빈 값은 상품 이름·매장명·사업자 대표 번호로 채운다', () => {
  const section = source.slice(
    source.indexOf('export function ProductNoticeSection'),
    source.indexOf('function Recommendations'),
  );
  assert.match(section, /<details>/);
  assert.match(section, /상품 정보 고시/);
  assert.match(section, /resolveProductNotice\(product\.notice/);
  assert.match(section, /itemName: product\.name/);
  assert.match(section, /category: product\.category/);
  assert.match(section, /storeName\?\.trim\(\) \|\| PUBLIC_BUSINESS_INFO\.businessName/);
  assert.match(section, /csPhone: PUBLIC_BUSINESS_INFO\.phone/);
  assert.match(section, /PRODUCT_NOTICE_FIELDS\.filter\(\(field\) => notice\[field\.key\]\)/);
});

test('후기가 하나도 없으면 "후기 0" 대신 구역을 뺀다', () => {
  const section = source.slice(source.indexOf('function ReviewsSection'));
  assert.match(
    section,
    /if \(!isFeatureOn\('reviews'\) \|\| !reviews \|\| reviews\.summary\.count === 0\) return null;/,
  );
  assert.doesNotMatch(source, /아직 후기가 없어요/);
});
