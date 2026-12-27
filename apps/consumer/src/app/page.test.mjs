import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDirectory = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(join(testDirectory, 'page.tsx'), 'utf8');

test('홈 화면이 사업자 footer를 가져와 상품 목록 다음에 렌더링한다', () => {
  assert.match(pageSource, /import BusinessInfoFooter from '@\/components\/BusinessInfoFooter';/);

  const productListIndex = pageSource.indexOf('<HomeProductList');
  const footerIndex = pageSource.indexOf('<BusinessInfoFooter />');

  assert.notEqual(productListIndex, -1);
  assert.notEqual(footerIndex, -1);
  assert.ok(footerIndex > productListIndex);
});

// 홈 구성: 머리 → 첫 구역(사진·제목·마감 띠) → 상품 타일 → 운영 배너.
// 배너는 상품 목록에 넘겨 목록이 자리를 정한다(회차 홈은 타일 아래, 예전 판매 홈은 목록 위).
// 사업자 관계 안내(카카오 채널 승인 증빙)는 홈에 계속 두되 상품 목록과 footer 사이로 옮겼다.
test('배너는 상품 목록에 넘기고, 운영 관계 안내는 상품 목록과 footer 사이에 렌더링한다', () => {
  assert.match(
    pageSource,
    /import BusinessRelationshipNotice from '@\/components\/BusinessRelationshipNotice';/,
  );
  assert.match(pageSource, /<HomeProductList banner=\{<HeroBanner \/>\} heroPhoto=\{heroPhoto\} \/>/);

  const headerIndex = pageSource.indexOf('<SiteHeader current="/" />');
  const productListIndex = pageSource.indexOf('<HomeProductList');
  const noticeIndex = pageSource.indexOf('<BusinessRelationshipNotice />');
  const footerIndex = pageSource.indexOf('<BusinessInfoFooter />');

  assert.notEqual(headerIndex, -1);
  assert.notEqual(noticeIndex, -1);
  assert.ok(headerIndex < productListIndex);
  assert.ok(noticeIndex > productListIndex);
  assert.ok(noticeIndex < footerIndex);
});

test('상품 목록 자리는 첫 HTML에 바로 담고, 불러오는 동안 화면 높이를 채운다', () => {
  // Suspense로 감싸 빈 자리를 먼저 보이면 PC 넓은 틀(data-pc-layout)이 늦게 켜지고 사업자 정보가 밀려난다.
  assert.doesNotMatch(pageSource, /<Suspense[^>]*>\s*<HomeProductList/);
  for (const path of [
    '../components/HomeSkeleton.tsx',
    'products/[id]/_components/RoundDetailFrame.tsx',
  ]) {
    const skeleton = readFileSync(join(testDirectory, path), 'utf8');
    assert.match(skeleton, /role="status" aria-label=\{label\} className="min-h-dvh"/, path);
  }
});

test('고정 하단 navigation 위에서 footer 마지막 줄까지 접근할 여백을 둔다', () => {
  assert.match(pageSource, /overflow-x-clip pb-24 pc:overflow-x-visible pc:pb-10/);
});
