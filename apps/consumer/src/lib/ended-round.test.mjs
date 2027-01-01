import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';
import { plainText, testRound } from '../test-support/rounds.mjs';

const { findSellingRound, isRoundEnded, roundAfterPastCart, ...notices } = createSourceLoader()('@/lib/ended-round');
const productSellingNotice = (...args) => plainText(notices.productSellingNotice(...args));
const roundSellingNotice = (...args) => plainText(notices.roundSellingNotice(...args));

test('마감·배송이 끝난 회차만 끝난 것이고, 열림·예정·자리 참은 아니다', () => {
  const now = Date.now();
  assert.equal(isRoundEnded(testRound('a', 'ended'), now), true);
  // 서버가 아직 닫지 않았어도 주문 마감이 지났으면 끝난 것이다.
  const late = testRound('a', 'open', { schedule: { orderCloseAt: new Date(now - 1).toISOString() } });
  assert.equal(isRoundEnded(late, now), true);
  for (const kind of ['open', 'full', 'scheduled']) {
    assert.equal(isRoundEnded(testRound('a', kind), now), false, kind);
  }
});

test('상태나 마감 시각을 모르거나, 마감 전에 닫힌 까닭을 모르면 끝났다고 하지 않는다', () => {
  const now = Date.now();
  const ended = testRound('a', 'ended');
  const { orderCloseAt: _closeAt, ...noCloseAt } = ended.schedule;
  const { status: _status, ...noStatus } = ended;
  for (const [name, round] of Object.entries({
    '마감 시각 없음': { ...ended, schedule: noCloseAt },
    '마감 시각을 읽을 수 없음': { ...ended, schedule: { ...ended.schedule, orderCloseAt: '곧' } },
    '일정 없음': { ...ended, schedule: undefined },
    '상태 없음': noStatus,
    '모르는 상태': { ...ended, status: 'PAUSED' },
    '닫힌 까닭 없음': { ...testRound('a', 'full'), closeReason: undefined },
  })) {
    assert.equal(isRoundEnded(round, now), false, name);
  }
  // 판매자가 일찍 닫았거나, 자리가 찬 채 마감 시각이 지난 회차는 끝났다.
  assert.equal(isRoundEnded({ ...testRound('a', 'full'), closeReason: 'MANUAL' }, now), true);
  const past = { orderCloseAt: new Date(now - 1).toISOString() };
  assert.equal(isRoundEnded(testRound('a', 'full', { schedule: past }), now), true);
});

test('지난 장바구니에서 갈 회차는 홈이 보이는 회차뿐이다', () => {
  const now = Date.now();
  const after = (round) => roundAfterPastCart(round, 'ended', now)?.id ?? null;
  for (const kind of ['open', 'scheduled', 'full']) assert.equal(after(testRound('new', kind)), 'new');
  assert.equal(after(testRound('new', 'ended')), null);
  assert.equal(after(testRound('ended', 'open')), null);
  assert.equal(after(null), null);
});

test('같은 상품을 파는 회차는 주문받는 회차, 가장 먼저 열릴 회차, 자리가 모두 찬 회차 순이다', () => {
  const now = Date.now();
  const later = testRound('later', 'scheduled', {
    schedule: { orderOpenAt: new Date(now + 9e8).toISOString(), orderCloseAt: new Date(now + 1e9).toISOString() },
  });
  const soon = testRound('soon', 'scheduled');
  const open = testRound('open', 'open');
  const ended = testRound('ended', 'ended');
  const pick = (rounds, accepts) => findSellingRound(rounds, 'ended', now, accepts ?? (() => true))?.id ?? null;
  assert.equal(pick([later, soon, open, ended]), 'open');
  assert.equal(pick([later, soon, ended]), 'soon');
  const full = testRound('full', 'full');
  assert.equal(pick([full, soon, open, ended]), 'open');
  assert.equal(pick([full, soon, ended]), 'soon');
  assert.equal(pick([full, ended]), 'full');
  assert.equal(pick([ended, testRound('old', 'ended')]), null);
  assert.equal(pick([open, soon], (round) => round.id !== 'open'), 'soon');
});

test('갈 회차 안내는 팔고 있으면 지금, 열리기 전이면 여는 때, 자리가 찼으면 다시 열릴 수 있다고 말한다', () => {
  const now = Date.parse('2027-01-27T00:00:00Z');
  const round = {
    status: 'SCHEDULED',
    schedule: {
      orderOpenAt: '2027-01-28T01:00:00Z',
      orderCloseAt: '2027-01-31T15:00:00Z',
      deliveryEndAt: '2027-02-02T00:00:00Z',
    },
  };
  const opening = '2월 2일 배송 회차가 1월 28일(목) 오전 10시에 열려요';
  assert.equal(productSellingNotice(round, now), opening);
  assert.equal(roundSellingNotice(round, now), opening);
  const passed = Date.parse('2027-01-28T01:00:05Z');
  assert.equal(roundSellingNotice(round, passed), '2월 2일 배송 회차가 곧 열려요');
  const open = { ...round, status: 'OPEN' };
  assert.equal(productSellingNotice(open, passed), '지금 2월 2일 배송 회차에서 팔고 있어요');
  assert.equal(roundSellingNotice(open, passed), '지금은 2월 2일 배송 회차 주문을 받고 있어요');
  const full = { ...round, status: 'CLOSED', closeReason: 'CAPACITY' };
  const taken = '2월 2일 배송 회차는 지금 자리가 모두 찼어요';
  assert.equal(productSellingNotice(full, passed), taken);
  assert.equal(roundSellingNotice(full, passed), `${taken}. 자리가 나면 다시 열려요`);
});
