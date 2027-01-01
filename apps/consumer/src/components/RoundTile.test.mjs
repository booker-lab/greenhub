import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// 타일과 한 줄 목록을 나누는 규칙은 lib/round-items.test.mjs가 실행해서 확인한다.
const source = await readFile(new URL('./RoundTile.tsx', import.meta.url), 'utf8');
const photoSource = await readFile(new URL('./ProductPhoto.tsx', import.meta.url), 'utf8');
const extrasSource = await readFile(new URL('./benchmark/CardExtras.tsx', import.meta.url), 'utf8');

test('타일은 두 칸, PC 넓은 화면에서는 개수와 상관없이 네 칸 기준 폭이다', () => {
  assert.match(source, /const TILE_GRID = 'grid grid-cols-2 /);
  assert.match(source, /export const FULL_TILE_GRID = `\$\{TILE_GRID\} pc:grid-cols-4`;/);
  // 3개 이하이면 타일은 자기 수만큼의 칸만 쓰고 나머지 칸을 오른쪽 단이 쓴다(합이 늘 네 칸).
  for (const count of [1, 2, 3]) {
    assert.match(
      source,
      new RegExp(
        `${count}: \\{ tiles: 'pc:col-span-${count} pc:grid-cols-${count}', aside: 'pc:col-span-${4 - count}' \\}`,
      ),
    );
  }
  assert.match(source, /\(min-width: 1280px\) 274px, \(min-width: 1024px\) 22vw/);
});

test('PC에서 타일이 적으면 품절 목록과 홈 안내 상자가 오른쪽 빈 칸에 들어간다', () => {
  const grid = source.slice(source.indexOf('export default function RoundTileGrid('));
  const few = grid.slice(grid.lastIndexOf('return ('));
  assert.match(few, /<div className="pc:grid pc:grid-cols-4 pc:gap-x-6">\s*\{grid\}/);
  assert.match(few, /\$\{few\.aside\}`\}>\{rest\}<\/div>/);
  assert.ok(grid.indexOf('unavailable.map') < grid.indexOf('{after}'), '품절 목록이 안내 상자보다 앞선다');
});

test('도감 라벨은 타일용 짧은 라벨을 쓰고 줄 수로 자르지 않는다', () => {
  assert.match(source, /dogamTileLabel\(product\)/);
  const label = source.slice(source.indexOf('function DogamLabel'), source.indexOf('function RoundTile('));
  assert.doesNotMatch(label, /line-clamp|truncate/);
});

test('도감 라벨의 가운뎃점은 앞 낱말에 붙어 다음 줄 맨 앞에 오지 않는다', () => {
  assert.match(source, /label\.replaceAll\(' · ', '\\u00a0· '\)/);
});

test('사진이 없거나 불러오지 못하면 다른 사진 대신 난초 선 그림과 "사진 준비 중"을 보인다', () => {
  assert.match(source, /<ProductPhoto\s+src=\{item\.productImageUrlSnapshot\}/);
  assert.match(photoSource, /사진 준비 중/);
  assert.match(photoSource, /fallback=\{pending\}/);
  assert.doesNotMatch(`${source}${photoSource}`, /PRODUCT_IMAGE_FALLBACK/);
});

test('품절·판매 종료 상품은 타일 아래 한 줄 목록에 모은다', () => {
  assert.match(source, /splitRoundItems\(items, round, isPast\)/);
  // 품절은 다른 손님이 결제하는 동안 잠깐일 수도 있고, 다음 회차에 올릴지는 정해지지 않았다. 약속하지 않는다.
  assert.match(source, /label === '품절' \? '지금은 품절이에요' : '이번 회차 판매가 끝났어요'/);
  assert.doesNotMatch(source, /다시 올라와요/);
});

test('+ 버튼은 이름이 있는 44px 버튼이고 담을 수 있는 상품에만 붙는다', () => {
  assert.match(source, /onQuickAdd && canQuickAdd\(item, round\.status, isPast\) \? onQuickAdd : null/);
  assert.match(source, /aria-label=\{`\$\{item\.productNameSnapshot\} 장바구니에 담기`\}/);
  assert.match(source, /size-11/);
});

test('타일마다 붙던 도착·판매 예정 태그가 없고 + 버튼 원에는 그림자가 없다', () => {
  assert.doesNotMatch(source, /deliveryDayTag|'판매 예정'|boxShadow/);
});

test('남은 수량은 가격 줄 오른쪽 본문색 글자로 한 번만 쓴다', () => {
  assert.match(source, /isFeatureOn\('demand-signals'\) && !isPast \? item\.demand\?\.remainingQuantity/);
  assert.match(source, /remaining <= 0 \|\| remaining > 5/);
  assert.match(source, /\{remaining\}개 남음/);
  assert.match(source, /<CardMeta item=\{item\} isPast=\{isPast\} showLowStock=\{false\} \/>/);
  assert.match(extrasSource, /showLowStock && isFeatureOn\('demand-signals'\)/);
});

test('사진 모서리는 토큰으로 정한 16px, 폭 64px 이하 작은 사진은 8px이다(2026-12-24 사용자 결정 Q50)', async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
  const css = await read('../app/globals.css');
  assert.match(css, /--photo-radius: 16px;/);
  assert.match(css, /--photo-radius-sm: 8px;/);
  assert.match(photoSource, /borderRadius: 'var\(--photo-radius\)'/);
  for (const path of [
    './HomeRoundHero.tsx',
    './HomeSkeleton.tsx',
    '../app/login/page.tsx',
    '../app/order/success/page.tsx',
    '../app/mypage/orders/[id]/_client.tsx',
    '../app/products/[id]/_components/RoundProductPhotos.tsx',
  ]) {
    const file = await read(path);
    assert.match(file, /rounded-\(--photo-radius\)/, path);
    // 위쪽만 둥근 아치 모양을 쓰지 않는다.
    assert.doesNotMatch(file, /rounded-t-(?:full|\[\d+px\])/, path);
  }
  // 품절 줄 44px, 결제 요약 58px, 구매 이력 56px.
  assert.match(source, /width: 44,\s*height: 44,\s*borderRadius: 'var\(--photo-radius-sm\)'/);
  assert.match(
    await read('../app/checkout/_components/CheckoutForm.tsx'),
    /w-\[58px\] shrink-0 \[--photo-radius:var\(--photo-radius-sm\)\]/,
  );
  assert.match(
    await read('../app/mypage/purchase-history/page.tsx'),
    /width: 56,[\s\S]*?borderRadius: 'var\(--photo-radius-sm\)'/,
  );
  // 휴대폰에서 화면 양 끝에 닿는 큰 사진은 PC에서만 모서리를 둔다.
  for (const path of ['./HomeRoundHero.tsx', '../app/products/[id]/_components/RoundProductPhotos.tsx']) {
    assert.match(await read(path), /overflow-hidden (?:pc:aspect-\[\d+\/\d+\] )?pc:rounded-\(--photo-radius\)'/, path);
  }
});
