import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as policy from './photo-upload-policy.ts';

const source = await readFile(new URL('./photo-capture.tsx', import.meta.url), 'utf8');

const ready = {
  orderStatus: 'DELIVERING',
  hasPendingPhoto: false,
  alreadyUsed: false,
  hidden: false,
};

test('배송 중인 것을 확인했고 대기 중인 사진이 없으면 카메라를 바로 켠다', () => {
  assert.equal(policy.shouldOpenCameraOnArrival(ready), true);
});

test('이미 완료했거나 상태가 바뀌었거나 확인하지 못한 주문이면 켜지 않는다', () => {
  for (const orderStatus of ['DELIVERED', 'DELIVERY_HELD', 'PREPARING', 'CANCELLED', null]) {
    assert.equal(policy.shouldOpenCameraOnArrival({ ...ready, orderStatus }), false);
  }
});

test('사진이 대기 중이거나, 이미 켰거나 사진을 고르는 중이거나, 화면이 숨어 있으면 켜지 않는다', () => {
  for (const blocked of ['hasPendingPhoto', 'alreadyUsed', 'hidden']) {
    assert.equal(policy.shouldOpenCameraOnArrival({ ...ready, [blocked]: true }), false);
  }
});

test('촬영 화면은 주문 상태와 대기열을 확인한 뒤 한 번만 켠다', () => {
  const at = source.indexOf('if (!isRoundDirect || !queueReady) return;');
  assert.ok(at !== -1);
  const block = source.slice(at, source.indexOf('\n  }, [', at));
  assert.match(source, /const queueReady = pendingPhotos\.ready;/);
  assert.match(
    block,
    /shouldOpenCameraOnArrival\(\{\s*orderStatus,\s*hasPendingPhoto: showPendingPanel,/,
  );
  assert.match(block, /if \(showPendingPanel\) cameraUsedRef\.current = true;/);
  assert.match(block, /if \(open\) void startCamera\(\);/);
  // 직접 켜기·사진 고르기·자동 켜기 모두 "썼음"으로 남겨 두 번 켜지 않는다.
  const start = source.slice(source.indexOf('async function startCamera()'));
  assert.match(start.slice(0, 200), /cameraUsedRef\.current = true;/);
  assert.match(source, /cameraUsedRef\.current = true;\s*cameraAppInputRef\.current\?\.click\(\);/);
  assert.match(source, /cameraUsedRef\.current = true;\s*albumInputRef\.current\?\.click\(\);/);
});
