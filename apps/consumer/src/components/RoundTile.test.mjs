import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// 타일과 한 줄 목록을 나누는 규칙은 lib/round-items.test.mjs가 실행해서 확인한다.
const source = await readFile(new URL('./RoundTile.tsx', import.meta.url), 'utf8');
const archSource = await readFile(new URL('./ArchPhoto.tsx', import.meta.url), 'utf8');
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
  assert.match(source, /<ArchPhoto\s+src=\{item\.productImageUrlSnapshot\}/);
  assert.match(archSource, /사진 준비 중/);
  assert.match(archSource, /fallback=\{pending\}/);
  assert.doesNotMatch(`${source}${archSource}`, /PRODUCT_IMAGE_FALLBACK/);
});

test('품절·판매 종료 상품은 타일 아래 한 줄 목록에 모은다', () => {
  assert.match(source, /splitRoundItems\(items, round, isPast\)/);
  assert.match(source, /다음 회차에 다시 올라와요/);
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
