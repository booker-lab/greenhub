import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// 한 번에 수거 화면 배선 계약. 판정·순서·재전송 금지는 _lib/batch-pickup.test.ts(vitest)가 순수 함수로 확인하고,
// 여기서는 작업 보드가 그 순수 함수와 기존 안전 규칙(ref 가드·scope 가드·인증 상실 정리)에 묶여 있는지 본다.
const boardSource = await readFile(new URL('./_client.tsx', import.meta.url), 'utf8');
const cardSource = await readFile(
  new URL('../../components/OrderCard.tsx', import.meta.url),
  'utf8',
);
const detailSource = await readFile(new URL('./[orderId]/order-detail.tsx', import.meta.url), 'utf8');
const dialogSource = await readFile(
  new URL('./_components/BatchPickupConfirmDialog.tsx', import.meta.url),
  'utf8',
);

const startAt = boardSource.indexOf('async function startBatchPickup(');
const startBlock = boardSource.slice(startAt, boardSource.indexOf('\n  return (', startAt));

test('고를 수 있는 주문은 순수 판정(isBatchPickupSelectable)으로만 정한다', () => {
  // 이 기기 사진 대기열에 항목이 있는 주문도 같은 순수 판정이 뺀다(Y3).
  assert.match(
    boardSource,
    /const batchCandidates = preparing\.filter\(\(order\) =>\n\s*isBatchPickupSelectable\(order, \{ pendingPhotoOrderIds \}\),\n\s*\);/,
  );
  assert.match(
    boardSource,
    /const selectedOrders = batchCandidates\.filter\(\(order\) => selectedIds\.has\(order\.id\)\)/,
  );
  assert.match(
    boardSource,
    /const checked = reason === null && batch\.selectedIds\.has\(order\.id\);/,
  );
  // "모두 고르기"도 같은 판정으로 고를 수 있는 주문만 바꾼다.
  const selectAllAt = boardSource.indexOf('function SelectAllButton(');
  assert.ok(selectAllAt !== -1);
  assert.match(boardSource.slice(selectAllAt), /isBatchPickupSelectable\(order, \{/);
});

test('고르기는 오늘 배송 주문을 미리 고르고 배송일마다 묶어 모든 행을 보인다', () => {
  assert.match(
    boardSource,
    /setSelectedIds\(\n\s*defaultBatchPickupSelection\(preparing, new Date\(\), \{ pendingPhotoOrderIds \}\),\n\s*\);\n\s*setBatchMode\(true\);/,
  );
  // 미리 고른 주문이 "남은 n곳 더 보기" 뒤에 가려지면 모르고 시작할 수 있다.
  const batchListAt = boardSource.indexOf('  if (batch) {\n    return groupBatchPickupByDay(');
  assert.ok(batchListAt !== -1);
  const batchList = boardSource.slice(batchListAt, boardSource.indexOf('\n  }\n', batchListAt));
  assert.match(batchList, /orders=\{group\.orders\}/);
  assert.doesNotMatch(batchList, /takePreparingFirstScreen|ShowMoreButton/);
});

test('시작한 주문이 있으면 배송 중 탭으로 가서 모든 주소를 보이고, 보내는 동안 화면을 떠나지 말라고 안내한다', () => {
  assert.match(
    startBlock,
    /if \(summary\.started > 0\) replaceInPlace\('\/board\?tab=delivering'\);/,
  );
  assert.match(boardSource, /initiallyExpanded=\{showAllDelivering\}/);
  assert.match(boardSource, /다른 화면으로 가면 남은 주문은 시작되지 않아요/);
});

test('실행은 ref 가드로 한 번만 시작하고 runBatchPickup이 차례로 보낸다', () => {
  assert.ok(startAt !== -1);
  assert.match(startBlock, /if \(batchInFlightRef\.current\) return;/);
  assert.match(startBlock, /batchInFlightRef\.current = true;/);
  assert.match(startBlock, /await runBatchPickup\(\{/);
  assert.match(startBlock, /isCurrent: batchStillCurrent/);
  // 기존 상태 변경 경로와 본문을 그대로 쓴다.
  assert.match(
    startBlock,
    /`\/stores\/\$\{apiPathSegment\(order\.storeId\)\}\/orders\/\$\{apiPathSegment\(order\.id\)\}\/status`/,
  );
  assert.match(startBlock, /method: 'PATCH'/);
  assert.match(startBlock, /status: BATCH_PICKUP_TARGET_STATUS/);
  // 동시 전송(Promise.all)이나 자동 재전송 타이머가 없다.
  assert.doesNotMatch(startBlock, /Promise\.all|setTimeout|setInterval/);
});

test('화면 이탈·scope 전환이면 남은 요청을 보내지 않는다', () => {
  assert.match(
    startBlock,
    /mountedRef\.current && seq === batchSeqRef\.current && liveListScopeRef\.current === startScope/,
  );
  assert.match(boardSource, /mountedRef\.current = false;\s*batchSeqRef\.current \+= 1;/);
  // scope 전환·토큰 없음·목록 401·403은 모두 resetBatch로 실행 세대를 올린다.
  assert.equal((boardSource.match(/resetBatch\(\);/g) ?? []).length, 3);
  assert.match(boardSource, /const resetBatch = \(\) => \{\s*batchSeqRef\.current \+= 1;/);
});

test('인증 상실이면 보호 목록을 지우고 인증 오류 화면으로 가며, 끝나면 요약을 보이고 목록을 다시 읽는다', () => {
  const authAt = startBlock.indexOf("run.stoppedBy === 'AUTH_LOST'");
  assert.ok(authAt !== -1);
  const authBlock = startBlock.slice(authAt, startBlock.indexOf('return;', authAt));
  assert.match(authBlock, /requestIdRef\.current \+= 1;/);
  assert.match(authBlock, /hasSuccessfulReadRef\.current = false;/);
  assert.match(authBlock, /setPreparing\(\[\]\);/);
  assert.match(authBlock, /setDelivering\(\[\]\);/);
  assert.match(authBlock, /setAuthRequired\(true\);/);
  assert.match(startBlock, /const summary = summarizeBatchPickup\(run\.results\);/);
  assert.match(
    startBlock,
    /setBatchReport\(\{ summary, failures: buildBatchPickupFailures\(targets, run\.results\) \}\);/,
  );
  assert.match(startBlock, /retry\(\);/);
  assert.match(startBlock, /if \(!batchStillCurrent\(\)\) return;/);
});

test('목록이 최신이 아니면 실행·확인을 막고 확인 창은 주소·품목·알림을 보인다', () => {
  assert.match(
    boardSource,
    /const batchListFresh =\s*hasSuccessfulRead && !authRequired && error === null && !loading && !refreshing;/,
  );
  assert.match(startBlock, /!batchListFresh\) return;/);
  assert.match(boardSource, /buildBatchPickupConfirmContent\(selectedOrders, new Date\(\)\)/);
  assert.match(dialogSource, /content\.places\.map/);
  assert.match(dialogSource, /content\.items\.map/);
  assert.match(dialogSource, /content\.itemsLine/);
  assert.match(dialogSource, /content\.otherDayLine/);
  assert.match(dialogSource, /content\.assignment/);
  assert.match(dialogSource, /content\.notice/);
  assert.match(boardSource, /여러 주문 한 번에 배송 시작/);
  assert.match(boardSource, /`\$\{selectedOrders\.length\}곳 배송 시작`/);
});

test('수거 장소는 행·상세 모두 readPickupPlace로 그리고 상세에서는 배송지보다 위에 있다', () => {
  assert.match(cardSource, /readPickupPlace\(order\)/);
  assert.match(detailSource, /const pickup = readPickupPlace\(order\);/);
  const pickupAt = detailSource.indexOf('{pickup && (');
  const addressAt = detailSource.indexOf('{addressParts.detail ?? addressParts.base}');
  assert.ok(pickupAt !== -1 && addressAt !== -1 && pickupAt < addressAt);
  // 행의 지도 링크는 상세 링크 밖에 둔다(링크 안 링크 금지).
  const linkEnd = cardSource.indexOf('</AppLink>\n  );\n\n  if (!pickup) return row;');
  assert.ok(linkEnd !== -1);
  assert.ok(cardSource.indexOf('<PickupLine', linkEnd) > linkEnd);
});
