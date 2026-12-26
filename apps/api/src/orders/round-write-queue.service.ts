import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { retryableUnavailableBody } from '../common/filters/firestore-retryable-error.filter';
import { THROTTLE_ERROR_MESSAGE } from '../common/guards/throttle-message';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { OPS_ALERT_LINKS } from '../ops-alerts/ops-alert-links';

/** 줄에서 차례를 기다리는 최대 시간. 넘으면 일을 시작하지 않고 503으로 답한다. */
export const ROUND_WRITE_QUEUE_WAIT_LIMIT_MS = 15_000;
/** 한 건이 줄을 붙잡는 최대 시간. 넘으면 그 일은 계속 두고 다음 차례를 시작한다. */
export const ROUND_WRITE_QUEUE_HOLD_LIMIT_MS = 5_000;
/** 한 손님의 일이 줄에 함께 있을 수 있는 수(기다리는 것과 도는 것). 넘으면 기다리지 않고 429로 답한다. */
export const ROUND_WRITE_QUEUE_CUSTOMER_LIMIT = 3;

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
  /** 줄에 있는 손님별 일의 수. 0이 되면 지운다. */
  private readonly customerTasks = new Map<string, number>();
  /** 기다리는 일 가운데 손님이 부른 것의 수. 운영 알림에만 쓴다. */
  private waitingCustomerTasks = 0;
  /** 지금 줄 안인지. 줄 안에서 등록해 뒤에 도는 작업도 이 값을 물려받으므로, 일이 끝나면 `active`를 끈다. */
  private readonly currentTask = new AsyncLocalStorage<{ active: boolean }>();
  private busy = false;

  constructor(@Optional() private readonly opsAlerts?: OpsAlertService) {}

  /**
   * @param options.first 이미 낸 돈이 걸린 일. 기다리는 다른 일보다 앞에, 앞줄끼리는 온 순서대로 선다.
   * @param options.startWhenLate 기다림 상한을 넘기면 503으로 거절하지 않고 줄 밖에서 바로 시작한다. 돈이 이미
   *   움직여 여기서 멈추면 이어받을 곳이 없는 마무리에만 쓴다. 손님의 몫이 차도 거절하지 않는다.
   * @param options.customerId 손님이 부른 일이면 그 손님. 같은 손님의 일이 몫만큼 줄에 있으면 바로 429로 거절한다.
   *   결제 확정·정리 작업·판매자와 관리자의 처리는 적지 않는다.
   */
  run<T>(
    task: () => Promise<T>,
    options: { first?: boolean; startWhenLate?: boolean; customerId?: string } = {},
  ): Promise<T> {
    if (this.currentTask.getStore()?.active) {
      return Promise.reject(new Error('회차 쓰기 줄 안에서 다시 줄을 설 수 없습니다.'));
    }
    const { customerId } = options;
    if (customerId === undefined) return this.enqueue(task, options);
    const mine = this.customerTasks.get(customerId) ?? 0;
    if (mine >= ROUND_WRITE_QUEUE_CUSTOMER_LIMIT && !options.startWhenLate) {
      return Promise.reject(new ThrottlerException(THROTTLE_ERROR_MESSAGE));
    }
    this.customerTasks.set(customerId, mine + 1);
    return this.enqueue(task, options).finally(() => {
      const left = (this.customerTasks.get(customerId) ?? 1) - 1;
      if (left > 0) this.customerTasks.set(customerId, left);
      else this.customerTasks.delete(customerId);
    });
  }

  private enqueue<T>(
    task: () => Promise<T>,
    options: { first?: boolean; startWhenLate?: boolean; customerId?: string },
  ): Promise<T> {
    const line = options.first ? this.waitingFirst : this.waiting;
    const customerWeight = options.customerId === undefined ? 0 : 1;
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
        this.waitingCustomerTasks -= customerWeight;
        start();
      };
      const waitTimer = setTimeout(() => {
        line.splice(line.indexOf(startFromQueue), 1);
        this.waitingCustomerTasks -= customerWeight;
        this.logger.warn(`round-write-queue.wait-timeout waiting=${this.waitingCount()}`);
        if (options.startWhenLate) {
          void perform();
          return;
        }
        this.alertRefused();
        reject(new ServiceUnavailableException(retryableUnavailableBody()));
      }, ROUND_WRITE_QUEUE_WAIT_LIMIT_MS);
      line.push(startFromQueue);
      this.waitingCustomerTasks += customerWeight;
    });
  }

  private startNext() {
    const next = this.waitingFirst.shift() ?? this.waiting.shift();
    if (next) next();
    else this.busy = false;
  }

  /** 기다리다 503으로 돌려보낸 일이 생겼다고 알린다. 같은 알림은 30분에 한 번만 간다(OpsAlertService). */
  private alertRefused() {
    void this.opsAlerts?.send({
      level: 'warning',
      title: '주문 처리 밀림',
      lines: [
        `${ROUND_WRITE_QUEUE_WAIT_LIMIT_MS / 1_000}초를 기다려도 차례가 오지 않은 요청을 돌려보냈어요.`,
        `아직 기다리는 요청: 손님 주문·취소 ${this.waitingCustomerTasks}건, 그 밖 ${
          this.waitingCount() - this.waitingCustomerTasks
        }건`,
        '손님은 다시 누르면 이어서 할 수 있어요. 새 주문이 들어오는지 확인해 주세요.',
      ],
      links: [OPS_ALERT_LINKS.orders, OPS_ALERT_LINKS.operations],
      dedupeKey: 'round-write-queue-wait-timeout',
    });
  }

  private waitingCount() {
    return this.waitingFirst.length + this.waiting.length;
  }
}
