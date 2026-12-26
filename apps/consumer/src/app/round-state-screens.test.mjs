import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../test-support/render.mjs';

// 회차의 때(자리 참·마감·배송 끝)를 홈·상품 화면이 실제로 그 말로 그리는지 본다. 문구 함수의 판정은 lib/round-phase.test.mjs가 본다.

globalThis.window = { location: { hash: '' } };
test.after(() => {
  delete globalThis.window;
});

const HOUR = 3_600_000;
const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
const round = (change = {}) => ({
  id: 'round-1',
  storeId: 'store-1',
  name: '이번 회차',
  status: 'CLOSED',
  closeReason: 'CAPACITY',
  schedule: {
    orderOpenAt: at(-24),
    orderCloseAt: at(24),
    auctionAt: at(30),
    deliveryStartAt: at(48),
    deliveryEndAt: at(52),
    timezone: 'Asia/Seoul',
  },
  items: [],
  ...change,
});
const full = round();
const ended = round({ closeReason: 'SCHEDULE_ENDED', schedule: { ...full.schedule, orderCloseAt: at(-1) } });
const delivered = round({
  closeReason: 'SCHEDULE_ENDED',
  schedule: { ...full.schedule, orderCloseAt: at(-60), deliveryEndAt: at(-1) },
});

const empty = { __esModule: true, default: () => null };
const icons = new Proxy({}, { get: () => () => null });
const { load, mount } = createRenderer({
  'lucide-react': icons,
  '@/components/ProductPhoto': { ...empty, PhotoPending: () => null },
  '@/components/HandwrittenNote': empty,
  '@/components/ResilientImage': empty,
  '@/lib/features': { isFeatureOn: () => false },
});
function textOf(path, name, props) {
  const view = mount(load(path)[name], props);
  return view
    .start()
    .map((node) => node.text)
    .join('\n');
}

test('홈 첫 구역: 자리가 모두 차면 다시 열릴 수 있다고 하고, 마감되면 마감이라고 한다', () => {
  const hero = (value) =>
    textOf('@/components/HomeRoundHero', 'default', {
      round: value,
      nextRoundNotice: null,
      storeName: null,
    });
  assert.match(hero(full), /결제하지 않은 자리가 나오면 다시 열려요/);
  assert.doesNotMatch(hero(full), /마감됐어요/);
  assert.match(hero(ended), /주문이 마감됐어요/);
  assert.doesNotMatch(hero(ended), /다시 열려요/);
});

test('마감 띠: 자리가 모두 찬 회차에는 설명을 함께 보인다', () => {
  const { roundDeadline } = load('@/lib/round-deadline');
  const strip = (value) =>
    textOf('@/components/DeadlineStrip', 'default', { deadline: roundDeadline(value, Date.now()) });
  assert.match(strip(full), /지금은 자리가 모두 찼어요/);
  assert.match(strip(full), /다시 열려요/);
  assert.doesNotMatch(strip(ended), /다시 열려요/);
});

test('상품 화면의 일정: 자리가 모두 차면 안내를 두고, 배송이 끝나면 앞으로 올 일처럼 말하지 않는다', () => {
  const panel = '@/app/products/[id]/_components/RoundPurchasePanel';
  const steps = (value, state) => textOf(panel, 'RoundScheduleSteps', { round: value, state });
  assert.match(steps(full, 'full'), /지금은 자리가 모두 찼어요/);
  assert.doesNotMatch(steps(ended, 'closed'), /자리가 모두 찼어요/);

  const promise = /까지 문 앞 배송/;
  const notices = (value) =>
    textOf(panel, 'RoundPurchaseNotices', { deliveryEndAt: value.schedule.deliveryEndAt });
  assert.match(notices(ended), promise);
  assert.doesNotMatch(notices(delivered), promise);

  const arrival = (value) =>
    textOf('@/app/products/[id]/_components/RoundDetailSections', 'ArrivalSteps', {
      schedule: value.schedule,
      photo: undefined,
      name: 'K9',
    });
  assert.match(arrival(ended), /까지, 문 앞/);
  assert.doesNotMatch(arrival(delivered), /까지, 문 앞/);
});
