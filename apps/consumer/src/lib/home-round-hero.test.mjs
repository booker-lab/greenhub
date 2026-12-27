import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const transpile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

// 시각 계산·문구는 실제 공용 도우미(round-schedule-label)를 읽어 쓴다.
async function load(file, requireMap = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const module = { exports: {} };
  new Function('require', 'module', 'exports', transpile(source))(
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
const { homeRoundHeroState } = await load('./home-round-hero.ts', {
  '@/lib/round-schedule-label': label,
});

// 주문 11월 9일(월) 오전 10시 ~ 11월 15일(일) 밤 12시, 경매 11월 16일(월) 오전 8시, 도착 11월 17일(화) 오전 9시(KST)
const schedule = {
  orderOpenAt: '2026-11-09T01:00:00.000Z',
  orderCloseAt: '2026-11-15T15:00:00.000Z',
  auctionAt: '2026-11-15T23:00:00.000Z',
  deliveryStartAt: '2026-11-16T21:00:00.000Z',
  deliveryEndAt: '2026-11-17T00:00:00.000Z',
  timezone: 'Asia/Seoul',
};
const DELIVERY_MS = Date.parse(schedule.deliveryEndAt);
const OPEN_MS = Date.parse(schedule.orderOpenAt);
const CLOSE_MS = Date.parse(schedule.orderCloseAt);
const round = (status, overrides = {}) => ({ status, schedule: { ...schedule, ...overrides } });
const currentKeys = (state) => state.steps.filter((step) => step.current).map((step) => step.key);

test('주문 받는 중: 도착 요일과 때로 제목을 쓰고 지금 단계는 주문이다', () => {
  const state = homeRoundHeroState(round('OPEN'), CLOSE_MS - 60_000);
  assert.equal(state.kind, 'open');
  assert.deepEqual(state.title, ['화요일 아침,', '문 앞에 꽃이 와요']);
  assert.equal(state.delivery, '11월 17일(화) 오전 9시까지 문 앞 배송');
  assert.deepEqual(currentKeys(state), ['order']);
  assert.deepEqual(
    state.steps.map((step) => [step.label, step.time]),
    [
      ['주문', '11월 9일(월) 오전 10시부터'],
      ['마감', '11월 15일(일) 밤 12시까지'],
      ['아침 경매', '11월 16일(월) 오전 8시'],
      ['문 앞', '11월 17일(화) 오전 9시까지'],
    ],
  );
});

test('경매가 아침이 아니면 단계 이름에서 "아침"을 뺀다', () => {
  const state = homeRoundHeroState(
    round('OPEN', { auctionAt: '2026-11-16T05:00:00.000Z' }),
    CLOSE_MS - 60_000,
  );
  assert.deepEqual(
    state.steps.filter((step) => step.key === 'auction').map((step) => [step.label, step.time]),
    [['경매', '11월 16일(월) 오후 2시']],
  );
});

test('제목의 때는 도착 시각을 따른다', () => {
  for (const [deliveryEndAt, first] of [
    ['2026-11-16T18:00:00.000Z', '화요일 새벽,'], // 03:00 KST
    ['2026-11-16T21:00:00.000Z', '화요일 아침,'], // 06:00
    ['2026-11-17T05:00:00.000Z', '화요일 낮,'], // 14:00
    ['2026-11-17T09:00:00.000Z', '화요일 저녁,'], // 18:00
    ['2026-11-17T13:00:00.000Z', '화요일 밤,'], // 22:00
    // 자정·0시대는 전날 밤이다(기존 0시대 규칙).
    ['2026-11-16T15:00:00.000Z', '월요일 밤,'],
    ['2026-11-16T15:30:00.000Z', '월요일 밤,'],
  ]) {
    const state = homeRoundHeroState(round('OPEN', { deliveryEndAt }), CLOSE_MS - 60_000);
    assert.equal(state.title[0], first, deliveryEndAt);
  }
});

test('자정 도착의 날짜는 월을 넘겨도 전날로 쓴다', () => {
  // 2026-12-01 00:00 KST → 11월 30일
  const state = homeRoundHeroState(
    round('OPEN', { deliveryEndAt: '2026-11-30T15:00:00.000Z' }),
    CLOSE_MS - 60_000,
  );
  assert.equal(state.steps[3].time, '11월 30일(월) 밤 12시까지');
});

test('판매 예정: 아직 주문을 받지 않는다고 말하고 어느 단계도 지금이 아니다', () => {
  const state = homeRoundHeroState(round('SCHEDULED'), OPEN_MS - 3_600_000);
  assert.equal(state.kind, 'scheduled');
  assert.deepEqual(state.title, ['화요일 아침에 올 꽃,', '주문을 준비 중이에요']);
  assert.deepEqual(currentKeys(state), []);
});

test('마감 시각이 지난 OPEN 회차는 서버 상태가 바뀌기 전에도 마감 뒤로 본다', () => {
  for (const now of [CLOSE_MS, CLOSE_MS + 60_000]) {
    const state = homeRoundHeroState(round('OPEN'), now);
    assert.equal(state.kind, 'closed');
    assert.deepEqual(state.title, ['주문을 마감했어요.', '화요일 아침에 배송해요']);
    assert.deepEqual(currentKeys(state), ['close']);
    // 지난 마감에는 "까지"를 붙이지 않는다.
    assert.equal(state.steps[1].time, '11월 15일(일) 밤 12시');
  }
  assert.equal(homeRoundHeroState(round('OPEN'), CLOSE_MS - 1).kind, 'open');
});

test('CLOSED 회차는 시각과 상관없이 마감 뒤이다', () => {
  const state = homeRoundHeroState(round('CLOSED'), OPEN_MS);
  assert.equal(state.kind, 'closed');
  assert.deepEqual(currentKeys(state), ['close']);
});

test('도착 시각이 지난 회차는 앞으로 배송한다고 말하지 않는다', () => {
  const state = homeRoundHeroState(round('CLOSED'), DELIVERY_MS + 60_000);
  assert.deepEqual(state.title, ['이번 회차는', '주문이 끝났어요']);
  assert.doesNotMatch(`${state.title.join(' ')} ${state.delivery}`, /배송해요|까지/);
});

test('회차가 없거나 완료·취소·초안이면 주문받는 회차가 없다고 말하고 날짜를 쓰지 않는다', () => {
  const inputs = [null, undefined, { status: 'OPEN' }];
  for (const status of ['COMPLETED', 'CANCELLED', 'DRAFT']) inputs.push(round(status));
  for (const input of inputs) {
    assert.deepEqual(homeRoundHeroState(input, CLOSE_MS - 60_000), {
      kind: 'none',
      title: ['지금은 주문받는', '회차가 없어요'],
      delivery: null,
      note: null,
      steps: [],
    });
  }
});

test('도착일을 읽지 못하면 요일 없는 제목을 쓰고 배송 일정은 확인 중으로 둔다', () => {
  for (const deliveryEndAt of ['not-a-date', '', null, undefined, 0]) {
    const at = (status, now) => homeRoundHeroState(round(status, { deliveryEndAt }), now);
    assert.deepEqual(at('OPEN', CLOSE_MS - 60_000).title, ['이번 회차 꽃,', '주문을 받고 있어요']);
    assert.deepEqual(at('SCHEDULED', OPEN_MS - 1).title, ['다음 회차 꽃,', '주문을 준비 중이에요']);
    assert.deepEqual(at('CLOSED', CLOSE_MS).title, ['이번 회차는', '주문이 끝났어요']);
    assert.equal(at('OPEN', CLOSE_MS - 60_000).delivery, '배송 일정 확인 중');
  }
});

test('잘못된 일정 값은 날짜 자리에 확인 중 문구를 쓴다(null·NaN 글자 없음)', () => {
  const open = homeRoundHeroState(
    round('OPEN', { orderCloseAt: 'not-a-date', auctionAt: null, orderOpenAt: undefined }),
    CLOSE_MS + 60_000,
  );
  // 마감 시각을 읽지 못하면 상태로만 판단한다(주문 받는 중).
  assert.equal(open.kind, 'open');
  assert.deepEqual(
    open.steps.map((step) => step.time),
    ['일정 확인 중', '일정 확인 중', '일정 확인 중', '11월 17일(화) 오전 9시까지'],
  );

  const scheduled = homeRoundHeroState(round('SCHEDULED', { orderOpenAt: 'not-a-date' }), OPEN_MS);
  assert.equal(scheduled.kind, 'scheduled');

  const closed = homeRoundHeroState(round('CLOSED', { orderCloseAt: 'not-a-date' }), OPEN_MS);
  assert.equal(closed.kind, 'closed');
  assert.equal(closed.steps[1].time, '일정 확인 중');

  for (const state of [open, scheduled, closed]) {
    assert.doesNotMatch(JSON.stringify(state), /null일|NaN|undefined|Invalid/);
  }
});

test('지금 시각을 읽지 못해도 회차 상태로 판단한다', () => {
  assert.equal(homeRoundHeroState(round('OPEN'), Number.NaN).kind, 'open');
  assert.equal(homeRoundHeroState(round('CLOSED'), Number.NaN).kind, 'closed');
});
