// 주문 상세의 배송 예정일 표시. 주문 완료 안내(OrderSuccessGuide)와 같은 '11월 10일(화)' 형식으로 보인다.
// 저장값은 보통 'YYYY-MM-DD'(달력 날짜 그대로)이고, 시각이 붙은 ISO 값은 한국 시간(Asia/Seoul) 날짜로 읽는다.
import { CANCELLATION_IN_PROGRESS_STATUSES } from '@/lib/order-delivery-hold-notice';
import { formatRoundTime } from '@/lib/round-schedule-label';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const KST_DATE_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

/** 시각을 기기 시간대가 아니라 한국 날짜로 읽는다. 예: "11월 6일". 읽을 수 있는 시각에만 쓴다. */
export function formatKstMonthDay(date: Date): string {
  const parts = KST_DATE_PARTS.formatToParts(date);
  const read = (type: 'month' | 'day') => parts.find((part) => part.type === type)?.value;
  return `${read('month')}월 ${read('day')}일`;
}

interface CalendarDay {
  year: number;
  month: number;
  day: number;
}

function calendarDay(year: number, month: number, day: number): CalendarDay | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/** 저장된 날짜 값을 한국 시간 달력 날짜로 읽는다. 읽을 수 없는 값이면 null. */
function readCalendarDay(value: unknown): CalendarDay | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (dateOnly) {
    return calendarDay(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]));
  }

  // 시각이 있는 ISO 값만 받는다(브라우저마다 해석이 다른 자유 형식 날짜는 받지 않는다).
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return null;
  const millis = Date.parse(text);
  if (Number.isNaN(millis)) return null;
  const parts = KST_DATE_PARTS.formatToParts(new Date(millis));
  const read = (type: 'year' | 'month' | 'day') =>
    Number(parts.find((part) => part.type === type)?.value);
  return calendarDay(read('year'), read('month'), read('day'));
}

/** 배송 예정일 → '11월 10일(화)'. 읽을 수 없는 값이면 null. */
export function formatOrderDeliveryDate(value: unknown): string | null {
  const date = readCalendarDay(value);
  if (!date) return null;
  const weekday = WEEKDAYS[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()];
  return `${date.month}월 ${date.day}일(${weekday})`;
}

export interface OrderArrivalSource {
  status?: unknown;
  requestedDeliveryDate?: unknown;
  /** 서버가 준 가장 최근 배송 보류. 보류가 풀린 뒤에도 남고, 다시 보류되면 통째로 바뀐다. */
  deliveryHold?: unknown;
  /** 서버가 계산한 현재 재배송비 상태. */
  redeliveryPayment?: unknown;
  /** 실제 배송 완료 시각(ISO). 2026-11에 생긴 필드라 예전 주문에는 없다. */
  deliveredAt?: unknown;
  /** 서버의 취소 기록. 진행 상태(`cancellation.status`)만 본다. */
  cancellation?: unknown;
}

// 오지 않고 끝난 주문. 재배송 날짜로 바꾸지 않고 주문 당시 날짜를 둔다(줄을 숨길지는 화면이 정한다).
const ENDED_STATUSES: readonly unknown[] = ['CANCELLED', 'CLOSED_UNDELIVERED'];
const ARRIVED_STATUSES: readonly unknown[] = ['HUB_ARRIVED', 'PICKED_UP', 'DELIVERED', 'REVIEWED'];
// 처음 약속한 날에 올 주문(결제 확인 중·결제 완료·준비·배송 중).
const ON_THE_WAY_STATUSES: readonly unknown[] = ['PENDING', 'ACCEPTED', 'PREPARING', 'DELIVERING'];

/**
 * 취소가 진행 중이고 아직 도착하지 않은 주문인지. 취소를 되돌리는 경로는 없으므로 그 꽃은 오지 않는다(2026-12-24 사용자 결정).
 * MY 목록·주문 상세·주문 완료가 이 함수로 도착일을 숨긴다. 배송 후 환불도 같은 진행 상태를 쓰지만 이미 도착한 주문이라
 * 제외한다. 취소 기록이 없거나 모양이 다르면 진행 중으로 보지 않는다.
 */
export function isCancellingBeforeArrival({
  status,
  cancellation,
}: Pick<OrderArrivalSource, 'status' | 'cancellation'>): boolean {
  if (ENDED_STATUSES.includes(status) || ARRIVED_STATUSES.includes(status)) return false;
  if (typeof cancellation !== 'object' || cancellation === null || Array.isArray(cancellation)) {
    return false;
  }
  const { status: progress } = cancellation as { status?: unknown };
  return typeof progress === 'string' && CANCELLATION_IN_PROGRESS_STATUSES.includes(progress);
}

// 서버가 재배송비를 아직 받지 않았다고 분명히 답한 경우만 true. 값이 없거나 읽을 수 없으면 판단하지 않는다.
function isRedeliveryUnpaid(redeliveryPayment: unknown): boolean {
  if (typeof redeliveryPayment !== 'object' || redeliveryPayment === null) return false;
  const { required, paid } = redeliveryPayment as { required?: unknown; paid?: unknown };
  return required === true && paid === false;
}

/**
 * "배송 예정일"로 보일 날짜(저장값 그대로). 보일 날짜가 없으면 null이고, 화면은 그 줄을 숨긴다.
 * 배송 보류가 있었던 주문은 원래 도착일에 오지 않으므로 재배송 날짜(`nextDeliveryAt`)만 쓴다(2026-12-23 사용자 결정).
 * - 취소가 진행 중이고 아직 도착하지 않음: 오지 않으므로 null(2026-12-24 사용자 결정)
 * - 보류가 없던 주문: 원래 도착일
 * - 보류 중, 재배송 날짜가 없거나 읽을 수 없음: null
 * - 출발 전인데 재배송비를 내지 않음: 결제해야 배송이 다시 시작되므로 null. 배송 중이면 서버가 결제를 확인한 뒤라 보지 않는다
 * - 도착 전인데 재배송 날짜가 지났거나, 도착했는데 재배송 날짜가 아직 오지 않음: 사실과 다르므로 null(한국 시간 날짜로 비교)
 */
export function orderScheduledDate(
  order: OrderArrivalSource,
  now: Date = new Date(),
): string | null {
  if (isCancellingBeforeArrival(order)) return null;
  const { status, requestedDeliveryDate, deliveryHold } = order;
  if (deliveryHold === null || deliveryHold === undefined || ENDED_STATUSES.includes(status)) {
    return typeof requestedDeliveryDate === 'string' ? requestedDeliveryDate : null;
  }
  if (status === 'DELIVERY_HELD') return null;
  const arrived = ARRIVED_STATUSES.includes(status);
  if (!arrived && status !== 'DELIVERING' && isRedeliveryUnpaid(order.redeliveryPayment)) {
    return null;
  }

  const { nextDeliveryAt } = deliveryHold as { nextDeliveryAt?: unknown };
  const next = readCalendarDay(nextDeliveryAt);
  const today = readCalendarDay(now.toISOString());
  if (typeof nextDeliveryAt !== 'string' || !next || !today) return null;
  const untilNext =
    Date.UTC(next.year, next.month - 1, next.day) -
    Date.UTC(today.year, today.month - 1, today.day);
  return (arrived ? untilNext <= 0 : untilNext >= 0) ? nextDeliveryAt : null;
}

/**
 * 도착일 줄("… 도착 예정"·"… 도착")에 쓸 날짜. 보류가 있었고 이미 도착한 주문은 실제 배송 완료 시각을 쓰고,
 * 그 값이 없는 예전 주문과 나머지는 예정일(`orderScheduledDate`)을 쓴다. 보류가 없던 주문은 원래 도착일 그대로다.
 */
export function orderArrivalDate(order: OrderArrivalSource, now: Date = new Date()): string | null {
  const { status, deliveryHold, deliveredAt } = order;
  const redelivered =
    deliveryHold !== null && deliveryHold !== undefined && ARRIVED_STATUSES.includes(status);
  if (redelivered && typeof deliveredAt === 'string' && readCalendarDay(deliveredAt)) {
    return deliveredAt;
  }
  return orderScheduledDate(order, now);
}

/** 배송 예정일을 읽지 못할 때 주문 완료 화면에 쓰는 고정 문구. */
export const ORDER_DELIVERY_NOTICE_FALLBACK =
  '화요일 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.';

/**
 * 언제까지 배송하는지. 날짜는 주문의 배송 예정일, 시각은 그 회차의 도착 시각(schedule.deliveryEndAt)이다.
 * 예: "11월 10일(화) 오전 9시까지". 회차를 읽지 못했거나 도착 시각이 주문의 날짜와 다른 날이면 시각을 약속하지 않고
 * "11월 10일(화)에"로 쓴다. 배송 예정일을 읽을 수 없으면 null.
 */
export function orderDeliveryBy(
  requestedDeliveryDate: unknown,
  deliveryEndAt?: unknown,
): string | null {
  const day = formatOrderDeliveryDate(requestedDeliveryDate);
  if (!day) return null;
  const time =
    typeof deliveryEndAt === 'string' && formatOrderDeliveryDate(deliveryEndAt) === day
      ? formatRoundTime(deliveryEndAt)
      : null;
  return time ? `${time}까지` : `${day}에`;
}

/**
 * 아직 오지 않은 주문의 도착 시각을 회차에서 찾을지. 배송 보류가 있었던 주문은 재배송 시각이 회차와 달라 찾지 않는다.
 */
export function needsRoundArrivalTime(order: OrderArrivalSource): boolean {
  const { status, deliveryHold } = order;
  return (
    ON_THE_WAY_STATUSES.includes(status) &&
    (deliveryHold === null || deliveryHold === undefined) &&
    !isCancellingBeforeArrival(order)
  );
}

/**
 * 주문 상세의 도착 예정에 시각까지 붙인 값. 예: "1월 26일(화) 오전 9시까지".
 * 시각을 약속할 수 없으면 null이고 화면은 날짜만 보인다: 보류가 있었거나 이미 끝난 주문, 회차를 읽지 못함,
 * 도착 시각이 배송 예정일과 다른 날, 도착 시각이 지남.
 */
export function orderArrivalBy(
  order: OrderArrivalSource,
  deliveryEndAt: unknown,
  now: Date = new Date(),
): string | null {
  if (!needsRoundArrivalTime(order) || typeof deliveryEndAt !== 'string') return null;
  if (!(Date.parse(deliveryEndAt) > now.getTime())) return null;
  const by = orderDeliveryBy(order.requestedDeliveryDate, deliveryEndAt);
  return by?.endsWith('까지') ? by : null;
}

/**
 * 주문 완료 화면의 배송 안내 본문. 배송 예정일을 읽을 수 없으면 고정 문구.
 * 예: "11월 10일(화) 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요."
 */
export function formatOrderDeliveryNotice(
  requestedDeliveryDate: unknown,
  deliveryEndAt?: unknown,
): string {
  const by = orderDeliveryBy(requestedDeliveryDate, deliveryEndAt);
  return by
    ? `${by} 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.`
    : ORDER_DELIVERY_NOTICE_FALLBACK;
}
