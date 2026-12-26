import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createSourceLoader } from '../test-support/load-source.mjs';

async function loadModule(fileName, requireForTest) {
  const source = await readFile(new URL(`./${fileName}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName,
  }).outputText;
  const loaded = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(requireForTest, loaded, loaded.exports);
  return loaded.exports;
}

// 날짜 글자는 실제 order-delivery-date 모듈로 만든다.
const holdNoticeModule = await loadModule('order-delivery-hold-notice.ts', () => {
  throw new Error('예상하지 못한 모듈 요청');
});
const { CANCELLATION_IN_PROGRESS_STATUSES } = holdNoticeModule;
const deliveryDateModule = await loadModule('order-delivery-date.ts', (specifier) => {
  if (specifier === '@/lib/order-delivery-hold-notice') return holdNoticeModule;
  if (specifier === '@/lib/round-schedule-label') return createSourceLoader()(specifier);
  throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
});
const { orderCardHeadline, orderCardMethodLine, orderCardOrderedLabel } = await loadModule(
  'order-card-line.ts',
  (specifier) => {
    if (specifier === '@/lib/order-delivery-date') return deliveryDateModule;
    throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
  },
);

const DATE = '2026-11-10';
const roundOrder = (status, extra = {}) => ({
  status,
  saleType: 'normal',
  deliveryMethod: 'direct',
  requestedDeliveryDate: DATE,
  ...extra,
});

const UPCOMING = ['PENDING', 'ACCEPTED', 'PREPARING', 'DELIVERING'];
const ARRIVED = ['DELIVERED', 'REVIEWED'];
// 오지 않는 주문: 취소, 배송 종결(고객 사유로 환불 없이 끝남). 첫 줄을 숨긴다.
// 배송 보류: 원래 날짜의 "도착 예정"이 틀린 약속이 되므로 숨긴다(2026-11-22 사용자 결정).
const HIDDEN = ['CANCELLED', 'CLOSED_UNDELIVERED', 'DELIVERY_HELD'];
// 도착을 약속하지 않는 상태: 공동구매·거점 전용 상태, 모르는 값.
const NO_ARRIVAL_PROMISE = [
  'RECRUITING',
  'CONFIRMED',
  'HUB_ARRIVED',
  'PICKED_UP',
  'UNKNOWN',
  '',
  null,
  undefined,
  // 객체 원형의 속성 이름을 상태로 잘못 읽지 않는다.
  'toString',
  'constructor',
];
const ALL_STATUSES = [...UPCOMING, ...ARRIVED, ...HIDDEN, ...NO_ARRIVAL_PROMISE];

test('회차 직배송 주문은 진행 중이면 "도착 예정", 배송 완료·구매 확정이면 "도착"을 첫 줄에 쓴다', () => {
  for (const status of UPCOMING) {
    assert.equal(orderCardHeadline(roundOrder(status)), '11월 10일(화) 도착 예정', status);
  }
  for (const status of ARRIVED) {
    assert.equal(orderCardHeadline(roundOrder(status)), '11월 10일(화) 도착', status);
  }
});

test('취소·배송 종결·배송 보류인 회차 직배송 주문은 첫 줄을 숨긴다', () => {
  for (const status of HIDDEN) {
    assert.equal(orderCardHeadline(roundOrder(status)), null, status);
  }
});

test('도착을 약속할 수 없는 상태는 도착일 대신 수령 방식을 쓴다', () => {
  for (const status of NO_ARRIVAL_PROMISE) {
    assert.equal(orderCardHeadline(roundOrder(status)), '직배송', String(status));
  }
});

test('택배·거점 픽업 주문은 상태·도착일과 상관없이 수령 방식을 쓴다', () => {
  for (const status of ALL_STATUSES) {
    for (const requestedDeliveryDate of [DATE, null, undefined, '']) {
      assert.equal(
        orderCardHeadline(roundOrder(status, { deliveryMethod: 'parcel', requestedDeliveryDate })),
        '택배',
      );
      assert.equal(
        orderCardHeadline(roundOrder(status, { deliveryMethod: 'hub', requestedDeliveryDate })),
        '거점 픽업',
      );
    }
  }
});

test('공동구매 주문은 도착일이 있어도 "[공동구매]" 머리 글자와 수령 방식을 쓴다', () => {
  for (const status of ALL_STATUSES) {
    assert.equal(orderCardHeadline(roundOrder(status, { saleType: 'group' })), '[공동구매] 직배송');
    assert.equal(
      orderCardHeadline(roundOrder(status, { saleType: 'group', deliveryMethod: 'parcel' })),
      '[공동구매] 택배',
    );
    assert.equal(
      orderCardHeadline(roundOrder(status, { saleType: 'group', deliveryMethod: 'hub' })),
      '[공동구매] 거점 픽업',
    );
  }
  assert.equal(orderCardMethodLine({ saleType: 'group', deliveryMethod: 'hub' }), '[공동구매] 거점 픽업');
});

test('도착일을 읽지 못한 직배송 주문은 지금처럼 수령 방식을 쓴다(취소 포함)', () => {
  const unreadable = [
    null,
    undefined,
    '',
    '   ',
    '2026-13-40',
    '2026-02-30',
    '11월 10일',
    '2026/11/10',
    'not-a-date',
    '2026-11-10T99:99:99Z',
    20261110,
    {},
    Number.NaN,
  ];
  for (const requestedDeliveryDate of unreadable) {
    for (const status of [...UPCOMING, ...ARRIVED, ...HIDDEN]) {
      assert.equal(
        orderCardHeadline(roundOrder(status, { requestedDeliveryDate })),
        '직배송',
        `${status} / ${String(requestedDeliveryDate)}`,
      );
    }
  }
  // 수령 방식 값이 없거나 모르는 값이면 지금처럼 직배송으로 쓰고, 도착일은 쓰지 않는다.
  assert.equal(orderCardHeadline({ status: 'ACCEPTED', requestedDeliveryDate: DATE }), '직배송');
  assert.equal(
    orderCardHeadline(roundOrder('ACCEPTED', { deliveryMethod: 'quick' })),
    '직배송',
  );
  assert.equal(orderCardHeadline({}), '직배송');
});

test('시각이 붙은 도착일은 한국 시간 날짜로 쓴다', () => {
  assert.equal(
    orderCardHeadline(roundOrder('DELIVERING', { requestedDeliveryDate: '2026-11-09T15:00:00.000Z' })),
    '11월 10일(화) 도착 예정',
  );
});

test('긴 상품 이름·큰 금액이 있어도 첫 줄에는 날짜 글자만 들어가고 null·undefined·NaN 글자가 없다', () => {
  const extras = {
    productName: '가'.repeat(30),
    totalAmount: 9_999_999,
    orderItems: [{ productId: 'p-1', productName: '가'.repeat(30), quantity: 99 }],
  };
  const lines = [];
  for (const status of ALL_STATUSES) {
    for (const deliveryMethod of ['direct', 'parcel', 'hub', undefined]) {
      for (const saleType of ['normal', 'group', undefined]) {
        for (const requestedDeliveryDate of [DATE, null, '', '2026-13-40', undefined]) {
          const line = orderCardHeadline({
            ...extras,
            status,
            deliveryMethod,
            saleType,
            requestedDeliveryDate,
          });
          if (line !== null) lines.push(line);
        }
      }
    }
  }
  assert.ok(lines.length > 0);
  for (const line of lines) {
    assert.doesNotMatch(line, /null|undefined|NaN/);
    assert.ok(line.trim().length > 0 && line === line.trim(), JSON.stringify(line));
    assert.ok(line.length <= 16, line);
  }
  assert.equal(orderCardHeadline(roundOrder('ACCEPTED', extras)), '11월 10일(화) 도착 예정');
});

test('오른쪽 위 날짜에는 "주문" 라벨을 붙이고, 읽을 수 없으면 라벨만 남기지 않는다', () => {
  assert.equal(orderCardOrderedLabel('2026-11-06T03:00:00.000Z'), '11월 6일 주문');
  assert.equal(orderCardOrderedLabel('2027-01-01T03:00:00.000Z'), '1월 1일 주문');
  for (const value of [null, undefined, '', '   ', 'not-a-date', 0, Number.NaN, {}, { seconds: 1 }]) {
    assert.equal(orderCardOrderedLabel(value), null, String(value));
  }
});

// 재배송: 원래 도착일은 2026-11-10, 오늘은 2026-11-12(한국 시간)로 고정한다.
const NOW = new Date('2026-11-12T03:00:00.000Z');
const hold = (extra = {}) => ({
  heldAt: '2026-11-10T00:00:00.000Z',
  reasonCode: 'ACCESS_UNAVAILABLE',
  reasonMessage: '공동현관 비밀번호를 몰라요',
  customerResponsible: true,
  redeliveryFee: 5000,
  nextContactAt: null,
  nextDeliveryAt: null,
  resolvedAt: '2026-11-11T00:00:00.000Z',
  ...extra,
});
const heldHeadline = (status, deliveryHold, extra = {}) =>
  orderCardHeadline(roundOrder(status, { deliveryHold, ...extra }), NOW);

test('보류가 없던 주문은 도착일이 지나도 지금 표기 그대로다', () => {
  for (const deliveryHold of [null, undefined]) {
    assert.equal(heldHeadline('PREPARING', deliveryHold), '11월 10일(화) 도착 예정');
    assert.equal(heldHeadline('DELIVERING', deliveryHold), '11월 10일(화) 도착 예정');
    assert.equal(heldHeadline('DELIVERED', deliveryHold), '11월 10일(화) 도착');
  }
});

test('보류 뒤 준비·배송 중인 주문은 정해진 재배송 날짜로 "도착 예정"을 쓴다', () => {
  // 재배송비를 결제했지만 아직 출발 전(PREPARING)이면 보류의 resolvedAt이 비어 있다.
  const next = { nextDeliveryAt: '2026-11-16T15:00:00.000Z' };
  assert.equal(
    heldHeadline('PREPARING', hold({ ...next, resolvedAt: null })),
    '11월 17일(화) 도착 예정',
  );
  assert.equal(heldHeadline('PREPARING', hold(next)), '11월 17일(화) 도착 예정');
  assert.equal(heldHeadline('DELIVERING', hold(next)), '11월 17일(화) 도착 예정');
});

test('재배송 날짜가 없거나 지났거나 읽을 수 없으면 도착일 줄을 숨긴다', () => {
  const values = [
    null,
    undefined,
    '',
    '2026-11-11T14:59:59.000Z',
    '2026-02-30',
    'not-a-date',
    20261117,
    {},
  ];
  for (const status of ['PREPARING', 'DELIVERING']) {
    for (const nextDeliveryAt of values) {
      assert.equal(
        heldHeadline(status, hold({ nextDeliveryAt })),
        null,
        `${status} / ${String(nextDeliveryAt)}`,
      );
    }
    // 보류가 있었다는 것만 알고 내용을 읽을 수 없는 경우
    for (const broken of [{}, [], 'held', true]) {
      assert.equal(heldHeadline(status, broken), null, `${status} / ${JSON.stringify(broken)}`);
    }
  }
});

test('보류가 두 번이면 마지막 보류의 재배송 날짜만 쓴다', () => {
  // 서버는 두 번째 보류를 기록할 때 deliveryHold를 통째로 바꾼다.
  const first = hold({ nextDeliveryAt: '2026-11-16T15:00:00.000Z' });
  const second = hold({ heldAt: '2026-11-17T00:00:00.000Z', nextDeliveryAt: null });
  assert.equal(heldHeadline('DELIVERING', first), '11월 17일(화) 도착 예정');
  assert.equal(heldHeadline('DELIVERING', second), null);
  assert.equal(
    heldHeadline('DELIVERING', { ...second, nextDeliveryAt: '2026-11-23T15:00:00.000Z' }),
    '11월 24일(화) 도착 예정',
  );
});

test('재배송으로 도착한 주문은 원래 날짜를 "도착"으로 쓰지 않는다', () => {
  for (const status of ARRIVED) {
    assert.equal(
      heldHeadline(status, hold({ nextDeliveryAt: '2026-11-11T00:00:00.000Z' })),
      '11월 11일(수) 도착',
    );
    assert.equal(heldHeadline(status, hold()), null);
    // 예정보다 일찍 도착했다면 아직 오지 않은 날짜를 "도착"으로 쓰지 않는다.
    assert.equal(heldHeadline(status, hold({ nextDeliveryAt: '2026-11-16T15:00:00.000Z' })), null);
  }
});

test('보류 중·취소·배송 종결 주문은 재배송 날짜가 있어도 줄을 숨긴다', () => {
  for (const status of HIDDEN) {
    assert.equal(
      heldHeadline(status, hold({ nextDeliveryAt: '2026-11-16T15:00:00.000Z' })),
      null,
      status,
    );
  }
});

test('보류가 있던 택배·거점·공동구매·도착일 없는 주문은 지금처럼 수령 방식을 쓴다', () => {
  assert.equal(heldHeadline('PREPARING', hold(), { deliveryMethod: 'hub' }), '거점 픽업');
  assert.equal(heldHeadline('PREPARING', hold(), { deliveryMethod: 'parcel' }), '택배');
  assert.equal(heldHeadline('PREPARING', hold(), { saleType: 'group' }), '[공동구매] 직배송');
  assert.equal(heldHeadline('PREPARING', hold(), { requestedDeliveryDate: null }), '직배송');
});

// 서버가 계산해 목록·상세 응답에 함께 주는 재배송비 상태.
const payment = (status, extra = {}) => ({
  required: true,
  paid: status === 'PAID',
  status,
  ...extra,
});
const REDELIVERY_ON_17 = { nextDeliveryAt: '2026-11-16T15:00:00.000Z' };

test('재배송비를 아직 내지 않은 주문은 재배송 날짜가 있어도 도착일 줄을 숨긴다', () => {
  const unresolved = hold({ ...REDELIVERY_ON_17, resolvedAt: null });
  for (const status of ['MISSING', 'PENDING', 'FAILED', 'REFUNDED', 'MISMATCHED']) {
    assert.equal(
      heldHeadline('PREPARING', unresolved, { redeliveryPayment: payment(status) }),
      null,
      status,
    );
  }
  assert.equal(
    heldHeadline('PREPARING', unresolved, { redeliveryPayment: payment('PAID') }),
    '11월 17일(화) 도착 예정',
  );
});

test('재배송비가 필요 없거나 결제 상태를 읽을 수 없으면 재배송 날짜 규칙을 그대로 쓴다', () => {
  const values = [
    { required: false, paid: false, status: 'NOT_REQUIRED' },
    undefined,
    null,
    'unpaid',
    [],
    {},
    { required: true },
    { required: 'true', paid: false },
    { required: true, paid: 'no' },
  ];
  for (const redeliveryPayment of values) {
    assert.equal(
      heldHeadline('PREPARING', hold(REDELIVERY_ON_17), { redeliveryPayment }),
      '11월 17일(화) 도착 예정',
      JSON.stringify(redeliveryPayment),
    );
  }
});

test('재배송이 시작된 주문은 서버가 결제를 확인한 뒤이므로 재배송 날짜를 쓴다', () => {
  // 배송이 시작되면 서버가 보류를 풀어 NOT_REQUIRED로 준다. 어긋난 값이 와도 배송 중인 사실이 우선이다.
  for (const redeliveryPayment of [
    { required: false, paid: false, status: 'NOT_REQUIRED' },
    payment('MISSING'),
  ]) {
    assert.equal(
      heldHeadline('DELIVERING', hold(REDELIVERY_ON_17), { redeliveryPayment }),
      '11월 17일(화) 도착 예정',
    );
  }
});

test('보류가 없던 주문은 재배송비·완료 시각 값이 있어도 표시가 바뀌지 않는다', () => {
  const extra = { redeliveryPayment: payment('MISSING'), deliveredAt: '2026-11-11T00:30:00.000Z' };
  assert.equal(heldHeadline('PREPARING', null, extra), '11월 10일(화) 도착 예정');
  assert.equal(heldHeadline('DELIVERED', null, extra), '11월 10일(화) 도착');
});

test('재배송으로 도착한 주문은 실제 배송 완료 날짜(한국 시간)로 "도착"을 쓴다', () => {
  for (const status of ARRIVED) {
    for (const nextDeliveryAt of [null, '2026-11-11T00:00:00.000Z', '2026-11-16T15:00:00.000Z']) {
      assert.equal(
        // UTC 11월 11일 15:30 = 한국 11월 12일 0:30
        heldHeadline(status, hold({ nextDeliveryAt }), { deliveredAt: '2026-11-11T15:30:00.123Z' }),
        '11월 12일(목) 도착',
        `${status} / ${nextDeliveryAt}`,
      );
    }
  }
});

test('완료 시각이 없거나 읽을 수 없으면 재배송 날짜 규칙을 쓴다', () => {
  const values = [undefined, null, '', 'not-a-date', 0, {}, { _seconds: 1794875400 }];
  for (const deliveredAt of values) {
    assert.equal(
      heldHeadline('DELIVERED', hold({ nextDeliveryAt: '2026-11-11T00:00:00.000Z' }), {
        deliveredAt,
      }),
      '11월 11일(수) 도착',
      JSON.stringify(deliveredAt),
    );
    assert.equal(heldHeadline('DELIVERED', hold(), { deliveredAt }), null);
  }
  // 아직 도착하지 않은 주문에는 완료 시각을 쓰지 않는다.
  assert.equal(
    heldHeadline('DELIVERING', hold(REDELIVERY_ON_17), { deliveredAt: '2026-11-11T00:30:00.000Z' }),
    '11월 17일(화) 도착 예정',
  );
});

test('취소가 진행 중이고 아직 도착하지 않은 주문의 첫 줄은 취소된 주문과 같다', () => {
  const shapes = [
    {},
    { deliveryHold: hold({ nextDeliveryAt: '2026-11-16T15:00:00.000Z' }) },
    { requestedDeliveryDate: null },
    { deliveryMethod: 'parcel' },
    { deliveryMethod: 'hub' },
    { saleType: 'group' },
  ];
  for (const cancellationStatus of CANCELLATION_IN_PROGRESS_STATUSES) {
    const cancellation = { status: cancellationStatus };
    for (const status of [...UPCOMING, 'RECRUITING', 'CONFIRMED', 'DELIVERY_HELD']) {
      const name = `${cancellationStatus}/${status}`;
      // 숨긴 자리에 수령 방식("직배송")이 대신 나오지 않는다.
      assert.equal(orderCardHeadline(roundOrder(status, { cancellation }), NOW), null, name);
      for (const shape of shapes) {
        assert.equal(
          orderCardHeadline(roundOrder(status, { ...shape, cancellation }), NOW),
          orderCardHeadline(roundOrder('CANCELLED', shape), NOW),
          `${name}/${JSON.stringify(shape)}`,
        );
      }
    }
  }
});

test('배송 후 환불 중인 주문은 "… 도착" 줄을 그대로 둔다', () => {
  for (const cancellationStatus of CANCELLATION_IN_PROGRESS_STATUSES) {
    const cancellation = { status: cancellationStatus };
    for (const status of ARRIVED) {
      assert.equal(
        orderCardHeadline(roundOrder(status, { cancellation }), NOW),
        '11월 10일(화) 도착',
        `${cancellationStatus}/${status}`,
      );
    }
  }
});

test('취소 기록이 없거나 끝났거나 모양이 다르면 도착 예정 줄을 그대로 둔다', () => {
  for (const cancellation of [
    undefined,
    null,
    'REFUNDING',
    ['REFUNDING'],
    {},
    { status: 'COMPLETED' },
  ]) {
    assert.equal(
      orderCardHeadline(roundOrder('PREPARING', { cancellation }), NOW),
      '11월 10일(화) 도착 예정',
      JSON.stringify(cancellation),
    );
  }
});
