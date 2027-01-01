import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AlertOnJobFailure } from '../common/job-failure-alert';
import { acquireJobLease, completeJobLease, seoulDailySlotKey } from '../common/job-lease';
import { FirestoreService } from '../firestore/firestore.service';
import { readRedeliveryFeeState } from '../orders/redelivery-fee-state';
import { isCurrentRedeliveryPaymentRequired } from '../orders/redelivery-resume-gate';
import { PROVIDER_REVERSAL_ISSUE_TYPE } from '../settlements/_lib/provider-reversal-hold';
import { OPS_ALERT_LINKS, type OpsAlertLink } from './ops-alert-links';
import { OpsAlertService } from './ops-alert.service';

const STALE_PENDING_MS = 20 * 60_000;
const DIGEST_JOB_NAME = 'ops-daily-digest';
const DIGEST_LEASE_TTL_MS = 10 * 60_000;

function millis(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (value && typeof value === 'object') {
    const record = value as { toMillis?: () => number; _seconds?: number; seconds?: number };
    if (typeof record.toMillis === 'function') return record.toMillis();
    const seconds = record._seconds ?? record.seconds;
    if (typeof seconds === 'number') return seconds * 1000;
  }
  return null;
}

export interface OpsDigest {
  openIssues: { critical: number; warning: number; info: number };
  stalePendingOrders: number;
  /** 배송 보류 주문. 재배송비를 기다리며 준비 중으로 돌아온 주문도 회차 완료를 막으므로 함께 센다. */
  heldOrders: number;
  /** heldOrders 가운데 손님의 재배송비 결제를 기다리는 주문. */
  redeliveryPaymentOrders: number;
  /** heldOrders 가운데 재배송비가 결제돼 재배송을 시작해야 하는 주문. */
  redeliveryPaidOrders: number;
  /** 지급할 정산. 지급 보류는 뺀다(어드민 정산 화면의 가게 합계와 같은 기준). */
  confirmedSettlements: { count: number; netAmount: number };
  /** 결제사 취소·분쟁 확인이 끝나지 않아 지급이 막힌 정산(어드민 정산 화면의 holdReason과 같은 조건). */
  heldSettlements: { count: number; netAmount: number };
}

// 매일 아침 운영 요약(건수만, 개인정보 없음). 이상이 없어도 보내 알림 경로가 살아 있음을 확인한다.
@Injectable()
export class OpsDigestService {
  private readonly logger = new Logger(OpsDigestService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly alerts: OpsAlertService,
  ) {}

  async collect(nowMillis = Date.now()): Promise<OpsDigest> {
    const [issues, pending, held, preparing, confirmed] = await Promise.all([
      this.firestore.collection('operationIssues').where('status', '==', 'OPEN').get(),
      this.firestore.collection('orders').where('status', '==', 'PENDING').get(),
      this.firestore.collection('orders').where('status', '==', 'DELIVERY_HELD').get(),
      this.firestore.collection('orders').where('status', '==', 'PREPARING').get(),
      this.firestore.collection('settlements').where('status', '==', 'confirmed').get(),
    ]);
    const openIssues = { critical: 0, warning: 0, info: 0 };
    const reversalOrderIds = new Set<unknown>();
    for (const doc of issues.docs) {
      const { severity, type, orderId } = doc.data();
      if (type === PROVIDER_REVERSAL_ISSUE_TYPE && orderId) reversalOrderIds.add(orderId);
      if (severity === 'critical' || severity === 'warning' || severity === 'info') {
        openIssues[severity] += 1;
      }
    }
    const stalePendingOrders = pending.docs.filter((doc: any) => {
      const created = millis(doc.data()['createdAt']);
      return created !== null && nowMillis - created > STALE_PENDING_MS;
    }).length;
    const confirmedSettlements = { count: 0, netAmount: 0 };
    const heldSettlements = { count: 0, netAmount: 0 };
    for (const doc of confirmed.docs) {
      const settlement = doc.data();
      const held = reversalOrderIds.has(settlement['orderId'] || doc.id);
      const total = held ? heldSettlements : confirmedSettlements;
      total.count += 1;
      total.netAmount += Number(settlement['netAmount']) || 0;
    }
    const waitingRedelivery = preparing.docs.filter((doc) =>
      isCurrentRedeliveryPaymentRequired(doc.data()),
    );
    const feeStates = await Promise.all(
      [...held.docs, ...waitingRedelivery].map((doc) =>
        readRedeliveryFeeState(this.firestore, doc.id, doc.data()),
      ),
    );
    return {
      openIssues,
      stalePendingOrders,
      heldOrders: feeStates.length,
      redeliveryPaymentOrders: feeStates.filter((state) => state === 'WAITING').length,
      redeliveryPaidOrders: feeStates.filter((state) => state === 'PAID').length,
      confirmedSettlements,
      heldSettlements,
    };
  }

  static format(digest: OpsDigest): {
    level: 'critical' | 'warning' | 'info';
    lines: string[];
    links: OpsAlertLink[];
  } {
    const { openIssues, confirmedSettlements, heldSettlements } = digest;
    const totalIssues = openIssues.critical + openIssues.warning + openIssues.info;
    const lines = [
      `운영 확인 필요 ${totalIssues}건 (긴급 ${openIssues.critical} · 주의 ${openIssues.warning})`,
      `결제 대기 20분 넘은 주문 ${digest.stalePendingOrders}건`,
      `배송 보류 주문 ${digest.heldOrders}건${
        digest.redeliveryPaymentOrders > 0
          ? ` (재배송비 결제 대기 ${digest.redeliveryPaymentOrders}건 포함)`
          : ''
      }`,
      ...(digest.redeliveryPaidOrders > 0
        ? [`재배송비 결제됨 · 재배송 필요 ${digest.redeliveryPaidOrders}건`]
        : []),
      `지급 대기 정산 ${confirmedSettlements.count}건 · ${confirmedSettlements.netAmount.toLocaleString('ko-KR')}원`,
    ];
    if (heldSettlements.count > 0) {
      lines.push(
        `지급 보류 ${heldSettlements.count}건 · ${heldSettlements.netAmount.toLocaleString('ko-KR')}원`,
      );
    }
    // 할 일이 있는 화면만 잇는다. 아무 일도 없으면 홈 하나를 둔다.
    const links: OpsAlertLink[] = [];
    if (totalIssues > 0) links.push(OPS_ALERT_LINKS.operations);
    if (digest.stalePendingOrders > 0 || digest.heldOrders > 0) links.push(OPS_ALERT_LINKS.orders);
    if (confirmedSettlements.count > 0 || heldSettlements.count > 0) {
      links.push(OPS_ALERT_LINKS.adminSettlements);
    }
    if (links.length === 0) links.push(OPS_ALERT_LINKS.home);
    const level =
      openIssues.critical > 0 || digest.stalePendingOrders > 0
        ? 'critical'
        : totalIssues > 0 || digest.heldOrders > 0
          ? 'warning'
          : 'info';
    return { level, lines, links };
  }

  // 인스턴스가 여럿 떠 있어도(배포 겹침·복제본) 하루 한 번만 보내도록 회차 lease를 잡는다.
  // 텔레그램에 실제로 닿았을 때만 그날 요약을 끝난 것으로 적는다. 못 보냈거나 08:30에 서버가 꺼져 있었으면
  // 10분 감시 작업(OpsWatchService)이 오전 안에 다시 부른다.
  @Cron('30 8 * * *', { timeZone: 'Asia/Seoul' })
  @AlertOnJobFailure('아침 운영 요약')
  async sendDailyDigest(): Promise<void> {
    if (!this.alerts.enabled) return;
    const acquired = await acquireJobLease(this.firestore, {
      jobName: DIGEST_JOB_NAME,
      slotKey: seoulDailySlotKey(),
      ttlMs: DIGEST_LEASE_TTL_MS,
      logger: this.logger,
    });
    if (acquired.status === 'ALREADY_DONE' || acquired.status === 'HELD') return;
    if (acquired.status === 'UNAVAILABLE') {
      // 저장소를 읽지 못하면 요약도 만들 수 없다. 조용히 넘기지 않고 실패 알림을 보낸다.
      await this.sendFailureAlert();
      return;
    }
    let sent = false;
    try {
      sent = await this.alerts.send({
        ...OpsDigestService.format(await this.collect()),
        title: '아침 운영 요약',
      });
    } catch (error) {
      this.logger.error(
        `[OpsDigest] 요약 실패: ${error instanceof Error ? error.message : String(error)}`,
      );
      sent = await this.sendFailureAlert();
    }
    await completeJobLease(this.firestore, acquired.lease, {
      succeeded: sent,
      logger: this.logger,
    });
  }

  private sendFailureAlert(): Promise<boolean> {
    return this.alerts.send({
      level: 'warning',
      title: '아침 운영 요약을 만들지 못했습니다',
      lines: ['서버 로그를 확인하세요.'],
      links: [OPS_ALERT_LINKS.home],
    });
  }
}
