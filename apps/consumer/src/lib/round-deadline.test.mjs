import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

async function load(file, requireMap = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (specifier) => {
      if (specifier in requireMap) return requireMap[specifier];
      throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
    },
    module,
    module.exports,
  );
  return module.exports;
}
const label = await load('./round-schedule-label.ts');
const countdown = await load('./round-countdown.ts');
const { roundDeadline } = await load('./round-deadline.ts', {
  '@/lib/round-schedule-label': label,
  '@/lib/round-countdown': countdown,
});
const { formatTimeLeft, timeLeftTickDelay } = countdown;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 주문 11월 9일(월) 오전 10시 ~ 11월 15일(일) 밤 12시(KST)
const schedule = {
  orderOpenAt: '2026-11-09T01:00:00.000Z',
  orderCloseAt: '2026-11-15T15:00:00.000Z',
};
const OPEN_MS = Date.parse(schedule.orderOpenAt);
const CLOSE_MS = Date.parse(schedule.orderCloseAt);
const round = (status, overrides = {}) => ({ status, schedule: { ...schedule, ...overrides } });

test('주문 받는 중이면 마감까지 센다', () => {
  assert.deepEqual(roundDeadline(round('OPEN'), CLOSE_MS - 4 * DAY), {
    label: '일요일 밤 12시 주문 마감',
    countdownAt: schedule.orderCloseAt,
    detail: null,
    closed: false,
  });
});

test('판매 예정이면 주문 시작까지 세고 "주문 마감"이라고 말하지 않는다', () => {
  const state = roundDeadline(round('SCHEDULED'), OPEN_MS - DAY);
  assert.equal(state.label, '월요일 오전 10시 주문 시작');
  assert.equal(state.countdownAt, schedule.orderOpenAt);
});

test('마감 뒤에는 세지 않고 마감된 시각을 보인다(서버 상태가 아직 OPEN이어도 같다)', () => {
  for (const state of [
    roundDeadline(round('OPEN'), CLOSE_MS),
    roundDeadline(round('CLOSED'), CLOSE_MS + DAY),
  ]) {
    assert.deepEqual(state, {
      label: '주문이 마감됐어요',
      countdownAt: null,
      detail: '11월 15일 밤 12시',
      closed: true,
    });
  }
});

test('6일보다 멀면 요일 대신 날짜를 쓰고, countdown-date면 둘을 함께 쓴다', () => {
  assert.equal(
    roundDeadline(round('OPEN'), CLOSE_MS - 7 * DAY).label,
    '11월 15일 밤 12시 주문 마감',
  );
  assert.equal(
    roundDeadline(round('OPEN'), CLOSE_MS - DAY, { fullDate: true }).label,
    '11월 15일(일) 밤 12시 주문 마감',
  );
});

test('시각을 읽지 못하면 세지 않고 확인 중으로 쓴다', () => {
  for (const orderCloseAt of ['not-a-date', '', null, undefined]) {
    const state = roundDeadline(round('OPEN', { orderCloseAt }), CLOSE_MS);
    assert.equal(state.label, '주문 마감 일정 확인 중');
    assert.equal(state.countdownAt, null);
  }
  assert.equal(
    roundDeadline(round('CLOSED', { orderCloseAt: 'not-a-date' }), CLOSE_MS).detail,
    null,
  );
});

test('남은 시간은 하루 넘게 남으면 날수로, 하루 안이면 초까지 쓴다', () => {
  assert.equal(formatTimeLeft(4 * DAY + 5 * HOUR), '4일 남음');
  assert.equal(formatTimeLeft(DAY + 1), '1일 남음');
  assert.equal(formatTimeLeft(DAY - 1000), '23:59:59 남음');
  assert.equal(formatTimeLeft(3 * HOUR + 5 * 60_000 + 9000), '03:05:09 남음');
  assert.equal(formatTimeLeft(-1), '00:00:00 남음');
});

test('날수만 보이는 동안은 매초 다시 그리지 않고, 끝나면 멈춘다', () => {
  assert.equal(timeLeftTickDelay(HOUR), 1000);
  assert.equal(timeLeftTickDelay(DAY), 1000);
  assert.equal(timeLeftTickDelay(2 * DAY + 5000), 5001);
  assert.equal(timeLeftTickDelay(2 * DAY + 5 * HOUR), HOUR);
  assert.equal(timeLeftTickDelay(0), null);
  assert.equal(timeLeftTickDelay(Number.NaN), null);
});
