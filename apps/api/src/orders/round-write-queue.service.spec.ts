import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { RETRYABLE_FIRESTORE_MESSAGE } from '../common/filters/firestore-retryable-error.filter';
import {
  ROUND_WRITE_QUEUE_CUSTOMER_LIMIT,
  ROUND_WRITE_QUEUE_HOLD_LIMIT_MS,
  ROUND_WRITE_QUEUE_WAIT_LIMIT_MS,
  RoundWriteQueueService,
} from './round-write-queue.service';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('회차 쓰기 줄(RoundWriteQueueService)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('줄에 선 순서대로 한 건씩 하고, 앞 건이 실패해도 다음 건을 한다', async () => {
    const queue = new RoundWriteQueueService();
    const log: string[] = [];
    const task =
      (name: string, fail = false) =>
      () => {
        log.push(`${name} 시작`);
        return sleep(100).then(() => {
          log.push(`${name} 끝`);
          if (fail) throw new Error(name);
          return name;
        });
      };
    const settled = Promise.allSettled([
      queue.run(task('a')),
      queue.run(task('b', true)),
      queue.run(task('c')),
    ]);
    await jest.advanceTimersByTimeAsync(300);

    expect((await settled).map((result) => result.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
    ]);
    expect(log).toEqual(['a 시작', 'a 끝', 'b 시작', 'b 끝', 'c 시작', 'c 끝']);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('동기 오류를 던진 일도 거절로 돌려주고 줄을 비운다', async () => {
    const queue = new RoundWriteQueueService();
    await expect(
      queue.run(() => {
        throw new Error('바로 실패');
      }),
    ).rejects.toThrow('바로 실패');
    await expect(queue.run(async () => 'ok')).resolves.toBe('ok');
  });

  it('한 건이 멈춰도 정한 시간이 지나면 다음 건을 하고, 늦게 끝난 결과는 그 요청에 돌려준다', async () => {
    const queue = new RoundWriteQueueService();
    const slow = queue.run(() => sleep(ROUND_WRITE_QUEUE_HOLD_LIMIT_MS + 1_000).then(() => '늦음'));
    const order: string[] = [];
    const second = queue.run(async () => order.push('second'));
    const third = queue.run(async () => order.push('third'));

    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_HOLD_LIMIT_MS - 1);
    expect(order).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    await Promise.all([second, third]);
    expect(order).toEqual(['second', 'third']);

    await jest.advanceTimersByTimeAsync(1_000);
    await expect(slow).resolves.toBe('늦음');
  });

  it('기다림이 상한을 넘으면 일을 시작하지 않고 다시 시도하라는 503으로 거절한다', async () => {
    const queue = new RoundWriteQueueService();
    // 상한만큼 멈춘 일을 이어 세워 네 번째가 차례를 얻지 못하게 한다.
    const stuck = [0, 1, 2].map(() => queue.run(() => sleep(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2)));
    const late = jest.fn(async () => '시작됨');
    const rejected = expect(queue.run(late)).rejects.toMatchObject({
      status: 503,
      response: { statusCode: 503, message: RETRYABLE_FIRESTORE_MESSAGE, retryable: true },
    });
    const after = queue.run(late).catch((error: unknown) => error);

    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS);
    await rejected;
    expect(await after).toBeInstanceOf(ServiceUnavailableException);
    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 3);
    await Promise.all(stuck);
    expect(late).not.toHaveBeenCalled();
    await expect(queue.run(async () => '다음')).resolves.toBe('다음');
  });

  it('앞줄의 일을 기다리는 다른 일보다 먼저 온 순서대로 하고, 앞줄이 비면 나머지를 온 순서대로 한다', async () => {
    const queue = new RoundWriteQueueService();
    const log: string[] = [];
    const add = (name: string, first = false) =>
      queue.run(() => sleep(100).then(() => void log.push(name)), { first });
    const all = [add('하던 주문')];
    for (const n of [1, 2, 3]) all.push(add(`주문${n}`));
    for (let n = 1; n <= 15; n += 1) all.push(add(`확정${n}`, true));
    await jest.advanceTimersByTimeAsync(19 * 100);
    await Promise.all(all);

    expect(log).toEqual([
      '하던 주문',
      ...Array.from({ length: 15 }, (_, index) => `확정${index + 1}`),
      '주문1',
      '주문2',
      '주문3',
    ]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('줄 안에서 다시 줄을 서면 기다리지 않고 바로 실패하고, 끝난 뒤에는 다시 설 수 있다', async () => {
    const queue = new RoundWriteQueueService();
    const inner = jest.fn(async () => '안쪽');
    await expect(queue.run(async () => queue.run(inner, { first: true }))).rejects.toThrow(
      '회차 쓰기 줄 안에서 다시 줄을 설 수 없습니다.',
    );
    expect(inner).not.toHaveBeenCalled();

    const waited = queue.run(async () => '앞').then(() => queue.run(async () => '뒤'));
    await expect(waited).resolves.toBe('뒤');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('줄 안에서 등록했어도 그 일이 끝난 뒤에 도는 작업은 줄을 설 수 있다', async () => {
    const queue = new RoundWriteQueueService();
    let later!: Promise<string>;
    await queue.run(async () => {
      later = sleep(100).then(() => queue.run(async () => '뒤에 한 일'));
    });
    await jest.advanceTimersByTimeAsync(100);
    await expect(later).resolves.toBe('뒤에 한 일');
  });

  it('멈추면 안 되는 마무리는 기다림이 상한을 넘으면 거절하지 않고 바로 한다', async () => {
    const queue = new RoundWriteQueueService();
    const stuck = Promise.allSettled(
      [0, 1, 2, 3].map(() =>
        queue.run(() => sleep(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2), { first: true }),
      ),
    );
    const finish = jest.fn(async () => '끝');
    const finished = queue.run(finish, { first: true, startWhenLate: true });

    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS - 1);
    expect(finish).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await expect(finished).resolves.toBe('끝');

    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 3);
    await stuck;
    expect(finish).toHaveBeenCalledTimes(1);
    await expect(queue.run(async () => '다음')).resolves.toBe('다음');
  });

  describe('손님마다의 몫', () => {
    const LIMIT = ROUND_WRITE_QUEUE_CUSTOMER_LIMIT;

    it('같은 손님의 일은 도는 것까지 세 건만 받고, 넘으면 기다리지 않고 429로 거절한다', async () => {
      const queue = new RoundWriteQueueService();
      const accepted = Array.from({ length: LIMIT }, () =>
        queue.run(() => sleep(100), { customerId: 'a' }),
      );
      const late = jest.fn(async () => undefined);
      await expect(queue.run(late, { customerId: 'a' })).rejects.toMatchObject({ status: 429 });
      expect(late).not.toHaveBeenCalled();

      // 다른 손님과, 손님을 적지 않은 일(결제 확정·정리·판매자 처리)은 세지 않는다.
      const others = [
        queue.run(async () => 'b', { customerId: 'b' }),
        ...Array.from({ length: LIMIT + 2 }, () => queue.run(async () => 'system')),
      ];
      await jest.advanceTimersByTimeAsync(100 * LIMIT);
      await Promise.all([...accepted, ...others]);
    });

    it('끝나거나 실패하거나 기다리다 거절되면 자리를 돌려준다', async () => {
      const queue = new RoundWriteQueueService();
      const fill = () =>
        Array.from({ length: LIMIT }, () =>
          queue.run(() => Promise.reject(new Error('실패')), { customerId: 'a' }),
        );
      await Promise.allSettled(fill());
      await Promise.allSettled(fill());

      const stuck = [0, 1, 2].map(() =>
        queue.run(() => sleep(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2)),
      );
      const timedOut = Promise.allSettled(fill());
      await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS);
      for (const result of await timedOut) {
        expect((result as PromiseRejectedResult).reason).toBeInstanceOf(
          ServiceUnavailableException,
        );
      }
      const again = queue.run(async () => 'ok', { customerId: 'a' });
      await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2);
      await expect(again).resolves.toBe('ok');
      await Promise.all(stuck);
    });

    it('돈이 움직인 취소의 마무리는 몫에 세지만 거절하지 않는다', async () => {
      const queue = new RoundWriteQueueService();
      const accepted = Array.from({ length: LIMIT }, () =>
        queue.run(() => sleep(100), { customerId: 'a' }),
      );
      const finish = queue.run(() => sleep(100), {
        customerId: 'a',
        first: true,
        startWhenLate: true,
      });
      await jest.advanceTimersByTimeAsync(100);
      // 앞 건이 끝났어도 마무리가 자리를 쓰고 있다.
      await expect(queue.run(async () => 'x', { customerId: 'a' })).rejects.toMatchObject({
        status: 429,
      });
      await jest.advanceTimersByTimeAsync(100 * LIMIT);
      await Promise.all([...accepted, finish]);
    });
  });

  it('기다리다 503으로 거절하면 무엇이 몰렸는지와 볼 곳을 운영자에게 알린다', async () => {
    const alerts = { send: jest.fn().mockResolvedValue(true) };
    const queue = new RoundWriteQueueService(alerts as never);
    const stuck = [0, 1, 2].map(() => queue.run(() => sleep(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2)));
    const refused = Promise.allSettled([
      queue.run(async () => undefined, { customerId: 'a' }),
      queue.run(async () => undefined, { customerId: 'b' }),
      queue.run(async () => undefined, { first: true, startWhenLate: true }),
    ]);
    expect(alerts.send).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS);
    expect((await refused).map(({ status }) => status)).toEqual([
      'rejected',
      'rejected',
      'fulfilled',
    ]);
    // 줄 밖에서 끝낸 마무리는 알리지 않는다. 30분에 한 번으로 줄이는 것은 같은 dedupeKey가 맡는다.
    expect(alerts.send).toHaveBeenCalledTimes(2);
    expect(alerts.send.mock.calls[0][0]).toEqual({
      level: 'warning',
      title: '주문 처리 밀림',
      lines: [
        '15초를 기다려도 차례가 오지 않은 요청을 돌려보냈어요.',
        '아직 기다리는 요청: 손님 주문·취소 1건, 그 밖 0건',
        '손님은 다시 누르면 이어서 할 수 있어요. 새 주문이 들어오는지 확인해 주세요.',
      ],
      links: [
        { label: '주문 목록', path: '/orders' },
        { label: '운영 확인', path: '/operations' },
      ],
      dedupeKey: 'round-write-queue-wait-timeout',
    });
    await jest.advanceTimersByTimeAsync(ROUND_WRITE_QUEUE_WAIT_LIMIT_MS * 2);
    await Promise.all(stuck);
  });
});
