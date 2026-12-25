import { Injectable, Logger } from '@nestjs/common';
import { acquireJobLease, completeJobLease } from '../common/job-lease';
import { DAY_MS, formatKstDateTime, HOUR_MS, kstDayStartMillis } from '../common/kst-clock';
import { FirestoreService } from '../firestore/firestore.service';
import { OPS_ALERT_LINKS, saleRoundAlertLink } from '../ops-alerts/ops-alert-links';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { isOrderCancellationInProgress } from '../orders/order-cancellation-state';
import {
  isRoundOrderCancellationPending,
  type SaleRoundRecord,
  timestampMillis,
} from '../sale-rounds/sale-round-state.contract';

type OrderData = Record<string, any>;
type Alert = Parameters<OpsAlertService['send']>[0];

type RoundCheck = {
  /** 회차마다 한 번 보낸 것을 적는 이름. */
  kind: 'open-3d' | 'open-1d' | 'prepare' | 'delivery-end';
  /** 알릴 시각과, 늦게라도 알릴 수 있는 마지막 시각. */
  dueAt: number;
  until: number;
  /** 알릴 것이 없으면 null. */
  build: () => Promise<Alert | null>;
};

const LEASE_TTL_MS = 5 * 60_000;
// 회차 주문을 받기 시작한 뒤 아직 끝나지 않은 회차만 본다. 끝난 회차는 COMPLETED·CANCELLED가 된다.
const WATCHED_ROUND_STATUSES = ['SCHEDULED', 'OPEN', 'CLOSED'];
const OPEN_REMINDER_HOUR = 9;
const PREPARE_CHECK_HOUR = 20;

/**
 * 회차 일정에 맞춰 사람이 놓치기 쉬운 일을 운영 알림으로 보낸다. 건수와 회차 이름만 싣는다.
 * - 주문이 열리기 3일 전·1일 전 09:00: 실제 결제로 바꿨는지 확인
 * - 배송 전날 20:00: 준비를 시작하지 않은 주문
 * - 배송 시간이 끝난 때: 끝나지 않은 주문
 * 같은 회차·같은 일정에는 한 번만 보내고(재시작해도 유지), 일정이 바뀌면 새 시각에 다시 보낸다.
 */
@Injectable()
export class RoundWatchService {
  private readonly logger = new Logger(RoundWatchService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly alerts: OpsAlertService,
  ) {}

  async run(nowMs = Date.now()): Promise<void> {
    if (!this.alerts.enabled) return;
    const snap = await this.firestore
      .collection('saleRounds')
      .where('status', 'in', WATCHED_ROUND_STATUSES)
      .get();
    let failure: { error: unknown } | null = null;
    for (const doc of snap.docs) {
      const round = doc.data() as SaleRoundRecord;
      // 취소가 진행 중이거나 멈춘 회차는 "멈춘 취소" 알림과 처리할 일이 맡는다.
      if (round.cancellation != null) continue;
      for (const check of this.checks(doc.id, round)) {
        if (nowMs < check.dueAt || nowMs >= check.until) continue;
        try {
          await this.notifyOnce(doc.id, check);
        } catch (error) {
          failure ??= { error };
        }
      }
    }
    if (failure) throw failure.error;
  }

  private checks(roundId: string, round: SaleRoundRecord): RoundCheck[] {
    const openAt = timestampMillis(round.schedule?.orderOpenAt);
    const deliveryStartAt = timestampMillis(round.schedule?.deliveryStartAt);
    const deliveryEndAt = timestampMillis(round.schedule?.deliveryEndAt);
    const name = roundLabel(round.name);
    const checks: RoundCheck[] = [];

    if (round.status === 'SCHEDULED' && Number.isFinite(openAt)) {
      for (const days of [3, 1] as const) {
        const day = kstDayStartMillis(openAt) - days * DAY_MS;
        checks.push({
          kind: `open-${days}d`,
          dueAt: day + OPEN_REMINDER_HOUR * HOUR_MS,
          until: day + DAY_MS,
          build: async () => ({
            level: 'warning',
            title: '회차 주문이 곧 열려요',
            lines: [
              `${name}가 ${formatKstDateTime(openAt)}에 열려요.`,
              '실제 결제로 바꿨는지 확인하세요.',
            ],
            links: [saleRoundAlertLink(roundId)],
          }),
        });
      }
    }
    if (Number.isFinite(deliveryStartAt)) {
      checks.push({
        kind: 'prepare',
        dueAt: kstDayStartMillis(deliveryStartAt) - DAY_MS + PREPARE_CHECK_HOUR * HOUR_MS,
        until: deliveryStartAt,
        build: async () => {
          const count = (await this.readOrders(roundId)).filter(
            (order) => order['status'] === 'ACCEPTED' && !isOrderCancellationInProgress(order),
          ).length;
          if (count === 0) return null;
          return {
            level: 'warning',
            title: '준비를 시작하지 않은 주문이 있어요',
            lines: [
              `${name} 주문 ${count}건`,
              `배송은 ${formatKstDateTime(deliveryStartAt)}에 시작해요. 준비를 시작해야 기사 화면에 보여요.`,
            ],
            links: [saleRoundAlertLink(roundId)],
          };
        },
      });
    }
    if (Number.isFinite(deliveryEndAt)) {
      checks.push({
        kind: 'delivery-end',
        dueAt: deliveryEndAt,
        until: deliveryEndAt + DAY_MS,
        build: async () => {
          const unfinished = (await this.readOrders(roundId)).filter(
            (order) => order['status'] !== 'PENDING' && isRoundOrderCancellationPending(order),
          );
          if (unfinished.length === 0) return null;
          const held = unfinished.filter((order) => order['status'] === 'DELIVERY_HELD').length;
          return {
            level: 'critical',
            title: '배송 시간이 끝났는데 남은 주문이 있어요',
            lines: [
              `${name} 주문 ${unfinished.length}건${held > 0 ? ` (보류 ${held}건 포함)` : ''}`,
              '주문을 확인하고 고객에게 알려 주세요.',
            ],
            links: [saleRoundAlertLink(roundId), OPS_ALERT_LINKS.orders],
          };
        },
      });
    }
    return checks;
  }

  private async readOrders(roundId: string): Promise<OrderData[]> {
    const snap = await this.firestore.collection('orders').where('roundId', '==', roundId).get();
    return snap.docs.map((doc) => doc.data() as OrderData);
  }

  // 텔레그램에 닿았을 때만 끝난 것으로 적는다. 못 보냈거나 알릴 것이 없으면 다음 실행이 다시 본다.
  private async notifyOnce(roundId: string, check: RoundCheck): Promise<void> {
    const alert = await check.build();
    if (!alert) return;
    const acquired = await acquireJobLease(this.firestore, {
      jobName: `ops-watch-${check.kind}-${roundId}`,
      slotKey: new Date(check.dueAt).toISOString(),
      ttlMs: LEASE_TTL_MS,
      logger: {
        log: () => undefined,
        warn: (message: string) => this.logger.warn(message),
        error: (message: string) => this.logger.error(message),
      },
    });
    if (acquired.status === 'UNAVAILABLE') throw new Error('회차 알림 기록을 읽지 못했습니다.');
    if (acquired.status !== 'ACQUIRED') return;
    const succeeded = await this.alerts.send(alert);
    await completeJobLease(this.firestore, acquired.lease, { succeeded, logger: this.logger });
  }
}

// 회차 이름은 대개 "1월 26일 배송 회차"처럼 끝나므로 "회차"를 겹쳐 쓰지 않는다.
function roundLabel(name: unknown): string {
  const text = typeof name === 'string' ? name.trim() : '';
  if (!text) return '이름 없는 회차';
  return text.endsWith('회차') ? text : `${text} 회차`;
}
