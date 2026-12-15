import { HttpStatus } from '@nestjs/common';
import { PASSWORD_HASH_BUSY_MESSAGE, PasswordHashGate } from './password-hash-gate';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('PasswordHashGate (PERF-4)', () => {
  it('동시에 상한 개수만 실행하고 나머지는 들어온 순서대로 이어 받는다', async () => {
    const gate = new PasswordHashGate(2, 10);
    const started: number[] = [];
    const jobs = Array.from({ length: 5 }, () => deferred<number>());
    const results = jobs.map((job, i) =>
      gate.run(() => {
        started.push(i);
        return job.promise;
      }),
    );
    await tick();
    expect(started).toEqual([0, 1]);

    jobs[1].resolve(1);
    await tick();
    expect(started).toEqual([0, 1, 2]);

    jobs[0].resolve(0);
    jobs[2].resolve(2);
    await tick();
    expect(started).toEqual([0, 1, 2, 3, 4]);

    jobs[3].resolve(3);
    jobs[4].resolve(4);
    await expect(Promise.all(results)).resolves.toEqual([0, 1, 2, 3, 4]);
  });

  it('줄이 가득 차면 작업을 시작하지 않고 429를 던진다', async () => {
    const gate = new PasswordHashGate(1, 1);
    const first = deferred<void>();
    const running = gate.run(() => first.promise);
    const queued = gate.run(() => Promise.resolve());
    expect(gate.hasCapacity()).toBe(false);

    const work = jest.fn(() => Promise.resolve());
    await expect(gate.run(work)).rejects.toMatchObject({
      status: HttpStatus.TOO_MANY_REQUESTS,
      response: expect.objectContaining({ message: PASSWORD_HASH_BUSY_MESSAGE }),
    });
    expect(work).not.toHaveBeenCalled();

    first.resolve();
    await Promise.all([running, queued]);
    expect(gate.hasCapacity()).toBe(true);
  });

  it('작업이 실패해도 자리를 돌려준다', async () => {
    const gate = new PasswordHashGate(1, 0);
    await expect(gate.run(() => Promise.reject(new Error('bcrypt 실패')))).rejects.toThrow(
      'bcrypt 실패',
    );
    await expect(gate.run(() => Promise.resolve('ok'))).resolves.toBe('ok');
    expect(gate.hasCapacity()).toBe(true);
  });
});
