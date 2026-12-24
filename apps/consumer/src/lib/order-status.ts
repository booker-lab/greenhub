import type { OrderStatus } from '@greenhub/shared';
import type { StatusDotTone } from '@greenhub/ui/components/status-dot';
import { isCancellingBeforeArrival } from '@/lib/order-delivery-date';

// 고객 화면의 주문 상태 이름표. MY 주문 목록과 주문 상세(머리·배송 현황)가 이 표 하나를 같이 써서
// 같은 주문이 화면마다 다른 이름으로 보이지 않게 한다. 결제가 끝나 접수된 주문(ACCEPTED)은
// 알림 화면(ORDER_ACCEPTED)과 같이 '결제 완료'라고 부른다.
export const ORDER_STATUS_LABELS: Partial<Record<OrderStatus, string>> = {
  PENDING: '결제 확인 중',
  RECRUITING: '모집 중',
  CONFIRMED: '주문 확정',
  ACCEPTED: '결제 완료',
  PREPARING: '상품 준비 중',
  DELIVERING: '배송 중',
  DELIVERY_HELD: '배송 보류',
  HUB_ARRIVED: '거점 도착',
  PICKED_UP: '픽업 완료',
  DELIVERED: '배송 완료',
  CANCELLED: '주문 취소',
  REVIEWED: '구매 확정',
  // 고객 사유 종결(환불 없음). 취소(환불)와 구분한다.
  CLOSED_UNDELIVERED: '배송 종결',
};

/**
 * 손님 화면의 주문 상태. 서버 상태에 '취소 처리 중'(CANCELLING) 하나를 더한 것이다(2026-12-24 사용자 결정).
 * 취소가 진행 중이고 아직 도착하지 않은 주문은 서버 상태가 아직 상품 준비 중·배송 보류여도 오지 않는다.
 * 상태를 보고 보일 말을 고르는 곳(상태 이름·점 색·제목·상태별 안내)은 서버 상태 대신 이 값을 받는다. 그러면 새 안내를
 * 더할 때 취소 중인 주문이 저절로 빠진다. 조회·결제·취소 요청과 다시 읽기는 서버 상태를 그대로 쓴다.
 */
export type OrderDisplayStatus = OrderStatus | 'CANCELLING';

/** 취소 처리 중인 주문의 큰 제목. */
export const ORDER_CANCELLING_TITLE = '주문을 취소하고 있어요';

export function orderDisplayStatus(order: {
  status: OrderStatus;
  cancellation?: unknown;
}): OrderDisplayStatus {
  return isCancellingBeforeArrival(order) ? 'CANCELLING' : order.status;
}

export function orderStatusLabel(status: OrderDisplayStatus): string {
  return status === 'CANCELLING' ? '취소 처리 중' : (ORDER_STATUS_LABELS[status] ?? status);
}

// 상태 점 색(design-standard §5, 판매자 주문 상태와 같은 규칙): 문제=빨강, 끝났거나 멈춘 상태=회색, 나머지 검정.
const ORDER_STATUS_TONES: Partial<Record<OrderDisplayStatus, StatusDotTone>> = {
  PENDING: 'done',
  DELIVERY_HELD: 'problem',
  DELIVERED: 'done',
  CANCELLING: 'done',
  CANCELLED: 'done',
  REVIEWED: 'done',
  CLOSED_UNDELIVERED: 'done',
};

export function orderStatusTone(status: OrderDisplayStatus): StatusDotTone {
  return ORDER_STATUS_TONES[status] ?? 'default';
}

// 주문 상세 "배송 현황" 단계 이름. 단계는 진행 순서를 보여 주므로 첫 단계는 상태 이름('결제 완료')이 아니라
// 단계 이름('주문 접수')으로 부른다. 결제 확인 중(PENDING) 주문도 첫 단계를 진행 중으로 그리는데,
// 상태 이름을 그대로 쓰면 머리는 '결제 확인 중', 단계는 '결제 완료'로 서로 어긋나 보인다.
const ORDER_TIMELINE_STEP_LABELS: Partial<Record<OrderStatus, string>> = {
  ACCEPTED: '주문 접수',
};

export function orderTimelineStepLabel(status: OrderStatus): string {
  return ORDER_TIMELINE_STEP_LABELS[status] ?? ORDER_STATUS_LABELS[status] ?? status;
}

// 주문 상세의 큰 제목(화면 전면 개편, ui-redesign-plan.md §3). 화면 상태가 뜻하는 것만 말하고, 언제 오는지·왜 멈췄는지는
// 도착일 줄과 안내 상자가 말한다. 상태 이름표(위 표)는 제목 아래에 그대로 함께 보인다.
const ORDER_STATUS_TITLES: Record<OrderDisplayStatus, string> = {
  PENDING: '결제를 확인하고 있어요',
  RECRUITING: '공동구매 인원을 모으고 있어요',
  CONFIRMED: '주문이 확정됐어요',
  ACCEPTED: '주문을 받았어요',
  PREPARING: '꽃을 준비하고 있어요',
  DELIVERING: '꽃이 오고 있어요',
  DELIVERY_HELD: '배송이 보류됐어요',
  HUB_ARRIVED: '꽃이 거점에 도착했어요',
  PICKED_UP: '픽업이 끝났어요',
  DELIVERED: '꽃이 도착했어요',
  CANCELLING: ORDER_CANCELLING_TITLE,
  CANCELLED: '주문이 취소됐어요',
  REVIEWED: '구매를 확정했어요',
  CLOSED_UNDELIVERED: '주문이 종결됐어요',
};

/**
 * 주문 상세의 큰 제목. holdActive는 아직 풀리지 않은 배송 보류가 있는지다. 재배송비 결제 뒤 상품 준비 중(PREPARING)으로
 * 돌아온 주문은 배송이 다시 시작되기를 기다리는 중이라 처음 준비하는 주문과 다르게 말한다. 아직 재배송비를 내지 않아
 * 손님이 지금 결제할 수 있으면(redeliveryFeePayable, lib/order-delivery-hold-notice isRedeliveryFeePayable) 기다리는
 * 중이 아니라 결제가 필요하다고 말한다(2026-12-23 사용자 결정).
 * 취소 처리 중(orderDisplayStatus의 CANCELLING)인 주문은 보류나 결제 여부보다 먼저 취소를 말한다(2026-12-24 사용자 결정).
 */
export function orderStatusTitle(
  status: OrderDisplayStatus,
  {
    holdActive = false,
    redeliveryFeePayable = false,
  }: { holdActive?: boolean; redeliveryFeePayable?: boolean } = {},
): string {
  if (status === 'PREPARING' && holdActive) {
    return redeliveryFeePayable ? '재배송비 결제가 필요해요' : '재배송을 기다리고 있어요';
  }
  return ORDER_STATUS_TITLES[status];
}
