import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const { landingBoardTab } = await import('./_lib/landing-tab.ts').catch(() => ({}));
const boardSource = await read('./_client.tsx');
const mapSource = await read('../map/page.tsx');

const order = (status) => ({ status });

test('배송 중인 주문이 있으면 "배송 중", 없으면 "수거 대기"를 먼저 연다', () => {
  assert.equal(landingBoardTab([order('DELIVERING')]), 'delivering');
  assert.equal(landingBoardTab([order('DELIVERY_HELD'), order('DELIVERING')]), 'delivering');
  // 보류만 남았으면 지금 배송할 곳이 없다.
  assert.equal(landingBoardTab([order('DELIVERY_HELD')]), 'preparing');
  assert.equal(landingBoardTab([]), 'preparing');
});

test('주소에 탭이 있으면 그 탭을 열고, 없을 때만 처음 읽은 목록으로 한 번 정한다', () => {
  assert.match(boardSource, /const requestedTab = searchParams\.get\('tab'\);/);
  assert.match(boardSource, /const tab = requestedTab \?\? landingTab \?\? 'preparing';/);
  assert.match(
    boardSource,
    /if \(requestedTab !== null \|\| !hasSuccessfulRead\) \{\s*if \(landingTab !== null\) setLandingTab\(null\);\s*\} else if \(landingTab === null\) \{\s*setLandingTab\(landingBoardTab\(delivering\)\);\s*\}/,
  );
});

test('지도 링크는 주소를 보여 줄 뿐이므로 길안내가 열린다고 하지 않는다', () => {
  assert.match(mapSource, /‘지도’를 누르면 카카오맵에서 그 주소를 보여 줘요/);
  // 화면 글자만 본다(주석 제외).
  const shown = mapSource.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(shown, /길안내/);
  assert.doesNotMatch(boardSource, /지도에서 경로 보기/);
});
