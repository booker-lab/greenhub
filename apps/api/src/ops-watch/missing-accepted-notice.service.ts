import { Injectable, Logger } from '@nestjs/common';
import { DAY_MS, HOUR_MS } from '../common/kst-clock';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  orderAcceptedVariables,
  paymentConfirmedNoticeKey,
} from '../notifications/order-accepted-notice';
import { isOrderCancellationInProgress } from '../orders/order-cancellation-state';
import { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';
import { NoticeBatch } from './notice-batch';

// 확정 직후 발송(재시도 포함)이 끝날 시간을 준다.
const MIN_AGE_MS = 10 * 60_000;
const MAX_AGE_MS = DAY_MS;
// 알리고에 닿지 않는 안내를 확정된 지 이만큼까지 다시 보낸다. 그 뒤에는 운영 기록을 열어 사람에게 넘긴다.
const GIVE_UP_AGE_MS = 2 * HOUR_MS;

/**
 * 결제는 확정됐는데 접수 안내를 시도한 흔적이 없는 회차 주문을 찾아 보낸다. 확정 직후 발송 기록을 만들기 전에
 * 서버가 꺼지면 생긴다. 확정 때와 같은 멱등 키를 써서 겹치지 않는다.
 */
@Injectable()
export class MissingAcceptedNoticeService {
  private readonly logger = new Logger(MissingAcceptedNoticeService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly notifications: NotificationsService,
    private readonly dispatcher: OrderNoticeDispatcher,
  ) {}

  async run(nowMs = Date.now()): Promise<void> {
    // updatedAt은 확정 시각보다 이르지 않다. 기존 복합 색인(status, updatedAt)을 쓴다.
    const snap = await this.firestore
      .collection('orders')
      .where('status', '==', 'ACCEPTED')
      .where('updatedAt', '>=', this.firestore.Timestamp.fromDate(new Date(nowMs - MAX_AGE_MS)))
      .get();
    const batch = new NoticeBatch(this.notifications, this.dispatcher);
    for (const doc of snap.docs) {
      const order = doc.data() as Record<string, unknown>;
      const userId = order['userId'];
      if (order['schemaVersion'] !== 2 || !order['roundId'] || typeof userId !== 'string') continue;
      if (isOrderCancellationInProgress(order)) continue;
      const age = await this.missingForMs(doc.id, nowMs);
      if (age === null) continue;
      const canContinue =
        batch.hasTime() &&
        (await batch.send({
          orderId: doc.id,
          label: 'ORDER_ACCEPTED(빠진 안내)',
          noticeKey: paymentConfirmedNoticeKey(doc.id),
          userId,
          templateCode: 'ORDER_ACCEPTED',
          variables: orderAcceptedVariables(order, doc.id),
          retryUnreached: age < GIVE_UP_AGE_MS,
        }));
      if (!canContinue) break;
    }
    if (batch.sent > 0) {
      this.logger.warn(`접수 안내가 빠진 주문 ${batch.sent}건의 안내를 처리했습니다.`);
    }
  }

  /** 접수 안내를 보내야 하는 주문이면 확정된 지 얼마나 지났는지, 아니면 null. */
  private async missingForMs(orderId: string, nowMs: number): Promise<number | null> {
    // 실패로 끝났거나 확인이 필요한 발송 기록은 사람에게 넘어간 것이므로 다시 보내지 않는다.
    const state = await this.notifications.readDeliveryState(paymentConfirmedNoticeKey(orderId));
    if (state === 'UNVERIFIED' || state === 'CLOSED') return null;
    // 주문의 updatedAt은 나중에 바뀔 수 있어 확정 시각은 같은 트랜잭션이 만든 결제 기록으로 본다.
    const payment = await this.firestore.doc(`payments/${orderId}`).get();
    const confirmedAt = payment.exists ? timestampMillis(payment.data()?.['createdAt']) : Number.NaN;
    const age = nowMs - confirmedAt;
    if (!(age >= MIN_AGE_MS && age <= MAX_AGE_MS)) return null;
    // 멱등 키 없이 보내던 예전 서버의 접수 안내는 알림 기록으로만 알 수 있다.
    const notices = await this.firestore
      .collection('notifications')
      .where('orderId', '==', orderId)
      .get();
    const notified = notices.docs.some(
      (notice) => notice.data()['templateCode'] === 'ORDER_ACCEPTED',
    );
    return notified ? null : age;
  }
}
