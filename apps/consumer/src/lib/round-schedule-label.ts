import type { SaleRound, SaleRoundStatus } from '@greenhub/shared';

// 회차 일정 문구. 모두 한국시간 기준이며, 자정(00:00)과 0시대(00:01~00:59)는 전날 "밤 12시", "밤 12시 44분"으로
// 읽히게 표기한다("오전 12시 44분"은 낮 12시와 헷갈리고, 같은 날짜에 "밤 12시"를 붙이면 하루 뒤 자정과 겹친다).
const KST_PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DAY_MS = 24 * 60 * 60 * 1000;

function kstParts(date: Date) {
  const parts = Object.fromEntries(
    KST_PARTS.formatToParts(date).map((part) => [part.type, part.value]),
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  return {
    month,
    day,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()],
  };
}

/**
 * 예: "11월 1일(일) 오전 10시", "11월 8일(일) 밤 12시"(11월 9일 00:00), "11월 8일(일) 밤 12시 44분"(11월 9일 00:44).
 * 잘못된 값이면 null.
 */
export function formatRoundTime(value: string): string | null {
  const day = roundDayParts(value);
  return day ? `${day.month}월 ${day.day}일(${day.weekday}) ${clockLabel(value)}` : null;
}

/** 예: "오전 10시", "밤 12시", "밤 12시 44분". 읽을 수 있는 값에만 쓴다. */
function clockLabel(value: string): string {
  const at = kstParts(new Date(value));
  const minute = at.minute > 0 ? ` ${at.minute}분` : '';
  if (at.hour === 0) return `밤 12시${minute}`;
  const hour12 = at.hour % 12 === 0 ? 12 : at.hour % 12;
  return `${at.hour < 12 ? '오전' : '오후'} ${hour12}시${minute}`;
}

/**
 * 좁은 띠에 쓰는 짧은 시각. 앞으로 6일 안이면 요일만으로 헷갈리지 않으므로 "일요일 밤 12시",
 * 그보다 멀거나 이미 지났으면 날짜로 "1월 25일 밤 12시". 잘못된 값이면 null.
 */
export function formatRoundNearTime(value: string, nowMillis: number): string | null {
  const day = roundDayParts(value);
  if (!day) return null;
  const remaining = Date.parse(value) - nowMillis;
  const near = remaining > 0 && remaining <= 6 * DAY_MS;
  return `${near ? `${day.weekday}요일` : `${day.month}월 ${day.day}일`} ${clockLabel(value)}`;
}

/**
 * 도착 시각을 "화요일 아침"처럼 요일과 때로 읽는다. 자정·0시대는 전날 밤이다(formatRoundTime과 같은 규칙).
 * 잘못된 값이면 null.
 */
export function formatRoundWeekdayPart(value: string): string | null {
  const day = roundDayParts(value);
  if (!day) return null;
  const { hour, minute } = kstParts(new Date(value));
  let part = '밤';
  if (hour >= 1 && hour < 5) part = '새벽';
  // 도착은 "…까지"라 오전 11시 정각은 아침으로 읽는다.
  else if (hour >= 5 && (hour < 11 || (hour === 11 && minute === 0))) part = '아침';
  else if (hour >= 11 && hour < 17) part = '낮';
  else if (hour >= 17 && hour < 21) part = '저녁';
  return `${day.weekday}요일 ${part}`;
}

/**
 * 회차 경매를 부르는 이름. 경매 시각이 아침이 아니면 "아침"을 빼 옆에 적힌 시각과 어긋나지 않게 한다.
 * 회차가 없거나 시각을 읽지 못하면 평소 일정대로 "아침 경매"다.
 */
export function roundAuctionLabel(auctionAt: string | null | undefined): string {
  const at = auctionAt ? new Date(auctionAt) : null;
  if (!at || Number.isNaN(at.getTime())) return '아침 경매';
  const { hour } = kstParts(at);
  return hour >= 5 && hour < 11 ? '아침 경매' : '경매';
}

/** 그 시각을 읽는 한국 날짜. 자정·0시대는 전날로 읽는다(formatRoundTime과 같은 규칙). 잘못된 값이면 null. */
function roundDayParts(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const at = kstParts(date);
  return at.hour === 0 ? kstParts(new Date(date.getTime() - DAY_MS)) : at;
}

/** 예: "12월 1일(화)". 자정·0시대는 전날로 읽는다(formatRoundTime과 같은 규칙). 잘못된 값이면 null. */
export function formatRoundDay(value: string): string | null {
  const day = roundDayParts(value);
  return day ? `${day.month}월 ${day.day}일(${day.weekday})` : null;
}

/** 홈 배송일 제목에 쓰는 요일 없는 날짜. 예: "12월 1일". 규칙은 formatRoundDay와 같다. 잘못된 값이면 null. */
export function formatRoundMonthDay(value: string): string | null {
  const day = roundDayParts(value);
  return day ? `${day.month}월 ${day.day}일` : null;
}

/** 회차 도착 시각을 읽지 못할 때 쓰는 고정 문구. 회차마다 도착 시각이 달라 시각은 약속하지 않는다. */
export const ROUND_DELIVERY_PROMISE_FALLBACK = '화요일 오전 문 앞 배송';

/**
 * 홈 제목 구역의 배송 약속 한 줄. 회차 도착 시각(schedule.deliveryEndAt)을 그대로 읽는다.
 * 예: "11월 10일(화) 오전 9시까지 문 앞 배송", 자정이면 "11월 9일(월) 밤 12시까지 문 앞 배송".
 * 회차가 없거나 값을 읽지 못하면 고정 문구.
 */
export function formatRoundDeliveryPromise(deliveryEndAt: unknown): string {
  // new Date(null)은 1970년으로 읽히므로 글자가 아닌 값은 먼저 거른다.
  const time = typeof deliveryEndAt === 'string' ? formatRoundTime(deliveryEndAt) : null;
  return time ? `${time}까지 문 앞 배송` : ROUND_DELIVERY_PROMISE_FALLBACK;
}

/** 예: "11월 8일(일) 밤 12시까지" */
export function formatOrderCloseLabel(value: string): string {
  const time = formatRoundTime(value);
  return time ? `${time}까지` : '일정 확인 중';
}

/**
 * 회차 주문이 끝났는지. 판매 예정·판매 중이 아니면(마감·완료·취소) 끝났고, 판매 중이어도 주문 마감 시각이
 * 지났으면 끝난 것으로 본다(서버 상태가 바뀌기 전 다시 조회까지의 틈). 마감 시각이 잘못되면 상태로만 판단한다.
 */
export function isRoundOrderClosed(
  round: Pick<SaleRound, 'status' | 'schedule'>,
  nowMillis: number,
): boolean {
  if (round.status !== 'OPEN' && round.status !== 'SCHEDULED') return true;
  const closeAt = Date.parse(round.schedule.orderCloseAt);
  return Number.isFinite(closeAt) && closeAt <= nowMillis;
}

/**
 * 자리가 모두 찼지만 주문 마감 시각은 남은 회차인지. 결제하지 않은 자리가 풀리면 서버가 다시 연다.
 * 서버는 마감 시각이 지나도 사유를 CAPACITY로 두므로 시각도 함께 본다. 시각을 읽지 못하면 마감으로 본다.
 */
export function isRoundFull(
  round: Pick<SaleRound, 'status' | 'schedule' | 'closeReason'>,
  nowMillis: number,
): boolean {
  if (round.status !== 'CLOSED' || round.closeReason !== 'CAPACITY') return false;
  return Date.parse(round.schedule.orderCloseAt) > nowMillis;
}

/** 도착 시각이 지났는지. 값을 읽지 못하면 아직이다. */
export function isRoundDelivered(deliveryEndAt: string, nowMillis: number): boolean {
  return Date.parse(deliveryEndAt) <= nowMillis;
}

/** 손님에게 말하는 회차의 때: 주문 시작 전 · 주문 받는 중 · 자리가 모두 참 · 주문 마감 · 배송 끝. */
export type RoundPhase = 'scheduled' | 'open' | 'full' | 'closed' | 'delivered';

/**
 * 회차가 지금 어느 때인지. 홈·상품·상품 탭·장바구니·결제의 회차 안내는 모두 이 값으로 말을 고른다.
 * 자리가 모두 찬 회차는 아직 마감이 아니다. 배송이 끝난 때는 주문이 끝난 뒤 도착 시각까지 지난 것이다.
 */
export function roundPhase(
  round: Pick<SaleRound, 'status' | 'schedule' | 'closeReason'>,
  nowMillis: number,
): RoundPhase {
  if (isRoundFull(round, nowMillis)) return 'full';
  if (!isRoundOrderClosed(round, nowMillis)) {
    return round.status === 'SCHEDULED' ? 'scheduled' : 'open';
  }
  return isRoundDelivered(round.schedule.deliveryEndAt, nowMillis) ? 'delivered' : 'closed';
}

/** 자리가 모두 찬 회차의 제목·설명·짧은 표시(버튼과 라벨). */
export const ROUND_FULL_TITLE = '지금은 자리가 모두 찼어요';
export const ROUND_FULL_DETAIL = '자리가 나면 다시 열려요. 이 화면이 저절로 바뀌어요.';
export const ROUND_FULL_LABEL = '자리가 찼어요';
/** 장바구니·결제에서 설명 앞에 붙인다. */
export const ROUND_FULL_KEPT_NOTICE = '담은 상품은 그대로 남아 있어요.';

/** 회차 이름 뒤에 붙이는 상태. 예: " · 주문 마감". 주문을 받는 중이거나 시작 전이면 비운다. */
export function roundNameSuffix(phase: RoundPhase): string {
  if (phase === 'full') return ` · ${ROUND_FULL_LABEL}`;
  return phase === 'closed' || phase === 'delivered' ? ' · 주문 마감' : '';
}

/** 회차의 배송 줄. 배송이 끝난 회차에는 "~까지 문 앞 배송"처럼 앞으로 올 일로 읽히는 말을 쓰지 않는다. */
export function roundDeliveryLine(deliveryEndAt: string, phase: RoundPhase): string {
  const day = phase === 'delivered' ? formatRoundDay(deliveryEndAt) : null;
  return day ? `배송일 ${day}` : formatRoundDeliveryPromise(deliveryEndAt);
}

/** 단계별 날짜의 "문 앞" 줄 값. 배송이 끝난 회차에는 "까지"를 붙이지 않는다. 읽지 못하면 null. */
export function roundDeliveryStepTime(deliveryEndAt: string, phase: RoundPhase): string | null {
  const time = formatRoundTime(deliveryEndAt);
  return time && phase !== 'delivered' ? `${time}까지` : time;
}

/** 주문 시작 전 회차는 "이번 주"가 아니므로 제목을 나눈다. */
export function roundSectionTitle(status: SaleRoundStatus): string {
  return status === 'SCHEDULED' ? '판매 예정' : '이번 주 판매';
}
