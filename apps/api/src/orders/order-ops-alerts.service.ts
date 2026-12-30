import type { DeliveryHoldReasonCode } from '@greenhub/shared';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { FirestoreService } from '../firestore/firestore.service';
import { customerOrderLabel } from '../notifications/customer-order-label';
import { OpsAlertService } from '../ops-alerts/ops-alert.service';
import { OPS_ALERT_LINKS, orderAlertLink } from '../ops-alerts/ops-alert-links';
import { orderAlertItemLines } from '../ops-alerts/order-alert-items';
import {
  isCapacityFull,
  type SaleRoundRecord,
  timestampMillis,
} from '../sale-rounds/sale-round-state.contract';
import { transitionHoldCycle } from './order-transition-notice';

type OrderRecord = Record<string, any>;

// 결제 전 예약이 풀리기까지의 시간. OrderCapacityService가 예약에 적는 만료 시간과 같다.
const PAYMENT_HOLD_MS = 15 * 60_000;
// 만료된 예약은 매분 도는 정리 작업이 푼다. 풀린 자리로 회차가 다시 열릴 틈까지 남았는지 볼 때 더하는 여유다.
const HOLD_RELEASE_MARGIN_MS = 2 * 60_000;

// 판매자·기사 앱의 보류 사유 이름과 같다(delivery-hold-form.ts HOLD_REASON_LABEL).
const HOLD_REASON_LABEL: Record<DeliveryHoldReasonCode, string> = {
  WEATHER: '기상 악화',
  ACCESS_UNAVAILABLE: '출입 불가',
  ADDRESS_ISSUE: '주소 오류',
  CUSTOMER_UNREACHABLE: '고객 연락 불가',
  RECEIPT_REFUSED: '수령 거부',
  PRODUCT_DAMAGED: '상품 파손',
  OTHER: '기타',
};

/**
 * 주문에서 생긴 일을 운영자 텔레그램으로 알린다. 주문 상태가 커밋된 뒤에만 부른다.
 * 주문번호·상품명·수량·금액·사유 유형만 싣고, 손님 이름·전화·주소·요청사항과 직접 적은 사유는 싣지 않는다.
 * 절대 throw하지 않아 이미 끝난 취소·보류의 결과를 바꾸지 않는다.
 */
@Injectable()
export class OrderOpsAlertsService {
  private readonly logger = new Logger(OrderOpsAlertsService.name);

  constructor(
    private readonly firestore: FirestoreService,
    @Optional() private readonly opsAlerts?: OpsAlertService,
  ) {}

  /**
   * 고객이 스스로 취소해 환불까지 끝난 주문. 결제가 없던 주문과 이미 끝나 있던 취소의 재호출은 알리지 않는다.
   * @param before 취소를 시작하기 전에 읽은 주문
   */
  async customerCancelled(before: OrderRecord, orderId: string): Promise<void> {
    if (!this.opsAlerts?.enabled) return;
    if (
      before['status'] === 'CANCELLED' &&
      (before['cancellation']?.['status'] ?? 'COMPLETED') === 'COMPLETED'
    ) {
      return;
    }
    try {
      const refundAmount = await this.readRefundAmount(orderId);
      if (refundAmount === null) return;
      await this.opsAlerts.send({
        level: 'info',
        title: '고객 취소',
        lines: [
          `주문번호: ${customerOrderLabel(before, orderId)}`,
          ...orderAlertItemLines(before),
          `환불 금액: ${refundAmount.toLocaleString('ko-KR')}원`,
        ],
        links: [orderAlertLink(orderId)],
        // 취소 버튼을 겹쳐 눌러 두 요청이 모두 성공해도 한 번만 보낸다.
        dedupeKey: `customer-cancelled:${orderId}`,
      });
    } catch (error) {
      this.warn('고객 취소', orderId, error);
    }
  }

  /**
   * 기사가 배송을 보류한 주문.
   * @param before 보류하기 전에 읽은 주문
   */
  async deliveryHeldByDriver(
    before: OrderRecord,
    orderId: string,
    reasonCode: DeliveryHoldReasonCode | undefined,
  ): Promise<void> {
    if (!this.opsAlerts?.enabled) return;
    try {
      await this.opsAlerts.send({
        level: 'warning',
        title: '배송 보류',
        lines: [
          `주문번호: ${customerOrderLabel(before, orderId)}`,
          `사유: ${(reasonCode && HOLD_REASON_LABEL[reasonCode]) ?? HOLD_REASON_LABEL.OTHER}`,
          ...orderAlertItemLines(before),
        ],
        links: [orderAlertLink(orderId)],
        // 재배송 뒤 다시 보류하면 회차 번호가 달라져 또 알린다.
        dedupeKey: `delivery-held:${orderId}:${transitionHoldCycle(before, 'DELIVERY_HELD')}`,
      });
    } catch (error) {
      this.warn('배송 보류', orderId, error);
    }
  }

  /**
   * 새 주문으로 회차 한도가 찼는데 결제 전 예약이 섞여 있으면 알린다. 결제하지 않으면 15분 뒤 다시 열리므로
   * 운영자가 진짜 마감인지 보게 한다. 주문 마감 시각이 지난 뒤 풀린 자리로는 다시 열리지 않으므로 마감이 가까우면
   * 그렇게 말한다. 주문이 커밋된 뒤 회차를 다시 읽어 판단하고, 같은 회차는 30분에 한 번만 보낸다.
   */
  async roundFilledWithUnpaidHolds(roundId: string): Promise<void> {
    if (!this.opsAlerts?.enabled) return;
    try {
      const round = (await this.firestore.doc(`saleRounds/${roundId}`).get()).data() as
        | SaleRoundRecord
        | undefined;
      if (!round || !isCapacityFull(round)) return;
      const count = (value: unknown) => (typeof value === 'number' ? value : 0);
      const unpaid = count(round.counters?.reservedDeliveryAddresses);
      if (unpaid <= 0) return;
      const paid = count(round.counters?.orderedDeliveryAddresses);
      const seatsLeft = count(round.limits?.maxDeliveryAddresses) - paid - unpaid;
      const itemsLeft =
        count(round.limits?.maxItemQuantity) -
        count(round.counters?.orderedItemQuantity) -
        count(round.counters?.reservedItemQuantity);
      const closesFirst =
        timestampMillis(round.schedule?.orderCloseAt) - Date.now() <=
        PAYMENT_HOLD_MS + HOLD_RELEASE_MARGIN_MS;
      await this.opsAlerts.send({
        level: 'warning',
        title: '결제 전 예약이 섞인 회차 마감',
        lines: [
          ...(typeof round['name'] === 'string' ? [`회차: ${round['name']}`] : []),
          `결제 완료: ${paid}건`,
          `결제 전 예약: ${unpaid}건`,
          `남은 자리: 배송지 ${Math.max(0, seatsLeft)}곳, 상품 ${Math.max(0, itemsLeft)}개`,
          closesFirst
            ? '곧 주문 마감이에요. 마감 뒤에 풀리는 예약 자리는 다시 열리지 않아요.'
            : '결제하지 않은 예약은 15분 뒤 풀려요. 마감 전에 풀리면 주문이 다시 열려요.',
        ],
        links: [OPS_ALERT_LINKS.orders],
        dedupeKey: `round-filled-unpaid:${roundId}`,
      });
    } catch (error) {
      this.logger.warn(
        `[OrderOpsAlert] 회차 마감 알림 준비 실패 (roundId=${roundId}, error=${error instanceof Error ? error.name : 'unknown'})`,
      );
    }
  }

  /** 환불이 끝난 본 결제와 재배송비의 합. 환불된 결제가 없으면 null이다. */
  private async readRefundAmount(orderId: string): Promise<number | null> {
    const payment = (await this.firestore.doc(`payments/${orderId}`).get()).data();
    if (!payment || (payment['status'] !== 'CANCELLED' && !payment['refundedAt'])) return null;
    const refunded = Number(payment['refundAmount']);
    if (!Number.isFinite(refunded) || refunded <= 0) return null;
    const charges = await this.firestore
      .collection('orderCharges')
      .where('orderId', '==', orderId)
      .where('status', '==', 'REFUNDED')
      .get();
    return charges.docs.reduce(
      (sum: number, doc) => sum + (Number(doc.data()['amount']) || 0),
      refunded,
    );
  }

  private warn(kind: string, orderId: string, error: unknown) {
    this.logger.warn(
      `[OrderOpsAlert] ${kind} 알림 준비 실패 (orderId=${orderId}, error=${error instanceof Error ? error.name : 'unknown'})`,
    );
  }
}
