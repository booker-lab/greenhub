import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { retryableUnavailableBody } from '../common/filters/firestore-retryable-error.filter';

/** 줄에서 차례를 기다리는 최대 시간. 넘으면 일을 시작하지 않고 503으로 답한다. */
export const ROUND_WRITE_QUEUE_WAIT_LIMIT_MS = 15_000;
/** 한 건이 줄을 붙잡는 최대 시간. 넘으면 그 일은 계속 두고 다음 차례를 시작한다. */
export const ROUND_WRITE_QUEUE_HOLD_LIMIT_MS = 5_000;

/**
 * 같은 회차 문서와 주문번호 카운터를 고치는 일을 이 서버 안에서 한 줄로 세운다. 겹친 Firestore
 * 트랜잭션이 서로 밀려 재시도 끝에 실패하는 것을 줄이는 장치일 뿐이다. 서버가 여러 대이거나 앞 건이
 * 늦어 두 건이 겹쳐도 한도와 중복은 트랜잭션이 지킨다.
 *
 * `runTransaction`만 감싼다. 결제사 호출이나 알림을 넣으면 그동안 다른 주문이 모두 멈춘다. 줄 안에서 다시 `run`을
 * 부르면 자기 자신을 기다리게 되므로 바로 오류로 끝낸다.
 */
@Injectable()
export class RoundWriteQueueService {
  private readonly logger = new Logger(RoundWriteQueueService.name);
  /** 앞줄. 비어 있을 때만 `waiting`의 차례가 온다. */
  private readonly waitingFirst: Array<() => void> = [];
  private readonly waiting: Array<() => void> = [];
  /** 지금 줄 안인지. 줄 안에서 등록해 뒤에 도는 작업도 이 값을 물려받으므로, 일이 끝나면 `active`를 끈다. */
  private readonly currentTask = new AsyncLocalStorage<{ active: boolean }>();
  private busy = false;

  /**
   * @param options.first 이미 낸 돈이 걸린 일. 기다리는 다른 일보다 앞에, 앞줄끼리는 온 순서대로 선다.
   * @param options.startWhenLate 기다림 상한을 넘기면 503으로 거절하지 않고 줄 밖에서 바로 시작한다. 돈이 이미
   *   움직여 여기서 멈추면 이어받을 곳이 없는 마무리에만 쓴다.
   */
  run<T>(
    task: () => Promise<T>,
    options: { first?: boolean; startWhenLate?: boolean } = {},
  ): Promise<T> {
    if (this.currentTask.getStore()?.active) {
      return Promise.reject(new Error('회차 쓰기 줄 안에서 다시 줄을 설 수 없습니다.'));
    }
    const line = options.first ? this.waitingFirst : this.waiting;
    return new Promise<T>((resolve, reject) => {
      const perform = () => {
        const current = { active: true };
        return this.currentTask.run(current, () =>
          Promise.resolve()
            .then(task)
            .finally(() => {
              current.active = false;
            })
            .then(resolve, reject),
        );
      };
      const start = () => {
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          clearTimeout(holdTimer);
          this.startNext();
        };
        const holdTimer = setTimeout(() => {
          this.logger.warn(`round-write-queue.slow waiting=${this.waitingCount()}`);
          release();
        }, ROUND_WRITE_QUEUE_HOLD_LIMIT_MS);
        void perform().finally(release);
      };

      if (!this.busy) {
        this.busy = true;
        start();
        return;
      }
      const startFromQueue = () => {
        clearTimeout(waitTimer);
        start();
      };
      const waitTimer = setTimeout(() => {
        line.splice(line.indexOf(startFromQueue), 1);
        this.logger.warn(`round-write-queue.wait-timeout waiting=${this.waitingCount()}`);
        if (options.startWhenLate) void perform();
        else reject(new ServiceUnavailableException(retryableUnavailableBody()));
      }, ROUND_WRITE_QUEUE_WAIT_LIMIT_MS);
      line.push(startFromQueue);
    });
  }

  private startNext() {
    const next = this.waitingFirst.shift() ?? this.waiting.shift();
    if (next) next();
    else this.busy = false;
  }

  private waitingCount() {
    return this.waitingFirst.length + this.waiting.length;
  }
}
