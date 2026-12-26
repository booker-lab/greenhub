import { isNonRedeliverableHoldReason, type Order } from '@greenhub/shared';
import { isCancellationStopped, isCancellationUnfinished } from '../../../lib/order-cancellation';
import { CANCELLABLE_STATUSES } from './_lib';

// 주문 상세 하단 버튼 — 상태별로 판매자에게 허용된 전이(API orders.helpers.ts SELLER_TRANSITIONS)만 보인다.

export interface OrderDetailActions {
  /** ACCEPTED·CONFIRMED → PREPARING */
  prepare: boolean;
  /** 택배 PREPARING → DELIVERED */
  shipParcel: boolean;
  /**
   * 기사가 가져가기 전 회차 직배송 PREPARING → DELIVERY_HELD. 기사 앱 보류와 같은 범위다 —
   * 예전(회차 아님) 주문은 재배송비 결제를 만들 수 없고, 택배·거점은 기사 직배송이 아니다.
   */
  hold: boolean;
  /** DELIVERY_HELD → PREPARING(재배송 준비). 재배송하지 않는 보류(상품 파손)는 취소로만 끝나 숨긴다. */
  releaseHold: boolean;
  /** → CANCELLED(결제 금액 환불) */
  cancel: boolean;
}

export function resolveOrderDetailActions(
  order: Pick<
    Order,
    | 'status'
    | 'deliveryMethod'
    | 'roundId'
    | 'redeliveryPayment'
    | 'deliveryHold'
    | 'cancellationProgress'
  >,
): OrderDetailActions {
  // 취소가 끝나지 않은 주문은 서버가 다른 전이를 거절한다. 멈춘 취소만 취소를 다시 눌러 이어 갈 수 있다.
  if (isCancellationUnfinished(order)) {
    return {
      prepare: false,
      shipParcel: false,
      hold: false,
      releaseHold: false,
      cancel: isCancellationStopped(order) && CANCELLABLE_STATUSES.includes(order.status),
    };
  }
  // 회차 주문은 회차 ID로 가린다. 판매자 상세 응답(seller-order-read-model)에는 schemaVersion이 없다.
  const isRoundDirect =
    typeof order.roundId === 'string' &&
    order.roundId.length > 0 &&
    order.deliveryMethod === 'direct';
  return {
    prepare: order.status === 'ACCEPTED' || order.status === 'CONFIRMED',
    shipParcel: order.deliveryMethod === 'parcel' && order.status === 'PREPARING',
    // 재배송비 결제를 기다리는 보류가 아직 열려 있으면(유료 재배송을 재배송 준비로 돌린 주문) 다시 보류하지 않는다.
    // 서버는 그 주문을 이미 회차 보류 건수에 세고 있어, 새 보류가 한 번 더 세면 회차 완료가 막힌다.
    hold:
      order.status === 'PREPARING' && isRoundDirect && order.redeliveryPayment?.required !== true,
    // 상품 파손 보류는 서버가 재배송 준비 전이를 거절한다(orders.helpers.ts deliveryTransitionViolation).
    releaseHold:
      order.status === 'DELIVERY_HELD' &&
      !isNonRedeliverableHoldReason(order.deliveryHold?.reasonCode),
    cancel: CANCELLABLE_STATUSES.includes(order.status),
  };
}

/**
 * 보류 주문을 재배송 준비(PREPARING)로 돌릴 때 서버가 하는 일.
 * - PAYMENT_PENDING: 유료 재배송(고객 책임·재배송비 > 0·미해소)이고 아직 결제 전 → 결제 안내는 보류할 때 이미
 *   보냈다. 결제 전에는 기사가 배송을 다시 시작할 수 없다.
 * - ALREADY_PAID: 유료 재배송인데 이미 결제됨 → 결제 요청 알림톡 없이 기사 수거 대기로 돌아간다.
 * - FREE: 무료·판매자 책임 보류 → 보류를 해소하고 알림톡 없이 기사 수거 대기로 돌아간다.
 * 서버 판단(isCurrentRedeliveryPaymentRequired)은 상세 응답의 redeliveryPayment.required로 받는다.
 */
export type HoldReleaseMode = 'PAYMENT_PENDING' | 'ALREADY_PAID' | 'FREE';

function holdRequiresPayment(hold: Order['deliveryHold']): boolean {
  const fee = hold?.redeliveryFee;
  return (
    hold?.customerResponsible === true &&
    typeof fee === 'number' &&
    Number.isFinite(fee) &&
    fee > 0 &&
    !hold.resolvedAt
  );
}

export function resolveHoldReleaseMode(
  order: Pick<Order, 'deliveryHold' | 'redeliveryPayment'>,
): HoldReleaseMode {
  const required = order.redeliveryPayment?.required ?? holdRequiresPayment(order.deliveryHold);
  if (!required) return 'FREE';
  return order.redeliveryPayment?.paid ? 'ALREADY_PAID' : 'PAYMENT_PENDING';
}

/** 재배송 준비 확인 창 문구. */
export function holdReleaseMessage(
  order: Pick<Order, 'deliveryHold' | 'redeliveryPayment'>,
): string {
  const fee = order.deliveryHold?.redeliveryFee;
  const amount = typeof fee === 'number' && fee > 0 ? ` ${fee.toLocaleString()}원` : '';
  switch (resolveHoldReleaseMode(order)) {
    case 'PAYMENT_PENDING': {
      const waiting = `재배송비${amount} 결제가 끝나야 기사가 배송을 다시 시작할 수 있어요.`;
      // 고객이 지금 결제할 수 없는 재배송비(유료 재배송 뒤 다시 보류 등)에는 결제 안내가 가지 않았다.
      return order.redeliveryPayment?.canPay === false
        ? waiting
        : `${waiting} 결제 안내는 보류할 때 보냈어요. 다시 보내려면 '결제 다시 요청'을 눌러 주세요.`;
    }
    case 'ALREADY_PAID':
      return `재배송비${amount}은 이미 결제됐어요. 기사 화면 수거 대기로 돌아가 바로 배송을 다시 시작할 수 있어요.`;
    default:
      return '기사 화면 수거 대기로 돌아가요(알림톡 없음).';
  }
}
