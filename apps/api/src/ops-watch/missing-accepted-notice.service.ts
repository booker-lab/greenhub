import { Injectable, Logger } from '@nestjs/common';
import { DAY_MS } from '../common/kst-clock';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  orderAcceptedVariables,
  paymentConfirmedNoticeKey,
} from '../notifications/order-accepted-notice';
import { isOrderCancellationInProgress } from '../orders/order-cancellation-state';
import { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';

// 확정 직후 발송(재시도 포함)이 끝날 시간을 준다.
const MIN_AGE_MS = 10 * 60_000;
const MAX_AGE_MS = DAY_MS;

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
    let count = 0;
    for (const doc of snap.docs) {
      const order = doc.data() as Record<string, unknown>;
      const userId = order['userId'];
      if (order['schemaVersion'] !== 2 || !order['roundId'] || typeof userId !== 'string') continue;
      if (isOrderCancellationInProgress(order)) continue;
      if (!(await this.isMissing(doc.id, nowMs))) continue;
      count += 1;
      await this.dispatcher.dispatch(doc.id, 'ORDER_ACCEPTED(빠진 안내)', () =>
        this.notifications.sendToUser(
          userId,
          'ORDER_ACCEPTED',
          orderAcceptedVariables(order, doc.id),
          doc.id,
          paymentConfirmedNoticeKey(doc.id),
        ),
      );
    }
    // 외부 예약 호출로 돌 때는 응답 뒤에 처리가 멈출 수 있어 끝까지 기다린다.
    if (count > 0) {
      await this.dispatcher.drain();
      this.logger.warn(`접수 안내가 빠진 주문 ${count}건의 안내를 처리했습니다.`);
    }
  }

  private async isMissing(orderId: string, nowMs: number): Promise<boolean> {
    // 실패했거나 확인이 필요한 발송 기록도 사람에게 넘어간 것이므로 다시 보내지 않는다.
    if (await this.notifications.hasDeliveryRecord(paymentConfirmedNoticeKey(orderId))) return false;
    // 주문의 updatedAt은 나중에 바뀔 수 있어 확정 시각은 같은 트랜잭션이 만든 결제 기록으로 본다.
    const payment = await this.firestore.doc(`payments/${orderId}`).get();
    const confirmedAt = payment.exists ? timestampMillis(payment.data()?.['createdAt']) : Number.NaN;
    const age = nowMs - confirmedAt;
    if (!(age >= MIN_AGE_MS && age <= MAX_AGE_MS)) return false;
    // 멱등 키 없이 보내던 예전 서버의 접수 안내는 알림 기록으로만 알 수 있다.
    const notices = await this.firestore
      .collection('notifications')
      .where('orderId', '==', orderId)
      .get();
    return !notices.docs.some((notice) => notice.data()['templateCode'] === 'ORDER_ACCEPTED');
  }
}
