// 주문 상세의 배송 예정일 표시. 주문 완료 안내(OrderSuccessGuide)와 같은 '11월 10일(화)' 형식으로 보인다.
// 저장값은 보통 'YYYY-MM-DD'(달력 날짜 그대로)이고, 시각이 붙은 ISO 값은 한국 시간(Asia/Seoul) 날짜로 읽는다.
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const KST_DATE_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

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
}

// 오지 않고 끝난 주문. 재배송 날짜로 바꾸지 않고 주문 당시 날짜를 둔다(줄을 숨길지는 화면이 정한다).
const ENDED_STATUSES: readonly unknown[] = ['CANCELLED', 'CLOSED_UNDELIVERED'];
const ARRIVED_STATUSES: readonly unknown[] = ['HUB_ARRIVED', 'PICKED_UP', 'DELIVERED', 'REVIEWED'];

/**
 * 손님에게 도착일로 보일 날짜(저장값 그대로). 보일 날짜가 없으면 null이고, 화면은 도착일 줄을 숨긴다.
 * 배송 보류가 있었던 주문은 원래 도착일에 오지 않으므로 재배송 날짜(`nextDeliveryAt`)만 쓴다(2026-12-23 사용자 결정).
 * - 보류가 없던 주문: 원래 도착일
 * - 보류 중, 재배송 날짜가 없거나 읽을 수 없음: null
 * - 도착 전인데 재배송 날짜가 지났거나, 도착했는데 재배송 날짜가 아직 오지 않음: 사실과 다르므로 null(한국 시간 날짜로 비교)
 */
export function orderArrivalDate(order: OrderArrivalSource, now: Date = new Date()): string | null {
  const { status, requestedDeliveryDate, deliveryHold } = order;
  if (deliveryHold === null || deliveryHold === undefined || ENDED_STATUSES.includes(status)) {
    return typeof requestedDeliveryDate === 'string' ? requestedDeliveryDate : null;
  }
  if (status === 'DELIVERY_HELD') return null;

  const { nextDeliveryAt } = deliveryHold as { nextDeliveryAt?: unknown };
  const next = readCalendarDay(nextDeliveryAt);
  const today = readCalendarDay(now.toISOString());
  if (typeof nextDeliveryAt !== 'string' || !next || !today) return null;
  const untilNext =
    Date.UTC(next.year, next.month - 1, next.day) -
    Date.UTC(today.year, today.month - 1, today.day);
  const matchesStatus = ARRIVED_STATUSES.includes(status) ? untilNext <= 0 : untilNext >= 0;
  return matchesStatus ? nextDeliveryAt : null;
}

/** 배송 예정일을 읽지 못할 때 주문 완료 화면에 쓰는 고정 문구. */
export const ORDER_DELIVERY_NOTICE_FALLBACK =
  '화요일 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.';

/**
 * 주문 완료 화면의 배송 안내 본문. 날짜는 주문의 배송 예정일에서 읽는다.
 * 예: "11월 10일(화) 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요."
 * 읽을 수 없으면 고정 문구.
 */
export function formatOrderDeliveryNotice(requestedDeliveryDate: unknown): string {
  const day = formatOrderDeliveryDate(requestedDeliveryDate);
  return day
    ? `${day} 오전 9시까지 문 앞에 배송해요. 경기도 이천시 직접배송 주문이에요.`
    : ORDER_DELIVERY_NOTICE_FALLBACK;
}
