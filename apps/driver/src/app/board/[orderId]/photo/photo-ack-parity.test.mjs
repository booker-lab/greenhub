import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const photoCaptureSource = await readFile(new URL('./photo-capture.tsx', import.meta.url), 'utf8');
const photoPolicySource = await readFile(
  new URL('./photo-upload-policy.ts', import.meta.url),
  'utf8',
);
const photoEncodeSource = await readFile(new URL('./photo-encode.ts', import.meta.url), 'utf8');
// 회차 직배송 보내기·결과 분류(화면·대기열 공용)와 사진 업로드 대기열(Y3) 모듈.
const sendSource = await readFile(new URL('./round-direct-send.ts', import.meta.url), 'utf8');
const pendingPolicySource = await readFile(
  new URL('./pending-photo-policy.ts', import.meta.url),
  'utf8',
);
const pendingRunnerSource = await readFile(
  new URL('./pending-photo-runner.ts', import.meta.url),
  'utf8',
);
const pendingClientSource = await readFile(
  new URL('./pending-photo-client.ts', import.meta.url),
  'utf8',
);
const pendingStoreSource = await readFile(
  new URL('./pending-photo-store.ts', import.meta.url),
  'utf8',
);
const pendingUploaderSource = await readFile(
  new URL('./pending-photo-uploader.tsx', import.meta.url),
  'utf8',
);
const attachedFinishSource = await readFile(
  new URL('./attached-photo-finish.ts', import.meta.url),
  'utf8',
);
const providersSource = await readFile(new URL('../../../providers.tsx', import.meta.url), 'utf8');

const detailSource = await readFile(new URL('../order-detail.tsx', import.meta.url), 'utf8');
const queueFn = photoCaptureSource.slice(
  photoCaptureSource.indexOf('async function queueRoundDirectPhoto('),
  photoCaptureSource.indexOf('async function uploadPendingNow('),
);

const legacyStart = photoCaptureSource.indexOf('uploadLegacyHubPhoto(orderId');
assert.ok(legacyStart !== -1, 'legacy-hub upload branch가 있어야 한다');
const legacyEnd = photoCaptureSource.indexOf('router.replace', legacyStart);
assert.ok(legacyEnd !== -1, 'legacy branch 뒤에 board 이동이 있어야 한다');
const legacySlice = photoCaptureSource.slice(legacyStart, legacyEnd);

// 구현과 동일한 의미의 판정 미러다. 소스 계약이 바뀌면 아래 behavioral 테스트와
// source-contract 테스트 중 최소 하나가 먼저 실패한다.
function isLegacyHubStatusAck(result, orderId) {
  if (!result || typeof result !== 'object') return false;
  return result.orderId === orderId && result.status === 'HUB_ARRIVED';
}

function parseLegacyAck(bodyText) {
  return JSON.parse(bodyText);
}

// A. 정상 response: orderId 동일 + HUB_ARRIVED → success
test('A. 정상 ACK(orderId 동일 + HUB_ARRIVED)는 success다', () => {
  const ack = parseLegacyAck(JSON.stringify({ orderId: 'order-1', status: 'HUB_ARRIVED' }));
  assert.equal(isLegacyHubStatusAck(ack, 'order-1'), true);
});

// B. orderId mismatch → success 취급 금지
test('B. orderId mismatch는 success가 아니다', () => {
  const ack = parseLegacyAck(JSON.stringify({ orderId: 'order-OTHER', status: 'HUB_ARRIVED' }));
  assert.equal(isLegacyHubStatusAck(ack, 'order-1'), false);
});

// C. status mismatch → success 취급 금지
test('C. status mismatch는 success가 아니다', () => {
  const ack = parseLegacyAck(JSON.stringify({ orderId: 'order-1', status: 'DELIVERING' }));
  assert.equal(isLegacyHubStatusAck(ack, 'order-1'), false);
});

// D. body 손상/필수 field 누락 → success 취급 금지
test('D. body 손상/필수 field 누락은 success가 아니다', () => {
  assert.throws(() => parseLegacyAck('not-json{{{'), SyntaxError);
  assert.equal(isLegacyHubStatusAck(null, 'order-1'), false);
  assert.equal(isLegacyHubStatusAck(undefined, 'order-1'), false);
  assert.equal(isLegacyHubStatusAck({}, 'order-1'), false);
  assert.equal(isLegacyHubStatusAck({ orderId: 'order-1' }, 'order-1'), false);
  assert.equal(isLegacyHubStatusAck({ status: 'HUB_ARRIVED' }, 'order-1'), false);
});

// E. double click → legacy upload 1회 (ref 기반 in-flight guard 미러)
test('E. in-flight 중 중복 dispatch는 두 번째 호출을 막는다', () => {
  let uploadCalls = 0;
  const guard = { current: false };
  function dispatch() {
    if (guard.current) return false;
    guard.current = true;
    uploadCalls += 1;
    return true;
  }
  assert.equal(dispatch(), true);
  assert.equal(dispatch(), false);
  assert.equal(uploadCalls, 1);
});

test('legacy-hub는 response.ok만으로 성공 처리하지 않고 semantic ACK를 확인한다', () => {
  assert.match(legacySlice, /response\.json\(\)/);
  assert.match(legacySlice, /ack\.orderId\s*!==\s*orderId/);
  assert.match(legacySlice, /ack\.status\s*!==\s*['"]HUB_ARRIVED['"]/);
});

test('legacy-hub mismatch는 board 이동 없이 uncertainty path로 수렴한다', () => {
  assert.match(legacySlice, /결과를 확인할 수 없어요\. 주문 상태를 다시 확인해 주세요\./);
  const ackCheckIndex = legacySlice.indexOf('ack.orderId');
  assert.ok(ackCheckIndex !== -1, 'ACK 검사가 legacy branch 안에 있어야 한다');
  // ACK 검사보다 앞에 board 이동이 있으면 안 된다: throw가 router.replace를 건너뛴다.
  assert.doesNotMatch(legacySlice, /router\.replace/);
  assert.match(photoCaptureSource, /결과를 확인할 수 없어요\. 주문 상태를 다시 확인해 주세요\./);
});

test('legacy-hub에 requestId/idempotency key 방식을 복사하지 않는다', () => {
  assert.doesNotMatch(legacySlice, /idempotencyKey/);
  assert.doesNotMatch(legacySlice, /requestId/);
});

test('legacy-hub 중복 dispatch는 ref 기반 in-flight guard로 막는다', () => {
  assert.match(photoCaptureSource, /uploadInFlightRef/);
  assert.match(photoCaptureSource, /if\s*\(uploadInFlightRef\.current\)\s*return/);
  assert.match(photoCaptureSource, /uploadInFlightRef\.current\s*=\s*true/);
  assert.match(photoCaptureSource, /uploadInFlightRef\.current\s*=\s*false/);
});

test('round-direct keyed ACK 계약 회귀 없음', () => {
  // 보내기·ACK 판정은 round-direct-send가 맡고 대기열 실행기만 그 함수를 쓴다. 화면은 직접 보내지 않는다.
  assert.match(pendingRunnerSource, /sendRoundDirectPhoto\(\{/);
  assert.doesNotMatch(photoCaptureSource, /sendRoundDirectPhoto|\/delivery-photos/);
  assert.match(sendSource, /form\.append\(['"]idempotencyKey['"],\s*args\.idempotencyKey\)/);
  // ACK 판정은 순수 함수로 옮겼다: orderId·photoId·DELIVERED를 모두 확인한다.
  assert.match(sendSource, /isDeliveryPhotoAck\(result,\s*orderId\)/);
  assert.match(photoPolicySource, /ack\.orderId\s*===\s*orderId/);
  assert.match(photoPolicySource, /typeof ack\.photoId\s*===\s*['"]string['"]/);
  assert.match(photoPolicySource, /ack\.status\s*===\s*['"]DELIVERED['"]/);
});

test('실패는 round-direct-send가 원인을 분류하고, 거점 문구를 쓰지 않는다', () => {
  // 기사 명령 공통 코드에 더해 이 경로 전용 코드(촬영 뒤 새 보류)만 읽는다.
  assert.match(sendSource, /readPhotoErrorCode\(response\)/);
  assert.match(sendSource, /readDriverOrderErrorCode\(body\)/);
  assert.match(sendSource, /classifyPhotoUploadFailure\(\{\s*kind:\s*['"]network['"]\s*\}\)/);
  assert.match(sendSource, /classifyPhotoUploadFailure\(\{\s*kind:\s*['"]ack['"]\s*\}\)/);
});

test('사진 연결 뒤 완료만 빠진 주문의 마무리는 배송 중을 다시 확인한 뒤 완료 요청을 한 번만 보낸다', () => {
  const readAt = attachedFinishSource.indexOf('apiRead(`/driver/orders/');
  const guardAt = attachedFinishSource.search(/!== 'DELIVERING'\)\s*return false/);
  const patchAt = attachedFinishSource.indexOf("method: 'PATCH'");
  assert.ok(readAt !== -1 && guardAt > readAt && patchAt > guardAt);
  assert.equal((attachedFinishSource.match(/apiFetch\(\n/g) ?? []).length, 1);
  // 서버의 사진 전제 DELIVERED 전이를 쓴다(사진 URL 없이).
  assert.match(attachedFinishSource, /JSON\.stringify\(\{\s*status:\s*['"]DELIVERED['"]\s*\}\)/);
  assert.match(attachedFinishSource, /ack\.orderId === orderId && ack\.status === 'DELIVERED'/);
});

test('사진은 업로드 전에 축소·JPEG 재인코딩되고 카메라·파일 선택이 같은 경로를 탄다', () => {
  assert.match(
    photoCaptureSource,
    /encodeDeliveryJpeg\(video,\s*video\.videoWidth,\s*video\.videoHeight\)/,
  );
  assert.match(photoCaptureSource, /loadImageSource\(file\)/);
  assert.match(
    photoCaptureSource,
    /encodeDeliveryJpeg\(decoded\.source,\s*decoded\.width,\s*decoded\.height\)/,
  );
  // 원본 파일을 그대로 올리지 않는다.
  assert.doesNotMatch(photoCaptureSource, /setBlob\(file\)/);
  assert.match(photoEncodeSource, /computeScaledSize\(/);
  assert.match(photoEncodeSource, /planNextEncodeStep\(/);
  assert.match(photoEncodeSource, /canvas\.toBlob\(/);
});

test('legacy Storage lifecycle을 건드리지 않는다', () => {
  assert.match(photoCaptureSource, /uploadLegacyHubPhoto\(orderId,\s*blob\)/);
  assert.doesNotMatch(photoCaptureSource, /deleteObject|uploadDeliveryPhoto/);
});

// 새로고침·직접 진입 시 세션을 다시 받는다. 세션 전에 완료를 누르면 upload()가
// 조용히 반환하므로, 완료 버튼은 세션 준비 전까지 비활성이어야 한다.
test('완료 버튼은 세션(access token)이 준비되기 전까지 비활성이다', () => {
  assert.match(
    photoCaptureSource,
    /const sessionReady = Boolean\(session\?\.user\?\.accessToken\);/,
  );
  assert.match(photoCaptureSource, /disabled=\{!captured \|\| uploading \|\| !sessionReady\}/);
});

// D-04·R-01: 완료 알림·최근 완료 기억은 실행기가 완료를 확인한 뒤 pending-photo-client가 남긴다.
test('사진 화면은 완료 알림·최근 완료 기억을 직접 남기지 않고, 저장한 뒤 결과를 기다리지 않는다', () => {
  assert.doesNotMatch(photoCaptureSource, /toast\.add\(|rememberCompletedOrder\(/);
  const uploadSlice = photoCaptureSource.slice(
    photoCaptureSource.indexOf('async function upload()'),
  );
  // 회차 직배송은 저장하고 바로 끝난다. 아래 목록 이동은 거점 도착에만 닿는다.
  const queueAt = uploadSlice.indexOf('await queueRoundDirectPhoto(blob);\n        return;');
  const legacyAt = uploadSlice.indexOf('uploadLegacyHubPhoto(orderId');
  assert.ok(queueAt !== -1 && legacyAt > queueAt);
  assert.doesNotMatch(legacySlice, /rememberCompletedOrder\(/);
});

// D-21: 받는 형식(JPEG)은 그대로 두고 안내 문구만 할 일 중심으로 바꾼다.
test('JPEG가 아닌 사진은 형식 이름 대신 카메라 촬영으로 다시 찍도록 안내한다', () => {
  assert.match(
    photoCaptureSource,
    /이 사진 형식은 올릴 수 없어요\. '카메라 촬영'이나 '카메라 앱으로 찍기'로 새로 찍어 주세요\./,
  );
  assert.match(
    photoCaptureSource,
    /file\.type\s*!==\s*['"]image\/jpeg['"]\)\s*\{\s*setError\(NON_JPEG_PHOTO_MESSAGE\)/,
  );
  assert.doesNotMatch(photoCaptureSource, /JPEG 사진만 선택할 수 있습니다/);
});

// D-05: 주소 안내는 화면을 열 때 기사 주문 조회 응답에서 같은 주문일 때만 읽는다.
test('촬영 화면 주소 안내는 기사 주문 조회 응답에서 같은 주문일 때만 읽는다', () => {
  assert.match(photoCaptureSource, /summary: readPhotoOrderSummary\(payload, orderId\)/);
  assert.match(photoCaptureSource, /isRoundDirect && orderSummary && \(/);
});

// 촬영 뒤 새 보류(Y3): 화면을 열 때 본 보류 표시를 사진 요청과 대기열 항목에 싣는다.
test('사진에는 찍은 때와 그때 알던 보류 표시를 묶고, 저장할 때의 값으로 바꾸지 않는다', () => {
  assert.match(photoCaptureSource, /holdAt: readDriverOrderHoldAt\(payload, orderId\)/);
  const captureFn = photoCaptureSource.slice(
    photoCaptureSource.indexOf('async function capture()'),
    photoCaptureSource.indexOf('function showPhoto('),
  );
  // 사진을 만드는 데 걸리는 시간 동안 바뀐 값을 쓰지 않도록 만들기 전에 정한다.
  const markAt = captureFn.indexOf('const mark = markCapture(Date.now());');
  assert.ok(markAt !== -1 && markAt < captureFn.indexOf('encodeDeliveryJpeg('));
  assert.match(
    photoCaptureSource,
    /markCapture\(photoFileCapturedAt\(file\.lastModified, Date\.now\(\)\)\)/,
  );
  assert.match(queueFn, /expectedHoldAt: captureMarkRef\.current\.holdAt/);
  assert.match(queueFn, /capturedAt: captureMarkRef\.current\.capturedAt/);
});

test('보류로 거절된 사진을 확인하면 거절된 보류 표시를 잊고 주문을 다시 읽는다', () => {
  assert.match(
    photoCaptureSource,
    /const rejectedByHold = pendingEntry\?\.lastFailure === 'STALE_HOLD';/,
  );
  const effectAt = photoCaptureSource.indexOf('if (!rejectedByHold) return;');
  const effect = photoCaptureSource.slice(effectAt, photoCaptureSource.indexOf('}, [', effectAt));
  // 그 사이 새로 읽은 표시는 지우지 않는다.
  assert.match(
    effect,
    /if \(knownHoldRef\.current\.holdAt === rejectedHoldAt\) \{\s*knownHoldRef\.current = \{ holdAt: undefined, readAt: 0 \};/,
  );
  assert.match(effect, /setReadKey\(\(key\) => key \+ 1\)/);
  // 상세 안에서 연 촬영 화면은 상세가 읽은 주문을 쓰므로 상세도 다시 읽는다.
  assert.match(
    detailSource,
    /const rejectedByHold = pendingPhoto\?\.lastFailure === 'STALE_HOLD';\s*useEffect\(\(\) => \{\s*if \(rejectedByHold\) setReadKey\(\(key\) => key \+ 1\);\s*\}, \[rejectedByHold\]\);/,
  );
});

// D-06: 미리보기 상태 버튼은 세로로 쌓아 확정 버튼을 한 줄 전체 폭으로 둔다.
test('미리보기 하단 버튼은 세로로 쌓고 확정 버튼은 전체 폭이다', () => {
  const barAt = photoCaptureSource.indexOf(
    '{!showPendingPanel && (captured || isRoundDirect) && (',
  );
  assert.ok(barAt !== -1);
  const barEnd = photoCaptureSource.indexOf('error && captured && (', barAt);
  assert.ok(barEnd > barAt);
  const bar = photoCaptureSource.slice(barAt, barEnd);
  assert.match(bar, /flexDirection: 'column'/);
  assert.equal((bar.match(/\bfullWidth\b/g) ?? []).length, 2);
  assert.doesNotMatch(bar, /flex-1/);
  assert.match(bar, /'올리는 중…'/);
});

test('R-03: 사진 화면 뒤로가기는 상세와 같은 판정을 쓰고 기록이 없으면 주문 상세로 replace한다', () => {
  const button = photoCaptureSource.slice(photoCaptureSource.indexOf('aria-label="뒤로가기"'));
  assert.match(
    button.slice(0, 200),
    /stopStream\(\);\s*goToOrder\(\);/,
    '스트림 정리가 먼저여야 한다',
  );
  const start = photoCaptureSource.indexOf('function goToOrder() {');
  const slice = photoCaptureSource.slice(start, photoCaptureSource.indexOf('\n  }\n', start));
  // 상세 안에서 열었으면 촬영만 닫는다(서버 이동 없음).
  const inside = slice.indexOf('closeInPlace(closePhotoHref(window.location.href))');
  const decide = slice.indexOf(
    'resolveDriverDetailBackAction(readDriverDetailBackContext(window))',
  );
  const back = slice.indexOf('router.back()');
  // biome-ignore lint/suspicious/noTemplateCurlyInString: 소스 글자를 그대로 찾는다.
  const replace = slice.indexOf('router.replace(`/board/${encodeURIComponent(orderId)}`)');
  assert.ok(inside !== -1 && decide > inside);
  assert.ok(back > decide && replace > back, '기록 있으면 back, 없으면 상세 replace');
});

test('배송 중이 아니면 촬영 대신 까닭을 보이고, 대기열 안내가 있으면 그것이 먼저다', () => {
  assert.match(
    photoCaptureSource,
    /if \(isRoundDirect && !showPendingPanel\) \{\s*blockedMessage =/,
  );
  assert.match(
    photoCaptureSource,
    /if \(cameraClosed && stream\) stopStream\(\);\s*\}, \[cameraClosed, stream\]\);/,
  );
  assert.match(photoCaptureSource, /if \(blockedMessage !== null\) \{\s*return \(/);
});

test('R-09: 사진 화면 안내 글은 낱말 중간에서 끊지 않는다', () => {
  assert.ok((photoCaptureSource.match(/wordBreak: 'keep-all'/g) ?? []).length >= 4);
});

// ── Y3 사진 업로드 대기열 ─────────────────────────────────────────────

// 주석(설명에 나오는 이름)은 빼고 코드만 본다.
function codeOnly(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

test('Y3: 회차 직배송 사진은 보내지 않고 먼저 저장하며, 찍은 바이트와 새 키를 그대로 넣는다', () => {
  assert.match(queueFn, /bytes: await photo\.arrayBuffer\(\)/);
  assert.match(queueFn, /idempotencyKey: globalThis\.crypto\.randomUUID\(\)/);
  assert.doesNotMatch(queueFn, /encodeDeliveryJpeg|apiFetch|apiRead|navigator\.onLine/);
  // 화면이 만드는 키는 이 한 곳뿐이다.
  assert.equal((photoCaptureSource.match(/randomUUID\(/g) ?? []).length, 1);
  // 저장하지 못하면 사진을 화면에 둔 채 알린다.
  assert.match(queueFn, /setError\(PHOTO_QUEUE_FAILED_MESSAGE\)/);
  assert.doesNotMatch(queueFn, /setBlob\(null\)/);
});

test('Y3: 이 주문 사진이 대기열에 있으면 새 키로 보내지 않고 재촬영을 막는다', () => {
  // 확인과 저장을 나누지 않는다. 저장소가 한 거래 안에서 비었을 때만 넣고, 이미 있으면 그 사진의 안내를 보인다.
  assert.match(
    queueFn,
    /const saved = entry \? await enqueuePendingPhoto\(entry, orderSummary\) : 'failed';/,
  );
  assert.match(queueFn, /if \(saved === 'failed'\) \{\s*setError\(PHOTO_QUEUE_FAILED_MESSAGE\)/);
  // 확인하고 지우는 것도 화면에 보인 그 사진뿐이다.
  assert.match(
    pendingClientSource,
    /store\.delete\(pendingPhotoEntryKey\(photo\), photo\.idempotencyKey\)/,
  );
  assert.match(photoCaptureSource, /\{!showPendingPanel && !stream && !captured && \(/);
  assert.match(photoCaptureSource, /\{!showPendingPanel && isRoundDirect && \(\s*<>\s*<input/);
  assert.match(photoCaptureSource, /\{!showPendingPanel && captured && \(/);
  // "지금 올리기"는 자동 실행과 같은 함수(같은 잠금)를 쓴다.
  assert.match(photoCaptureSource, /await runPendingPhotoNow\(orderId\)/);
});

test('Y3: 대기열은 사진 업로드 POST만 다시 보내고 PATCH DELIVERED·새 키·재인코딩을 만들지 않는다', () => {
  for (const raw of [pendingRunnerSource, pendingClientSource, pendingPolicySource, sendSource]) {
    const source = codeOnly(raw);
    assert.doesNotMatch(source, /method:\s*['"]PATCH['"]/);
    assert.doesNotMatch(source, /\/status`/);
    assert.doesNotMatch(source, /randomUUID|encodeDeliveryJpeg/);
  }
  assert.match(sendSource, /\/delivery-photos`/);
  assert.match(pendingRunnerSource, /sendRoundDirectPhoto\(\{/);
  assert.match(pendingRunnerSource, /new Blob\(\[bytes\], \{ type: 'image\/jpeg' \}\)/);
});

test('Y3: 대기열 완료 알림·최근 완료 기억은 같은 키 재전송 ACK 뒤 한 곳에서만 남긴다', () => {
  const at = pendingClientSource.indexOf('function onCompleted(');
  assert.ok(at !== -1);
  const block = pendingClientSource.slice(at, pendingClientSource.indexOf('\n}\n', at));
  assert.match(
    block,
    /summary \? deliveryCompletedMessage\(summary\) : PENDING_PHOTO_MESSAGES\.COMPLETED/,
  );
  assert.match(
    block,
    /rememberCompletedOrder\(\{ orderId: entry\.orderId, userId: entry\.userId \}\)/,
  );
  // 알림은 완료와 멈춤(기사가 떠난 뒤에도 알아야 한다) 두 가지다.
  assert.equal((pendingClientSource.match(/toast\.add\(/g) ?? []).length, 2);
  assert.equal((pendingClientSource.match(/rememberCompletedOrder\(/g) ?? []).length, 1);
  // 실행기는 완료(ack)에서만 onCompleted를 부른다.
  const doneAt = pendingRunnerSource.indexOf("if (outcome.action === 'done' || finished) {");
  assert.ok(doneAt !== -1);
  assert.match(
    pendingRunnerSource.slice(doneAt, doneAt + 200),
    /await deps\.store\.delete\(key, photo\);[\s\S]*deps\.onCompleted\?\.\(counted\);/,
  );
  assert.equal((pendingRunnerSource.match(/deps\.onCompleted\?\.\(/g) ?? []).length, 1);
});

test('Y3: 토큰은 저장하지 않고 실행마다 getSession()으로 새로 받는다', () => {
  assert.doesNotMatch(pendingPolicySource, /accessToken/);
  assert.doesNotMatch(pendingStoreSource, /accessToken/);
  assert.match(pendingClientSource, /await getSession\(\{ broadcast: false \}\)/);
  // 옛 토큰을 돌려받았으면(갱신 응답을 잃음) 앱의 세션 재확인에 맡긴다. 여기서 따로 되풀이하지 않는다.
  assert.match(
    pendingClientSource,
    /if \(probedAccessToken\(user\) === null\) requestSessionRecheck\(\);/,
  );
  // Service Worker·Background Sync를 쓰지 않는다.
  for (const source of [pendingClientSource, pendingRunnerSource, pendingUploaderSource]) {
    assert.doesNotMatch(codeOnly(source), /serviceWorker|SyncManager|sync\.register/);
  }
});

test('Y3: 업로드 대기열 실행기는 SessionProvider 안에 있고 앱 열기·연결 복구·화면 복귀·페이지 복원에 깨어난다', () => {
  const providerAt = providersSource.indexOf('<SessionProvider');
  const uploaderAt = providersSource.indexOf('<PendingPhotoUploader />');
  const providerEnd = providersSource.indexOf('</SessionProvider>');
  assert.ok(providerAt !== -1 && uploaderAt > providerAt && uploaderAt < providerEnd);
  assert.match(pendingUploaderSource, /status !== 'authenticated'/);
  assert.match(pendingUploaderSource, /addEventListener\('online', kick\)/);
  assert.match(pendingUploaderSource, /addEventListener\('pageshow', kick\)/);
  assert.match(pendingUploaderSource, /addEventListener\('visibilitychange', handleVisibility\)/);
  assert.match(pendingUploaderSource, /subscribePendingPhotoKick\(kick\)/);
  assert.match(pendingUploaderSource, /removeEventListener\('online', kick\)/);
  assert.match(pendingUploaderSource, /removeEventListener\('pageshow', kick\)/);
});

test('Y3: 세션이 없거나 쓸 수 없어도 앱 열기·화면 복귀 때 12시간 만료 정리(runAll)를 돌린다', () => {
  assert.match(pendingUploaderSource, /if \(status === 'loading' \|\| sessionUsable\) return;/);
  const effectAt = pendingUploaderSource.indexOf(
    "if (status === 'loading' || sessionUsable) return;",
  );
  const effect = pendingUploaderSource.slice(
    effectAt,
    pendingUploaderSource.indexOf('}, [status, sessionUsable]);', effectAt),
  );
  assert.match(effect, /void runner\.runAll\(\)/);
  assert.match(effect, /addEventListener\('visibilitychange', expire\)/);
  assert.match(effect, /removeEventListener\('visibilitychange', expire\)/);
});

test('화면은 대기열을 읽지 못했을 때 마지막으로 알던 상태를 두고 다시 읽는다(목록·지도·상세 공용)', () => {
  const at = pendingClientSource.indexOf('export function usePendingPhotos(');
  const hook = pendingClientSource.slice(at, pendingClientSource.indexOf('\n}\n', at));
  assert.match(hook, /unread \? keepKnownPendingPhotos\(saved, mine\) : mine/);
  // 앱 메모리에만 있던 사진은 메모리를 그대로 읽으므로 "마지막으로 알던 저장 사진"에 넣지 않는다.
  assert.match(hook, /if \(!unread\) \{\s*saved = mine\.filter\(/);
  assert.match(hook, /if \(unread\) wakeAt\.push\(PENDING_PHOTO_BACKOFF_MS\[0\]\)/);
  const countAt = pendingClientSource.indexOf('export function usePendingPhotoCount(');
  assert.match(
    pendingClientSource.slice(countAt),
    /unread \? Math\.max\(known, entries\.length\) : entries\.length/,
  );
});
