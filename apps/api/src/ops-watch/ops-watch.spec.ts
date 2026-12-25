import { Logger } from '@nestjs/common';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { OpsWatchService } from './ops-watch.service';
import { RoundWatchService } from './round-watch.service';

const at = (kst: string) => Date.parse(`${kst}:00+09:00`);
const iso = (kst: string) => new Date(at(kst)).toISOString();
const TEN_MINUTES = 10 * 60_000;

const ROUND = {
  id: 'round-1',
  storeId: 'store-1',
  name: '1월 26일 배송 회차',
  status: 'SCHEDULED',
  cancellation: null,
  schedule: {
    orderOpenAt: iso('2027-01-17T10:00'),
    orderCloseAt: iso('2027-01-25T00:00'),
    auctionAt: iso('2027-01-25T07:00'),
    deliveryStartAt: iso('2027-01-26T00:00'),
    deliveryEndAt: iso('2027-01-26T09:00'),
  },
};
const order = (status: string, extra: Record<string, unknown> = {}) => ({
  roundId: 'round-1',
  status,
  deliveryPhone: '01012345678',
  deliveryAddress: '비밀 주소',
  ...extra,
});

function setup(records: Record<string, Record<string, unknown>> = {}, enabled = true) {
  const memory = createInMemoryFirestore({ 'saleRounds/round-1': ROUND, ...records });
  const alerts = { enabled, send: jest.fn().mockResolvedValue(true) };
  const create = () => new RoundWatchService(memory.firestore as never, alerts as never);
  /** 10분마다 도는 것을 흉내 낸다. 매번 새 인스턴스라 메모리 기록에 기대면 되풀이된다. */
  const tick = async (from: string, to: string) => {
    for (let now = at(from); now <= at(to); now += TEN_MINUTES) await create().run(now);
  };
  const sent = () => alerts.send.mock.calls.map(([input]) => input);
  return { memory, alerts, tick, sent };
}

describe('회차 일정 알림', () => {
  it('주문이 열리기 3일 전과 1일 전 09:00에 한 번씩 실제 결제 확인을 알린다', async () => {
    const h = setup();
    await h.tick('2027-01-13T00:00', '2027-01-14T08:50');
    expect(h.sent()).toHaveLength(0);
    await h.tick('2027-01-14T09:00', '2027-01-16T08:50');
    expect(h.sent()).toHaveLength(1);
    expect(h.sent()[0]).toMatchObject({
      lines: ['1월 26일 배송 회차가 1월 17일 10:00에 열려요.', '실제 결제로 바꿨는지 확인하세요.'],
      links: [{ path: '/sale-rounds/round-1' }],
    });
    await h.tick('2027-01-16T09:00', '2027-01-17T12:00');
    expect(h.sent()).toHaveLength(2);
  });

  it('회차를 미루면 새 일정에 맞춰 다시 알린다', async () => {
    const h = setup();
    await h.tick('2027-01-14T09:00', '2027-01-14T10:00');
    await h.memory.firestore.doc('saleRounds/round-1').update({
      schedule: { ...ROUND.schedule, orderOpenAt: iso('2027-01-31T10:00') },
    });
    await h.tick('2027-01-15T00:00', '2027-01-27T23:50');
    expect(h.sent()).toHaveLength(1);
    await h.tick('2027-01-28T09:00', '2027-01-28T10:00');
    expect(h.sent()).toHaveLength(2);
  });

  it('배송 전날 20:00에 준비를 시작하지 않은 주문 수를 한 번 알린다', async () => {
    const h = setup({
      'orders/a': order('ACCEPTED'),
      'orders/b': order('ACCEPTED'),
      'orders/c': order('PREPARING'),
      'orders/d': order('CANCELLED'),
      'orders/e': order('ACCEPTED', { cancellation: { status: 'REFUND_FAILED' } }),
      'orders/other': { ...order('ACCEPTED'), roundId: 'round-2' },
    });
    await h.tick('2027-01-25T00:00', '2027-01-25T19:50');
    expect(h.sent()).toHaveLength(0);
    await h.tick('2027-01-25T20:00', '2027-01-26T08:50');
    expect(h.sent()).toHaveLength(1);
    expect(h.sent()[0]).toMatchObject({ title: '준비를 시작하지 않은 주문이 있어요' });
    expect(h.sent()[0].lines[0]).toBe('1월 26일 배송 회차 주문 2건');
    expect(JSON.stringify(h.sent())).not.toMatch(/비밀|010/);
  });

  it('모두 준비를 시작했거나 모두 끝났으면 알리지 않는다', async () => {
    const h = setup({ 'orders/a': order('PREPARING') });
    await h.tick('2027-01-25T20:00', '2027-01-25T23:50');
    await h.memory.firestore.doc('orders/a').update({ status: 'DELIVERED' });
    await h.tick('2027-01-26T09:00', '2027-01-27T09:00');
    expect(h.sent()).toHaveLength(0);
  });

  it('배송 시간이 끝나면 남은 주문 수를 한 번 알린다', async () => {
    const h = setup({
      'orders/a': order('DELIVERING'),
      'orders/b': order('DELIVERY_HELD'),
      'orders/c': order('DELIVERED'),
      'orders/d': order('PENDING'),
      'orders/e': order('CLOSED_UNDELIVERED'),
    });
    await h.tick('2027-01-26T08:00', '2027-01-26T08:50');
    expect(h.sent()).toHaveLength(0);
    await h.tick('2027-01-26T09:00', '2027-01-27T12:00');
    expect(h.sent()).toHaveLength(1);
    expect(h.sent()[0]).toMatchObject({ level: 'critical' });
    expect(h.sent()[0].lines[0]).toBe('1월 26일 배송 회차 주문 2건 (보류 1건 포함)');
  });

  it('텔레그램에 닿지 않으면 다음 실행이 다시 보낸다', async () => {
    const h = setup();
    h.alerts.send.mockResolvedValueOnce(false);
    await h.tick('2027-01-14T09:00', '2027-01-14T10:00');
    expect(h.sent()).toHaveLength(2);
  });

  it('취소 중인 회차와 끝난 회차, 알림 설정이 없는 서버에서는 보내지 않는다', async () => {
    const cancelling = setup({
      'saleRounds/round-1': { ...ROUND, cancellation: { status: 'CANCELLING' } },
      'saleRounds/round-2': { ...ROUND, id: 'round-2', status: 'CANCELLED' },
    });
    await cancelling.tick('2027-01-14T09:00', '2027-01-14T09:10');
    expect(cancelling.sent()).toHaveLength(0);
    const disabled = setup({}, false);
    await disabled.tick('2027-01-14T09:00', '2027-01-14T09:10');
    expect(disabled.sent()).toHaveLength(0);
  });
});

describe('10분 감시 작업', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: at('2027-01-17T09:00') });
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function watchSetup() {
    const memory = createInMemoryFirestore();
    const notices = {
      closeStuckDeliveries: jest.fn().mockResolvedValue(undefined),
      checkAlimtalkResults: jest.fn().mockResolvedValue(undefined),
    };
    const rounds = { run: jest.fn().mockResolvedValue(undefined) };
    const accepted = { run: jest.fn().mockResolvedValue(undefined) };
    const morning = { run: jest.fn().mockResolvedValue(undefined) };
    const digest = { sendDailyDigest: jest.fn().mockResolvedValue(undefined) };
    const create = () =>
      new OpsWatchService(
        memory.firestore as never,
        notices as never,
        rounds as never,
        digest as never,
        morning as never,
        accepted as never,
      );
    return { notices, rounds, digest, accepted, create };
  }

  it('여러 서버가 겹쳐 떠 있어도 같은 10분에는 한 번만 돈다', async () => {
    const h = watchSetup();
    await Promise.all([h.create().run(), h.create().run()]);
    await h.create().run();
    expect(h.rounds.run).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(TEN_MINUTES);
    await h.create().run();
    expect(h.rounds.run).toHaveBeenCalledTimes(2);
  });

  it('한 단계가 실패해도 나머지를 돌리고 작업 실패로 드러낸다', async () => {
    const h = watchSetup();
    const failure = new Error('query failed');
    h.rounds.run.mockRejectedValue(failure);
    await expect(h.create().run()).rejects.toBe(failure);
    expect(h.accepted.run).toHaveBeenCalledTimes(1);
    expect(h.notices.closeStuckDeliveries).toHaveBeenCalledTimes(1);
    expect(h.notices.checkAlimtalkResults).toHaveBeenCalledTimes(1);
    expect(h.digest.sendDailyDigest).toHaveBeenCalledTimes(1);
  });

  it('아침 요약은 오전에만 다시 부른다', async () => {
    const h = watchSetup();
    for (const time of ['2027-01-18T08:30', '2027-01-18T12:00', '2027-01-18T20:00']) {
      jest.setSystemTime(at(time));
      await h.create().run();
    }
    expect(h.digest.sendDailyDigest).not.toHaveBeenCalled();
    jest.setSystemTime(at('2027-01-19T09:10'));
    await h.create().run();
    expect(h.digest.sendDailyDigest).toHaveBeenCalledTimes(1);
  });
});
