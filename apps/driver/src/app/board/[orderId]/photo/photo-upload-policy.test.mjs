import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  classifyPhotoUploadFailure,
  computeScaledSize,
  DELIVERY_PHOTO_SERVER_MAX_BYTES,
  DELIVERY_PHOTO_TARGET_MAX_BYTES,
  isDeliveryPhotoAck,
  JPEG_ENCODE_STEPS,
  holdKnownAtCapture,
  photoBlockedMessage,
  photoEncodeFailureMessage,
  planNextEncodeStep,
  photoFileCapturedAt,
  readDriverOrderHoldAt,
  readDriverOrderStatus,
  readDriverOrderStoreId,
} from './photo-upload-policy.ts';

const controllerSource = await readFile(
  new URL('../../../../../../api/src/orders/delivery-photos.controller.ts', import.meta.url),
  'utf8',
);

// ── 축소 크기 ─────────────────────────────────────────────

test('축소: 긴 변이 maxEdge를 넘으면 비율을 유지해 줄인다 (가로·세로 모두)', () => {
  assert.deepEqual(computeScaledSize(4032, 3024, 2048), { width: 2048, height: 1536 });
  assert.deepEqual(computeScaledSize(3024, 4032, 2048), { width: 1536, height: 2048 });
  assert.deepEqual(computeScaledSize(4000, 1000, 1600), { width: 1600, height: 400 });
});

test('축소: 이미 작은 사진은 확대하지 않는다', () => {
  assert.deepEqual(computeScaledSize(1280, 720, 2048), { width: 1280, height: 720 });
  assert.deepEqual(computeScaledSize(2048, 2048, 2048), { width: 2048, height: 2048 });
});

test('축소: 극단 비율도 최소 1px을 보장한다', () => {
  assert.deepEqual(computeScaledSize(100000, 10, 2048), { width: 2048, height: 1 });
});

test('축소: 잘못된 원본 크기는 null', () => {
  for (const [w, h] of [
    [0, 100],
    [100, 0],
    [-1, 100],
    [Number.NaN, 100],
    [100, Number.POSITIVE_INFINITY],
  ]) {
    assert.equal(computeScaledSize(w, h, 2048), null);
  }
});

test('인코딩 단계: 긴 변·품질이 단계마다 낮아지고 첫 단계는 1600~2048px·품질 0.8 이하', () => {
  assert.ok(JPEG_ENCODE_STEPS.length >= 2, '한 번 이상 더 낮출 단계가 있어야 한다');
  assert.ok(JPEG_ENCODE_STEPS[0].maxEdge <= 2048 && JPEG_ENCODE_STEPS[0].maxEdge >= 1600);
  assert.ok(JPEG_ENCODE_STEPS[0].quality <= 0.8);
  for (let i = 1; i < JPEG_ENCODE_STEPS.length; i += 1) {
    assert.ok(JPEG_ENCODE_STEPS[i].maxEdge < JPEG_ENCODE_STEPS[i - 1].maxEdge);
    assert.ok(JPEG_ENCODE_STEPS[i].quality < JPEG_ENCODE_STEPS[i - 1].quality);
  }
});

test('인코딩 단계: 목표 크기 이하면 accept, 넘으면 다음 단계, 마지막이면 give-up', () => {
  assert.equal(planNextEncodeStep(0, 800_000), 'accept');
  assert.equal(planNextEncodeStep(0, DELIVERY_PHOTO_TARGET_MAX_BYTES), 'accept');
  assert.equal(planNextEncodeStep(0, DELIVERY_PHOTO_TARGET_MAX_BYTES + 1), 'retry');
  assert.equal(planNextEncodeStep(JPEG_ENCODE_STEPS.length - 1, 9_000_000), 'give-up');
  assert.equal(planNextEncodeStep(0, 0), 'retry');
});

test('앱 목표 크기는 서버 한도보다 작고, 서버 한도는 컨트롤러 값과 같다', () => {
  assert.ok(DELIVERY_PHOTO_TARGET_MAX_BYTES < DELIVERY_PHOTO_SERVER_MAX_BYTES);
  assert.match(controllerSource, /const DELIVERY_PHOTO_MAX_BYTES = 5 \* 1024 \* 1024;/);
  assert.equal(DELIVERY_PHOTO_SERVER_MAX_BYTES, 5 * 1024 * 1024);
});

test('인코딩 실패 안내는 원인별로 다르다', () => {
  const messages = new Set(
    ['DECODE_FAILED', 'ENCODE_FAILED', 'TOO_LARGE'].map((reason) =>
      photoEncodeFailureMessage(reason),
    ),
  );
  assert.equal(messages.size, 3);
});

// ── 오류 분류 ─────────────────────────────────────────────

test('분류: 413은 크기 초과', () => {
  assert.equal(classifyPhotoUploadFailure({ kind: 'http', status: 413, code: null }), 'TOO_LARGE');
});

test('분류: 409·403 + STATE_CONFLICT 코드, 코드 없는 409는 상태 충돌', () => {
  for (const status of [403, 409]) {
    assert.equal(
      classifyPhotoUploadFailure({ kind: 'http', status, code: 'DRIVER_ORDER_STATE_CONFLICT' }),
      'STATE_CONFLICT',
    );
  }
  assert.equal(
    classifyPhotoUploadFailure({ kind: 'http', status: 409, code: null }),
    'STATE_CONFLICT',
  );
});

test('분류: 401·AUTHORITY_DENIED·코드 없는 403은 권한', () => {
  assert.equal(classifyPhotoUploadFailure({ kind: 'http', status: 401, code: null }), 'AUTHORITY');
  assert.equal(
    classifyPhotoUploadFailure({
      kind: 'http',
      status: 403,
      code: 'DRIVER_ORDER_AUTHORITY_DENIED',
    }),
    'AUTHORITY',
  );
  assert.equal(classifyPhotoUploadFailure({ kind: 'http', status: 403, code: null }), 'AUTHORITY');
});

test('분류: 404·NOT_FOUND 코드는 주문 없음', () => {
  assert.equal(classifyPhotoUploadFailure({ kind: 'http', status: 404, code: null }), 'NOT_FOUND');
  assert.equal(
    classifyPhotoUploadFailure({ kind: 'http', status: 404, code: 'DRIVER_ORDER_NOT_FOUND' }),
    'NOT_FOUND',
  );
});

test('분류: 5xx·408·429는 서버(불확실), 네트워크·응답 불일치도 불확실', () => {
  for (const status of [500, 502, 503, 504, 408, 429]) {
    const kind = classifyPhotoUploadFailure({ kind: 'http', status, code: null });
    assert.equal(kind, 'SERVER');
  }
  assert.equal(classifyPhotoUploadFailure({ kind: 'network' }), 'NETWORK');
  assert.equal(classifyPhotoUploadFailure({ kind: 'ack' }), 'ACK_UNCONFIRMED');
});

test('분류: 그 밖의 4xx는 확정 거절', () => {
  assert.equal(classifyPhotoUploadFailure({ kind: 'http', status: 400, code: null }), 'REJECTED');
});

// ── 응답 판독 ─────────────────────────────────────────────

test('업로드 ACK: orderId·photoId·DELIVERED가 모두 맞아야 성공', () => {
  assert.equal(
    isDeliveryPhotoAck({ orderId: 'o1', photoId: 'p1', status: 'DELIVERED' }, 'o1'),
    true,
  );
  assert.equal(
    isDeliveryPhotoAck({ orderId: 'o2', photoId: 'p1', status: 'DELIVERED' }, 'o1'),
    false,
  );
  assert.equal(
    isDeliveryPhotoAck({ orderId: 'o1', photoId: '', status: 'DELIVERED' }, 'o1'),
    false,
  );
  assert.equal(isDeliveryPhotoAck({ orderId: 'o1', status: 'DELIVERED' }, 'o1'), false);
  assert.equal(
    isDeliveryPhotoAck({ orderId: 'o1', photoId: 'p1', status: 'DELIVERING' }, 'o1'),
    false,
  );
  assert.equal(isDeliveryPhotoAck(null, 'o1'), false);
  assert.equal(isDeliveryPhotoAck('ok', 'o1'), false);
});

test('주문 재조회: 같은 주문의 문자열 상태만 읽는다', () => {
  assert.equal(readDriverOrderStatus({ id: 'o1', status: 'DELIVERED' }, 'o1'), 'DELIVERED');
  assert.equal(readDriverOrderStatus({ id: 'o2', status: 'DELIVERED' }, 'o1'), null);
  assert.equal(readDriverOrderStatus({ id: 'o1', status: 3 }, 'o1'), null);
  assert.equal(readDriverOrderStatus(null, 'o1'), null);
});

test('주문 재조회: 명령 경로의 판매자 ID는 같은 주문 응답의 storeId만 읽는다', () => {
  assert.equal(readDriverOrderStoreId({ id: 'o1', storeId: 'store-1' }, 'o1'), 'store-1');
  // 다른 주문의 응답이면 쓰지 않는다.
  assert.equal(readDriverOrderStoreId({ id: 'o2', storeId: 'store-1' }, 'o1'), null);
  assert.equal(readDriverOrderStoreId({ id: 'o1', storeId: '' }, 'o1'), null);
  assert.equal(readDriverOrderStoreId({ id: 'o1', storeId: 7 }, 'o1'), null);
  assert.equal(readDriverOrderStoreId({ id: 'o1' }, 'o1'), null);
  assert.equal(readDriverOrderStoreId(null, 'o1'), null);
  assert.equal(readDriverOrderStoreId('store-1', 'o1'), null);
});

test('촬영 뒤 새 보류 거절(409 DELIVERY_PHOTO_STALE_HOLD)은 상태 충돌과 구분한다', () => {
  const kind = classifyPhotoUploadFailure({
    kind: 'http',
    status: 409,
    code: 'DELIVERY_PHOTO_STALE_HOLD',
  });
  assert.equal(kind, 'STALE_HOLD');
  // 다른 코드의 409는 그대로 상태 충돌이다.
  assert.equal(
    classifyPhotoUploadFailure({ kind: 'http', status: 409, code: null }),
    'STATE_CONFLICT',
  );
});

test('기사 상세 응답의 보류 표시는 같은 주문일 때만 읽고, 싣지 않은 이전 응답은 모른다(undefined)', () => {
  assert.equal(
    readDriverOrderHoldAt({ id: 'o1', deliveryHoldAt: '2026-11-13T08:00:00.000Z' }, 'o1'),
    '2026-11-13T08:00:00.000Z',
  );
  assert.equal(readDriverOrderHoldAt({ id: 'o1', deliveryHoldAt: null }, 'o1'), null);
  assert.equal(readDriverOrderHoldAt({ id: 'o1' }, 'o1'), undefined);
  assert.equal(readDriverOrderHoldAt({ id: 'o2', deliveryHoldAt: null }, 'o1'), undefined);
  assert.equal(readDriverOrderHoldAt({ id: 'o1', deliveryHoldAt: '' }, 'o1'), undefined);
  assert.equal(readDriverOrderHoldAt(null, 'o1'), undefined);
});

test('배송 중이 아닌 주문은 상태마다 까닭을 알리고, 배송 중이거나 상태를 모르면 촬영을 막지 않는다', () => {
  assert.equal(photoBlockedMessage('DELIVERING'), null);
  assert.equal(photoBlockedMessage(null), null);
  const messages = ['DELIVERY_HELD', 'PREPARING', 'CANCELLED'].map(photoBlockedMessage);
  assert.equal(new Set(messages).size, 3);
  assert.match(messages[0], /보류된 주문/);
  assert.match(messages[1], /아직 배송을 시작하지 않은 주문/);
});

test('파일의 찍은 때는 파일에 남은 시각이고, 없거나 미래면 고른 때다', () => {
  assert.equal(photoFileCapturedAt(1_000, 5_000), 1_000);
  for (const broken of [0, -1, Number.NaN, 9_000, undefined]) {
    assert.equal(photoFileCapturedAt(broken, 5_000), 5_000, String(broken));
  }
});

test('찍을 때 알던 보류 표시만 사진에 남긴다. 그 뒤에 알게 된 보류는 모르는 것으로 둔다', () => {
  const hold = '2026-11-13T08:00:00.000Z';
  assert.equal(holdKnownAtCapture({ capturedAt: 200, known: { holdAt: hold, readAt: 100 } }), hold);
  // 앨범의 예전 사진: 이 보류를 읽기 전에 찍었으므로 보류 전 사진일 수 있다.
  assert.equal(
    holdKnownAtCapture({ capturedAt: 50, known: { holdAt: hold, readAt: 100 } }),
    undefined,
  );
  // 읽은 때까지 보류가 한 번도 없었으면 그 전에 찍었어도 보류 이력은 없었다.
  assert.equal(holdKnownAtCapture({ capturedAt: 50, known: { holdAt: null, readAt: 100 } }), null);
  assert.equal(
    holdKnownAtCapture({ capturedAt: 200, known: { holdAt: undefined, readAt: 0 } }),
    undefined,
  );
});
