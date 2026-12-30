import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const boardSource = await readFile(new URL('./_client.tsx', import.meta.url), 'utf8');
const boardPageSource = await readFile(new URL('./page.tsx', import.meta.url), 'utf8');
const proxySource = await readFile(new URL('../../proxy.ts', import.meta.url), 'utf8');
const revalidateSource = await readFile(
  new URL('../../hooks/useRevalidateOnReturn.ts', import.meta.url),
  'utf8',
);
const inPlaceSource = await readFile(
  new URL('./_lib/in-place-navigation.tsx', import.meta.url),
  'utf8',
);
const cardSource = await readFile(
  new URL('../../components/OrderCard.tsx', import.meta.url),
  'utf8',
);
const detailSource = await readFile(new URL('./[orderId]/order-detail.tsx', import.meta.url), 'utf8');
const mapSource = await readFile(new URL('../map/page.tsx', import.meta.url), 'utf8');
const paymentSource = await readFile(
  new URL('./_lib/redelivery-payment.ts', import.meta.url),
  'utf8',
);
const photoCaptureSource = await readFile(
  new URL('./[orderId]/photo/photo-capture.tsx', import.meta.url),
  'utf8',
);
const photoEncodeSource = await readFile(
  new URL('./[orderId]/photo/photo-encode.ts', import.meta.url),
  'utf8',
);
const photoPolicySource = await readFile(
  new URL('./[orderId]/photo/photo-upload-policy.ts', import.meta.url),
  'utf8',
);
// 회차 직배송 사진 보내기·결과 분류는 사진 화면과 업로드 대기열이 함께 쓰는 모듈로 옮겼다(Y3).
const roundDirectSendSource = await readFile(
  new URL('./[orderId]/photo/round-direct-send.ts', import.meta.url),
  'utf8',
);
const pilotPhotoRouteSource = await readFile(
  new URL('./[orderId]/photo/round-direct/page.tsx', import.meta.url),
  'utf8',
);
const legacyPhotoRouteSource = await readFile(
  new URL('./[orderId]/photo/page.tsx', import.meta.url),
  'utf8',
);
const legacyStorageSource = await readFile(
  new URL('./[orderId]/photo/legacy-hub-photo.ts', import.meta.url),
  'utf8',
);
const driverConfigSource = await readFile(
  new URL('../../../next.config.ts', import.meta.url),
  'utf8',
);
const detailHelperSource = await readFile(
  new URL('./_lib/driver-order-detail.ts', import.meta.url),
  'utf8',
);
const holdModalSource = await readFile(
  new URL('./[orderId]/_components/DeliveryHoldModal.tsx', import.meta.url),
  'utf8',
);
const listReadSource = await readFile(new URL('../../lib/driver-list-read.ts', import.meta.url), 'utf8');

import {
  buildDriverListScope,
  classifyDriverListReadStatus,
  DriverListReadError,
  shouldPreserveDriverListOnReadError,
  toDriverListReadError,
  toDriverListReadErrorKind,
} from '../../lib/driver-list-read.ts';

test('Driver Board는 Driver role API에서 세 상태를 조회한다', () => {
  assert.match(boardSource, /apiRead\(\s*['"]\/driver\/orders['"]/);
  assert.doesNotMatch(boardSource, /onSnapshot|collection\(db|from ['"]firebase\/firestore['"]/);
});

test('API 결과의 PREPARING·DELIVERING·DELIVERY_HELD를 각각의 Board 탭에 유지한다', () => {
  assert.match(boardSource, /setPreparing\(orders\.filter/);
  assert.match(boardSource, /order\.status\s*===\s*['"]PREPARING['"]/);
  assert.match(
    boardSource,
    /order\.status\s*===\s*['"]DELIVERING['"]\s*\|\|\s*order\.status\s*===\s*['"]DELIVERY_HELD['"]/,
  );
});

test('주문 카드는 안정적인 test id와 배송 보류 상태 배지를 제공한다', () => {
  assert.match(cardSource, /data-testid=\{`driver-order-\$\{order\.id\}`\}/);
  assert.match(cardSource, /order\.status\s*===\s*['"]DELIVERY_HELD['"]/);
  assert.match(cardSource, />\s*배송 보류\s*</);
});

// 2026-12-02 사용자 결정(배정 전에는 동 단위 주소만): API는 배정 전 주문에 받는 분 이름을 싣지 않는다.
// 목록 행·상세·지도 행은 그 자리에 빈 표시 대신 공개 시점 안내를 쓰고(거점 픽업은 받는 분만), 본인 배정 주문은 이름을 그대로 쓴다.
test('배정 전 주문은 목록 행·상세·지도 행의 받는 분 자리에 공개 시점 안내를 쓴다', () => {
  for (const source of [cardSource, detailSource, mapSource]) {
    assert.match(source, /isPreAssignmentOrder\(order\)\s*\?\s*preAssignmentNote\(order\)/);
    assert.match(source, /order\.buyerName/);
  }
});

test('Driver 상세는 Driver detail API를 사용하고 raw Firestore 주문을 읽지 않는다', () => {
  assert.match(detailSource, /apiRead\(`\/driver\/orders\//);
  assert.doesNotMatch(detailSource, /onSnapshot|doc\(db|from ['"]firebase\/firestore['"]/);
});

test('Driver Map은 Driver 목록 API를 사용하고 raw Firestore 주문을 읽지 않는다', () => {
  assert.match(mapSource, /apiRead\(\s*['"]\/driver\/orders['"]/);
  assert.doesNotMatch(mapSource, /onSnapshot|collection\(db|from ['"]firebase\/firestore['"]/);
});

test('보류·준비 주문 상세는 결제 의미에 따라 배송 시작·재개를 차단하거나 허용한다', () => {
  assert.match(detailSource, /isDeliveryStartAllowed\(order\.redeliveryPayment\)/);
  assert.match(detailSource, /deliveryStartAllowed\s*\?/);
  assert.match(detailSource, /disabled/);
  assert.match(detailSource, /isHeld[\s\S]*updateStatus\(['"]DELIVERING['"]\)/);
  assert.match(detailSource, />\s*배송 재개\s*</);
  assert.match(
    detailSource,
    /isDriverOrderStatusAck\(result,\s*orderId,\s*status\)/,
  );
  assert.match(detailSource, /도착 사진 찍고 완료/);
});

test('Driver Card는 결제 대기·완료·운영 확인 상태를 표시한다', () => {
  assert.match(cardSource, /getRedeliveryPaymentPresentation\(order\.redeliveryPayment\)/);
  assert.match(cardSource, /payment\.label/);
  assert.match(paymentSource, /재배송비 결제 대기/);
  assert.match(paymentSource, /재배송비 결제 완료/);
  assert.match(paymentSource, /운영 확인 필요/);
});

// findings §5.4: 운영 확인 필요(requiresRecovery) 결제 상태의 운영팀 전화 버튼. fixture에 없는 상태라 화면 대신 소스로 잇는다.
test('운영 확인 필요 결제 상태면 상세가 운영팀 tel 링크 버튼을 둔다', () => {
  assert.match(detailSource, /import \{ DRIVER_OPS_CONTACT \} from '@\/lib\/ops-contact';/);
  const blockAt = detailSource.indexOf('{paymentPresentation.needsOps && (');
  assert.ok(blockAt !== -1, '운영팀 전화 링크는 needsOps로만 보여야 한다');
  const block = detailSource.slice(blockAt, detailSource.indexOf('</a>', blockAt));
  assert.match(block, /<a\s+href=\{DRIVER_OPS_CONTACT\.phoneHref\}/);
  assert.match(block, /\{DRIVER_OPS_CONTACT\.label\}에 전화/);
  // 링크는 결제 상태 안내 블록(paymentPresentation) 안에만 있다.
  const cardAt = detailSource.indexOf('{paymentPresentation && (');
  assert.ok(cardAt !== -1 && cardAt < blockAt);
  assert.equal(detailSource.match(/DRIVER_OPS_CONTACT\.phoneHref/g)?.length, 1);
  // 표시 판정: needsOps는 운영 확인 필요에서만 true다.
  assert.match(
    paymentSource,
    /payment\.requiresRecovery \|\| RECOVERY_STATES\.includes\(payment\.status\)/,
  );
});

test('Driver 배송 시작 판정은 required·paid·requiresRecovery만 사용하고 canPay를 사용하지 않는다', () => {
  // canPay는 표시 문구(재배송비 결제 전, D-03)에만 쓰고 버튼 잠금 판정에는 쓰지 않는다.
  const gateAt = paymentSource.indexOf('export function isDeliveryStartAllowed');
  const gateEnd = paymentSource.indexOf('\n}\n', gateAt);
  assert.ok(gateAt !== -1 && gateEnd > gateAt, 'isDeliveryStartAllowed가 있어야 한다');
  const gateSource = paymentSource.slice(gateAt, gateEnd);
  assert.match(gateSource, /payment\.required\s*===\s*false/);
  assert.match(gateSource, /payment\.paid\s*===\s*true/);
  assert.match(gateSource, /payment\.requiresRecovery\s*===\s*false/);
  assert.doesNotMatch(gateSource, /canPay/);
  assert.doesNotMatch(boardSource, /canPay/);
  assert.doesNotMatch(detailSource, /canPay/);
});

test('MISSING·PENDING·실패 계열 결제 상태는 Driver 배송을 차단한다', () => {
  assert.match(paymentSource, /if\s*\(!payment\)\s*return\s*false/);
  assert.match(paymentSource, /['"]MISSING['"]/);
  assert.match(paymentSource, /['"]PENDING['"]/);
  assert.match(paymentSource, /['"]FAILED['"]/);
  assert.match(paymentSource, /['"]REFUNDED['"]/);
  assert.match(paymentSource, /['"]MISMATCHED['"]/);
});

test('Board 조회 실패는 빈 목록이 아닌 재시도 계약을 제공한다', () => {
  assert.match(boardSource, /다시 시도/);
  assert.match(boardSource, /setReloadKey\(\(key\)\s*=>\s*key\s*\+\s*1\)/);
});

test('Board 재시도는 목록 fetch를 다시 실행한다', () => {
  assert.match(boardSource, /sessionStatus,\s*reloadKey\]/);
});

test('Board는 initial loading과 background refreshing을 분리한다', () => {
  assert.match(boardSource, /refreshing/);
  assert.match(boardSource, /setRefreshing\(true\)/);
  assert.match(boardSource, /최신 정보를 확인하고 있어요/);
});

test('Board는 성공한 조회를 기억하고 refresh 실패에 이전 목록을 유지한다', () => {
  assert.match(boardSource, /hasSuccessfulReadRef/);
  assert.match(boardSource, /hasSuccessfulRead/);
  assert.match(boardSource, /기존 목록을 보여드려요/);
});

test('Board는 request sequence로 stale 응답 덮어쓰기를 막는다', () => {
  assert.match(boardSource, /requestIdRef/);
  assert.match(boardSource, /requestId === requestIdRef\.current/);
});

test('Board는 focus 복귀와 visible 복귀에 재조회하고 listener를 정리한다', () => {
  assert.match(boardSource, /addEventListener\(['"]focus['"]/);
  assert.match(boardSource, /addEventListener\(['"]visibilitychange['"]/);
  assert.match(boardSource, /visibilityState\s*===\s*['"]visible['"]/);
  assert.match(boardSource, /removeEventListener\(['"]focus['"]/);
  assert.match(boardSource, /removeEventListener\(['"]visibilitychange['"]/);
});

test('Board는 복귀 한 번에 겹쳐 오는 focus·visibilitychange 재조회를 한 번으로 묶는다', () => {
  assert.match(boardSource, /const REVALIDATE_COALESCE_MS = 1_500;/);
  const at = boardSource.indexOf('const revalidate = () => {');
  assert.ok(at !== -1);
  const block = boardSource.slice(at, at + 300);
  assert.match(block, /if \(now - lastRevalidateAt < REVALIDATE_COALESCE_MS\) return;/);
  assert.ok(
    block.indexOf('lastRevalidateAt = now;') < block.indexOf('setReloadKey((key) => key + 1)'),
  );
  // 두 리스너 모두 같은 묶음 함수를 거친다.
  assert.match(boardSource, /addEventListener\('focus', revalidate\)/);
  assert.match(boardSource, /if \(document\.visibilityState === 'visible'\) revalidate\(\);/);
});

test('Board는 usable token 없음을 auth-required로 표시하고 empty와 분리한다', () => {
  assert.match(boardSource, /authRequired/);
  assert.match(boardSource, /로그인이 끝났어요\. 다시 로그인해 주세요\./);
});

test('Board의 error-only와 empty 렌더는 성공 기록으로 분리된다', () => {
  assert.match(boardSource, /error && !hasSuccessfulRead/);
  assert.match(boardSource, /수거할 주문이 없어요/);
});

test('Detail read 실패는 NOT_FOUND·AUTH_ERROR·FETCH_ERROR로 분리된다', () => {
  assert.match(detailHelperSource, /NOT_FOUND/);
  assert.match(detailHelperSource, /AUTH_ERROR/);
  assert.match(detailHelperSource, /FETCH_ERROR/);
  assert.match(detailSource, /toDriverOrderReadError/);
  assert.match(detailSource, /readError/);
  assert.match(detailSource, /주문을 찾을 수 없어요/);
  assert.match(detailSource, /주문 정보를 불러오지 못했어요/);
});

test('Detail read는 sequence guard와 manual retry를 제공한다', () => {
  assert.match(detailSource, /readSeqRef/);
  assert.match(detailSource, /seq === readSeqRef\.current/);
  assert.match(detailSource, /setReadKey\(\(key\)\s*=>\s*key\s*\+\s*1\)/);
  assert.match(detailSource, /다시 확인/);
});

test('Detail은 성공 ACK 후 authoritative GET으로 수렴한다', () => {
  assert.match(detailSource, /isDriverOrderStatusAck/);
  assert.match(detailSource, /\/driver\/orders\/\$\{encodeURIComponent\(orderId\)\}/);
  assert.match(detailSource, /setOrder\(fresh\)/);
});

test('Detail은 readback 실패를 command 실패와 분리하고 자동 resend하지 않는다', () => {
  assert.match(detailSource, /readbackWarning/);
  assert.match(detailSource, /처리는 됐지만 최신 상태를 아직 확인하지 못했어요/);
  assert.doesNotMatch(detailSource, /setTimeout\(updateStatus/);
  assert.doesNotMatch(detailSource, /setInterval/);
});

test('Detail은 시작·재개 후 서버 상태로 CTA를 다시 계산한다', () => {
  assert.match(detailSource, />\s*상태 확인\s*</);
  assert.match(detailSource, /readDetail\(token\)/);
});

test('DeliveryHoldModal 저장 성공은 parent readback으로 수렴한다', () => {
  assert.match(holdModalSource, /onSaved/);
  assert.match(holdModalSource, /onSaved\?\.\(\)/);
  assert.match(detailSource, /onSaved=\{/);
});

test('Detail에 새로운 payment 권한 계산이 생기지 않는다', () => {
  assert.doesNotMatch(detailSource, /canPay/);
  assert.doesNotMatch(detailSource, /orderCharges/);
  assert.doesNotMatch(detailSource, /deliveryHold\.(redeliveryFee|chargeId)/);
  assert.match(detailSource, /isDeliveryStartAllowed\(order\.redeliveryPayment\)/);
});

test('Driver Board·상세는 orderCharges와 raw payment 필드를 직접 조회·조합하지 않는다', () => {
  for (const source of [boardSource, cardSource, detailSource, paymentSource]) {
    assert.doesNotMatch(source, /orderCharges/);
    assert.doesNotMatch(source, /deliveryHold\.(redeliveryFee|chargeId)/);
  }
});

test('사진 화면은 heading과 촬영·최종 완료 버튼의 접근 가능한 이름을 제공한다', () => {
  assert.match(photoCaptureSource, /<h1[\s>]/);
  assert.match(photoCaptureSource, /배송 완료 사진/);
  assert.match(photoCaptureSource, /aria-label=['"]사진 촬영['"]/);
  assert.match(photoCaptureSource, /['"]사진 촬영['"]/);
  assert.match(photoCaptureSource, /['"]사진을 등록하고 배송 완료['"]/);
  assert.match(photoCaptureSource, /disabled=\{[^}]*!captured/);
});

test('직배송 사진 링크는 정확한 Pilot 경로로 분리하고 legacy 링크를 보존한다', () => {
  assert.doesNotMatch(detailSource, /flow=round-direct/);
  assert.match(detailSource, /\/photo`\)/);
  // 사진 화면은 판매자 ID를 주문 조회 응답에서 읽으므로 링크 쿼리에 싣지 않는다.
  assert.doesNotMatch(detailSource, /[?&]storeId=/);
  assert.match(pilotPhotoRouteSource, /mode="round-direct"/);
  assert.match(legacyPhotoRouteSource, /mode="legacy"/);
  assert.doesNotMatch(legacyPhotoRouteSource, /flow/);
});

test('사진 화면은 명령 경로의 판매자 ID를 주소창이 아니라 주문 조회 응답에서 읽는다', () => {
  assert.doesNotMatch(photoCaptureSource, /useSearchParams|searchParams/);
  // 거점: 사진·명령을 보내기 전에 판매자 ID를 확인한다. 확인하지 못하면 아무 명령도 보내지 않는다.
  assert.match(
    photoCaptureSource,
    /const storeId = readDriverOrderStoreId\(await response\.json\(\), orderId\);/,
  );
  const uploadAt = photoCaptureSource.indexOf('async function upload()');
  const readAt = photoCaptureSource.indexOf('await readOrderStoreId(token)', uploadAt);
  const legacyAt = photoCaptureSource.indexOf('uploadLegacyHubPhoto(orderId', uploadAt);
  assert.ok(uploadAt !== -1 && readAt > uploadAt, 'upload()가 판매자 ID를 먼저 읽어야 한다');
  assert.ok(readAt < legacyAt, '판매자 ID 확인이 거점 업로드보다 앞서야 한다');
  // 회차 직배송: 주문 조회에서 읽은 값을 대기열에 넣고, 모르면 실행기가 보내기 전에 확인한다.
  assert.match(photoCaptureSource, /storeId: readDriverOrderStoreId\(payload, orderId\)/);
  assert.match(photoCaptureSource, /storeId: loadedStoreIdRef\.current/);
});

test('기사 명령 경로의 ID 조각은 apiPathSegment로 검사·인코딩한다', () => {
  for (const source of [detailSource, photoCaptureSource, holdModalSource, roundDirectSendSource]) {
    const paths = [...source.matchAll(/`\/stores\/\$\{([^}]*)\}\/orders\/\$\{([^}]*)\}/g)];
    assert.ok(paths.length > 0, '명령 경로가 있어야 한다');
    for (const [path, storePart, orderPart] of paths) {
      assert.match(storePart, /^apiPathSegment\(/, path);
      assert.match(orderPart, /^apiPathSegment\(/, path);
    }
  }
});

test('Driver Permissions-Policy는 앱 전체에서 카메라만 자기 출처로 허용한다', () => {
  // 경로별 정책은 클라이언트 이동 시 처음 문서의 정책이 유지되어 촬영 화면에서 카메라가 막힌다.
  assert.match(driverConfigSource, /source:\s*['"]\/\(\.\*\)['"]/);
  assert.match(driverConfigSource, /camera=\(self\), microphone=\(\), geolocation=\(\)/);
  assert.doesNotMatch(driverConfigSource, /camera=\(\)/);
  assert.doesNotMatch(driverConfigSource, /camera=\*/);
  assert.doesNotMatch(driverConfigSource, /microphone=\(self\)|geolocation=\(self\)/);
  assert.doesNotMatch(driverConfigSource, /source:\s*['"]\/board\/:orderId\/photo/);
});

test('상세·지도·촬영 화면은 다른 앱에 다녀오면 다시 읽고, 상태 변경을 보내는 중에는 건너뛴다', () => {
  assert.match(
    detailSource,
    /useRevalidateOnReturn\(\(\) => \{\s*if \(inFlightRef\.current \|\| recheckingRef\.current\) return;\s*setReadKey/,
  );
  assert.match(mapSource, /useRevalidateOnReturn\(\(\) => setReloadKey\(\(key\) => key \+ 1\)\)/);
  assert.match(
    photoCaptureSource,
    /useRevalidateOnReturn\(\(\) => setReadKey\(\(key\) => key \+ 1\)\)/,
  );
  // focus·visibilitychange가 겹쳐 와도 한 번만 읽고, 화면을 떠나면 듣지 않는다.
  assert.match(revalidateSource, /if \(now - lastAt < COALESCE_MS\) return;/);
  for (const event of ['focus', 'visibilitychange']) {
    assert.match(revalidateSource, new RegExp(`addEventListener\\('${event}'`));
    assert.match(revalidateSource, new RegExp(`removeEventListener\\('${event}'`));
  }
});

// 서버에서 화면을 받는 이동은 신호가 없으면 Next가 전체 이동으로 바꿔 브라우저 오류 화면이 남는다.
test('배송 목록 → 상세 → 촬영 화면은 서버 이동 없이 주소 기록만 더해 열고, 같은 방법으로 목록에 돌아간다', () => {
  // 목록: 카드 링크는 앱 안에서 열고, 상세를 목록 화면 안에서 그린다.
  assert.equal(
    (cardSource.match(/onClick=\{\(event\) => openOrder\(event, order\.id\)\}/g) ?? []).length,
    2,
  );
  assert.match(boardSource, /pushInPlace\(openOrderHref\(window\.location\.href, orderId\)\)/);
  assert.match(boardSource, /<OrderDetail\s+key=\{openOrderId\}/);
  // 상세: 촬영 화면을 상세 안에서 그린다. 상세를 다시 읽는 중(로딩)에도 찍은 사진을 잃지 않게 로딩보다 먼저 본다.
  assert.match(detailSource, /pushInPlace\(openPhotoHref\(window\.location\.href\)\)/);
  const photoAt = detailSource.indexOf('if (photoOpen)');
  assert.ok(photoAt !== -1 && photoAt < detailSource.indexOf('if (readLoading) {\n    return'));
  assert.doesNotMatch(detailSource, /window\.location\.assign/);
  // 여닫힘은 Next의 쿼리가 아니라 해시로 읽는다. 쿼리는 Next가 화면 구조로 기억해, 새로고침한 뒤 뒤로 가면 서버에
  // 화면을 다시 청한다.
  assert.match(boardSource, /const inPlaceParams = useInPlaceParams\(\);/);
  assert.match(boardSource, /readOpenOrderId\(inPlaceParams\)/);
  assert.match(detailSource, /isPhotoOpen\(useInPlaceParams\(\)\)/);
  assert.doesNotMatch(detailSource, /useSearchParams/);
  // 목록으로 돌아가기: 목록 안이면 주소만 바꾸고, 바로 연 화면이면 신호가 없을 때 이동하지 않는다.
  assert.match(inPlaceSource, /window\.history\.pushState\(\{ greenhubInPlace: true \}, '', href\)/);
  assert.match(
    inPlaceSource,
    /if \(insideList\) replaceInPlace\(listHrefFrom\(window\.location\.href, href\)\);\s*else router\.replace\(href\);/,
  );
});

test('목록에서 받아 둔 주문은 휴대폰에 저장하지 않고, 상세 조회 전에는 상태 변경을 막는다', () => {
  assert.match(detailSource, /toListPreviewOrder\(listOrder\)/);
  assert.match(detailSource, /hasOrder: order !== null && !order\.listPreview/);
  assert.match(detailSource, /hasOrder: !order\.listPreview/);
  for (const source of [boardSource, detailSource, inPlaceSource]) {
    assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/);
  }
});

test('Driver 서비스워커는 API·인증 요청을 캐시하지 않고 온라인 복구 자동 새로고침을 끈다', () => {
  assert.match(driverConfigSource, /reloadOnOnline:\s*false/);
  assert.doesNotMatch(driverConfigSource, /reloadOnOnline:\s*true/);
  assert.match(driverConfigSource, /extendDefaultRuntimeCaching:\s*true/);
  assert.match(driverConfigSource, /urlPattern:\s*apiOriginPattern,\s*handler:\s*'NetworkOnly'/);
  assert.match(
    driverConfigSource,
    /request\.headers\.has\('Authorization'\),\s*handler:\s*'NetworkOnly'/,
  );
  assert.match(
    driverConfigSource,
    /url\.pathname\.startsWith\('\/api\/'\),\s*handler:\s*'NetworkOnly'/,
  );
});

test('Driver 서비스워커는 세션이 실린 로그인 검사 화면 문서를 캐시하지 않는다', () => {
  const rule = driverConfigSource.match(
    /sameOrigin && (\/\^.*?\/)\.test\(url\.pathname\),\s*handler:\s*'NetworkOnly'/,
  );
  assert.ok(rule, '보호 화면 NetworkOnly 규칙이 있어야 한다');
  const pattern = new RegExp(rule[1].slice(1, -1));
  for (const path of ['/board', '/board/order-1', '/board/order-1/photo', '/map', '/profile']) {
    assert.ok(pattern.test(path), path);
  }
  for (const path of ['/', '/login', '/boards', '/mapx', '/_next/static/chunks/a.js']) {
    assert.ok(!pattern.test(path), path);
  }
  // proxy의 로그인 검사 경로와 같아야 한다.
  assert.match(proxySource, /const AUTH_PATH_PREFIXES = \['\/board', '\/map', '\/profile'\];/);
  // 기본 pages·pages-rsc 규칙보다 앞서도록 사용자 규칙 배열 안에 둔다.
  const list = driverConfigSource.slice(
    driverConfigSource.indexOf('const networkOnlyRuntimeCaching = ['),
    driverConfigSource.indexOf('];', driverConfigSource.indexOf('const networkOnlyRuntimeCaching = [')),
  );
  assert.match(list, /driver-protected-pages-network-only/);
});

test('목록 화면은 서버에서도 그리고 제목은 날짜 없는 "배송 목록"이다', () => {
  assert.doesNotMatch(boardPageSource, /ssr:\s*false|next\/dynamic|'use client'/);
  assert.match(boardPageSource, /import BoardClient from '\.\/_client';/);
  assert.match(boardPageSource, /<Suspense[\s\S]*<BoardClient \/>/);
  // 목록은 날짜와 관계없이 보이는 주문을 모두 보여 주므로 제목에 오늘 날짜를 쓰지 않는다(D-12).
  // 배송일은 서울 날짜로 판정하는 delivery-day.ts가 행마다 쓴다.
  assert.match(boardSource, />\s*배송 목록\s*</);
  assert.doesNotMatch(boardSource, /오늘 배송 ·/);
  assert.match(cardSource, /formatDeliveryDayLabel\(order\.deliveryDate, new Date\(\)\)/);
  // 브라우저 API는 렌더 중이 아니라 effect 안에서만 쓴다.
  const render = boardSource.slice(boardSource.indexOf('const orders = tab ==='));
  assert.doesNotMatch(render, /window\.|document\.|localStorage|navigator\./);
});

test('사진 화면은 화면이 숨으면 카메라를 끄고 리스너를 정리하며 언마운트 정지를 유지한다', () => {
  const at = photoCaptureSource.indexOf('const handleVisibility = () => {');
  assert.ok(at !== -1);
  const block = photoCaptureSource.slice(at - 200, at + 500);
  assert.match(block, /if \(!stream\) return;/);
  assert.match(
    block,
    /if \(document\.visibilityState !== 'hidden' \|\| preparingRef\.current\) return;\s*stopStream\(\);/,
  );
  assert.match(block, /addEventListener\('visibilitychange', handleVisibility\)/);
  assert.match(block, /removeEventListener\('visibilitychange', handleVisibility\)/);
  assert.match(block, /\}, \[stream\]\);/);
  // 복귀 때는 자동으로 켜지 않고 기존 촬영 시작 버튼 상태(!stream && !captured)로 돌아간다.
  assert.doesNotMatch(block, /startCamera\(/);
  assert.match(photoCaptureSource, /!stream && !captured && \(/);
  // 언마운트 정지와 늦게 도착한 getUserMedia 정지는 그대로다.
  assert.match(
    photoCaptureSource,
    /if \(cameraRequestRef\.current !== requestId\) \{\s*stopMediaStream\(nextStream\);/,
  );
});

test('Pilot 사진 화면은 JPEG 파일 대체 경로와 기존 업로드 계약을 유지한다', () => {
  assert.match(photoCaptureSource, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(photoCaptureSource, /카메라 촬영/);
  assert.match(photoCaptureSource, /facingMode:\s*['"]environment['"]/);
  assert.match(photoCaptureSource, /audio:\s*false/);
  // 카메라 프레임·선택 파일 모두 같은 축소·JPEG 재인코딩 경로(photo-encode)를 탄다.
  assert.match(photoEncodeSource, /canvas\.toBlob/);
  assert.match(photoCaptureSource, /encodeDeliveryJpeg\(/);
  assert.match(photoCaptureSource, /type="file"/);
  assert.match(photoCaptureSource, /isRoundDirect\s*&&\s*\(\s*<>\s*<input/);
  assert.match(photoCaptureSource, /accept="image\/jpeg"/);
  assert.match(photoCaptureSource, /capture="environment"/);
  assert.match(photoCaptureSource, /file\.type\s*!==\s*['"]image\/jpeg['"]/);
  assert.match(photoCaptureSource, /loadImageSource\(file\)/);
  assert.match(photoCaptureSource, /URL\.createObjectURL\(nextBlob\)/);
  assert.match(photoCaptureSource, /URL\.revokeObjectURL\(captured\)/);
  assert.match(roundDirectSendSource, /form\.append\(['"]photo['"],\s*args\.photo/);
  assert.match(roundDirectSendSource, /form\.append\(['"]idempotencyKey['"]/);
  assert.match(roundDirectSendSource, /isDeliveryPhotoAck\(result,\s*orderId\)/);
  assert.match(photoPolicySource, /ack\.photoId/);
  assert.match(photoPolicySource, /ack\.orderId\s*===\s*orderId/);
  assert.match(photoPolicySource, /ack\.status\s*===\s*['"]DELIVERED['"]/);
  assert.doesNotMatch(photoCaptureSource, /uploadBytes|getDownloadURL|firebase\/storage/);
  assert.doesNotMatch(photoCaptureSource, /multiple/);
  assert.doesNotMatch(photoCaptureSource, /get\(['"]flow['"]\)/);
});

test('밤 촬영: 카메라는 후면·FHD를 청하고, 파일 입력은 플래시가 있는 카메라 앱 경로로 안내한다', () => {
  assert.match(
    photoCaptureSource,
    /video: \{ facingMode: 'environment', width: \{ ideal: 1920 \}, height: \{ ideal: 1080 \} \}/,
  );
  // 최소 해상도를 강제하지 않는다(지원하지 않는 기기에서 카메라가 아예 안 열리면 안 된다).
  assert.doesNotMatch(photoCaptureSource, /(min|exact):\s*\d/);
  for (const label of ['카메라 앱으로 찍기', '앨범에서 고르기']) {
    assert.match(photoCaptureSource, new RegExp(`aria-label="${label}"`));
    assert.match(photoCaptureSource, new RegExp(`>\\s*${label}\\s*<`));
  }
  // capture가 있으면 휴대폰이 앨범을 열지 않는다. 카메라 앱 쪽에만 둔다.
  const inputs = photoCaptureSource.match(/<input[\s\S]*?\/>/g) ?? [];
  assert.equal(inputs.length, 2);
  for (const input of inputs) {
    assert.match(input, /accept="image\/jpeg"/);
    assert.equal(input.includes('capture="environment"'), input.includes('카메라 앱으로 찍기'));
  }
  assert.doesNotMatch(photoCaptureSource, /사진 파일 선택/);
});

test('배송을 마치면 남은 배송을 보도록 배송 중 탭으로 돌아간다', () => {
  assert.match(photoCaptureSource, /goToList\('\/board\?tab=delivering'\)/);
  assert.equal(
    (detailSource.match(/goToList\('\/board\?tab=delivering'\)/g) ?? []).length,
    3,
  );
  for (const source of [detailSource, photoCaptureSource]) {
    assert.doesNotMatch(source, /tab=preparing/);
  }
});

test('카메라 스트림은 video 마운트 뒤 연결되고 프레임 준비 전 촬영을 막는다', () => {
  assert.match(photoCaptureSource, /useEffect/);
  assert.match(photoCaptureSource, /video\.srcObject\s*=\s*stream/);
  assert.match(photoCaptureSource, /HTMLMediaElement\.HAVE_CURRENT_DATA/);
  assert.match(photoCaptureSource, /video\.videoWidth\s*>\s*0/);
  assert.match(photoCaptureSource, /video\.videoHeight\s*>\s*0/);
  assert.match(photoCaptureSource, /disabled=\{!frameReady\}/);
  assert.match(photoEncodeSource, /nextBlob\.type\s*!==\s*['"]image\/jpeg['"]/);
  assert.match(photoEncodeSource, /nextBlob\.size\s*<=\s*0/);
  assert.match(photoCaptureSource, /track\.stop\(\)/);
});

test('legacy 사진 흐름과 Storage 계약은 공통 UI 추출 뒤에도 유지된다', () => {
  assert.match(photoCaptureSource, /uploadLegacyHubPhoto/);
  assert.match(photoCaptureSource, /status:\s*['"]HUB_ARRIVED['"]/);
  assert.match(legacyStorageSource, /uploadBytes/);
  assert.match(legacyStorageSource, /getDownloadURL/);
  assert.match(legacyStorageSource, /contentType:\s*['"]image\/jpeg['"]/);
});

// DRIVER-BOARD-EMPTY-REFRESH-FAILURE-RECOVERY-01 focused regression.
// _client.tsx의 실제 render precedence를 그대로 미러한 resolver다.
// 순서가 바뀌면 아래 index-order 테스트가 먼저 실패하도록 source 순서와 함께 검증한다.
function resolveBoardView(state) {
  const {
    loading,
    authRequired,
    error,
    hasSuccessfulRead,
    refreshing,
    ordersLength,
  } = state;
  if (loading) return 'INITIAL_LOADING';
  if (authRequired) return 'AUTH_REQUIRED';
  if (error && !hasSuccessfulRead) return 'INITIAL_READ_FAILURE';
  if (error && hasSuccessfulRead) {
    return ordersLength === 0 ? 'STALE_EMPTY_FAILURE' : 'STALE_RESULTS_FAILURE';
  }
  if (refreshing && hasSuccessfulRead && ordersLength === 0) return 'REVALIDATING_EMPTY';
  if (ordersLength === 0) return 'SUCCESSFUL_EMPTY';
  return 'SUCCESSFUL_RESULTS';
}

test('Board read-state precedence는 INITIAL > AUTH > INITIAL_FAILURE > STALE > EMPTY > RESULTS다', () => {
  const idxLoading = boardSource.indexOf('{loading ?');
  const idxAuth = boardSource.indexOf('authRequired ?');
  const idxInitialFailure = boardSource.indexOf('error && !hasSuccessfulRead');
  const idxStale = boardSource.indexOf('error && hasSuccessfulRead');
  const idxRevalidating = boardSource.indexOf('refreshing && hasSuccessfulRead');
  const idxFreshEmpty = boardSource.indexOf('수거할 주문이 없어요');
  assert.ok(idxLoading !== -1, 'loading branch가 있어야 한다');
  assert.ok(idxAuth !== -1, 'auth branch가 있어야 한다');
  assert.ok(idxInitialFailure !== -1, 'initial failure branch가 있어야 한다');
  assert.ok(idxStale !== -1, 'stale failure branch가 있어야 한다');
  assert.ok(idxRevalidating !== -1, 'revalidating-empty branch가 있어야 한다');
  assert.ok(idxFreshEmpty !== -1, 'genuine empty copy가 있어야 한다');
  assert.ok(idxLoading < idxAuth, 'loading이 auth보다 먼저다');
  assert.ok(idxAuth < idxInitialFailure, 'auth가 initial failure보다 먼저다');
  assert.ok(idxInitialFailure < idxStale, 'initial failure가 stale보다 먼저다');
  assert.ok(idxStale < idxRevalidating, 'stale이 revalidating보다 먼저다');
  assert.ok(idxRevalidating < idxFreshEmpty, 'revalidating이 genuine empty보다 먼저다');
  // resolver 순서와 source 순서가 일치한다.
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: 'x',
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 0,
    }),
    'STALE_EMPTY_FAILURE',
  );
});

test('1. first success []는 genuine empty다', () => {
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: null,
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 0,
    }),
    'SUCCESSFUL_EMPTY',
  );
  // genuine empty 분기는 fresh copy를 쓰고 error를 쓰지 않는다.
  const genuineStart = boardSource.lastIndexOf(') : orders.length === 0 ? (');
  assert.ok(genuineStart !== -1, 'genuine empty branch가 있어야 한다');
  const genuineEnd = boardSource.indexOf(') : (', genuineStart);
  const genuineSlice = boardSource.slice(genuineStart, genuineEnd);
  assert.match(genuineSlice, /수거할 주문이 없어요/);
  assert.match(genuineSlice, /배송 중인 주문이 없어요/);
  assert.doesNotMatch(genuineSlice, /\{error\}/);
  assert.doesNotMatch(genuineSlice, /마지막 확인 당시/);
});

test('2. first failure는 error이며 empty가 아니다', () => {
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: '주문을 불러오지 못했습니다.',
      hasSuccessfulRead: false,
      refreshing: false,
      ordersLength: 0,
    }),
    'INITIAL_READ_FAILURE',
  );
  assert.match(boardSource, /주문을 불러오지 못했어요\. 잠시 후 다시 시도해 주세요/);
});

test('3. success [] → refresh failure는 stale-error state다 (fresh empty 금지)', () => {
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: '최신 주문을 불러오지 못했습니다.',
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 0,
    }),
    'STALE_EMPTY_FAILURE',
  );
  const idxStale = boardSource.indexOf('error && hasSuccessfulRead');
  const idxRevalidating = boardSource.indexOf('refreshing && hasSuccessfulRead');
  const staleSlice = boardSource.slice(idxStale, idxRevalidating);
  assert.match(staleSlice, /\{error\}/);
  assert.match(staleSlice, /마지막 확인 당시/);
  assert.match(staleSlice, /다시 시도/);
  assert.match(staleSlice, /setReloadKey\(\(key\)\s*=>\s*key\s*\+\s*1\)/);
  assert.doesNotMatch(staleSlice, /수거할 주문이 없어요/);
  assert.doesNotMatch(staleSlice, /배송 중인 주문이 없어요/);
});

test('4. stale-empty → retry → [] success는 다시 genuine empty다', () => {
  // retry 중간(revalidating)은 fresh empty가 아니다.
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: null,
      hasSuccessfulRead: true,
      refreshing: true,
      ordersLength: 0,
    }),
    'REVALIDATING_EMPTY',
  );
  // retry 성공은 error를 제거한다.
  assert.match(boardSource, /hasSuccessfulReadRef\.current = true/);
  assert.match(boardSource, /setHasSuccessfulRead\(true\)/);
  const successBlock = boardSource.slice(
    boardSource.indexOf('.then((orders)'),
    boardSource.indexOf('.catch('),
  );
  assert.match(successBlock, /setError\(null\)/);
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: null,
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 0,
    }),
    'SUCCESSFUL_EMPTY',
  );
});

test('5. success [orders] → refresh failure는 이전 목록 + warning을 유지한다', () => {
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: '최신 주문을 불러오지 못했습니다.',
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 2,
    }),
    'STALE_RESULTS_FAILURE',
  );
  assert.match(boardSource, /최신 주문을 불러오지 못했어요\. 기존 목록을 보여드려요/);
  assert.match(boardSource, /\(이전 목록 표시 중\)/);
  assert.match(boardSource, /<OrderList\s+key=\{tab\}\s+orders=\{orders\}/);
  // refresh 실패는 list를 지우지 않는다: stale 분기에는 setPreparing([])이 없다.
  // 401·403 authority loss는 별도 분기로 먼저 clear되므로 stale 판정은 공유 helper를 거친다.
  const catchBlock = boardSource.slice(boardSource.indexOf('.catch('), boardSource.indexOf('.finally('));
  const authBranchAt = catchBlock.indexOf("kind === 'AUTH_ERROR'");
  const refreshStart = catchBlock.indexOf(
    'if (shouldPreserveDriverListOnReadError(kind, hasSuccessfulReadRef.current))',
  );
  const elseMarker = catchBlock.indexOf('} else {', refreshStart);
  assert.ok(authBranchAt !== -1, 'AUTH_ERROR 분기가 있어야 한다');
  assert.ok(refreshStart !== -1 && elseMarker !== -1, 'refresh/initial 분기가 있어야 한다');
  assert.ok(authBranchAt < refreshStart, 'authority loss가 stale 유지보다 먼저다');
  const refreshBranch = catchBlock.slice(refreshStart, elseMarker);
  assert.doesNotMatch(refreshBranch, /setPreparing\(\[\]\)/);
  assert.doesNotMatch(refreshBranch, /setDelivering\(\[\]\)/);
});

test('6. success [orders] → refresh success []는 genuine empty로 수렴한다', () => {
  const successBlock = boardSource.slice(
    boardSource.indexOf('.then((orders)'),
    boardSource.indexOf('.catch('),
  );
  assert.match(successBlock, /setPreparing\(orders\.filter/);
  assert.match(successBlock, /setDelivering\(/);
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: false,
      error: null,
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 0,
    }),
    'SUCCESSFUL_EMPTY',
  );
});

test('7. auth loss는 empty가 아닌 auth state이며 성공 기록을 초기화한다', () => {
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: true,
      error: null,
      hasSuccessfulRead: true,
      refreshing: false,
      ordersLength: 0,
    }),
    'AUTH_REQUIRED',
  );
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: true,
      error: 'x',
      hasSuccessfulRead: false,
      refreshing: false,
      ordersLength: 0,
    }),
    'AUTH_REQUIRED',
  );
  // auth 상실 시 stale 보호 데이터를 유지하지 않고 성공 기록도 초기화한다.
  assert.match(boardSource, /hasSuccessfulReadRef\.current = false/);
  assert.match(boardSource, /setHasSuccessfulRead\(false\)/);
  assert.match(boardSource, /로그인이 끝났어요\. 다시 로그인해 주세요\./);
});

test('8. stale old request는 retry를 덮어쓰지 못한다', () => {
  assert.match(boardSource, /requestIdRef/);
  assert.match(boardSource, /requestId === requestIdRef\.current/);
  assert.match(boardSource, /controller\.abort\(\)/);
  assert.match(boardSource, /AbortController/);
  const guardSlice = boardSource.slice(boardSource.indexOf('const isCurrent'), boardSource.indexOf('.finally('));
  assert.match(guardSlice, /if \(!isCurrent\(\)\) return/);
});

test('9. preparing/delivering 탭 count/filter 회귀 없음', () => {
  assert.match(boardSource, /setPreparing\(orders\.filter/);
  assert.match(boardSource, /order\.status\s*===\s*['"]PREPARING['"]/);
  assert.match(
    boardSource,
    /order\.status\s*===\s*['"]DELIVERING['"]\s*\|\|\s*order\.status\s*===\s*['"]DELIVERY_HELD['"]/,
  );
  // stale-empty와 revalidating-empty도 탭 의미를 보존한다.
  assert.match(boardSource, /마지막 확인 당시 수거할 주문이 없었어요/);
  assert.match(boardSource, /마지막 확인 당시 배송 중인 주문이 없었어요/);
  assert.match(boardSource, /수거할 주문이 없어요/);
  assert.match(boardSource, /배송 중인 주문이 없어요/);
  assert.match(boardSource, /count: preparing\.length/);
  assert.match(boardSource, /count: delivering\.length/);
});

test('10. focus/visibility revalidation 회귀 없음', () => {
  assert.match(boardSource, /addEventListener\(['"]focus['"]/);
  assert.match(boardSource, /addEventListener\(['"]visibilitychange['"]/);
  assert.match(boardSource, /visibilityState\s*===\s*['"]visible['"]/);
  assert.match(boardSource, /removeEventListener\(['"]focus['"]/);
  assert.match(boardSource, /removeEventListener\(['"]visibilitychange['"]/);
  assert.match(boardSource, /setReloadKey\(\(key\)\s*=>\s*key\s*\+\s*1\)/);
  // background refresh는 loading과 분리된다.
  assert.match(boardSource, /setRefreshing\(true\)/);
  assert.match(boardSource, /최신 정보를 확인하고 있어요/);
});

// DRIVER-LIST-AUTH-SCOPE-RECOVERY-02 focused regression.
// Board와 Map은 같은 목록 read 의미를 공유한다. 분류·보존·scope 판정은
// 공유 helper의 runtime 동작으로 고정하고, 두 화면의 배선은 source로 고정한다.

// 목록 read 상태机的 최소 시뮬레이터. 컴포넌트의 분기 순서
// (AUTH clear → helper preserve 판정 → initial clear, scope 변경 시 동기 clear)를
// 그대로 미러하며 실제 helper 분류 함수를 사용한다.
function createListSim() {
  return { orders: [], hasSuccess: false, authRequired: false, error: null };
}

function applyListSuccess(sim, rows) {
  sim.orders = rows;
  sim.hasSuccess = true;
  sim.authRequired = false;
  sim.error = null;
  return sim;
}

function applyListFailure(sim, { status = null, network = false } = {}) {
  const kind = network ? 'FETCH_ERROR' : classifyDriverListReadStatus(status);
  if (kind === 'AUTH_ERROR') {
    sim.orders = [];
    sim.hasSuccess = false;
    sim.authRequired = true;
    sim.error = null;
    return sim;
  }
  if (shouldPreserveDriverListOnReadError(kind, sim.hasSuccess)) {
    sim.error = 'stale';
    return sim;
  }
  sim.orders = [];
  sim.error = 'initial';
  return sim;
}

function applyListScopeChange(sim, prevScope, nextScope) {
  if (prevScope !== nextScope) {
    // 새 fetch 완료를 기다리지 않는 동기 clear.
    sim.orders = [];
    sim.hasSuccess = false;
    sim.authRequired = false;
    sim.error = null;
  }
  return sim;
}

test('11. 목록 helper는 401·403만 AUTH_ERROR로 분류한다 (runtime)', () => {
  assert.equal(classifyDriverListReadStatus(401), 'AUTH_ERROR');
  assert.equal(classifyDriverListReadStatus(403), 'AUTH_ERROR');
  assert.equal(classifyDriverListReadStatus(404), 'FETCH_ERROR');
  assert.equal(classifyDriverListReadStatus(500), 'FETCH_ERROR');
  assert.equal(classifyDriverListReadStatus(503), 'FETCH_ERROR');
  assert.equal(toDriverListReadError(401).kind, 'AUTH_ERROR');
  assert.equal(toDriverListReadError(403).kind, 'AUTH_ERROR');
  assert.equal(toDriverListReadError(500).kind, 'FETCH_ERROR');
  assert.ok(toDriverListReadError(401) instanceof DriverListReadError);
  // typed error는 kind를 보존하고, 일반 실패·network는 transient로 취급한다.
  assert.equal(toDriverListReadErrorKind(toDriverListReadError(403)), 'AUTH_ERROR');
  assert.equal(toDriverListReadErrorKind(new Error('boom')), 'FETCH_ERROR');
  assert.equal(toDriverListReadErrorKind(null), 'FETCH_ERROR');
  // 공유 helper source도 같은 분류를 고정한다.
  assert.match(listReadSource, /status === 401 \|\| status === 403/);
});

test('12. AUTH_ERROR는 성공 기록이 있어도 절대 stale 유지하지 않는다 (runtime)', () => {
  assert.equal(shouldPreserveDriverListOnReadError('AUTH_ERROR', true), false);
  assert.equal(shouldPreserveDriverListOnReadError('AUTH_ERROR', false), false);
  assert.equal(shouldPreserveDriverListOnReadError('FETCH_ERROR', true), true);
  assert.equal(shouldPreserveDriverListOnReadError('FETCH_ERROR', false), false);
});

test('13. 목록 scope는 user identity + role이고 같은 사용자의 토큰 갱신으로는 바뀌지 않는다 (runtime)', () => {
  const scopeA = buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-a' });
  assert.equal(scopeA, buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-a' }));
  assert.notEqual(scopeA, buildDriverListScope({ userId: 'user-b', role: 'driver', token: 'token-a' }));
  assert.equal(scopeA, buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-b' }));
  assert.notEqual(scopeA, buildDriverListScope({ userId: 'user-a', role: 'admin', token: 'token-a' }));
  // 사용자를 모르면 같은 사람인지 알 수 없으므로 토큰이 바뀔 때 다른 범위로 본다.
  assert.notEqual(buildDriverListScope({ token: 'token-a' }), buildDriverListScope({ token: 'token-b' }));
});

test('14. success → 401이면 Board protected rows를 즉시 clear하고 auth 상태로 전환한다', () => {
  // 배선: generic Error 문자열이 아닌 typed 분류를 throw한다.
  assert.match(boardSource, /throw toDriverListReadError\(response\.status\)/);
  assert.doesNotMatch(boardSource, /request failed: \$\{response\.status\}/);
  assert.match(boardSource, /toDriverListReadErrorKind\(cause\)/);
  const catchBlock = boardSource.slice(boardSource.indexOf('.catch('), boardSource.indexOf('.finally('));
  const authBranch = catchBlock.slice(
    catchBlock.indexOf("kind === 'AUTH_ERROR'"),
    catchBlock.indexOf('if (shouldPreserveDriverListOnReadError'),
  );
  assert.match(authBranch, /setPreparing\(\[\]\)/);
  assert.match(authBranch, /setDelivering\(\[\]\)/);
  assert.match(authBranch, /setHasSuccessfulRead\(false\)/);
  assert.match(authBranch, /hasSuccessfulReadRef\.current = false/);
  assert.match(authBranch, /setAuthRequired\(true\)/);
  // runtime: stale이 남지 않고 auth-required로 전환된다.
  const sim = applyListSuccess(createListSim(), [{ id: 'o1' }, { id: 'o2' }]);
  applyListFailure(sim, { status: 401 });
  assert.deepEqual(sim.orders, []);
  assert.equal(sim.hasSuccess, false);
  assert.equal(sim.authRequired, true);
  assert.equal(sim.error, null);
  assert.equal(
    resolveBoardView({
      loading: false,
      authRequired: sim.authRequired,
      error: sim.error,
      hasSuccessfulRead: sim.hasSuccess,
      refreshing: false,
      ordersLength: sim.orders.length,
    }),
    'AUTH_REQUIRED',
  );
});

test('15. success → 403도 401과 같은 authority loss 분기로 clear된다', () => {
  // 403 전용 ad-hoc 분기가 따로 있지 않고 401과 같은 kind 분기를 탄다.
  assert.doesNotMatch(boardSource, /status === 403[\s\S]{0,200}setPreparing\(\[\]\)/);
  const sim = applyListSuccess(createListSim(), [{ id: 'o1' }]);
  applyListFailure(sim, { status: 403 });
  assert.deepEqual(sim.orders, []);
  assert.equal(sim.hasSuccess, false);
  assert.equal(sim.authRequired, true);
});

test('16. 같은 scope의 network/5xx 실패는 stale을 유지한다 (PR #110/#111 퇴행 없음)', () => {
  const sim = applyListSuccess(createListSim(), [{ id: 'o1' }, { id: 'o2' }]);
  applyListFailure(sim, { network: true });
  assert.equal(sim.orders.length, 2);
  assert.equal(sim.hasSuccess, true);
  assert.equal(sim.authRequired, false);
  assert.equal(sim.error, 'stale');
  const failed5xx = applyListSuccess(createListSim(), [{ id: 'o1' }]);
  applyListFailure(failed5xx, { status: 503 });
  assert.equal(failed5xx.orders.length, 1);
  assert.equal(failed5xx.hasSuccess, true);
  // Board stale 분기는 이전 목록 렌더를 유지한다.
  assert.match(boardSource, /\(이전 목록 표시 중\)/);
  assert.match(boardSource, /<OrderList\s+key=\{tab\}\s+orders=\{orders\}/);
});

test('17. user/token A → B 전환은 새 fetch 완료 전에 A 데이터를 동기 clear한다', () => {
  // 배선: scope ref + user/token/role deps로 전환을 감지한다.
  assert.match(boardSource, /listScopeRef/);
  assert.match(boardSource, /buildDriverListScope\(\{/);
  assert.match(boardSource, /session\?\.user\.id/);
  assert.match(boardSource, /session\?\.user\.role/);
  assert.match(
    boardSource,
    /session\?\.user\.id,\s*session\?\.user\.role,\s*session\?\.user\.accessToken,\s*sessionStatus,\s*reloadKey\]/,
  );
  const scopeAt = boardSource.indexOf('listScopeRef.current !== nextScope');
  assert.ok(scopeAt !== -1, 'scope 변경 분기가 있어야 한다');
  const scopeBlock = boardSource.slice(scopeAt, scopeAt + 900);
  assert.match(scopeBlock, /setPreparing\(\[\]\)/);
  assert.match(scopeBlock, /setDelivering\(\[\]\)/);
  assert.match(scopeBlock, /setHasSuccessfulRead\(false\)/);
  assert.match(scopeBlock, /setError\(null\)/);
  // token 상실도 같은 무효화 경로를 탄다.
  assert.match(boardSource, /__no_token__/);
  // runtime: A 성공 상태에서 B scope로 바뀌는 순간 A rows가 사라진다.
  const scopeA = buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-a' });
  const scopeB = buildDriverListScope({ userId: 'user-b', role: 'driver', token: 'token-b' });
  const sim = applyListSuccess(createListSim(), [{ id: 'a-order' }]);
  applyListScopeChange(sim, scopeA, scopeB);
  assert.deepEqual(sim.orders, []);
  assert.equal(sim.hasSuccess, false);
  assert.equal(sim.authRequired, false);
});

test('같은 사용자의 토큰만 바뀌면 목록을 두고 뒤에서 다시 읽으며, 실패해도 남긴다', () => {
  const before = buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-a' });
  const after = buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-b' });
  const sim = applyListSuccess(createListSim(), [{ id: 'a-order' }]);
  applyListScopeChange(sim, before, after);
  applyListFailure(sim, { network: true });
  assert.deepEqual(sim.orders, [{ id: 'a-order' }]);
  assert.equal(sim.error, 'stale');
  applyListFailure(sim, { status: 401 });
  assert.deepEqual(sim.orders, []);
  assert.equal(sim.authRequired, true);
});

test('18. scope B read 실패는 A 데이터를 재노출하지 않는다', () => {
  const scopeA = buildDriverListScope({ userId: 'user-a', role: 'driver', token: 'token-a' });
  const scopeB = buildDriverListScope({ userId: 'user-b', role: 'driver', token: 'token-b' });
  const sim = applyListSuccess(createListSim(), [{ id: 'a-order' }]);
  applyListScopeChange(sim, scopeA, scopeB);
  // B의 첫 read가 network 실패: initial failure이며 A rows는 돌아오지 않는다.
  applyListFailure(sim, { network: true });
  assert.deepEqual(sim.orders, []);
  assert.equal(sim.hasSuccess, false);
  assert.equal(sim.error, 'initial');
  // B의 첫 read가 401: auth-required이며 A rows는 돌아오지 않는다.
  const sim2 = applyListSuccess(createListSim(), [{ id: 'a-order' }]);
  applyListScopeChange(sim2, scopeA, scopeB);
  applyListFailure(sim2, { status: 401 });
  assert.deepEqual(sim2.orders, []);
  assert.equal(sim2.authRequired, true);
});

test('19. Board·Map은 같은 목록 read 소유자를 공유하고 ad-hoc 분기를 따로 두지 않는다', () => {
  for (const source of [boardSource, mapSource]) {
    assert.match(source, /from ['"]@\/lib\/driver-list-read['"]/);
    assert.match(source, /buildDriverListScope\(\{/);
    assert.match(source, /toDriverListReadError\(response\.status\)/);
    assert.match(source, /toDriverListReadErrorKind\(cause\)/);
    assert.match(source, /shouldPreserveDriverListOnReadError\(kind/);
    assert.match(source, /listScopeRef\.current !== nextScope/);
    assert.doesNotMatch(source, /request failed: \$\{response\.status\}/);
  }
  // session loading guard는 양쪽에 보존된다.
  assert.match(boardSource, /if \(sessionStatus === 'loading'\) return;/);
  assert.match(mapSource, /if \(sessionStatus === 'loading'\) return;/);
});

// Y3: 예전 배송 사진이 대기열에 있는 주문은 한 번에 수거로 다시 배송을 시작하지 않는다.
test('한 번에 수거 고르기는 사진 대기열에 항목이 있는 주문을 빼고 행에 까닭을 보인다', () => {
  assert.match(
    boardSource,
    /const pendingPhotoOrderIds: ReadonlySet<string> = new Set\(\n\s*pendingPhotos\.entries\.map\(\(entry\) => entry\.orderId\),\n\s*\);/,
  );
  assert.match(
    boardSource,
    /preparing\.filter\(\(order\) =>\n\s*isBatchPickupSelectable\(order, \{ pendingPhotoOrderIds \}\),\n\s*\)/,
  );
  assert.match(
    boardSource,
    /batchPickupBlockReason\(order, \{\n\s*pendingPhotoOrderIds: batch\.pendingPhotoOrderIds,\n\s*\}\)/,
  );
});

test('최신 목록이 대기 사진의 주문을 보류·수거 대기로 보이면 그 사진을 멈춘다', () => {
  assert.match(
    boardSource,
    /const staleListSettled =\n\s*hasSuccessfulRead && !authRequired && error === null && !loading && !refreshing;/,
  );
  assert.match(
    boardSource,
    /pendingPhotoStaleOrderIds\(pendingPhotos\.entries, \[\.\.\.preparing, \.\.\.delivering\]\)/,
  );
  assert.match(boardSource, /void failStalePendingPhoto\(staleUserId, orderId\);/);
});
