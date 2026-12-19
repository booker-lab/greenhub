import { HttpException, HttpStatus } from '@nestjs/common';

// bcrypt(cost 12)는 한 번에 수백 ms 동안 libuv 스레드풀(기본 4개)의 스레드 하나를 점유한다.
// 같은 풀을 DNS 조회·파일 읽기·zlib·다른 crypto도 쓰므로, 공개 이메일 로그인을 여러 IP에서 동시에
// 두드리면 해시 계산이 풀을 모두 차지해 주문·결제를 포함한 API 전체가 느려진다(야간 감사 PERF-4).
// 해시 계산은 동시에 PASSWORD_HASH_MAX_CONCURRENCY개까지만 돌리고, 기다리는 요청이
// PASSWORD_HASH_MAX_QUEUE개를 넘으면 계정을 읽기 전에 결과와 무관한 429로 바로 끝낸다.
export const PASSWORD_HASH_MAX_CONCURRENCY = 2;
export const PASSWORD_HASH_MAX_QUEUE = 32;
export const PASSWORD_HASH_BUSY_MESSAGE = '요청이 많습니다. 잠시 후 다시 시도해 주세요.';

export class PasswordHashGate {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly maxConcurrency = PASSWORD_HASH_MAX_CONCURRENCY,
    private readonly maxQueue = PASSWORD_HASH_MAX_QUEUE,
  ) {}

  /** 자리가 있거나 줄에 설 수 있으면 true. 계정 조회 같은 앞선 작업을 하기 전에 거른다. */
  hasCapacity(): boolean {
    return this.running < this.maxConcurrency || this.waiting.length < this.maxQueue;
  }

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= this.maxConcurrency) {
      if (this.waiting.length >= this.maxQueue) throw passwordHashBusy();
      // release가 자리를 그대로 넘겨주므로 깨어난 뒤 running을 다시 올리지 않는다.
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running += 1;
    }
    try {
      return await work();
    } finally {
      this.release();
    }
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.running -= 1;
  }
}

export function passwordHashBusy(): HttpException {
  return new HttpException(
    { statusCode: 429, message: PASSWORD_HASH_BUSY_MESSAGE, error: 'Too Many Requests' },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
