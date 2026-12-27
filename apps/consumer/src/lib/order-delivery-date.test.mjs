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

// 취소 진행 상태 목록은 실제 order-delivery-hold-notice 모듈의 것을 쓴다.
const holdNoticeModule = await loadModule('order-delivery-hold-notice.ts', () => {
  throw new Error('예상하지 못한 모듈 요청');
});
const { CANCELLATION_IN_PROGRESS_STATUSES } = holdNoticeModule;
const {
  formatOrderDeliveryDate,
  formatOrderDeliveryNotice,
  isCancellingBeforeArrival,
  needsRoundArrivalTime,
  ORDER_DELIVERY_NOTICE_FALLBACK,
  orderArrivalBy,
  orderArrivalDate,
  orderScheduledDate,
} = await loadModule('order-delivery-date.ts', (specifier) => {
  if (specifier === '@/lib/order-delivery-hold-notice') return holdNoticeModule;
  if (specifier === '@/lib/round-schedule-label') return createSourceLoader()(specifier);
  throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
});

const detailSource = await readFile(
  new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
  'utf8',
);

test('달력 날짜(YYYY-MM-DD)는 월·일·요일로 보인다', () => {
  assert.equal(formatOrderDeliveryDate('2026-11-10'), '11월 10일(화)');
  assert.equal(formatOrderDeliveryDate('2026-07-21'), '7월 21일(화)');
  assert.equal(formatOrderDeliveryDate('2027-01-01'), '1월 1일(금)');
  assert.equal(formatOrderDeliveryDate(' 2026-11-10 '), '11월 10일(화)');
});

test('시각이 붙은 ISO 값은 한국 시간 날짜로 읽는다', () => {
  // UTC 15:00 = 다음 날 한국 0시
  assert.equal(formatOrderDeliveryDate('2026-11-09T15:00:00.000Z'), '11월 10일(화)');
  assert.equal(formatOrderDeliveryDate('2026-11-10T14:59:59Z'), '11월 10일(화)');
  assert.equal(formatOrderDeliveryDate('2026-11-10T15:00:00Z'), '11월 11일(수)');
  assert.equal(formatOrderDeliveryDate('2026-11-10T09:00:00+09:00'), '11월 10일(화)');
});

test('읽을 수 없는 값은 null이다', () => {
  for (const value of [
    null,
    undefined,
    '',
    '   ',
    20261110,
    '2026-02-30',
    '2026-13-01',
    '2026/11/10',
    'Nov 10 2026',
    '2026-11-10Tnot-a-time',
  ]) {
    assert.equal(formatOrderDeliveryDate(value), null, String(value));
  }
});

test('주문 상세 배송 예정일은 ISO 원문 대신 이 형식으로 보인다', () => {
  assert.match(
    detailSource,
    /import \{[^}]*formatOrderDeliveryDate,[^}]*orderScheduledDate,?\s*\} from '@\/lib\/order-delivery-date'/,
  );
  assert.match(detailSource, /const scheduledDate = orderScheduledDate\(headlineSource\);/);
  assert.match(detailSource, /formatOrderDeliveryDate\(scheduledDate\)/);
  // 읽을 수 없는 보류도 '보류가 있었다'는 사실이 남게 서버 응답의 보류를 그대로 넘긴다.
  assert.match(detailSource, /deliveryHold: order\?\.deliveryHold,/);
  assert.match(detailSource, /redeliveryPayment: detail\.redeliveryPayment,/);
  assert.match(detailSource, /cancellation: \{ status: detail\.cancellationStatus \},/);
  assert.match(
    detailSource,
    /deliveredAt: \(order as OrderArrivalSource \| null\)\?\.deliveredAt,/,
  );
  assert.doesNotMatch(detailSource, /\{detail\.requestedDeliveryDate\.slice\(0, 10\)\}/);
});

test('주문 완료 배송 안내는 주문의 배송 예정일로 날짜를 쓴다', () => {
  assert.equal(
    formatOrderDeliveryNotice('2026-11-10', '2026-11-10T00:00:00.000Z'),
    '11월 10일(화) 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.',
  );
  // 수요일 도착 회차
  assert.equal(
    formatOrderDeliveryNotice('2026-11-11', '2026-11-11T01:30:00.000Z'),
    '11월 11일(수) 오전 10시 30분까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.',
  );
  // 시각이 붙은 값은 한국 날짜로 읽는다(UTC 15:00 = 다음 날 한국 0시).
  assert.equal(
    formatOrderDeliveryNotice('2026-11-09T15:00:00.000Z', '2026-11-10T00:00:00.000Z'),
    '11월 10일(화) 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.',
  );
});

test('주문 완료 배송 안내는 회차의 도착 시각을 모르거나 날짜가 다르면 시각을 약속하지 않는다', () => {
  for (const deliveryEndAt of [undefined, null, '', 'not-a-date', '2026-11-17T00:00:00.000Z']) {
    assert.equal(
      formatOrderDeliveryNotice('2026-11-10', deliveryEndAt),
      '11월 10일(화)에 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.',
      String(deliveryEndAt),
    );
  }
});

test('주문 완료 배송 안내는 날짜를 읽지 못하면 고정 문구를 쓴다', () => {
  assert.equal(
    ORDER_DELIVERY_NOTICE_FALLBACK,
    '화요일 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.',
  );
  for (const value of [null, undefined, '', '   ', '2026-02-30', '2026/11/10', 'not-a-date', 20261110]) {
    const text = formatOrderDeliveryNotice(value);
    assert.equal(text, ORDER_DELIVERY_NOTICE_FALLBACK, String(value));
    assert.doesNotMatch(text, /null|undefined|NaN/);
  }
});

test('도착일로 보일 날짜: 보류가 없으면 원래 날짜, 있었으면 재배송 날짜다', () => {
  const now = new Date('2026-11-12T03:00:00.000Z');
  const requestedDeliveryDate = '2026-11-10';
  const next = '2026-11-16T15:00:00.000Z';
  const read = (status, deliveryHold) =>
    orderArrivalDate({ status, requestedDeliveryDate, deliveryHold }, now);

  assert.equal(read('PREPARING', null), requestedDeliveryDate);
  assert.equal(read('PREPARING', { nextDeliveryAt: next }), next);
  assert.equal(read('PREPARING', { nextDeliveryAt: null }), null);
  assert.equal(read('DELIVERY_HELD', { nextDeliveryAt: next }), null);
  // 끝난 주문의 "배송 예정일"은 주문 당시 날짜라 바꾸지 않는다.
  assert.equal(read('CANCELLED', { nextDeliveryAt: next }), requestedDeliveryDate);
  assert.equal(read('CLOSED_UNDELIVERED', { nextDeliveryAt: next }), requestedDeliveryDate);
  assert.equal(orderArrivalDate({ status: 'PREPARING', requestedDeliveryDate: null }, now), null);
});

test('재배송 날짜가 지났는지는 한국 시간 날짜로 본다', () => {
  const read = (status, nextDeliveryAt, now) =>
    orderArrivalDate(
      { status, requestedDeliveryDate: '2026-11-10', deliveryHold: { nextDeliveryAt } },
      new Date(now),
    );
  // 재배송 11월 17일 07:00(한국). 그날 안에는 시각이 지나도 오늘 도착 예정이다.
  const next = '2026-11-16T22:00:00.000Z';
  assert.equal(read('DELIVERING', next, '2026-11-17T14:59:59.000Z'), next);
  assert.equal(read('DELIVERING', next, '2026-11-17T15:00:00.000Z'), null);
  assert.equal(read('DELIVERED', next, '2026-11-16T14:59:59.000Z'), null);
  assert.equal(read('DELIVERED', next, '2026-11-16T15:00:00.000Z'), next);
});

test('배송 예정일은 완료 뒤에도 예정된 날짜이고, 도착일만 실제 완료 시각을 쓴다', () => {
  const now = new Date('2026-11-18T03:00:00.000Z');
  const deliveredAt = '2026-11-18T00:30:00.000Z';
  const next = '2026-11-16T22:00:00.000Z';
  const order = {
    status: 'DELIVERED',
    requestedDeliveryDate: '2026-11-10',
    deliveryHold: { nextDeliveryAt: next },
    deliveredAt,
  };
  assert.equal(orderScheduledDate(order, now), next);
  assert.equal(orderArrivalDate(order, now), deliveredAt);
  // 재배송 날짜를 정하지 않았으면 예정일로 쓸 날짜가 없다. 실제 완료일을 예정일이라고 하지 않는다.
  const unscheduled = { ...order, deliveryHold: { nextDeliveryAt: null } };
  assert.equal(orderScheduledDate(unscheduled, now), null);
  assert.equal(orderArrivalDate(unscheduled, now), deliveredAt);
  // 보류가 없던 주문은 둘 다 원래 날짜다.
  assert.equal(orderScheduledDate({ ...order, deliveryHold: null }, now), '2026-11-10');
  assert.equal(orderArrivalDate({ ...order, deliveryHold: null }, now), '2026-11-10');
});

test('재배송비를 내기 전에는 배송 예정일도 숨긴다', () => {
  const order = {
    status: 'PREPARING',
    requestedDeliveryDate: '2026-11-10',
    deliveryHold: { nextDeliveryAt: '2026-11-16T22:00:00.000Z' },
    redeliveryPayment: { required: true, paid: false, status: 'MISSING' },
  };
  assert.equal(orderScheduledDate(order, new Date('2026-11-12T03:00:00.000Z')), null);
});

// 아직 오지 않은 주문의 상태. 이 상태에서 취소가 시작되면 그 꽃은 오지 않는다.
const BEFORE_ARRIVAL = [
  'PENDING',
  'RECRUITING',
  'CONFIRMED',
  'ACCEPTED',
  'PREPARING',
  'DELIVERING',
  'DELIVERY_HELD',
];

test('취소가 진행 중이고 아직 도착하지 않은 주문은 배송 예정일과 도착일이 없다', () => {
  const now = new Date('2026-11-12T03:00:00.000Z');
  assert.equal(CANCELLATION_IN_PROGRESS_STATUSES.length, 4);
  for (const cancellationStatus of CANCELLATION_IN_PROGRESS_STATUSES) {
    for (const status of BEFORE_ARRIVAL) {
      for (const deliveryHold of [null, { nextDeliveryAt: '2026-11-16T22:00:00.000Z' }]) {
        const order = {
          status,
          requestedDeliveryDate: '2026-11-17',
          deliveryHold,
          cancellation: { status: cancellationStatus },
        };
        const name = `${cancellationStatus}/${status}/${deliveryHold ? '보류 있음' : '보류 없음'}`;
        assert.equal(isCancellingBeforeArrival(order), true, name);
        assert.equal(orderScheduledDate(order, now), null, name);
        assert.equal(orderArrivalDate(order, now), null, name);
      }
    }
  }
});

test('배송 후 환불 중인 주문은 이미 도착했으므로 날짜를 그대로 둔다', () => {
  // 배송 후 환불(post-delivery-refund.service)도 cancellation.status에 REFUNDING 등을 쓴다.
  const now = new Date('2026-11-18T03:00:00.000Z');
  for (const cancellationStatus of CANCELLATION_IN_PROGRESS_STATUSES) {
    for (const status of ['HUB_ARRIVED', 'PICKED_UP', 'DELIVERED', 'REVIEWED']) {
      const order = {
        status,
        requestedDeliveryDate: '2026-11-10',
        cancellation: { status: cancellationStatus },
      };
      const name = `${cancellationStatus}/${status}`;
      assert.equal(isCancellingBeforeArrival(order), false, name);
      assert.equal(orderScheduledDate(order, now), '2026-11-10', name);
      assert.equal(orderArrivalDate(order, now), '2026-11-10', name);
      const redelivered = {
        ...order,
        deliveryHold: { nextDeliveryAt: '2026-11-16T22:00:00.000Z' },
        deliveredAt: '2026-11-17T00:30:00.000Z',
      };
      assert.equal(orderArrivalDate(redelivered, now), '2026-11-17T00:30:00.000Z', name);
    }
  }
});

test('취소 기록이 없거나 끝났거나 모양이 다르면 취소 진행 중으로 보지 않는다', () => {
  const values = [
    undefined,
    null,
    'REFUNDING',
    ['REFUNDING'],
    Object.assign([], { status: 'REFUNDING' }),
    {},
    { status: null },
    { status: ['REFUNDING'] },
    { status: 'COMPLETED' },
    { status: 'UNKNOWN' },
  ];
  for (const cancellation of values) {
    const order = { status: 'PREPARING', requestedDeliveryDate: '2026-11-17', cancellation };
    assert.equal(isCancellingBeforeArrival(order), false, JSON.stringify(cancellation));
    assert.equal(orderScheduledDate(order), '2026-11-17', JSON.stringify(cancellation));
  }
  // 이미 끝난 주문은 진행 중이 아니다. 줄을 숨길지는 지금처럼 화면이 상태로 정한다.
  for (const status of ['CANCELLED', 'CLOSED_UNDELIVERED']) {
    assert.equal(
      isCancellingBeforeArrival({ status, cancellation: { status: 'REFUNDING' } }),
      false,
      status,
    );
  }
});

test('주문 상세의 도착 예정에는 처음 약속한 날의 회차 도착 시각까지 붙인다', () => {
  const now = new Date('2027-01-25T03:00:00.000Z');
  const endAt = '2027-01-26T00:00:00.000Z'; // 한국 1월 26일 오전 9시
  const order = { status: 'PREPARING', requestedDeliveryDate: '2027-01-26' };
  for (const status of ['PENDING', 'ACCEPTED', 'PREPARING', 'DELIVERING']) {
    assert.equal(orderArrivalBy({ ...order, status }, endAt, now), '1월 26일(화) 오전 9시까지');
  }

  const withoutTime = [
    ['회차를 읽지 못함', order, undefined],
    ['읽을 수 없는 시각', order, '내일 아침'],
    ['도착 시각이 다른 날', order, '2027-01-27T00:00:00.000Z'],
    ['도착 시각이 지남', order, endAt, new Date('2027-01-26T00:00:00.000Z')],
    ['보류가 있었던 주문', { ...order, deliveryHold: { nextDeliveryAt: '2027-01-26' } }, endAt],
    ['취소 중', { ...order, cancellation: { status: 'REFUNDING' } }, endAt],
    ['도착함', { ...order, status: 'DELIVERED' }, endAt],
    ['취소됨', { ...order, status: 'CANCELLED' }, endAt],
    ['배송 보류', { ...order, status: 'DELIVERY_HELD' }, endAt],
    ['날짜 없음', { status: 'PREPARING' }, endAt],
  ];
  for (const [name, source, deliveryEndAt, at = now] of withoutTime) {
    assert.equal(orderArrivalBy(source, deliveryEndAt, at), null, name);
  }
  // 시각을 쓰지 않을 주문은 회차도 읽지 않는다.
  assert.equal(needsRoundArrivalTime(order), true);
  for (const [name, source] of withoutTime.slice(4, 9)) {
    assert.equal(needsRoundArrivalTime(source), false, name);
  }
});
