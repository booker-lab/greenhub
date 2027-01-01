import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  acquireJobLease,
  completeJobLease,
  JOB_LEASE_COLLECTION,
  seoulDailySlotKey,
} from '../common/job-lease';
import { kstHour } from '../common/kst-clock';
import { FirestoreService } from '../firestore/firestore.service';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { OPS_ALERT_LINKS } from '../ops-alerts/ops-alert-links';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { AligoClient } from './aligo.client';
import { notificationDeliveryLeaseExpiryMillis } from './notification-delivery-lease';
import {
  ALIMTALK_RESULT_CHECK_DELAYS_MS,
  type AlimtalkResultCheck,
} from './alimtalk-result-check';
import { NotificationsService } from './notifications.service';

type Data = Record<string, any>;

// 한 번에 읽는 결과 대기 기록과 알리고에 묻는 건수의 상한. 남은 것은 다음 실행이 이어서 본다.
const RESULT_SCAN_LIMIT = 200;
const RESULT_CHECK_LIMIT = 30;
const STUCK_SCAN_LIMIT = 100;
// 외부 예약 호출의 요청 시간 한도(60초) 안에 끝내려고 이 시간이 지나면 남은 조회를 다음 실행으로 미룬다.
const RESULT_CHECK_BUDGET_MS = 25_000;
// 결과를 읽지 못했거나 끝내 없거나 조회가 안 되는 것은 급하지 않다. 종류마다 하루 한 번, 사람이 볼 수 있는
// 시간(서울)에만 묶어 알린다.
const UNREADABLE_ALERT_JOB = 'ops-watch-alimtalk-unreadable';
const MISSING_ALERT_JOB = 'ops-watch-alimtalk-missing';
const LOOKUP_ALERT_JOB = 'ops-watch-alimtalk-lookup';
const RESULT_ALERT_HOURS = { from: 9, to: 21 };
const RESULT_ALERT_LEASE_TTL_MS = 5 * 60_000;
const RESULT_ALERT_SCAN_LIMIT = 500;
const UNREADABLE_MAX_LINES = 5;
// 조회가 한 건도 되지 않은 실행이 이만큼 이어지면 알린다. 한 번은 잠깐 끊긴 것일 수 있다.
const LOOKUP_FAILURE_ALERT_RUNS = 2;
const SMS_FALLBACK_ALERT_WINDOW_MS = 6 * 60 * 60_000;

/**
 * 보낸 뒤 확인이 필요한 고객 알림을 찾는다(10분 감시 작업이 부른다).
 * - 접수된 알림톡이 실제로 전달됐는지 알리고에 물어, 실패했으면 운영 기록을 연다.
 * - 보내다 멈춘 알림(서버가 꺼짐)을 확인 대상으로 닫고 운영 기록을 연다. 보냈는지 모르므로 다시 보내지 않는다.
 */
@Injectable()
export class NoticeWatchService {
  private readonly logger = new Logger(NoticeWatchService.name);

  constructor(
    @Inject(FirestoreService) private readonly firestore: FirestoreService,
    @Inject(AligoClient) private readonly aligo: AligoClient,
    private readonly notifications: NotificationsService,
    @Inject(OperationIssueWriterService)
    private readonly issueWriter: OperationIssueWriterService,
    @Optional() private readonly opsAlerts?: OpsAlertService,
  ) {}

  async checkAlimtalkResults(): Promise<void> {
    const snap = await this.firestore
      .collection('notifications')
      .where('resultCheck.status', '==', 'PENDING')
      .limit(RESULT_SCAN_LIMIT)
      .get();
    const nowMs = Date.now();
    const due = snap.docs
      .map((doc) => ({ id: doc.id, notice: doc.data() }))
      .filter(({ notice }) => Number(notice['resultCheck']['nextAtMs']) <= nowMs)
      .sort((a, b) => a.notice['resultCheck']['nextAtMs'] - b.notice['resultCheck']['nextAtMs'])
      .slice(0, RESULT_CHECK_LIMIT);
    let checked = 0;
    let unavailable = 0;
    for (const { id, notice } of due) {
      if (Date.now() - nowMs > RESULT_CHECK_BUDGET_MS) break;
      checked += 1;
      const outcome = await this.checkOne(id, notice);
      if (outcome === 'UNAVAILABLE') unavailable += 1;
    }
    if (checked > 0) await this.recordLookupRun(unavailable === checked, nowMs);
    await this.alertPendingResults(nowMs);
  }

  /** 조회가 한 건도 되지 않은 실행이 이어지는지 센다. 결과 확인만 멈춘 것이라 작업 실패로 던지지 않는다. */
  private async recordLookupRun(failed: boolean, nowMs: number): Promise<void> {
    const ref = this.firestore.doc(`${JOB_LEASE_COLLECTION}/${LOOKUP_ALERT_JOB}`);
    const previous = Number((await ref.get()).data()?.['failedRuns']) || 0;
    const failedRuns = failed ? previous + 1 : 0;
    if (failedRuns !== previous) await ref.set({ failedRuns }, { merge: true });
    if (!failed) return;
    this.logger.warn(`알림톡 결과 조회가 모두 실패했습니다 (이어진 실행 ${failedRuns}번)`);
    if (failedRuns < LOOKUP_FAILURE_ALERT_RUNS) return;
    await this.sendDailyAlert(LOOKUP_ALERT_JOB, nowMs, {
      title: '알림톡 결과를 조회하지 못하고 있어요',
      lines: [
        '보낸 알림톡이 실제로 갔는지 확인하지 못했어요.',
        '알리고 전송 내역과 중계 서버 상태를 확인하세요.',
      ],
    });
  }

  private async checkOne(id: string, notice: Data): Promise<string> {
    const check = notice['resultCheck'] as AlimtalkResultCheck;
    const result = await this.aligo.fetchAlimtalkResult(String(notice['providerReceipt']));
    const attempts = check.attempts + 1;
    if (result.state === 'DELIVERED') return this.close(id, 'DELIVERED', attempts, null);
    if (result.state === 'FAILED') {
      if (result.smsFallbackSent) {
        await this.close(id, 'SMS_FALLBACK', attempts, result.reason ?? null);
        await this.opsAlerts?.send({
          level: 'info',
          title: '알림톡 대신 문자가 나갔어요',
          lines: [
            `사유: ${result.reason ?? '알 수 없음'}`,
            '여러 번 오면 알리고에서 템플릿과 채널 상태를 확인하세요.',
          ],
          links: [OPS_ALERT_LINKS.operations],
          dedupeKey: 'alimtalk-sms-fallback',
          dedupeWindowMs: SMS_FALLBACK_ALERT_WINDOW_MS,
        });
        return 'SMS_FALLBACK';
      }
      // 기록을 먼저 열고 닫는다. 열지 못하면 다음 실행이 다시 본다.
      await this.openFailedResultIssue(id, notice);
      return this.close(id, 'FAILED', attempts, result.reason ?? null);
    }
    // 모르는 값은 실패로 보지 않고, 받은 값을 남기고 닫는다.
    if (result.state === 'UNREADABLE') {
      await this.close(id, 'UNCONFIRMED', attempts, result.reason, {
        rslt: result.rslt,
        alertPending: true,
      });
      return 'UNREADABLE';
    }
    const nextDelay = ALIMTALK_RESULT_CHECK_DELAYS_MS[attempts];
    if (nextDelay === undefined) {
      return this.close(id, 'UNCONFIRMED', attempts, result.reason ?? null, { alertPending: true });
    }
    await this.firestore.doc(`notifications/${id}`).update({
      resultCheck: { ...check, attempts, nextAtMs: check.sentAtMs + nextDelay },
    });
    return result.state;
  }

  private async close(
    id: string,
    status: AlimtalkResultCheck['status'],
    attempts: number,
    reason: string | null,
    extra: { rslt?: string; alertPending?: boolean } = {},
  ): Promise<string> {
    await this.firestore.doc(`notifications/${id}`).update({
      resultCheck: { status, attempts, reason, ...extra, checkedAt: this.firestore.Timestamp.now() },
    });
    return status;
  }

  /** 값을 읽지 못한 결과와 끝내 없는 결과를 종류마다 묶어 알린다. 텔레그램에 닿은 것만 알린 것으로 적는다. */
  private async alertPendingResults(nowMs: number): Promise<void> {
    if (!this.canAlertNow(nowMs)) return;
    const snap = await this.firestore
      .collection('notifications')
      .where('resultCheck.alertPending', '==', true)
      .limit(RESULT_ALERT_SCAN_LIMIT)
      .get();
    // 값(rslt)이 있으면 읽지 못한 결과, 없으면 하루가 지나도 오지 않은 결과다.
    const hasValue = (doc: (typeof snap.docs)[number]) =>
      typeof doc.data()['resultCheck']['rslt'] === 'string';
    const unreadable = snap.docs.filter(hasValue);
    const missing = snap.docs.filter((doc) => !hasValue(doc));
    if (
      unreadable.length > 0 &&
      (await this.sendDailyAlert(UNREADABLE_ALERT_JOB, nowMs, {
        title: '알림톡 결과 값을 읽지 못했어요',
        lines: [
          ...this.unreadableLines(unreadable.map((doc) => doc.data()['resultCheck'])),
          '알리고 전송 내역에서 실제로 갔는지 확인하세요.',
        ],
      }))
    ) {
      await this.markAlerted(unreadable);
    }
    if (
      missing.length > 0 &&
      (await this.sendDailyAlert(MISSING_ALERT_JOB, nowMs, {
        title: '알림톡 결과를 확인하지 못했어요',
        lines: [
          `하루가 지나도 결과가 없는 알림톡 ${missing.length}건`,
          '알리고 전송 내역을 확인하세요.',
        ],
      }))
    ) {
      await this.markAlerted(missing);
    }
  }

  private unreadableLines(checks: Array<{ rslt: string; reason: string | null }>): string[] {
    const counts = new Map<string, number>();
    for (const { rslt, reason } of checks) {
      const label = reason ? `값 '${rslt}' (사유 '${reason}')` : `값 '${rslt}' (사유 없음)`;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const groups = [...counts].sort((a, b) => b[1] - a[1]);
    const rest = groups.slice(UNREADABLE_MAX_LINES).reduce((sum, [, count]) => sum + count, 0);
    return [
      ...groups.slice(0, UNREADABLE_MAX_LINES).map(([label, count]) => `${label} ${count}건`),
      ...(rest > 0 ? [`그 밖의 값 ${rest}건`] : []),
    ];
  }

  private async markAlerted(docs: Array<{ id: string }>): Promise<void> {
    for (const { id } of docs) {
      await this.firestore
        .doc(`notifications/${id}`)
        .update({ 'resultCheck.alertPending': false });
    }
  }

  private canAlertNow(nowMs: number): boolean {
    const hour = kstHour(nowMs);
    return (
      this.opsAlerts?.enabled === true &&
      hour >= RESULT_ALERT_HOURS.from &&
      hour < RESULT_ALERT_HOURS.to
    );
  }

  /** 같은 종류는 하루 한 번만 보낸다. 이번에 텔레그램에 닿았는지 돌려준다. */
  private async sendDailyAlert(
    jobName: string,
    nowMs: number,
    alert: { title: string; lines: string[] },
  ): Promise<boolean> {
    if (!this.opsAlerts || !this.canAlertNow(nowMs)) return false;
    const acquired = await acquireJobLease(this.firestore, {
      jobName,
      slotKey: seoulDailySlotKey(new Date(nowMs)),
      ttlMs: RESULT_ALERT_LEASE_TTL_MS,
      logger: this.logger,
    });
    if (acquired.status === 'UNAVAILABLE') throw new Error('알림톡 결과 알림 기록을 읽지 못했습니다.');
    if (acquired.status !== 'ACQUIRED') return false;
    const succeeded = await this.opsAlerts.send({
      level: 'warning',
      ...alert,
      links: [OPS_ALERT_LINKS.operations],
    });
    await completeJobLease(this.firestore, acquired.lease, { succeeded, logger: this.logger });
    return succeeded;
  }

  private async openFailedResultIssue(notificationId: string, notice: Data): Promise<void> {
    const orderId = notice['orderId'] as string | null;
    if (!orderId) {
      await this.notifications.reportUnverifiedNotice(null, notice['templateCode'], notificationId);
      return;
    }
    const orderSnap = await this.firestore.doc(`orders/${orderId}`).get();
    const order = (orderSnap.exists ? orderSnap.data() : {}) as Data;
    await this.issueWriter.createOrMergeIssue({
      storeId: (order['storeId'] as string | undefined) ?? '',
      orderId,
      paymentId: null,
      type: 'CUSTOMER_NOTICE_FAILED',
      status: 'OPEN',
      severity: 'warning',
      title: '고객 안내가 전달되지 않았어요',
      message:
        '알림톡이 고객에게 가지 않았고 문자도 나가지 않았어요. 문자로 다시 보내거나 전화로 알려 주세요.',
      idempotencyKey: `customer-notice-failed:${orderId}:${notice['templateCode']}`,
      latestSnapshot: {
        orderStatus: order['status'] ?? null,
        templateCode: notice['templateCode'],
        notificationId,
        failureStage: 'alimtalk_result',
      },
    });
  }

  async closeStuckDeliveries(): Promise<void> {
    const snap = await this.firestore
      .collection('notificationDeliveries')
      .where('status', '==', 'PROCESSING')
      .limit(STUCK_SCAN_LIMIT)
      .get();
    let failure: { error: unknown } | null = null;
    for (const doc of snap.docs) {
      try {
        await this.closeStuckDelivery(doc.id);
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure) throw failure.error;
  }

  private async closeStuckDelivery(deliveryId: string): Promise<void> {
    const ref = this.firestore.doc(`notificationDeliveries/${deliveryId}`);
    // 기다리는 사이 다른 실행이 이어받았을 수 있어 트랜잭션에서 다시 확인한다.
    const closed = await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists ? (snap.data() as Data) : null;
      if (!data || data['status'] !== 'PROCESSING') return null;
      const expiry = notificationDeliveryLeaseExpiryMillis(data);
      if (Number.isFinite(expiry) && expiry > Date.now()) return null;
      const now = this.firestore.Timestamp.now();
      const accepted = data['lastOutcome'] === 'ACCEPTED';
      tx.set(
        ref,
        accepted
          ? { status: 'SENT', needsVerify: false, completedAt: now, updatedAt: now }
          : {
              status: 'NEEDS_VERIFY',
              needsVerify: true,
              lastOutcome: data['lastOutcome'] ?? 'UNKNOWN',
              updatedAt: now,
            },
        { merge: true },
      );
      return accepted ? null : data;
    });
    if (!closed) return;
    this.logger.warn(
      `보내다 멈춘 고객 알림을 확인 대상으로 넘깁니다 (orderId=${String(closed['orderId'])}, ${String(closed['templateCode'])})`,
    );
    await this.notifications.reportUnverifiedNotice(
      (closed['orderId'] as string | null) ?? null,
      String(closed['templateCode']),
      await this.findNotificationId(closed['idempotencyKey']),
    );
  }

  private async findNotificationId(idempotencyKey: unknown): Promise<string | null> {
    if (typeof idempotencyKey !== 'string') return null;
    try {
      const snap = await this.firestore
        .collection('notifications')
        .where('idempotencyKey', '==', idempotencyKey)
        .limit(1)
        .get();
      return snap.docs[0]?.id ?? null;
    } catch {
      return null;
    }
  }
}
