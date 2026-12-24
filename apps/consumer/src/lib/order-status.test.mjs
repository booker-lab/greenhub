import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// 이름표·점 색·취소 진행 판단은 실제 모듈을 이어 붙여 읽는다. modules에 없는 모듈을 부르면 실패한다.
async function loadModule(fileName, modules = {}) {
  const source = await readFile(new URL(`./${fileName}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName,
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (specifier) => {
      if (Object.hasOwn(modules, specifier)) return modules[specifier];
      throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
    },
    loaded,
    loaded.exports,
  );
  return loaded.exports;
}
const holdNoticeModule = await loadModule('order-delivery-hold-notice.ts');
const { CANCELLATION_IN_PROGRESS_STATUSES } = holdNoticeModule;
const {
  ORDER_CANCELLING_TITLE,
  ORDER_STATUS_LABELS,
  orderDisplayStatus,
  orderStatusLabel,
  orderStatusTitle,
  orderStatusTone,
  orderTimelineStepLabel,
} = await loadModule('order-status.ts', {
  '@/lib/order-delivery-date': await loadModule('order-delivery-date.ts', {
    '@/lib/order-delivery-hold-notice': holdNoticeModule,
  }),
});
const { orderDetailPendingPaymentGuide, orderListPendingPaymentNotice, PAYMENT_ON_HOLD_NOTICE } = await loadModule(
  'order-pending-payment.ts',
);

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

const ALL_STATUSES = Object.keys(ORDER_STATUS_LABELS);
const BEFORE_ARRIVAL = [
  'PENDING',
  'RECRUITING',
  'CONFIRMED',
  'ACCEPTED',
  'PREPARING',
  'DELIVERING',
  'DELIVERY_HELD',
];

test('취소가 진행 중인 도착 전 주문은 화면에서 "취소 처리 중" 상태 하나로 보인다(2026-12-24 사용자 결정)', () => {
  assert.equal(ORDER_CANCELLING_TITLE, '주문을 취소하고 있어요');
  assert.equal(CANCELLATION_IN_PROGRESS_STATUSES.length, 4);
  for (const progress of CANCELLATION_IN_PROGRESS_STATUSES) {
    for (const status of BEFORE_ARRIVAL) {
      const display = orderDisplayStatus({ status, cancellation: { status: progress } });
      const name = `${progress}/${status}`;
      assert.equal(display, 'CANCELLING', name);
      assert.equal(orderStatusLabel(display), '취소 처리 중', name);
      // 점 색은 취소된 주문과 같은 회색이다.
      assert.equal(orderStatusTone(display), orderStatusTone('CANCELLED'), name);
      // 상태를 보고 뜨는 결제 확인 중 안내(자동 취소·이어서 결제)도 함께 빠진다.
      assert.equal(orderListPendingPaymentNotice(display), null, name);
      assert.equal(orderDetailPendingPaymentGuide(display, { cancelled: false }), null, name);
      // 결제 확인이 멈춘 주문이면 상태 이름은 그대로 두고 다시 결제하지 말라는 안내만 남는다.
      assert.equal(orderListPendingPaymentNotice(display, true), PAYMENT_ON_HOLD_NOTICE, name);
    }
  }
});

test('배송 후 환불 중인 도착 주문과 이미 끝난 주문은 상태 이름과 점 색이 그대로다', () => {
  for (const progress of CANCELLATION_IN_PROGRESS_STATUSES) {
    for (const status of ALL_STATUSES.filter((value) => !BEFORE_ARRIVAL.includes(value))) {
      const display = orderDisplayStatus({ status, cancellation: { status: progress } });
      assert.equal(display, status, `${progress}/${status}`);
      assert.equal(orderStatusLabel(display), ORDER_STATUS_LABELS[status], status);
    }
  }
});

test('취소 중이 아닌 주문의 상태 이름과 점 색은 그대로다', () => {
  for (const status of ALL_STATUSES) {
    for (const cancellation of [undefined, null, 'REFUNDING', {}, { status: 'COMPLETED' }]) {
      assert.equal(orderDisplayStatus({ status, cancellation }), status, status);
    }
    assert.equal(orderStatusLabel(status), ORDER_STATUS_LABELS[status], status);
  }
  const tones = Object.fromEntries(ALL_STATUSES.map((status) => [status, orderStatusTone(status)]));
  assert.deepEqual(tones, {
    PENDING: 'done',
    RECRUITING: 'default',
    CONFIRMED: 'default',
    ACCEPTED: 'default',
    PREPARING: 'default',
    DELIVERING: 'default',
    DELIVERY_HELD: 'problem',
    HUB_ARRIVED: 'default',
    PICKED_UP: 'default',
    DELIVERED: 'done',
    CANCELLED: 'done',
    REVIEWED: 'done',
    CLOSED_UNDELIVERED: 'done',
  });
});

test('MY 목록과 주문 상세는 상태 이름·점 색·결제 확인 중 안내에 같은 화면 상태를 쓴다', () => {
  assert.match(mypageSource, /const displayStatus = orderDisplayStatus\(order\);/);
  assert.match(
    detailSource,
    /const displayStatus = orderDisplayStatus\(\{\s*status: detail\.status,\s*cancellation: \{ status: detail\.cancellationStatus \},\s*\}\);/,
  );
  for (const screen of [mypageSource, detailSource]) {
    assert.match(screen, /orderStatusTone\(displayStatus\)/);
    assert.match(screen, /orderStatusLabel\(displayStatus\)/);
    assert.match(screen, /PendingPayment(?:Notice|Guide)\(displayStatus/);
  }
});

test('취소 처리 중인 주문의 제목은 보류나 재배송비 결제보다 먼저 취소를 말한다(2026-12-24 사용자 결정)', () => {
  for (const holdActive of [true, false]) {
    for (const redeliveryFeePayable of [true, false]) {
      assert.equal(
        orderStatusTitle('CANCELLING', { holdActive, redeliveryFeePayable }),
        ORDER_CANCELLING_TITLE,
        `${holdActive}/${redeliveryFeePayable}`,
      );
    }
  }
  // 서버가 이미 취소했다고 한 주문은 "주문이 취소됐어요"다.
  assert.match(detailSource, /orderStatusTitle\(isCancelled \? 'CANCELLED' : displayStatus, \{/);
});
