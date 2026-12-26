import type { NotificationsService } from '../notifications/notifications.service';
import type { OrderNoticeDispatcher } from '../orders/order-notice-dispatcher';

/** 감시 작업의 나머지 단계와 외부 예약 호출의 요청 시간 한도(60초)를 막지 않게 한 실행이 새 발송을 시작하는 시간. */
const NOTICE_BATCH_BUDGET_MS = 25_000;

type BatchNotice = {
  orderId: string;
  label: string;
  noticeKey: string;
  userId: string;
  templateCode: Parameters<NotificationsService['sendToUser']>[1];
  variables: Record<string, string>;
  /** 알리고에 닿지 않으면 다음 실행이 다시 보낼지. 아니면 실패로 끝내고 사람에게 넘긴다. */
  retryUnreached: boolean;
};

/**
 * 감시 작업이 고객 안내 여러 건을 한 건씩 차례로 보낸다. 다음 건도 똑같이 될 문제(보냈는지 모름, 알리고에 닿지
 * 않음)가 나오거나 시간이 다 되면 멈춘다. 남은 것은 발송 기록을 보고 다음 실행이 이어서 보낸다.
 */
export class NoticeBatch {
  private readonly startedAtMs = Date.now();
  sent = 0;

  constructor(
    private readonly notifications: NotificationsService,
    private readonly dispatcher: OrderNoticeDispatcher,
  ) {}

  hasTime(): boolean {
    return Date.now() - this.startedAtMs <= NOTICE_BATCH_BUDGET_MS;
  }

  /** 이어서 다음 건을 보내도 되는지 돌려준다. */
  async send(notice: BatchNotice): Promise<boolean> {
    this.sent += 1;
    await this.dispatcher.dispatch(notice.orderId, notice.label, () =>
      this.notifications.sendToUser(
        notice.userId,
        notice.templateCode,
        notice.variables,
        notice.orderId,
        notice.noticeKey,
        { retryUnreached: notice.retryUnreached },
      ),
    );
    await this.dispatcher.drain();
    const state = await this.notifications.readDeliveryState(notice.noticeKey);
    return state !== 'UNVERIFIED' && state !== 'RETRY';
  }
}
