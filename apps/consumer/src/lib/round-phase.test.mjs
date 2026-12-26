import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

// 같은 회차를 화면마다 다르게 말하지 않는지 본다. 홈·상품·상품 탭·검색·결제가 쓰는 문구를 실제 소스로 만든다.
const load = createSourceLoader();
const label = load('@/lib/round-schedule-label');
const { homeRoundHeroState } = load('@/lib/home-round-hero');
const { roundDeadline } = load('@/lib/round-deadline');
const { roundOrderCloseStep } = load('@/lib/round-close-step');
const { resolveRoundProductAvailability, roundBuyUnavailableLabel } = load(
  '@/lib/round-product-state',
);
const { roundSearchOffer } = load('@/lib/search-offer');
const { canReorderAfterCancel, checkoutRoundBlock } = load('@/lib/checkout-round-closed');

// 주문 11월 1일(일) 오전 10시 ~ 11월 8일(일) 밤 12시, 도착 11월 10일(화) 오전 9시(KST)
const schedule = {
  orderOpenAt: '2026-11-01T01:00:00.000Z',
  orderCloseAt: '2026-11-08T15:00:00.000Z',
  auctionAt: '2026-11-08T19:00:00.000Z',
  deliveryStartAt: '2026-11-09T19:00:00.000Z',
  deliveryEndAt: '2026-11-10T00:00:00.000Z',
  timezone: 'Asia/Seoul',
};
const OPEN_AT = Date.parse(schedule.orderOpenAt);
const CLOSE_AT = Date.parse(schedule.orderCloseAt);
const DELIVERY_AT = Date.parse(schedule.deliveryEndAt);
const item = (status = 'ACTIVE') => ({
  id: 'item-1',
  roundId: 'round-1',
  storeId: 'store-1',
  productId: 'product-1',
  roundPrice: 38000,
  status,
});
const round = (status, closeReason = null) => ({
  id: 'round-1',
  storeId: 'store-1',
  status,
  closeReason,
  schedule,
  items: [item()],
});
const full = round('CLOSED', 'CAPACITY');

test('회차의 때는 서버 상태·마감 사유와 시각으로 하나만 정한다', () => {
  const { roundPhase } = label;
  assert.equal(roundPhase(round('SCHEDULED'), OPEN_AT + 60_000), 'scheduled');
  assert.equal(roundPhase(round('OPEN'), CLOSE_AT - 1), 'open');
  assert.equal(roundPhase(round('OPEN'), CLOSE_AT), 'closed');
  assert.equal(roundPhase(full, CLOSE_AT - 1), 'full');
  // 서버는 마감 시각이 지나도 사유를 그대로 둔다.
  assert.equal(roundPhase(full, CLOSE_AT), 'closed');
  assert.equal(roundPhase(full, DELIVERY_AT), 'delivered');
  for (const closeReason of [null, 'MANUAL', 'SCHEDULE_ENDED']) {
    assert.equal(roundPhase(round('CLOSED', closeReason), CLOSE_AT - 1), 'closed');
    assert.equal(roundPhase(round('CLOSED', closeReason), DELIVERY_AT), 'delivered');
  }
});

test('자리가 모두 찬 회차는 어느 화면에서도 마감이라고 하지 않고 다시 열릴 수 있다고 말한다', () => {
  const now = CLOSE_AT - 3_600_000;
  const hero = homeRoundHeroState(full, now);
  const deadline = roundDeadline(full, now);
  const product = resolveRoundProductAvailability(full, item(), now);
  const offer = roundSearchOffer({ id: 'product-1', storeId: 'store-1' }, full, now);

  assert.equal(hero.kind, 'full');
  assert.equal(hero.title.join(' '), label.ROUND_FULL_TITLE);
  assert.equal(hero.note, '결제하지 않은 자리가 나오면 다시 열려요. 이 화면이 저절로 바뀌어요.');
  assert.equal(hero.steps[1].time, '11월 8일(일) 밤 12시까지');
  assert.deepEqual(deadline, {
    label: '지금은 자리가 모두 찼어요',
    countdownAt: null,
    detail: null,
    note: hero.note,
    closed: true,
  });
  assert.deepEqual(roundOrderCloseStep(full, now), {
    label: '주문 마감',
    value: '11월 8일(일) 밤 12시까지',
  });
  assert.deepEqual(product, { state: 'full', isPurchasable: false });
  assert.equal(roundBuyUnavailableLabel(product.state, full.status), '자리가 찼어요');
  assert.equal(offer.label, '자리가 찼어요');
  assert.equal(label.roundNameSuffix(label.roundPhase(full, now)), ' · 자리가 찼어요');
  const words = JSON.stringify([hero.title, hero.note, deadline, offer.label]);
  assert.doesNotMatch(words, /마감/);

  // 그 회차에서 판매를 닫은 상품은 자리가 나도 살 수 없다.
  assert.equal(resolveRoundProductAvailability(full, item('CLOSED'), now).state, 'closed');
  assert.equal(resolveRoundProductAvailability(full, item('SOLD_OUT'), now).state, 'full');
});

test('마감 시각이 지나면 자리가 찼던 회차도 지금 있는 마감 문구로 바뀐다', () => {
  assert.equal(homeRoundHeroState(full, CLOSE_AT).title.join(' '), '주문을 마감했어요. 화요일 아침에 배송해요');
  assert.equal(homeRoundHeroState(full, CLOSE_AT).note, null);
  assert.equal(roundDeadline(full, CLOSE_AT).label, '주문이 마감됐어요');
  assert.equal(roundOrderCloseStep(full, CLOSE_AT).label, '주문 마감됨');
  assert.equal(resolveRoundProductAvailability(full, item(), CLOSE_AT).state, 'closed');
});

test('배송이 끝난 회차에는 앞으로 올 일로 읽히는 "까지"를 쓰지 않는다', () => {
  const ended = round('CLOSED', 'SCHEDULE_ENDED');
  assert.equal(
    label.roundDeliveryLine(schedule.deliveryEndAt, label.roundPhase(ended, DELIVERY_AT - 1)),
    '11월 10일(화) 오전 9시까지 문 앞 배송',
  );
  assert.equal(
    label.roundDeliveryLine(schedule.deliveryEndAt, label.roundPhase(ended, DELIVERY_AT)),
    '배송일 11월 10일(화)',
  );
  assert.equal(label.roundDeliveryStepTime(schedule.deliveryEndAt, 'closed'), '11월 10일(화) 오전 9시까지');
  assert.equal(label.roundDeliveryStepTime(schedule.deliveryEndAt, 'delivered'), '11월 10일(화) 오전 9시');
  assert.equal(homeRoundHeroState(ended, DELIVERY_AT).steps[3].time, '11월 10일(화) 오전 9시');
});

test('살 수 없는 상품의 버튼은 이유를 말한다', () => {
  assert.equal(roundBuyUnavailableLabel('sold_out', 'OPEN'), '품절');
  assert.equal(roundBuyUnavailableLabel('current', 'SCHEDULED'), '주문 시작 전');
  assert.equal(roundBuyUnavailableLabel('closed', 'CLOSED'), '주문 마감');
});

test('결제 화면은 자리 참과 마감을 나누고, 거절 뒤 새로 읽은 회차가 열려 있으면 막지 않는다', () => {
  const now = CLOSE_AT - 1;
  const base = {
    round: round('OPEN'),
    nowMillis: now,
    closedByOrderResponse: false,
    paymentInFlight: false,
  };
  assert.equal(checkoutRoundBlock(base), null);
  assert.equal(checkoutRoundBlock({ ...base, round: full }), 'full');
  assert.equal(checkoutRoundBlock({ ...base, round: full, nowMillis: CLOSE_AT }), 'closed');
  assert.equal(checkoutRoundBlock({ ...base, round: full, closedByOrderResponse: true }), 'full');
  assert.equal(checkoutRoundBlock({ ...base, round: full, paymentInFlight: true }), null);
  assert.equal(checkoutRoundBlock({ ...base, closedByOrderResponse: true }), 'closed');
  const reread = { ...base, closedByOrderResponse: true, rereadAfterResponse: true };
  assert.equal(checkoutRoundBlock(reread), null);
  assert.equal(checkoutRoundBlock({ ...reread, round: null }), 'closed');
  assert.equal(canReorderAfterCancel(full, now), true);
  assert.equal(canReorderAfterCancel(full, CLOSE_AT), false);
});
