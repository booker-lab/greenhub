import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./order-status.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'order-status.ts',
}).outputText;
const statusModule = { exports: {} };
new Function('require', 'module', 'exports', compiled)(
  () => {
    throw new Error('예상하지 못한 모듈 요청');
  },
  statusModule,
  statusModule.exports,
);
const { ORDER_STATUS_LABELS, orderStatusTitle, orderTimelineStepLabel } = statusModule.exports;

const mypageSource = await readFile(new URL('../app/mypage/_client.tsx', import.meta.url), 'utf8');
const detailSource = await readFile(
  new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
  'utf8',
);
const notificationsSource = await readFile(
  new URL('../app/mypage/notifications/_client.tsx', import.meta.url),
  'utf8',
);

test('주문 상태 이름표는 모든 주문 상태를 고객 말로 고정한다', () => {
  assert.deepEqual(ORDER_STATUS_LABELS, {
    PENDING: '결제 확인 중',
    RECRUITING: '모집 중',
    CONFIRMED: '주문 확정',
    ACCEPTED: '결제 완료',
    PREPARING: '상품 준비 중',
    DELIVERING: '배송 중',
    DELIVERY_HELD: '배송 보류',
    HUB_ARRIVED: '거점 도착',
    PICKED_UP: '픽업 완료',
    DELIVERED: '배송 완료',
    CANCELLED: '주문 취소',
    REVIEWED: '구매 확정',
    CLOSED_UNDELIVERED: '배송 종결',
  });
});

test('결제가 끝난 주문(ACCEPTED)은 알림 화면과 같은 이름으로 부른다', () => {
  assert.equal(ORDER_STATUS_LABELS.ACCEPTED, '결제 완료');
  assert.match(notificationsSource, /ORDER_ACCEPTED:\s*'결제 완료'/);
});

test('MY 주문 목록과 주문 상세는 같은 이름표 하나를 쓰고 따로 표를 두지 않는다', () => {
  for (const screen of [mypageSource, detailSource]) {
    assert.match(screen, /from '@\/lib\/order-status'/);
    assert.doesNotMatch(screen, /Partial<Record<OrderStatus, string>>\s*=\s*\{/);
    assert.doesNotMatch(screen, /ACCEPTED:\s*'/);
  }
});

test('배송 현황 첫 단계는 상태 이름이 아니라 단계 이름(주문 접수)으로 부른다', () => {
  assert.equal(orderTimelineStepLabel('ACCEPTED'), '주문 접수');
  assert.equal(orderTimelineStepLabel('PREPARING'), '상품 준비 중');
  assert.equal(orderTimelineStepLabel('DELIVERED'), '배송 완료');
  assert.match(detailSource, /labels=\{steps\.map\(orderTimelineStepLabel\)\}/);
});

test('주문 상세의 큰 제목은 모든 상태에 있고, 멈추거나 끝난 주문을 오고 있다고 말하지 않는다', () => {
  for (const status of Object.keys(ORDER_STATUS_LABELS)) {
    assert.match(orderStatusTitle(status), /요$/, status);
  }
  assert.equal(orderStatusTitle('DELIVERING'), '꽃이 오고 있어요');
  // E2E가 기다리는 문구다.
  assert.equal(orderStatusTitle('CANCELLED'), '주문이 취소됐어요');
  for (const status of ['PENDING', 'DELIVERY_HELD', 'CANCELLED', 'CLOSED_UNDELIVERED']) {
    assert.doesNotMatch(orderStatusTitle(status), /오고|도착|준비/, status);
  }
  // 재배송비 결제 뒤 준비 중으로 돌아온 주문은 배송이 다시 시작되기를 기다리는 중이다.
  assert.equal(orderStatusTitle('PREPARING'), '꽃을 준비하고 있어요');
  assert.equal(orderStatusTitle('PREPARING', { holdActive: true }), '재배송을 기다리고 있어요');
  assert.equal(orderStatusTitle('DELIVERING', { holdActive: true }), '꽃이 오고 있어요');
});

test('재배송비를 지금 결제할 수 있는 준비 중 주문만 제목이 결제를 청한다(2026-12-23 사용자 결정)', () => {
  assert.equal(
    orderStatusTitle('PREPARING', { holdActive: true, redeliveryFeePayable: true }),
    '재배송비 결제가 필요해요',
  );
  // 이미 냈거나, 재배송비가 없거나, 고객센터 확인·취소 때문에 결제할 수 없으면 그대로다.
  assert.equal(
    orderStatusTitle('PREPARING', { holdActive: true, redeliveryFeePayable: false }),
    '재배송을 기다리고 있어요',
  );
  // 보류가 풀렸거나 다른 상태인 주문의 제목은 결제 여부로 바뀌지 않는다.
  assert.equal(
    orderStatusTitle('PREPARING', { holdActive: false, redeliveryFeePayable: true }),
    '꽃을 준비하고 있어요',
  );
  for (const status of Object.keys(ORDER_STATUS_LABELS)) {
    if (status === 'PREPARING') continue;
    assert.equal(
      orderStatusTitle(status, { holdActive: true, redeliveryFeePayable: true }),
      orderStatusTitle(status),
      status,
    );
  }
  assert.equal(orderStatusTitle('DELIVERY_HELD'), '배송이 보류됐어요');
});

test('취소가 진행 중이고 아직 도착하지 않은 주문의 제목은 다른 제목보다 먼저 취소를 말한다(2026-12-24 사용자 결정)', () => {
  for (const status of [
    'PENDING',
    'RECRUITING',
    'CONFIRMED',
    'ACCEPTED',
    'PREPARING',
    'DELIVERING',
    'DELIVERY_HELD',
  ]) {
    for (const holdActive of [true, false]) {
      for (const redeliveryFeePayable of [true, false]) {
        assert.equal(
          orderStatusTitle(status, { cancelling: true, holdActive, redeliveryFeePayable }),
          '주문을 취소하고 있어요',
          `${status}/${holdActive}/${redeliveryFeePayable}`,
        );
      }
    }
  }
  // 진행 중이 아니면 모든 제목이 그대로다.
  for (const status of Object.keys(ORDER_STATUS_LABELS)) {
    assert.equal(orderStatusTitle(status, { cancelling: false }), orderStatusTitle(status), status);
  }
});

test('주문 상세는 도착일과 같은 규칙으로 취소 진행 중 제목을 고른다', () => {
  // 배송 후 환불 중인 도착 주문과 이미 취소된 주문은 이 함수가 false를 준다(lib/order-delivery-date 테스트).
  assert.match(
    detailSource,
    /orderStatusTitle\(isCancelled \? 'CANCELLED' : detail\.status, \{\s*cancelling: isCancellingBeforeArrival\(headlineSource\),/,
  );
});
