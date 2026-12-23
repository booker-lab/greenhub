import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./round-items.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const module = { exports: {} };
new Function('module', 'exports', compiled)(module, module.exports);
const { homeNoteSource, pickHomeFeature, splitRoundItems, unavailableLabel, visibleRoundItems } =
  module.exports;

const item = (id, displayOrder, overrides = {}) => ({
  id,
  displayOrder,
  status: 'OPEN',
  productNameSnapshot: `상품 ${id}`,
  productImageUrlSnapshot: `https://img.test/${id}.jpg`,
  roundNote: `${id} 한마디`,
  ...overrides,
});
const round = (items, status = 'OPEN') => ({ status, items });

test('품절과 열린 회차의 판매 종료 상품만 타일에서 빼고, 지난 회차는 그대로 둔다', () => {
  const open = { status: 'OPEN' };
  const scheduled = { status: 'SCHEDULED' };
  const closedRound = { status: 'CLOSED' };
  assert.equal(unavailableLabel({ status: 'SOLD_OUT' }, open, false), '품절');
  assert.equal(unavailableLabel({ status: 'SOLD_OUT' }, scheduled, false), '품절');
  assert.equal(unavailableLabel({ status: 'CLOSED' }, open, false), '판매 종료');
  assert.equal(unavailableLabel({ status: 'CLOSED' }, closedRound, false), null);
  assert.equal(unavailableLabel({ status: 'OPEN' }, open, false), null);
  assert.equal(unavailableLabel({ status: 'SOLD_OUT' }, open, true), null);
});

test('숨긴 상품을 빼고 displayOrder 순서로 놓으며 받은 배열은 바꾸지 않는다', () => {
  const items = [item('b', 2), item('hidden', 0, { status: 'HIDDEN' }), item('a', 1)];
  assert.deepEqual(
    visibleRoundItems({ items }).map(({ id }) => id),
    ['a', 'b'],
  );
  assert.deepEqual(
    items.map(({ id }) => id),
    ['b', 'hidden', 'a'],
  );
  const { tiles, unavailable } = splitRoundItems(
    [item('a', 1, { status: 'SOLD_OUT' }), item('b', 2)],
    { status: 'OPEN' },
    false,
  );
  assert.deepEqual(
    tiles.map(({ id }) => id),
    ['b'],
  );
  assert.deepEqual(
    unavailable.map(({ item: { id }, label }) => [id, label]),
    [['a', '품절']],
  );
});

test('대표 상품은 화면에 보이는 첫 상품이고 한마디도 그 상품 것이다', () => {
  assert.deepEqual(pickHomeFeature(round([item('b', 2), item('a', 1)])), {
    productName: '상품 a',
    imageUrl: 'https://img.test/a.jpg',
    note: 'a 한마디',
  });
});

test('첫 상품에 사진이 없으면 사진 있는 다음 상품을 쓰고 한마디도 따라 바뀐다', () => {
  for (const productImageUrlSnapshot of [null, undefined, '', '  ']) {
    const feature = pickHomeFeature(
      round([item('a', 1, { productImageUrlSnapshot }), item('b', 2, { roundNote: null })]),
    );
    assert.equal(feature.productName, '상품 b');
    // 사진 속 상품에 한마디가 없으면 다른 상품의 한마디를 빌리지 않는다.
    assert.equal(feature.note, null);
  }
});

test('모두 사진이 없으면 첫 상품을 선 그림으로 보인다', () => {
  const noPhoto = { productImageUrlSnapshot: null };
  assert.deepEqual(pickHomeFeature(round([item('a', 1, noPhoto), item('b', 2, noPhoto)])), {
    productName: '상품 a',
    imageUrl: null,
    note: 'a 한마디',
  });
});

test('숨긴 상품은 대표로 쓰지 않고, 품절 상품은 살 수 있는 상품보다 뒤로 미룬다', () => {
  assert.equal(
    pickHomeFeature(round([item('a', 1, { status: 'HIDDEN' }), item('b', 2)])).productName,
    '상품 b',
  );
  assert.equal(
    pickHomeFeature(round([item('a', 1, { status: 'SOLD_OUT' }), item('b', 2)])).productName,
    '상품 b',
  );
  assert.equal(
    pickHomeFeature(round([item('a', 1, { status: 'SOLD_OUT' })])).productName,
    '상품 a',
  );
});

test('회차나 보이는 상품이 없으면 대표 상품이 없다', () => {
  assert.equal(pickHomeFeature(null), null);
  assert.equal(pickHomeFeature(round([])), null);
  assert.equal(pickHomeFeature(round([item('a', 1, { status: 'HIDDEN' })])), null);
});

test('한마디가 빈 글자면 카드를 뺀다', () => {
  for (const roundNote of [null, undefined, '', '   ']) {
    assert.equal(pickHomeFeature(round([item('a', 1, { roundNote })])).note, null);
  }
});

test('손글씨 카드 아래 글은 가게 이름을 알 때만 붙인다', () => {
  assert.equal(homeNoteSource('K9', '디어 오키드'), '디어 오키드 · K9 한마디');
  for (const storeName of [null, undefined, ' ']) {
    assert.equal(homeNoteSource('K9', storeName), 'K9 한마디');
  }
});
