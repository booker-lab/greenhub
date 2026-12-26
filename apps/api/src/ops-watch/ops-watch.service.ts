import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AlertOnJobFailure, describeJobError } from '../common/job-failure-alert';
import { acquireJobLease, completeJobLease } from '../common/job-lease';
import { kstHour } from '../common/kst-clock';
import { FirestoreService } from '../firestore/firestore.service';
import { NoticeWatchService } from '../notifications/notice-watch.service';
import { OpsDigestService } from '../ops-alerts/ops-digest.service';
import { MissingAcceptedNoticeService } from './missing-accepted-notice.service';
import { MorningDeliveryNoticeService } from './morning-delivery-notice.service';
import { RoundWatchService } from './round-watch.service';

const JOB_NAME = 'ops-watch';
const SLOT_MS = 10 * 60_000;
const LEASE_TTL_MS = 9 * 60_000;
// 08:30 아침 요약을 못 보냈으면 이 시간대(서울)에 다시 부른다.
const DIGEST_RETRY_HOURS = { from: 9, to: 12 };

/**
 * 멈춘 일을 찾는 10분 감시 작업. 단계는 서로 막지 않고, 하나라도 실패하면 작업 실패로 드러난다.
 * 각 단계는 보낸 것·끝낸 것을 Firestore에 적어, 서버가 다시 켜져도 이어서 하고 되풀이하지 않는다.
 */
@Injectable()
export class OpsWatchService {
  private readonly logger = new Logger(OpsWatchService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly notices: NoticeWatchService,
    private readonly rounds: RoundWatchService,
    private readonly digest: OpsDigestService,
    private readonly morningNotices: MorningDeliveryNoticeService,
    private readonly acceptedNotices: MissingAcceptedNoticeService,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  @AlertOnJobFailure('멈춘 일 찾기')
  async run(): Promise<void> {
    const nowMs = Date.now();
    const acquired = await acquireJobLease(this.firestore, {
      jobName: JOB_NAME,
      slotKey: new Date(Math.floor(nowMs / SLOT_MS) * SLOT_MS).toISOString(),
      ttlMs: LEASE_TTL_MS,
      logger: this.logger,
    });
    if (acquired.status === 'UNAVAILABLE') throw new Error('감시 작업 기록을 읽지 못했습니다.');
    if (acquired.status !== 'ACQUIRED') return;

    const stages: Array<[name: string, run: () => Promise<void>]> = [
      ['밤사이 배송 완료 알림', () => this.morningNotices.run(nowMs)],
      ['빠진 접수 안내', () => this.acceptedNotices.run(nowMs)],
      ['회차 일정 알림', () => this.rounds.run(nowMs)],
      ['보내다 멈춘 알림', () => this.notices.closeStuckDeliveries()],
      ['알림톡 결과 확인', () => this.notices.checkAlimtalkResults()],
      ['아침 요약 다시 보내기', () => this.retryDigest(nowMs)],
    ];
    let failure: { error: unknown } | null = null;
    for (const [name, run] of stages) {
      try {
        await run();
      } catch (error) {
        this.logger.error(`[OpsWatch] 단계 실패 stage=${name} error=${describeJobError(error)}`);
        failure ??= { error };
      }
    }
    await completeJobLease(this.firestore, acquired.lease, {
      succeeded: !failure,
      logger: this.logger,
    });
    if (failure) throw failure.error;
  }

  // 요약 작업이 하루 한 번만 보내게 스스로 막으므로, 이미 보낸 날에는 아무 일도 하지 않는다.
  private async retryDigest(nowMs: number): Promise<void> {
    const hour = kstHour(nowMs);
    if (hour < DIGEST_RETRY_HOURS.from || hour >= DIGEST_RETRY_HOURS.to) return;
    await this.digest.sendDailyDigest();
  }
}
