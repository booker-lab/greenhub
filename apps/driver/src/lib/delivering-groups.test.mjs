import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { groupDeliveringOrders, takeDeliveringFirstScreen } from './delivering-groups.ts';

const boardSource = await readFile(new URL('../app/board/_client.tsx', import.meta.url), 'utf8');

const order = (id, status = 'DELIVERING') => ({ id, status });
const ids = (list) => list.map((o) => o.id);

test('보류가 아닌 첫 배송 중 주문이 다음 배송지이고 나머지 순서는 응답 순서 그대로다', () => {
  const groups = groupDeliveringOrders([
    order('h1', 'DELIVERY_HELD'),
    order('d1'),
    order('d2'),
    order('h2', 'DELIVERY_HELD'),
    order('d3'),
  ]);
  assert.equal(groups.next?.id, 'd1');
  assert.deepEqual(ids(groups.rest), ['d2', 'd3']);
  assert.deepEqual(ids(groups.held), ['h1', 'h2']);
});

test('보류만 있으면 다음 배송지가 없고 보류 묶음만 남는다', () => {
  const groups = groupDeliveringOrders([order('h1', 'DELIVERY_HELD')]);
  assert.equal(groups.next, undefined);
  assert.deepEqual(groups.rest, []);
  assert.deepEqual(ids(groups.held), ['h1']);
  const empty = groupDeliveringOrders([]);
  assert.equal(empty.next, undefined);
  assert.deepEqual([empty.rest, empty.held], [[], []]);
});

const many = (prefix, count, status) =>
  Array.from({ length: count }, (_, i) => order(`${prefix}-${i}`, status));

test('보류 묶음은 첫 화면 행 수를 배송할 주문과 따로 센다', () => {
  const groups = groupDeliveringOrders([...many('d', 8), ...many('h', 7, 'DELIVERY_HELD')]);
  const shown = takeDeliveringFirstScreen(groups, 5);
  assert.equal(shown.next?.id, 'd-0');
  // 보류 7행이 있어도 배송할 주문(다음 배송지 제외) 5행이 그대로 보인다.
  assert.equal(shown.rest.length, 5);
  assert.equal(shown.held.length, 5);
  // 가려진 행: 배송할 주문 7-5=2, 보류 7-5=2.
  assert.equal(shown.hidden, 4);
});

test('사진이 올라가기를 기다리는 주문은 다음 배송지에서 빠지고 따로 묶인다', () => {
  const uploading = new Set(['d1', 'h1']);
  const groups = groupDeliveringOrders(
    [order('d1'), order('d2'), order('h1', 'DELIVERY_HELD'), order('d3')],
    uploading,
  );
  assert.equal(groups.next?.id, 'd2');
  assert.deepEqual(ids(groups.rest), ['d3']);
  assert.deepEqual(ids(groups.uploading), ['d1']);
  // 보류된 주문은 사진이 남아 있어도 보류 묶음이다.
  assert.deepEqual(ids(groups.held), ['h1']);

  // 모두 찍었으면 다음 배송지가 없다.
  const done = groupDeliveringOrders([order('d1')], uploading);
  assert.equal(done.next, undefined);
  assert.deepEqual(ids(done.uploading), ['d1']);
});

test('사진 올리는 중 묶음도 첫 화면 행 수를 따로 센다', () => {
  const orders = [...many('d', 3), ...many('u', 7)];
  const groups = groupDeliveringOrders(orders, new Set(many('u', 7).map((o) => o.id)));
  const shown = takeDeliveringFirstScreen(groups, 5);
  assert.equal(shown.rest.length, 2);
  assert.equal(shown.uploading.length, 5);
  assert.equal(shown.hidden, 2);
});

test('전체가 첫 화면 행 수 이하면 더 보기가 없다', () => {
  const shown = takeDeliveringFirstScreen(
    groupDeliveringOrders([order('d1'), order('d2'), order('h1', 'DELIVERY_HELD')]),
    5,
  );
  assert.equal(shown.hidden, 0);
  assert.deepEqual(ids(shown.rest), ['d2']);
  assert.deepEqual(ids(shown.held), ['h1']);
});

test('배송 중 탭은 보류가 있을 때 묶음 제목에 건수를 쓰고 묶음 판단을 순수 함수에 맡긴다', () => {
  assert.match(boardSource, /groupDeliveringOrders\(orders, uploadingIds\)/);
  assert.match(boardSource, /title="사진 올리는 중"/);
  assert.match(boardSource, /title="배송할 주문"/);
  assert.match(boardSource, /title="보류"\s+total=\{delivering\.held\.length\}/);
  // 더 보기는 가려진 행이 있는 묶음 끝에 그 묶음의 가려진 수로 둔다(보류 묶음 밑 하나로 두지 않는다).
  assert.match(boardSource, /footer=\{<ShowMoreButton hidden=\{restHidden\}/);
  assert.match(boardSource, /footer=\{<ShowMoreButton hidden=\{heldHidden\}/);
});
