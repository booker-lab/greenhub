import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as form from './delivery-hold-form.ts';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const modalSource = await read('../[orderId]/_components/DeliveryHoldModal.tsx');
const detailSource = await read('../[orderId]/order-detail.tsx');
const noticeSource = await read('../../../../../consumer/src/lib/order-delivery-hold-notice.ts');

const next = (current, reasonCode) => form.holdMessageAfterReasonChange({ current, reasonCode });

test('유형을 고르면 문장을 채우고, 고치지 않은 문장은 유형을 바꾸면 따라 바뀐다', () => {
  for (const reason of form.DRIVER_HOLD_REASONS) {
    assert.ok(form.HOLD_REASON_MESSAGES[reason].length > 0, reason);
    assert.equal(next('', reason), form.HOLD_REASON_MESSAGES[reason]);
    assert.equal(next('  ', reason), form.HOLD_REASON_MESSAGES[reason]);
  }
  assert.equal(
    next(form.HOLD_REASON_MESSAGES.WEATHER, 'ADDRESS_ISSUE'),
    form.HOLD_REASON_MESSAGES.ADDRESS_ISSUE,
  );
});

test('직접 고친 글은 유형을 바꿔도 덮어쓰지 않는다', () => {
  const edited = `${form.HOLD_REASON_MESSAGES.WEATHER} 오후 3시에 다시 갈게요.`;
  for (const text of [edited, '눈이 많이 와서요']) {
    assert.equal(next(text, 'ACCESS_UNAVAILABLE'), text);
  }
});

test('문장은 고객 화면의 고정 문구를 되풀이하지 않고, 하지 않은 일이나 재배송비·날짜를 말하지 않는다', () => {
  const messages = Object.values(form.HOLD_REASON_MESSAGES);
  assert.equal(new Set(messages).size, messages.length);
  const fixed = [...noticeSource.matchAll(/(?:sentence|title): '([^']+)'/g)].map((m) => m[1]);
  assert.ok(fixed.length >= 10);
  for (const message of messages) {
    assert.ok(message.length <= 60, `${message.length}자: ${message}`);
    // 고정 문구가 이미 알리는 "왜 못 했는지"를 다시 쓰지 않는다.
    assert.doesNotMatch(message, /못했|미뤘|파손|거부|닿지 않|재배송비|결제|환불/);
    // 기사가 했는지 알 수 없는 일과 정하지 않은 날짜를 적지 않는다.
    assert.doesNotMatch(message, /전화드|전화했|연락드렸|문자|방문했|기다렸|내일|오늘|\d/);
    for (const line of fixed) assert.ok(!message.includes(line) && !line.includes(message));
  }
});

test('보류 창은 유형을 고를 때 문장을 채운다', () => {
  const at = modalSource.indexOf('function changeReason(');
  const block = modalSource.slice(at, modalSource.indexOf('\n  }\n', at));
  assert.match(
    block,
    /setReasonMessage\(holdMessageAfterReasonChange\(\{ current: reasonMessage, reasonCode: next \}\)\)/,
  );
});

test('저장되지 않았거나 확인하지 못했으면 적은 내용을 남기고, 권한 상실·주문 없음·저장 확인은 비운다', () => {
  const submit = modalSource.slice(modalSource.indexOf('async function submit()'));
  const before = (marker) => {
    const at = submit.indexOf(marker);
    assert.ok(at !== -1, marker);
    return submit.slice(Math.max(0, at - 160), at);
  };
  // 결과를 모르는 네 갈래(그 밖의 거절, 읽을 수 없는 응답, 어긋난 응답, 연결 끊김).
  const parts = submit.split('setError(HOLD_UNCERTAIN_CONVERGENCE_MESSAGE);');
  assert.equal(parts.length, 5);
  for (const part of parts.slice(0, -1)) {
    assert.doesNotMatch(part.slice(-120), /resetHoldFormFields\(\)/);
  }
  const conflict = submit.slice(submit.indexOf("recovery === 'STATE_CONFLICT'"));
  assert.doesNotMatch(conflict.slice(0, conflict.indexOf('return;')), /resetHoldFormFields\(\)/);
  assert.match(before("setError('주문을 찾을 수 없어요.')"), /resetHoldFormFields\(\)/);
  assert.equal(submit.split("resetHoldFormFields();\n          setError('로그인 정보를").length, 3);
});

test('남긴 내용은 보류로 바뀐 것을 확인하면 창이 닫혀 있어도 비운다', () => {
  const at = modalSource.indexOf('}, [opened, orderStatus]);');
  const block = modalSource.slice(modalSource.lastIndexOf('useEffect(', at), at);
  assert.match(
    block,
    /if \(isHoldCommandAllowedStatus\(orderStatus\)\) return;\s*resetHoldFormFields\(\);/,
  );
});

test('보류되지 않은 것을 확인하면 적은 내용이 남아 있다고 알린다', () => {
  assert.match(form.HOLD_NOT_SAVED_MESSAGE ?? '', /남아 있어요/);
  const at = detailSource.indexOf('onUncertainConvergence={');
  const block = detailSource.slice(at, detailSource.indexOf('onAuthorityLoss={', at));
  assert.match(block, /'NOT_APPLIED'/);
  assert.match(block, /HOLD_NOT_SAVED_MESSAGE/);
  assert.doesNotMatch(block, /apiFetch|method: 'PATCH'/);
});
