import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  classifyDriverOrderCommandError,
  isDriverOrderCommandAllowed,
  isDriverTerminalCommandStatus,
  readDriverOrderErrorCode,
  resolveDriverStatusCommandReadback,
  resolveDriverStatusReadbackNotice,
  shouldPreserveDriverOrderOnReadError,
} from '../_lib/driver-order-detail.ts';

// DRIVER-DETAIL-COMMAND-INFLIGHT-STALE-GUARD-01 focused regression.
// Driver 주문 상세 command의 UX 안전계약만 검증한다:
// ref 기반 in-flight guard, CTA disabled normalization, HoldModal stale guard,
// 403/409 convergence, readback uncertainty no-resend.
// photo flow·server·FSM·board refresh 계약은 건드리지 않는다.
const detailSource = await readFile(new URL('./order-detail.tsx', import.meta.url), 'utf8');
const helperSource = await readFile(
  new URL('../_lib/driver-order-detail.ts', import.meta.url),
  'utf8',
);
const holdModalSource = await readFile(
  new URL('./_components/DeliveryHoldModal.tsx', import.meta.url),
  'utf8',
);
const confirmDialogSource = await readFile(
  new URL('./_components/StatusConfirmDialog.tsx', import.meta.url),
  'utf8',
);

const CONVERGENCE_MESSAGE = '이미 상태가 바뀌었을 수 있어요. 최신 상태를 다시 확인할게요.';

// 수렴 메시지는 상수로 단일 정의되어 양 경로에서 공유된다.
test('수렴 메시지는 단일 상수로 정의된다', () => {
  assert.match(
    holdModalSource,
    /HOLD_STALE_CONVERGENCE_MESSAGE =\s*\n\s*'이미 상태가 바뀌었을 수 있어요\. 최신 상태를 다시 확인할게요\.'/,
  );
  assert.match(detailSource, new RegExp(CONVERGENCE_MESSAGE.replace(/\./g, '\\.')));
});

// A. 빠른 double-submit → PATCH 1회: ref 기반 in-flight guard가 dispatch authority다.
test('A. updateStatus는 ref 기반 in-flight guard로 double-submit PATCH를 차단한다', () => {
  assert.match(detailSource, /const inFlightRef = useRef\(false\)/);
  const fnAt = detailSource.indexOf('async function updateStatus');
  assert.ok(fnAt !== -1, 'updateStatus가 있어야 한다');
  const guardAt = detailSource.indexOf('if (inFlightRef.current) return', fnAt);
  const armAt = detailSource.indexOf('inFlightRef.current = true', fnAt);
  const patchAt = detailSource.indexOf("method: 'PATCH'", fnAt);
  const releaseAt = detailSource.indexOf('inFlightRef.current = false', fnAt);
  assert.ok(guardAt !== -1 && armAt !== -1 && patchAt !== -1 && releaseAt !== -1);
  // guard → arm → PATCH 순서: 동일 frame 두 번째 호출은 dispatch 전에 복귀한다.
  assert.ok(guardAt < armAt, 'guard가 arm보다 먼저다');
  assert.ok(armAt < patchAt, 'arm이 PATCH dispatch보다 먼저다');
  // 해제는 finally에서만: 모든 종료 경로가 여기를 거친다.
  const finallyAt = detailSource.indexOf('} finally {', fnAt);
  assert.ok(finallyAt !== -1 && finallyAt < releaseAt, 'in-flight 해제는 finally에서 한다');
  assert.match(detailSource, /모든 종료 경로에서 in-flight를 해제한다/);
});

// B. loading 중 CTA → disabled: 모든 status mutation CTA가 명시적으로 disabled다.
test('B. PATCH dispatch CTA는 loading 중 명시적으로 disabled다', () => {
  const buttons = detailSource
    .split('<AppButton')
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf('</AppButton>')));
  // 배송 완료는 바로 dispatch하고, 배송 재개·수거 완료/배송 시작은 확인 창을 연다(D-02).
  const dispatchButtons = buttons.filter(
    (chunk) =>
      (chunk.includes('updateStatus(') || chunk.includes('openStatusConfirm(')) &&
      chunk.includes('onClick'),
  );
  assert.ok(
    dispatchButtons.length >= 4,
    `dispatch 버튼이 4개 이상이어야 한다 (${dispatchButtons.length})`,
  );
  for (const chunk of dispatchButtons) {
    // 배송 재개·수거 완료/배송 시작은 이 주문 사진이 대기열에 있어도 꺼진다(Y3, 아래 테스트).
    assert.match(
      chunk,
      /disabled=\{loading \|\| !commandsAllowed( \|\| pendingPhoto !== null)?\}/,
      'dispatch CTA는 disabled={loading || !commandsAllowed}여야 한다',
    );
  }
  // 거점 사진 버튼(비-PATCH)은 기존 fail-closed disabled를 유지한다.
  const hubPhoto = buttons.find(
    (chunk) => chunk.includes('/photo`') && chunk.includes('router.push'),
  );
  assert.ok(hubPhoto, '거점 사진 버튼이 유지되어야 한다');
  assert.match(hubPhoto, /disabled=\{!commandsAllowed\}/);
  // 회차 직배송 사진 버튼은 최신 조회만 실패한 때(신호 없음)에도 열고, 이 주문 사진이 대기열에 있으면 끈다.
  const roundDirectPhoto = buttons.find((chunk) => chunk.includes('openPhotoHref('));
  assert.ok(roundDirectPhoto);
  assert.match(roundDirectPhoto, /disabled=\{!photoAllowed \|\| pendingPhoto !== null\}/);
});

// Y3: 이 주문 완료 사진이 대기열에 있으면 보류 버튼도 꺼진다(대기 사진이 상태 충돌로 멈추지 않게).
test('보류 버튼은 이 주문 사진이 업로드 대기열에 있으면 꺼진다', () => {
  const holdAt = detailSource.indexOf('onClick={() => setHoldOpened(true)}');
  assert.ok(holdAt !== -1);
  const chunk = detailSource.slice(detailSource.lastIndexOf('<button', holdAt), holdAt);
  assert.match(chunk, /disabled=\{loading \|\| !commandsAllowed \|\| pendingPhoto !== null\}/);
});

// Y3: 예전 배송 사진이 대기열에 있으면 다시 배송을 시작하지 않는다(그 사진이 새 배송을 완료하지 않게).
test('배송 재개·수거 완료/배송 시작은 이 주문 사진이 업로드 대기열에 있으면 꺼지고 확인 창도 열지 않는다', () => {
  const buttons = detailSource
    .split('<AppButton')
    .slice(1)
    .map((chunk) => chunk.slice(0, chunk.indexOf('</AppButton>')));
  const startButtons = buttons.filter(
    (chunk) =>
      chunk.includes("openStatusConfirm('RESUME')") || chunk.includes("openStatusConfirm('START')"),
  );
  assert.equal(startButtons.length, 3);
  for (const chunk of startButtons) {
    assert.match(chunk, /disabled=\{loading \|\| !commandsAllowed \|\| pendingPhoto !== null\}/);
  }
  assert.match(
    detailSource,
    /const openStatusConfirm = \(kind: DriverStatusConfirmKind\) => \{\n\s*if \(loading \|\| !commandsAllowed \|\| pendingPhoto !== null\) return;/,
  );
});

test('최신 상세가 보류·수거 대기로 보이면 대기 중인 예전 사진을 멈춘다(보내는 중 판정은 실행기가 한다)', () => {
  assert.match(
    detailSource,
    /const staleReadSettled =\n\s*readError === null && readbackWarning === null && !readLoading && !readRefreshing;/,
  );
  const effectAt = detailSource.indexOf('void failStalePendingPhoto(staleUserId, orderId);');
  assert.ok(effectAt !== -1);
  const effect = detailSource.slice(
    detailSource.lastIndexOf('useEffect(() => {', effectAt),
    effectAt,
  );
  assert.match(effect, /!staleReadSettled/);
  assert.match(
    effect,
    /pendingPhotoState === 'failed' \|\| !isPendingPhotoStaleForOrderStatus\(staleOrderStatus\)/,
  );
});

// C. HoldModal double-submit → PATCH 1회: 로컬 submittingRef guard.
test('C. HoldModal은 submittingRef guard로 double-submit PATCH를 차단한다', () => {
  assert.match(holdModalSource, /const submittingRef = useRef\(false\)/);
  const fnAt = holdModalSource.indexOf('async function submit');
  assert.ok(fnAt !== -1, 'submit이 있어야 한다');
  const guardAt = holdModalSource.indexOf('if (submittingRef.current) return', fnAt);
  const armAt = holdModalSource.indexOf('submittingRef.current = true', fnAt);
  const patchAt = holdModalSource.indexOf("method: 'PATCH'", fnAt);
  const releaseAt = holdModalSource.indexOf('submittingRef.current = false', fnAt);
  assert.ok(guardAt !== -1 && armAt !== -1 && patchAt !== -1 && releaseAt !== -1);
  assert.ok(guardAt < patchAt, 'guard가 PATCH dispatch보다 먼저다');
  assert.ok(armAt < patchAt, 'arm이 PATCH dispatch보다 먼저다');
  const finallyAt = holdModalSource.indexOf('} finally {', fnAt);
  assert.ok(finallyAt !== -1 && finallyAt < releaseAt, 'submitting 해제는 finally에서 한다');
  // 저장 버튼도 명시적으로 disabled다.
  assert.match(holdModalSource, />\s*보류하기\s*</);
  assert.match(
    holdModalSource,
    /onClick=\{submit\}\s*loading=\{loading\}\s*disabled=\{loading \|\| statusRead !== 'known' \|\| responsibilityFeeHint !== null\}/,
  );
});

test('보류가 거절되면 최신 상태를 읽을 때까지 저장을 막고 적은 내용은 남긴다', () => {
  // 읽는 중·읽지 못함·미확인 경고 중에는 parent가 known을 주지 않는다.
  assert.match(
    detailSource,
    /statusRead=\{readRefreshing \? 'reading' : commandsAllowed \? 'known' : 'failed'\}/,
  );
  const fnAt = holdModalSource.indexOf('async function submit');
  const guardAt = holdModalSource.indexOf("if (statusRead !== 'known') return;", fnAt);
  assert.ok(guardAt !== -1 && guardAt < holdModalSource.indexOf("method: 'PATCH'", fnAt));
  const conflictAt = holdModalSource.indexOf("if (recovery === 'STATE_CONFLICT')", fnAt);
  const conflictBlock = holdModalSource.slice(
    conflictAt,
    holdModalSource.indexOf("if (recovery === 'NOT_FOUND')", conflictAt),
  );
  assert.doesNotMatch(conflictBlock, /resetHoldFormFields/);
});

test('보류는 누른 때 배송표에 표시하고, 분명히 거절되면 떼고, 받아들여지면 결과까지 적는다', () => {
  const fnAt = holdModalSource.indexOf('async function submit');
  const at = (text) => {
    const found = holdModalSource.indexOf(text, fnAt);
    assert.ok(found > fnAt, text);
    return found;
  };
  // 보내기 전에 표시하고, 4xx는 갈래를 나누기 전에 뗀다. 결과를 모르는 갈래는 표시를 건드리지 않는다.
  assert.ok(at("onHold?.('sent', sentAt);") < at("method: 'PATCH'"));
  assert.ok(at("if (response.status < 500) onHold?.('rejected', sentAt);") < at('response.status === 401'));
  assert.ok(at("result.status !== 'DELIVERY_HELD'") < at("onHold?.('saved', sentAt);"));
  assert.equal(holdModalSource.match(/onHold\?\.\(/g).length, 3);
  assert.match(detailSource, /markSheetHold\(session\.user\.id, orderId, step, at\)/);
});

test('배송 재개는 누른 때 배송표에 적고, 거절되면 되돌리고, 받아들여지면 보류 표시를 뗀다', () => {
  const fnAt = detailSource.indexOf("noteResume('sent');");
  const at = (text) => {
    const found = detailSource.indexOf(text, fnAt);
    assert.ok(found !== -1, text);
    return found;
  };
  assert.ok(fnAt < at("method: 'PATCH'"));
  assert.ok(at("if (!res.ok && res.status < 500) noteResume('rejected');") < at('if (!isCommandCurrent()) return;'));
  assert.ok(at('if (!isDriverOrderStatusAck(result, orderId, status))') < at("noteResume('saved');"));
  assert.match(detailSource, /if \(status === 'DELIVERING' && userId\) markSheetResume\(userId, orderId, step, sentAt\);/);
});

// D. modal open 뒤 order status 변경 → stale payload dispatch 0회.
test('D. HoldModal은 open 뒤 authority 이동 시 stale payload를 dispatch하지 않는다', () => {
  // 최소 prop으로 현재 order status를 전달받는다.
  assert.match(holdModalSource, /orderStatus: string/);
  assert.match(detailSource, /orderStatus=\{order\.status\}/);
  // 허용 범위는 PREPARING·DELIVERING뿐이다.
  const allowedLiteral = holdModalSource.match(/HOLD_COMMAND_ALLOWED_STATUSES = \[([^\]]*)\]/);
  assert.ok(allowedLiteral, '허용 상태 literal이 있어야 한다');
  assert.match(allowedLiteral[1], /'PREPARING'/);
  assert.match(allowedLiteral[1], /'DELIVERING'/);
  assert.doesNotMatch(allowedLiteral[1], /DELIVERED|DELIVERY_HELD|HUB_ARRIVED/);
  // submit 경로: stale 판정이 PATCH dispatch보다 먼저다.
  const fnAt = holdModalSource.indexOf('async function submit');
  const staleAt = holdModalSource.indexOf('isHoldCommandAllowedStatus(orderStatus)', fnAt);
  const patchAt = holdModalSource.indexOf("method: 'PATCH'", fnAt);
  assert.ok(staleAt !== -1 && staleAt < patchAt, 'stale guard가 dispatch보다 먼저다');
  const staleBlock = holdModalSource.slice(staleAt, patchAt);
  assert.match(staleBlock, /setError\(HOLD_STALE_CONVERGENCE_MESSAGE\)/);
  assert.match(staleBlock, /onConvergence\?\.\(\)/);
  assert.match(staleBlock, /onClose\(\)/);
  // open 중 authority 이탈을 감시하는 effect: reset 후 닫는다.
  assert.match(holdModalSource, /\[opened, orderStatus\]/);
  const effectAt = holdModalSource.indexOf('[opened, orderStatus]');
  const effectBlock = holdModalSource.slice(Math.max(0, effectAt - 600), effectAt);
  assert.match(effectBlock, /isHoldCommandAllowedStatus\(orderStatus\)/);
  assert.match(effectBlock, /resetHoldFormFields\(\)/);
  assert.match(effectBlock, /onClose\(\)/);
});

// E. error-code aware convergence: 401/AUTHORITY → auth-loss, STATE → GET 수렴, 자동 재전송 0회.
test('E. error-code aware command는 authority/state를 구분해 수렴하며 자동 재전송하지 않는다', () => {
  // pure: 401 → AUTHORITY_LOSS, 403 AUTHORITY → AUTHORITY_LOSS, 403 STATE → STATE_CONFLICT.
  assert.equal(classifyDriverOrderCommandError({ status: 401, code: null }), 'AUTHORITY_LOSS');
  assert.equal(
    classifyDriverOrderCommandError({ status: 403, code: 'DRIVER_ORDER_AUTHORITY_DENIED' }),
    'AUTHORITY_LOSS',
  );
  assert.equal(
    classifyDriverOrderCommandError({ status: 403, code: 'DRIVER_ORDER_STATE_CONFLICT' }),
    'STATE_CONFLICT',
  );
  assert.equal(
    classifyDriverOrderCommandError({ status: 409, code: 'DRIVER_ORDER_STATE_CONFLICT' }),
    'STATE_CONFLICT',
  );
  assert.equal(classifyDriverOrderCommandError({ status: 403, code: null }), 'AUTHORITY_LOSS');
  // detail: 401 분기가 먼저 clear + AUTH_ERROR + return이며 PATCH를 추가 호출하지 않는다.
  const auth401At = detailSource.indexOf('if (res.status === 401)');
  assert.ok(auth401At !== -1, 'detail 401 auth-loss 분기가 있어야 한다');
  const auth401Block = detailSource.slice(auth401At, auth401At + 600);
  assert.match(auth401Block, /hasOrderRef\.current = false/);
  assert.match(auth401Block, /setOrder\(null\)/);
  assert.match(auth401Block, /kind: 'AUTH_ERROR'/);
  assert.match(auth401Block, /return;/);
  assert.doesNotMatch(auth401Block, /method: 'PATCH'/);
  // detail: error-code aware classifier로 AUTHORITY_LOSS/STATE_CONFLICT/NOT_FOUND를 구분한다.
  assert.match(detailSource, /readDriverOrderCommandErrorCodeFromResponse\(res\)/);
  assert.match(detailSource, /classifyDriverOrderCommandError\(\{/);
  assert.match(detailSource, /recovery === 'AUTHORITY_LOSS'/);
  assert.match(detailSource, /recovery === 'STATE_CONFLICT'/);
  assert.match(detailSource, /recovery === 'NOT_FOUND'/);
  // detail: STATE_CONFLICT 분기가 readDetail 수렴 + return이며 PATCH를 추가 호출하지 않는다.
  const branchAt = detailSource.indexOf("recovery === 'STATE_CONFLICT'");
  assert.ok(branchAt !== -1, 'STATE_CONFLICT 분기가 있어야 한다');
  const branchBlock = detailSource.slice(branchAt, branchAt + 700);
  assert.match(branchBlock, new RegExp(CONVERGENCE_MESSAGE.replace(/\./g, '\\.')));
  assert.match(branchBlock, /await readDetail\(token\)/);
  assert.match(branchBlock, /return;/);
  assert.doesNotMatch(branchBlock, /method: 'PATCH'/);
  // 구 status-only 직접 분기는 남지 않는다.
  assert.doesNotMatch(detailSource, /isDriverOrderCommandAuthLoss\(res\.status\)/);
  assert.doesNotMatch(detailSource, /if \(res\.status === 409\)/);
  // modal: AUTHORITY_LOSS는 stale convergence로 오분류하지 않고 authority 경로로 보낸다.
  assert.match(holdModalSource, /recovery === 'AUTHORITY_LOSS'/);
  assert.match(holdModalSource, /onAuthorityLoss\?\.\(\)/);
  // modal: STATE_CONFLICT는 authority loss로 오분류하지 않고 stale convergence로 보낸다.
  assert.match(holdModalSource, /recovery === 'STATE_CONFLICT'/);
  const modalBranchAt = holdModalSource.indexOf("recovery === 'STATE_CONFLICT'");
  assert.ok(modalBranchAt !== -1, 'modal STATE_CONFLICT 분기가 있어야 한다');
  const modalBranchBlock = holdModalSource.slice(modalBranchAt, modalBranchAt + 600);
  assert.match(modalBranchBlock, /setError\(HOLD_STALE_CONVERGENCE_MESSAGE\)/);
  assert.match(modalBranchBlock, /onConvergence\?\.\(\)/);
  assert.match(modalBranchBlock, /return;/);
  assert.doesNotMatch(modalBranchBlock, /method: 'PATCH'/);
  // 일반적인 "실패했으니 다시 제출" 메시지로 처리하지 않는다.
  assert.doesNotMatch(modalBranchBlock, /다시 시도/);
  // 자동 재전송 타이머가 없다.
  assert.doesNotMatch(detailSource, /setTimeout\(updateStatus/);
  assert.doesNotMatch(detailSource, /setInterval/);
  assert.doesNotMatch(holdModalSource, /setTimeout\(submit/);
  assert.doesNotMatch(holdModalSource, /setInterval/);
  // parent는 modal 수렴 요청을 authoritative GET에 연결한다.
  assert.match(detailSource, /onConvergence=\{/);
  // parent는 modal authority-loss를 order clear + AUTH_ERROR + close로 수렴한다.
  assert.match(detailSource, /onAuthorityLoss=\{/);
  assert.match(holdModalSource, /onAuthorityLoss\?:/);
});

// F. ACK success + authoritative reread failure → PATCH 추가 호출 0회·warning·command disabled.
test('F. readback 불확실성은 PATCH 재호출 없이 warning과 fail-closed를 유지한다', () => {
  // detail의 PATCH는 status 전환 1회뿐이다.
  const patchCount = (detailSource.match(/method: 'PATCH'/g) ?? []).length;
  assert.equal(patchCount, 1, 'detail PATCH는 상태 전환 1회뿐이다');
  assert.match(detailSource, /readbackWarning/);
  assert.match(detailSource, /처리는 됐지만 최신 상태를 아직 확인하지 못했어요/);
  assert.match(detailSource, />\s*상태 확인\s*</);
  // readbackWarning 존재 시 command가 fail-closed된다.
  assert.match(detailSource, /hasReadbackWarning: readbackWarning !== null/);
  // 이전 order를 최신이라고 주장하지 않는다: local 합성 없이 fresh GET으로만 수렴.
  assert.match(detailSource, /setOrder\(fresh\)/);
  assert.doesNotMatch(detailSource, /setOrder\(\{\s*\.\.\.order/);
});

// G. terminal ACK + reread loss → 기존 board convergence 계약 유지.
test('G. terminal ACK 뒤 readback loss에서도 board navigation 계약이 유지된다', () => {
  assert.match(
    detailSource,
    /const isTerminal = status === 'DELIVERED' \|\| status === 'HUB_ARRIVED'/,
  );
  assert.match(detailSource, /terminal은 board가 fresh fetch하므로 navigation 계약을 유지한다/);
  assert.match(detailSource, /goToList\('\/board\?tab=delivering'\)/);
  // detail에 머물도록 바꾸지 않는다: terminal 분기에 return이 끼어들지 않는다.
  const terminalAt = detailSource.indexOf('} else if (isTerminal) {');
  assert.ok(terminalAt !== -1);
  const terminalBlock = detailSource.slice(terminalAt, terminalAt + 200);
  assert.doesNotMatch(terminalBlock, /return;/);
});

// 기존 안전계약 회귀 없음: commandsAllowed·ACK 검증·authoritative reread.
test('기존 command 안전계약이 유지된다', () => {
  assert.match(detailSource, /isDriverOrderCommandAllowed\(\{/);
  assert.match(detailSource, /isDriverOrderStatusAck\(result,\s*orderId,\s*status\)/);
  assert.match(detailSource, /\/driver\/orders\/\$\{encodeURIComponent\(orderId\)\}/);
  assert.match(holdModalSource, /result\.status !== 'DELIVERY_HELD'/);
  assert.match(holdModalSource, /onSaved\?\.\(\)/);
  // 성공 후 form reset.
  const successAt = holdModalSource.indexOf("result.status !== 'DELIVERY_HELD'");
  const successBlock = holdModalSource.slice(successAt, successAt + 500);
  assert.match(successBlock, /resetHoldFormFields\(\)/);
  assert.match(successBlock, /onClose\(\)/);
});

test('H1. STATUS uncertain constants exist without resend copy', () => {
  assert.match(detailSource, /STATUS_UNCERTAIN_CONVERGENCE_MESSAGE/);
  assert.match(detailSource, /STATUS_UNCERTAIN_READBACK_WARNING/);
  // 안내는 "명령" 같은 내부 말 없이 확인 중임과 "상태 확인" 하나만 권한다(D-14).
  assert.match(
    detailSource,
    /STATUS_UNCERTAIN_CONVERGENCE_MESSAGE = '처리됐는지 확인하는 중이에요\.'/,
  );
  assert.match(
    detailSource,
    /처리됐는지 아직 확인하지 못했어요\. 연결이 돌아오면 '상태 확인'을 눌러 주세요\./,
  );
  const constantsBlock = detailSource.slice(
    detailSource.indexOf('const STATUS_UNCERTAIN_CONVERGENCE_MESSAGE'),
    detailSource.indexOf('export default function OrderDetailPage'),
  );
  for (const literal of constantsBlock.match(/['"][^'"\n]*[가-힣][^'"\n]*['"]/g) ?? []) {
    assert.doesNotMatch(literal, /명령|서버|다시 시도/, literal);
  }
  assert.doesNotMatch(detailSource, /setTimeout\(updateStatus/);
  assert.doesNotMatch(detailSource, /setInterval/);
  const updateAt = detailSource.indexOf('async function updateStatus');
  const updateBlock = detailSource.slice(updateAt);
  assert.doesNotMatch(updateBlock, /color: 'red'/);
});

test('H2. STATUS F/G other 4xx-5xx converges with GET and no resend', () => {
  const fnAt = detailSource.indexOf('async function updateStatus');
  assert.ok(fnAt !== -1);
  const fgMarker = detailSource.indexOf('F/G:', fnAt);
  assert.ok(fgMarker !== -1);
  const fgBlock = detailSource.slice(fgMarker, fgMarker + 900);
  assert.match(fgBlock, /STATUS_UNCERTAIN_CONVERGENCE_MESSAGE/);
  assert.match(fgBlock, /setReadbackWarning\(STATUS_UNCERTAIN_READBACK_WARNING\)/);
  assert.match(fgBlock, /await readDetail\(token\)/);
  assert.match(fgBlock, /return;/);
  assert.doesNotMatch(fgBlock, /method: 'PATCH'/);
  assert.ok(
    fgBlock.indexOf('setReadbackWarning(STATUS_UNCERTAIN_READBACK_WARNING)') <
      fgBlock.indexOf('await readDetail(token)'),
  );
  const patchCount = (detailSource.match(/method: 'PATCH'/g) ?? []).length;
  assert.equal(patchCount, 1);
});

test('H3. STATUS B malformed JSON converges with GET and no resend', () => {
  const fnAt = detailSource.indexOf('async function updateStatus');
  const bMarker = detailSource.indexOf('malformed JSON', fnAt);
  assert.ok(bMarker !== -1);
  const bBlock = detailSource.slice(bMarker, bMarker + 900);
  assert.match(bBlock, /await res\.json\(\)/);
  assert.match(bBlock, /STATUS_UNCERTAIN_CONVERGENCE_MESSAGE/);
  assert.match(bBlock, /setReadbackWarning\(STATUS_UNCERTAIN_READBACK_WARNING\)/);
  assert.match(bBlock, /await readDetail\(token\)/);
  assert.match(bBlock, /return;/);
  assert.doesNotMatch(bBlock, /method: 'PATCH'/);
});

test('H4. STATUS C ACK mismatch converges with GET and no resend', () => {
  const fnAt = detailSource.indexOf('async function updateStatus');
  const cMarker = detailSource.indexOf('ACK orderId', fnAt);
  assert.ok(cMarker !== -1);
  const cBlock = detailSource.slice(cMarker, cMarker + 800);
  assert.match(cBlock, /isDriverOrderStatusAck\(result/);
  assert.match(cBlock, /STATUS_UNCERTAIN_CONVERGENCE_MESSAGE/);
  assert.match(cBlock, /setReadbackWarning\(STATUS_UNCERTAIN_READBACK_WARNING\)/);
  assert.match(cBlock, /await readDetail\(token\)/);
  assert.match(cBlock, /return;/);
  assert.doesNotMatch(cBlock, /method: 'PATCH'/);
});

test('H5. STATUS H network/timeout catch converges with GET without resend copy', () => {
  const fnAt = detailSource.indexOf('async function updateStatus');
  const hMarker = detailSource.indexOf('// H: network/transport', fnAt);
  assert.ok(hMarker !== -1);
  const catchAt = detailSource.lastIndexOf('} catch (cause: unknown) {', hMarker);
  assert.ok(catchAt !== -1 && catchAt > fnAt, 'H catch는 원인을 받아 시간 초과를 구분한다');
  const finallyAt = detailSource.indexOf('} finally {', hMarker);
  assert.ok(finallyAt !== -1);
  const hBlock = detailSource.slice(catchAt, finallyAt);
  assert.match(hBlock, /STATUS_UNCERTAIN_CONVERGENCE_MESSAGE/);
  assert.match(hBlock, /isApiTimeoutError\(cause\)/);
  assert.match(hBlock, /STATUS_TIMEOUT_CONVERGENCE_MESSAGE/);
  assert.match(hBlock, /setReadbackWarning\(STATUS_UNCERTAIN_READBACK_WARNING\)/);
  assert.match(hBlock, /await readDetail\(token\)/);
  assert.doesNotMatch(hBlock, /method: 'PATCH'/);
  assert.doesNotMatch(hBlock, /updateStatus\(/);
  assert.ok(
    hBlock.indexOf('setReadbackWarning(STATUS_UNCERTAIN_READBACK_WARNING)') <
      hBlock.indexOf('await readDetail(token)'),
  );
});

// T. 시간 초과 = 응답 불확실: in-flight 해제 + authoritative GET 결과로 성공/미반영/불명 수렴.
test('T1. 불확실 수렴 뒤 fresh GET 결과로 성공·미반영·불명을 판정한다', () => {
  const resolve = (requestedStatus, readback) =>
    resolveDriverStatusCommandReadback({ requestedStatus, readback });
  // 이미 전이됨 → 성공.
  assert.equal(resolve('DELIVERING', { kind: 'order', status: 'DELIVERING' }), 'APPLIED');
  // 상태 그대로 → 미반영(다시 눌러도 서버가 STATE_CONFLICT로 중복을 막는다).
  assert.equal(resolve('DELIVERING', { kind: 'order', status: 'PREPARING' }), 'NOT_APPLIED');
  assert.equal(resolve('DELIVERED', { kind: 'order', status: 'DELIVERING' }), 'NOT_APPLIED');
  // 완료 전이 뒤 상세 404 → 기사 범위 밖(목록으로 수렴).
  assert.equal(
    resolve('DELIVERED', { kind: 'error', errorKind: 'NOT_FOUND' }),
    'LEFT_DRIVER_SCOPE',
  );
  assert.equal(
    resolve('HUB_ARRIVED', { kind: 'error', errorKind: 'NOT_FOUND' }),
    'LEFT_DRIVER_SCOPE',
  );
  // 비완료 전이의 404, 조회 실패, 권한 상실, stale → 불명(fail-closed 유지).
  assert.equal(resolve('DELIVERING', { kind: 'error', errorKind: 'NOT_FOUND' }), 'UNKNOWN');
  assert.equal(resolve('DELIVERED', { kind: 'error', errorKind: 'FETCH_ERROR' }), 'UNKNOWN');
  assert.equal(resolve('DELIVERED', { kind: 'error', errorKind: 'AUTH_ERROR' }), 'UNKNOWN');
  assert.equal(resolve('DELIVERING', { kind: 'stale' }), 'UNKNOWN');
  assert.equal(isDriverTerminalCommandStatus('DELIVERED'), true);
  assert.equal(isDriverTerminalCommandStatus('HUB_ARRIVED'), true);
  assert.equal(isDriverTerminalCommandStatus('DELIVERING'), false);
});

test('T2. 모든 불확실 경로(B·C·F/G·H)는 GET 결과를 settleUncertainReadback으로 판정한다', () => {
  const fnAt = detailSource.indexOf('async function updateStatus');
  const updateBlock = detailSource.slice(fnAt);
  const settleCalls =
    updateBlock.match(/settleUncertainReadback\(await readDetail\(token\)\)/g) ?? [];
  assert.equal(settleCalls.length, 4, 'B·C·F/G·H 네 경로');
  // 맨 readDetail 대기로 결과를 버리는 불확실 경로가 남지 않는다(STATE_CONFLICT 수렴만 예외).
  const bareAwaits = updateBlock.match(/\n\s*await readDetail\(token\);/g) ?? [];
  assert.equal(bareAwaits.length, 1, 'STATE_CONFLICT 수렴 1곳만 결과 판정 없이 GET한다');
});

test('T3. settleUncertainReadback은 재전송 없이 성공·목록 수렴·미반영 안내만 한다', () => {
  const at = detailSource.indexOf('const settleUncertainReadback');
  assert.ok(at !== -1);
  const end = detailSource.indexOf('inFlightRef.current = true', at);
  assert.ok(end !== -1, 'settle 정의는 in-flight 선점보다 앞(디스패치 전)에 있다');
  const block = detailSource.slice(at, end);
  assert.match(block, /if \(!isCommandCurrent\(\)\) return;/);
  // 판정·안내는 "상태 확인"과 같은 규칙(resolveDriverStatusReadbackNotice) 하나로 한다(R-08).
  assert.match(
    block,
    /resolveDriverStatusReadbackNotice\(\{ requestedStatus: status, readback \}\)/,
  );
  assert.match(block, /if \(!notice\) return;/);
  assert.match(block, /toast\.add\(readbackNoticeToast\(notice\)\)/);
  assert.match(block, /if \(notice\.goToList\) goToList\('\/board\?tab=delivering'\)/);
  // 같은 명령을 자동으로 다시 보내지 않는다.
  assert.doesNotMatch(block, /apiFetch\(/);
  assert.doesNotMatch(block, /updateStatus\(/);
  assert.doesNotMatch(block, /setTimeout/);
  // 판정 규칙은 resolveDriverStatusCommandReadback 위에 선다.
  const noticeAt = helperSource.indexOf('export function resolveDriverStatusReadbackNotice');
  assert.ok(noticeAt !== -1);
  assert.match(
    helperSource.slice(noticeAt, noticeAt + 300),
    /resolveDriverStatusCommandReadback\(args\)/,
  );
  // 미반영 안내는 서버 중복 차단(STATE_CONFLICT)에 근거해 다시 눌러도 된다고 안내한다.
  assert.match(helperSource, /아직 처리되지 않았어요\. 다시 눌러도 두 번 처리되지 않아요\./);
  assert.match(detailSource, /응답이 늦어요\. 처리됐는지 확인하는 중이에요\./);
});

test('T3b. 불확실 수렴 결과 안내는 처리 확인·미반영·목록 수렴만 고르고 읽기 실패는 안내하지 않는다', () => {
  const notice = (requestedStatus, readback) =>
    resolveDriverStatusReadbackNotice({ requestedStatus, readback });
  assert.deepEqual(notice('DELIVERING', { kind: 'order', status: 'DELIVERING' }), {
    tone: 'success',
    message: '처리된 것을 확인했어요.',
    goToList: false,
  });
  assert.deepEqual(notice('DELIVERY_HELD', { kind: 'order', status: 'DELIVERY_HELD' }), {
    tone: 'success',
    message: '처리된 것을 확인했어요.',
    goToList: false,
  });
  // 완료 전이가 확인되면(상세가 보이는 드문 경우) 목록으로 간다.
  assert.equal(notice('DELIVERED', { kind: 'order', status: 'DELIVERED' })?.goToList, true);
  assert.deepEqual(notice('DELIVERING', { kind: 'order', status: 'PREPARING' }), {
    tone: 'warning',
    message: '아직 처리되지 않았어요. 다시 눌러도 두 번 처리되지 않아요.',
    goToList: false,
  });
  assert.deepEqual(notice('DELIVERY_HELD', { kind: 'order', status: 'DELIVERING' }), {
    tone: 'warning',
    message: '아직 처리되지 않았어요. 다시 눌러도 두 번 처리되지 않아요.',
    goToList: false,
  });
  assert.deepEqual(notice('DELIVERED', { kind: 'error', errorKind: 'NOT_FOUND' }), {
    tone: 'warning',
    message: '주문이 진행 목록에서 빠졌어요. 목록에서 결과를 확인해 주세요.',
    goToList: true,
  });
  // 읽기 실패·권한 상실·stale·비완료 404는 안내 없이 경고를 유지한다(fail-closed).
  assert.equal(notice('DELIVERING', { kind: 'error', errorKind: 'FETCH_ERROR' }), null);
  assert.equal(notice('DELIVERING', { kind: 'error', errorKind: 'AUTH_ERROR' }), null);
  assert.equal(notice('DELIVERING', { kind: 'error', errorKind: 'NOT_FOUND' }), null);
  assert.equal(notice('DELIVERY_HELD', { kind: 'stale' }), null);
});

test('R-08. "상태 확인"은 조회만 하고 다시 읽은 결과를 자동 수렴과 같은 규칙으로 안내한다', () => {
  const at = detailSource.indexOf('async function recheckUncertainStatus()');
  assert.ok(at !== -1, '"상태 확인" 처리 함수가 있어야 한다');
  const end = detailSource.indexOf('if (readLoading) {', at);
  const block = detailSource.slice(at, end);
  assert.match(block, /const readback = await readDetail\(token\);/);
  assert.match(block, /const requestedStatus = uncertainStatusRef\.current;/);
  // 조회 사이 범위가 바뀌면 지난 범위 결과를 알리지 않는다.
  assert.match(block, /const scope = liveScopeRef\.current;/);
  assert.match(block, /if \(!requestedStatus \|\| scope !== liveScopeRef\.current\) return;/);
  assert.match(block, /resolveDriverStatusReadbackNotice\(\{ requestedStatus, readback \}\)/);
  assert.match(block, /if \(!notice\) return;/);
  // 같은 요청을 다시 보내지 않는다.
  assert.doesNotMatch(block, /apiFetch\(|updateStatus\(|method: 'PATCH'|setTimeout/);
  // 목표 상태는 상태 변경 요청과 보류 불확실 수렴에서만 기록한다.
  assert.equal((detailSource.match(/uncertainStatusRef\.current = /g) ?? []).length, 2);
  assert.match(detailSource, /uncertainStatusRef\.current = status;/);
  const holdAt = detailSource.indexOf('onUncertainConvergence={');
  const holdBlock = detailSource.slice(holdAt, holdAt + 1000);
  assert.ok(
    holdBlock.indexOf("uncertainStatusRef.current = 'DELIVERY_HELD';") <
      holdBlock.indexOf('setReadbackWarning(HOLD_UNCERTAIN_READBACK_WARNING)'),
  );
});

test('R-06. 시작·재개·보류 저장 알림은 정상 ACK 뒤 다시 읽어 확인했을 때만 띄운다', () => {
  const fnAt = detailSource.indexOf('async function updateStatus');
  const freshAt = detailSource.indexOf('setOrder(fresh);', fnAt);
  const catchAt = detailSource.indexOf('} catch (readbackCause: unknown) {', freshAt);
  assert.ok(freshAt !== -1 && catchAt !== -1);
  const successBlock = detailSource.slice(freshAt, catchAt);
  assert.match(successBlock, /resolveDriverCommandSuccessMessage\(\{/);
  assert.match(successBlock, /freshStatus: fresh\.status/);
  assert.match(
    successBlock,
    /if \(successMessage\) toast\.add\(\{ description: successMessage \}\)/,
  );
  // 성공 알림은 ACK 성공 경로와 보류 저장 뒤 조회 두 곳뿐이다(불확실·충돌 경로에는 없다).
  assert.equal((detailSource.match(/resolveDriverCommandSuccessMessage\(\{/g) ?? []).length, 2);
  const savedAt = detailSource.indexOf('onSaved={');
  const savedBlock = detailSource.slice(savedAt, detailSource.indexOf('onConvergence={', savedAt));
  assert.match(savedBlock, /void readDetail\(token\)\.then\(\(readback\) => \{/);
  assert.match(savedBlock, /if \(readback\.kind !== 'order'\) return;/);
  assert.match(savedBlock, /requestedStatus: 'DELIVERY_HELD'/);
  assert.match(savedBlock, /freshStatus: readback\.status/);
  assert.doesNotMatch(savedBlock, /apiFetch\(|method: 'PATCH'/);
});

test('T4. readDetail은 수렴 판정용 결과를 돌려주고 시간 초과는 FETCH_ERROR로 끝낸다', () => {
  assert.match(
    detailSource,
    /async \(token: string, signal\?: AbortSignal\): Promise<DriverOrderReadback> =>/,
  );
  assert.match(detailSource, /readback = \{ kind: 'order', status: payload\.status \}/);
  assert.match(detailSource, /readback = \{ kind: 'error', errorKind: failure\.kind \}/);
  assert.match(detailSource, /return \{ kind: 'stale' \}/);
  // AbortError(호출자 취소)만 조용히 끝내고, 시간 초과는 오류 화면(다시 확인)으로 수렴한다.
  assert.match(detailSource, /cause instanceof DOMException && cause\.name === 'AbortError'/);
  // in-flight 해제는 여전히 finally 한 곳: 시간 초과 뒤에도 버튼이 다시 살아난다.
  const fnAt = detailSource.indexOf('async function updateStatus');
  const releaseCount = (detailSource.slice(fnAt).match(/inFlightRef\.current = false/g) ?? [])
    .length;
  assert.equal(releaseCount, 1);
});

test('T4b. 상세 조회 effect는 정리 때 진행 중인 조회를 취소하고 취소를 오류로 표시하지 않는다', () => {
  // effect가 만든 신호만 조회에 넘기고 정리에서 abort한다. 명령 뒤 수렴 조회는 신호 없이 그대로다.
  assert.match(
    detailSource,
    /const controller = new AbortController\(\);\s*void readDetail\(token, controller\.signal\);\s*return \(\) => controller\.abort\(\);/,
  );
  assert.match(
    detailSource,
    /apiRead\(`\/driver\/orders\/\$\{encodeURIComponent\(orderId\)\}`, token, \{\s*signal,\s*\}\)/,
  );
  // 취소된 조회는 오류 표시 전에 stale로 끝난다. 순번 가드도 그대로다.
  const catchAt = detailSource.indexOf('} catch (cause: unknown) {');
  assert.ok(catchAt !== -1);
  const catchBlock = detailSource.slice(catchAt, catchAt + 700);
  assert.match(catchBlock, /setReadError\(/);
  assert.match(catchBlock, /signal\?\.aborted/);
  assert.match(catchBlock, /!isCurrent\(\)/);
  assert.ok(catchBlock.indexOf("return { kind: 'stale' }") < catchBlock.indexOf('setReadError('));
});

test('H6. STATUS uncertain keeps fail-closed and manual GET without synthesis', () => {
  assert.match(detailSource, /setReadbackWarning\(STATUS_UNCERTAIN_READBACK_WARNING\)/);
  assert.match(detailSource, /readDetail\(token\)/);
  assert.doesNotMatch(detailSource, /setOrder\(\{\s*\.\.\.order/);
  for (const marker of ['malformed JSON', 'ACK orderId', '403/409']) {
    const at = detailSource.indexOf(marker);
    assert.ok(at !== -1);
    const block = detailSource.slice(at, at + 900);
    assert.doesNotMatch(block, /router\.replace|goToList/);
  }
});

test('H7. HOLD uncertain constants exist without resend copy', () => {
  assert.match(holdModalSource, /HOLD_UNCERTAIN_CONVERGENCE_MESSAGE/);
  assert.match(holdModalSource, /HOLD_UNCERTAIN_READBACK_WARNING/);
  assert.match(detailSource, /HOLD_UNCERTAIN_READBACK_WARNING/);
  assert.doesNotMatch(holdModalSource, /주문 상태를 확인하고 다시 시도해주세요/);
  assert.doesNotMatch(holdModalSource, /setTimeout\(submit/);
  assert.doesNotMatch(holdModalSource, /setInterval/);
});

test('H8. HOLD F/G other 4xx-5xx converges to parent GET and closes modal', () => {
  const fnAt = holdModalSource.indexOf('async function submit');
  assert.ok(fnAt !== -1);
  const fgMarker = holdModalSource.indexOf('F/G:', fnAt);
  assert.ok(fgMarker !== -1);
  const after = holdModalSource.slice(fgMarker, fgMarker + 1400);
  assert.match(after, /setError\(HOLD_UNCERTAIN_CONVERGENCE_MESSAGE\)/);
  assert.match(after, /onUncertainConvergence\?\.\(\)/);
  assert.match(after, /onClose\(\)/);
  assert.match(after, /return;/);
  const patchCount = (holdModalSource.match(/method: 'PATCH'/g) ?? []).length;
  assert.equal(patchCount, 1);
});

test('H9. HOLD B/C malformed and mismatch converge to parent GET', () => {
  const fnAt = holdModalSource.indexOf('async function submit');
  const bMarker = holdModalSource.indexOf('malformed JSON', fnAt);
  assert.ok(bMarker !== -1);
  const bBlock = holdModalSource.slice(bMarker, bMarker + 700);
  assert.match(bBlock, /await response\.json\(\)/);
  assert.match(bBlock, /setError\(HOLD_UNCERTAIN_CONVERGENCE_MESSAGE\)/);
  assert.match(bBlock, /onUncertainConvergence\?\.\(\)/);
  assert.match(bBlock, /onClose\(\)/);
  assert.doesNotMatch(bBlock, /method: 'PATCH'/);
  const cMarker = holdModalSource.indexOf('ACK orderId', fnAt);
  assert.ok(cMarker !== -1);
  const cBlock = holdModalSource.slice(cMarker, cMarker + 700);
  assert.match(cBlock, /result\.orderId !== orderId/);
  assert.match(cBlock, /setError\(HOLD_UNCERTAIN_CONVERGENCE_MESSAGE\)/);
  assert.match(cBlock, /onUncertainConvergence\?\.\(\)/);
  assert.match(cBlock, /onClose\(\)/);
  assert.doesNotMatch(cBlock, /method: 'PATCH'/);
});

test('H10. HOLD H network catch converges to parent GET and closes modal', () => {
  const fnAt = holdModalSource.indexOf('async function submit');
  const savedAt = holdModalSource.indexOf('onSaved', fnAt);
  assert.ok(savedAt !== -1);
  const catchAt = holdModalSource.indexOf('} catch {', savedAt);
  assert.ok(catchAt !== -1);
  const hBlock = holdModalSource.slice(catchAt, catchAt + 900);
  assert.match(hBlock, /setError\(HOLD_UNCERTAIN_CONVERGENCE_MESSAGE\)/);
  assert.match(hBlock, /onUncertainConvergence\?\.\(\)/);
  assert.match(hBlock, /onClose\(\)/);
  assert.doesNotMatch(hBlock, /method: 'PATCH'/);
});

test('H11. HOLD parent uncertain sets warning before GET and blocks resubmit', () => {
  assert.match(detailSource, /onUncertainConvergence=\{/);
  const at = detailSource.indexOf('onUncertainConvergence={');
  assert.ok(at !== -1);
  const block = detailSource.slice(at, at + 1000);
  assert.match(block, /setReadbackWarning\(HOLD_UNCERTAIN_READBACK_WARNING\)/);
  assert.match(block, /void readDetail\(token\)/);
  assert.ok(
    block.indexOf('setReadbackWarning(HOLD_UNCERTAIN_READBACK_WARNING)') <
      block.indexOf('void readDetail(token)'),
  );
  assert.match(detailSource, /disabled=\{loading \|\| !commandsAllowed\}/);
  assert.match(detailSource, /readDetail\(token\)/);
  assert.match(holdModalSource, /classifyDriverOrderCommandError\(\{/);
  assert.match(holdModalSource, /onSaved\?\.\(\)/);
});

test('H12. uncertain warning blocks risk commands at runtime', () => {
  assert.equal(
    isDriverOrderCommandAllowed({
      hasOrder: true,
      readErrorKind: null,
      hasReadbackWarning: true,
    }),
    false,
  );
  assert.equal(
    isDriverOrderCommandAllowed({
      hasOrder: true,
      readErrorKind: 'FETCH_ERROR',
      hasReadbackWarning: false,
    }),
    false,
  );
  assert.equal(
    isDriverOrderCommandAllowed({
      hasOrder: true,
      readErrorKind: null,
      hasReadbackWarning: false,
    }),
    true,
  );
  assert.equal(shouldPreserveDriverOrderOnReadError('FETCH_ERROR', true), true);
  assert.equal(shouldPreserveDriverOrderOnReadError('AUTH_ERROR', true), false);
  assert.equal(shouldPreserveDriverOrderOnReadError('NOT_FOUND', true), false);
});

// 8. DeliveryHoldModal authority 403 → stale-conflict 분기로 오분류하지 않음.
test('8. HoldModal authority 403은 stale 분기로 오분류하지 않는다', () => {
  assert.equal(
    classifyDriverOrderCommandError({ status: 403, code: 'DRIVER_ORDER_AUTHORITY_DENIED' }),
    'AUTHORITY_LOSS',
  );
  const authAt = holdModalSource.indexOf("recovery === 'AUTHORITY_LOSS'");
  assert.ok(authAt !== -1, 'modal AUTHORITY_LOSS 분기가 있어야 한다');
  const authBlock = holdModalSource.slice(authAt, authAt + 350);
  assert.match(authBlock, /onAuthorityLoss\?\.\(\)/);
  assert.match(authBlock, /onClose\(\)/);
  assert.doesNotMatch(authBlock, /onConvergence\?\.\(\)/);
  // parent는 authority-loss를 order clear + AUTH_ERROR + close로 수렴한다.
  const parentAt = detailSource.indexOf('onAuthorityLoss={');
  assert.ok(parentAt !== -1, 'parent onAuthorityLoss가 있어야 한다');
  const parentBlock = detailSource.slice(parentAt, parentAt + 800);
  assert.match(parentBlock, /hasOrderRef\.current = false/);
  assert.match(parentBlock, /setOrder\(null\)/);
  assert.match(parentBlock, /kind: 'AUTH_ERROR'/);
  assert.match(parentBlock, /setHoldOpened\(false\)/);
});

// 9. DeliveryHoldModal state-conflict 403 → authority loss로 오분류하지 않음.
test('9. HoldModal state-conflict 403은 authority loss로 오분류하지 않는다', () => {
  assert.equal(
    classifyDriverOrderCommandError({ status: 403, code: 'DRIVER_ORDER_STATE_CONFLICT' }),
    'STATE_CONFLICT',
  );
  const stateAt = holdModalSource.indexOf("recovery === 'STATE_CONFLICT'");
  assert.ok(stateAt !== -1);
  const stateBlock = holdModalSource.slice(stateAt, stateAt + 600);
  assert.match(stateBlock, /HOLD_STALE_CONVERGENCE_MESSAGE/);
  assert.match(stateBlock, /onConvergence\?\.\(\)/);
  assert.doesNotMatch(stateBlock, /onAuthorityLoss/);
  assert.doesNotMatch(stateBlock, /로그인 정보를 다시 확인해 주세요/);
});

// 10. 기존 409 race convergence 유지 (409 STATE → GET, resend 없음).
test('10. 기존 409 race convergence가 유지된다', () => {
  assert.equal(
    classifyDriverOrderCommandError({ status: 409, code: 'DRIVER_ORDER_STATE_CONFLICT' }),
    'STATE_CONFLICT',
  );
  assert.equal(readDriverOrderErrorCode({ code: 'DRIVER_ORDER_ALREADY_APPLIED' }), null);
  const patchCount = (detailSource.match(/method: 'PATCH'/g) ?? []).length;
  assert.equal(patchCount, 1, 'detail PATCH는 상태 전환 1회뿐이다');
  const holdPatchCount = (holdModalSource.match(/method: 'PATCH'/g) ?? []).length;
  assert.equal(holdPatchCount, 1, 'hold PATCH는 1회뿐이다');
  assert.doesNotMatch(detailSource, /setTimeout\(updateStatus/);
  assert.doesNotMatch(holdModalSource, /setTimeout\(submit/);
});

// D-02. 배송 시작·재개는 확인 창을 거친 뒤에만 기존 updateStatus로 PATCH를 보낸다.
test('D-02. 배송 시작·재개 버튼은 확인 창만 열고, PATCH는 확인 뒤 updateStatus 한 곳에서만 보낸다', () => {
  // 버튼은 확인 창을 연다.
  assert.equal(
    (detailSource.match(/onClick=\{\(\) => openStatusConfirm\('START'\)\}/g) ?? []).length,
    2,
  );
  assert.equal(
    (detailSource.match(/onClick=\{\(\) => openStatusConfirm\('RESUME'\)\}/g) ?? []).length,
    1,
  );
  // DELIVERING 요청은 확인 창의 onConfirm 한 곳뿐이고, 창을 먼저 닫는다.
  assert.equal((detailSource.match(/updateStatus\('DELIVERING'\)/g) ?? []).length, 1);
  const confirmAt = detailSource.indexOf('<StatusConfirmDialog');
  assert.ok(confirmAt !== -1, '확인 창이 렌더되어야 한다');
  const confirmBlock = detailSource.slice(confirmAt, detailSource.indexOf('/>', confirmAt));
  assert.match(confirmBlock, /confirmDisabled=\{loading \|\| !commandsAllowed\}/);
  const closeAt = confirmBlock.indexOf('setConfirmKind(null);', confirmBlock.indexOf('onConfirm'));
  const dispatchAt = confirmBlock.indexOf("void updateStatus('DELIVERING')");
  assert.ok(closeAt !== -1 && dispatchAt > closeAt, '창을 닫은 뒤 updateStatus에 맡긴다');
  // 창은 연 상태 그대로이고 지금 보낼 수 있을 때만 열린다(조회로 상태·결제·신뢰도가 바뀌면 닫힌다).
  assert.match(
    detailSource,
    /const confirmOpen =\s*isDriverStatusConfirmCurrent\(confirmKind, order\.status\) &&\s*deliveryStartAllowed &&\s*commandsAllowed;/,
  );
  // 창 열기도 in-flight·fail-closed 상태에서는 하지 않는다.
  const openAt = detailSource.indexOf('const openStatusConfirm');
  assert.match(
    detailSource.slice(openAt, openAt + 200),
    // 이 주문 사진이 대기열에 있어도 열지 않는다(Y3).
    /if \(loading \|\| !commandsAllowed \|\| pendingPhoto !== null\) return;/,
  );
  // 확인 창은 요청을 직접 보내지 않는다.
  assert.doesNotMatch(confirmDialogSource, /apiFetch|method: 'PATCH'|updateStatus\(/);
  // 보류 창과 같은 Dialog 구조·z 200(하단 탭 위).
  assert.match(confirmDialogSource, /<DialogOverlay className="z-\[200\]" \/>/);
  assert.match(confirmDialogSource, /fixed inset-0 z-\[200\]/);
});

test('D-14. 응답 불확실 안내는 조회 실패 면과 겹치지 않는 한 면·한 버튼이다', () => {
  const warningAt = detailSource.indexOf('{readbackWarning ? (');
  assert.ok(warningAt !== -1, 'readbackWarning이 있으면 조회 실패 면 대신 한 면만 그린다');
  const readErrorAt = detailSource.indexOf('(이전 정보 표시 중)', warningAt);
  const block = detailSource.slice(warningAt, readErrorAt);
  assert.equal((block.match(/<AppButton/g) ?? []).length, 1);
  assert.match(block, />\s*상태 확인\s*</);
  // 버튼은 조회 뒤 결과를 안내하는 recheckUncertainStatus(R-08)만 부른다.
  assert.match(block, /onClick=\{\(\) => void recheckUncertainStatus\(\)\}/);
  assert.doesNotMatch(block, /updateStatus|apiFetch/);
  assert.match(
    holdModalSource,
    /HOLD_UNCERTAIN_READBACK_WARNING =\s*"보류됐는지 아직 확인하지 못했어요\. 연결이 돌아오면 '상태 확인'을 눌러 주세요\."/,
  );
  assert.doesNotMatch(holdModalSource, /보류 명령|바로 다시 보내지 마세요/);
});

test('R-09. 확인 창 글과 보류 내용 카드 값은 낱말 중간에서 줄을 바꾸지 않는다', () => {
  const keepWords =
    /const keepWords = \{ wordBreak: 'keep-all', overflowWrap: 'anywhere' \} as const;/;
  assert.match(confirmDialogSource, keepWords);
  assert.match(detailSource, keepWords);
  // 확인 창: 기본 주소·동·호수·배정 안내·손님 알림.
  for (const field of [
    'content.placeBase}',
    'content.place}',
    'content.assignment}',
    'content.notice}',
  ]) {
    const at = confirmDialogSource.indexOf(`{${field}`);
    assert.ok(at !== -1, field);
    const openAt = confirmDialogSource.lastIndexOf('<p', at);
    assert.match(confirmDialogSource.slice(openAt, at), /keepWords/, field);
  }
  // 보류 내용 카드: InfoRow의 이름·값.
  const rowAt = detailSource.indexOf('function InfoRow');
  const rowBlock = detailSource.slice(rowAt, detailSource.indexOf('\n}\n', rowAt));
  assert.equal((rowBlock.match(/\.\.\.keepWords/g) ?? []).length, 2);
});
