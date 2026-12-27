import { Injectable, Logger } from '@nestjs/common';
import { kstHour } from '../common/kst-clock';
import { FirestoreService } from '../firestore/firestore.service';
import { customerOrderLabel } from '../notifications/customer-order-label';
import { NotificationsService } from '../notifications/notifications.service';
import { followsNightNoticeRule, isNightNoticeTime, recentNight } from '../orders/night-notice';
import { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';
import { orderTransitionNoticeKey } from '../orders/order-transition-notice';
import { timestampMillis } from '../sale-rounds/sale-round-state.contract';
import { NoticeBatch } from './notice-batch';

// 알리고에 닿지 않는 안내를 다시 보내는 마지막 시각(서울). 이때부터는 실패하면 운영 기록을 열어 사람에게 넘긴다.
const GIVE_UP_HOUR = 9;

/**
 * 밤사이(21:00~07:00) 끝난 배송의 완료 알림을 아침 7시부터 보낸다. 예약을 메모리에 두지 않고, 완료 알림
 * 기록이 없는 주문을 그때그때 찾아 평소와 같은 멱등 키로 보내므로 서버가 다시 켜져도 빠지거나 겹치지 않는다.
 */
@Injectable()
export class MorningDeliveryNoticeService {
  private readonly logger = new Logger(MorningDeliveryNoticeService.name);

  constructor(
    private readonly firestore: FirestoreService,
    private readonly notifications: NotificationsService,
    private readonly dispatcher: OrderNoticeDispatcher,
  ) {}

  async run(nowMs = Date.now()): Promise<void> {
    if (isNightNoticeTime(nowMs)) return;
    const night = recentNight(nowMs);
    // updatedAt은 완료 시각보다 이르지 않다. 기존 복합 색인(status, updatedAt)을 쓴다.
    const snap = await this.firestore
      .collection('orders')
      .where('status', '==', 'DELIVERED')
      .where('updatedAt', '>=', this.firestore.Timestamp.fromDate(new Date(night.start)))
      .get();
    const batch = new NoticeBatch(this.notifications, this.dispatcher);
    for (const doc of snap.docs) {
      const order = doc.data() as Record<string, unknown>;
      const deliveredAt = timestampMillis(order['deliveredAt']);
      if (!(deliveredAt >= night.start && deliveredAt < night.end)) continue;
      if (!followsNightNoticeRule(order) || typeof order['userId'] !== 'string') continue;
      if (await this.alreadyHandled(doc.id)) continue;
      const canContinue =
        batch.hasTime() &&
        (await batch.send({
          orderId: doc.id,
          label: 'DELIVERED(아침)',
          noticeKey: orderTransitionNoticeKey(doc.id, 'DELIVERING', 'DELIVERED', 0),
          userId: order['userId'],
          templateCode: 'ORDER_DELIVERED',
          variables: { orderId: customerOrderLabel(order, doc.id) },
          retryUnreached: kstHour(nowMs) < GIVE_UP_HOUR,
        }));
      if (!canContinue) {
        this.logger.warn('밤사이 끝난 배송의 남은 완료 알림은 다음 실행에서 보냅니다.');
        break;
      }
    }
    if (batch.sent > 0) {
      this.logger.log(`밤사이 끝난 배송의 완료 알림 ${batch.sent}건을 처리했습니다.`);
    }
  }

  // 실패로 끝났거나 확인이 필요한 기록은 사람에게 넘어간 것이므로 다시 보내지 않는다.
  private async alreadyHandled(orderId: string): Promise<boolean> {
    for (const from of ['DELIVERING', 'PREPARING'] as const) {
      const key = orderTransitionNoticeKey(orderId, from, 'DELIVERED', 0);
      const state = await this.notifications.readDeliveryState(key);
      if (state === 'UNVERIFIED' || state === 'CLOSED') return true;
    }
    return false;
  }
}
