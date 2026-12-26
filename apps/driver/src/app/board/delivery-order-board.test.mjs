import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8').catch(() => '');
const boardSource = await read('./_client.tsx');
const mapSource = await read('../map/page.tsx');
const reorderSource = await read('./_components/DeliveryReorder.tsx');
const logoutSource = await read('../profile/logout-button.tsx');
const providersSource = await read('../providers.tsx');

test('배송 중 탭의 목록과 "다음 배송지"는 정한 순서를 따르고, 최신 목록일 때만 빠진 주문을 지운다', () => {
  assert.match(
    boardSource,
    /useDeliveryOrder\(\s*session\?\.user\.id,\s*batchListFresh \? \[\.\.\.deliveringIds\] : null,?\s*\)/,
  );
  assert.match(
    boardSource,
    /const deliveringInOrder = arrangeDeliveries\(delivering, savedOrder\);/,
  );
  assert.match(boardSource, /const orders = tab === 'preparing' \? preparing : deliveringInOrder;/);
});

test('지도 탭의 배송 중 목록과 "다음 배송지"도 같은 순서를 따른다', () => {
  assert.match(
    mapSource,
    /arrangeDeliveries\(\s*stops\.filter\(\(order\) => order\.status === 'DELIVERING'\),\s*savedOrder,?\s*\)/,
  );
  assert.match(mapSource, /const nextStop = pickNextDeliveryStop\(sorted, uploadingIds\)/);
  // 이전 목록을 보이는 중이거나 다시 읽는 중이면 순서에서 아무것도 지우지 않는다.
  assert.match(
    mapSource,
    /const listFresh =\s*hasSuccessfulRead && !authRequired && error === null && !loading && !refreshing;/,
  );
});

test('순서 바꾸기는 끌지 않고 한 곳을 고른 뒤 아래 고정 버튼으로 옮긴다', () => {
  for (const label of ['맨 위로', '위로', '아래로']) {
    assert.ok(reorderSource.includes(`label="${label}"`), label);
  }
  assert.match(reorderSource, /type="radio"/);
  assert.match(reorderSource, /<fieldset/);
  // 옮긴 자리를 화면 읽기 프로그램에 알린다. 끝에 닿아도 버튼이 초점을 잃지 않게 disabled를 쓰지 않는다.
  assert.match(reorderSource, /role="status"/);
  assert.match(reorderSource, /aria-disabled=/);
  assert.doesNotMatch(reorderSource, /draggable|onDrag|onPointerMove|onTouchMove/);
  assert.match(reorderSource, /다른 기기에서는 보이지 않아요/);
});

test('로그아웃하면 순서를 지우고, 세션 만료로 끝난 로그아웃은 지우지 않는다', () => {
  assert.match(logoutSource, /onSubmit=\{\(\) => \{[^}]*clearDeliveryOrder\(\);/);
  assert.doesNotMatch(providersSource, /clearDeliveryOrder/);
});
