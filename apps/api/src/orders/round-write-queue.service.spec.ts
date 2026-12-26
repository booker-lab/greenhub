import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { RETRYABLE_FIRESTORE_MESSAGE } from '../common/filters/firestore-retryable-error.filter';
import {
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
    const task = (name: string, fail = false) => () => {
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
});
