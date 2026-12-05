import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const clientSource = await readFile(new URL('./_client.tsx', import.meta.url), 'utf8');
const source = await readFile(new URL('./_delivery-info-edit.tsx', import.meta.url), 'utf8');

test('주문 상세는 배송 정보 칸 안에서 회차 주문에만 배송지 변경을 그린다', () => {
  assert.match(clientSource, /import \{ DeliveryInfoEdit \} from '\.\/_delivery-info-edit';/);
  const start = clientSource.indexOf('{detail.isRoundOrder && (\n            <DeliveryInfoEdit');
  assert.notEqual(start, -1);
  const block = clientSource.slice(start, clientSource.indexOf('/>', start));
  // 최신 조회가 아니면 막도록 읽기 상태와 원본 응답, 다시 읽기를 넘긴다.
  assert.match(block, /order=\{order\}/);
  assert.match(block, /isStaleRead=\{isStaleRead\}/);
  assert.match(block, /refetch=\{refetch\}/);
  // 배송지 줄과 같은 칸(배송 방식·배송지·배송 예정일) 안에 있다.
  assert.ok(
    clientSource.lastIndexOf('배송지', start) > clientSource.lastIndexOf('배송 방식', start),
  );
});

test('배송지 변경 버튼은 서버가 허용하고 최신 조회일 때만 보인다', () => {
  assert.match(source, /const editable = readEditableDeliveryInfo\(order\);/);
  assert.match(
    source,
    /const canOpen = editable !== null && !isStaleRead && Boolean\(accessToken\);/,
  );
  assert.match(source, /\{form === null && canOpen && \([\s\S]*?\{DELIVERY_INFO_CHANGE_LABEL\}/);
  // 저장도 최신 조회가 아니면 막는다.
  assert.match(
    source,
    /if \(isStaleRead\) \{\s*setNotice\(\{ tone: 'error', text: ORDER_DETAIL_STALE_MESSAGE \}\);/,
  );
  assert.match(source, /disabled=\{busy \|\| isStaleRead\}/);
});

test('저장은 입력을 먼저 확인하고, API 응답을 확인한 뒤 주문을 다시 읽어 바뀐 것을 알린다', () => {
  const start = source.indexOf('async function handleSave');
  const handler = source.slice(start, source.indexOf('\n  return (\n', start));
  assert.ok(handler.length > 0);
  assert.ok(handler.indexOf('validateDeliveryInfoForm(form)') < handler.indexOf('fetch('));
  assert.match(handler, /\/orders\/\$\{orderId\}\/delivery-info/);
  assert.match(handler, /method: 'PATCH'/);
  assert.match(handler, /deliveryInfoChangeFailureMessage\(response\.status, body\)/);
  // 마감 거절은 최신 주문을 다시 읽어 버튼을 숨긴다.
  assert.match(handler, /response\.status === 409[\s\S]*?refetch\(\)/);
  assert.match(handler, /readDeliveryInfoChangeResponse\(body, \{ orderId, request \}\)/);
  assert.ok(handler.indexOf('await refetch()') < handler.indexOf('DELIVERY_INFO_CHANGED_MESSAGE'));
});

test('입력칸은 결제 화면과 같은 칸을 받고 오류를 입력칸에 잇는다', () => {
  for (const label of [
    '주소',
    '상세 주소',
    '우편번호',
    '배송 연락처 (받는 분 휴대폰)',
    '요청사항 (선택)',
  ]) {
    assert.match(source, new RegExp(`label="${label.replace(/[()]/g, '\\$&')}"`));
  }
  assert.match(source, /aria-invalid=\{errors\.address \? true : undefined\}/);
  assert.match(source, /aria-describedby=\{describedBy\}/);
  // 글자 크기는 15px(text-sm) 아래로 내리지 않는다.
  assert.doesNotMatch(source, /text-xs|fontSize: 1[0-4]\b/);
});
