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
 * 줄 안에서 다시 `run`을 부르면 자기 자신을 기다리므로 부르지 않는다.
 */
@Injectable()
export class RoundWriteQueueService {
  private readonly logger = new Logger(RoundWriteQueueService.name);
  private readonly waiting: Array<() => void> = [];
  private busy = false;

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          clearTimeout(holdTimer);
          this.startNext();
        };
        const holdTimer = setTimeout(() => {
          this.logger.warn(`round-write-queue.slow waiting=${this.waiting.length}`);
          release();
        }, ROUND_WRITE_QUEUE_HOLD_LIMIT_MS);
        void Promise.resolve().then(task).then(resolve, reject).finally(release);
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
        this.waiting.splice(this.waiting.indexOf(startFromQueue), 1);
        this.logger.warn(`round-write-queue.wait-timeout waiting=${this.waiting.length}`);
        reject(new ServiceUnavailableException(retryableUnavailableBody()));
      }, ROUND_WRITE_QUEUE_WAIT_LIMIT_MS);
      this.waiting.push(startFromQueue);
    });
  }

  private startNext() {
    const next = this.waiting.shift();
    if (next) next();
    else this.busy = false;
  }
}
