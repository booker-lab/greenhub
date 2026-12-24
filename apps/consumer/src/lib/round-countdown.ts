import type { SaleRoundSchedule, SaleRoundStatus } from '@greenhub/shared';

// 마감 띠와 상품 카드 태그에 쓰는 회차 시간 계산. 모두 한국시간 기준이다.

export interface CountdownTarget {
  label: string;
  at: string;
}

/** 주문 받는 중이면 마감까지, 판매 예정이면 주문 시작까지 센다. 그 밖의 상태는 세지 않는다. */
export function countdownTarget(
  status: SaleRoundStatus,
  schedule: Pick<SaleRoundSchedule, 'orderOpenAt' | 'orderCloseAt'>,
): CountdownTarget | null {
  if (status === 'OPEN') return { label: '마감까지', at: schedule.orderCloseAt };
  if (status === 'SCHEDULED') return { label: '주문 시작까지', at: schedule.orderOpenAt };
  return null;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** 예: "2일 14:32:07", "03:05:09". 이미 지났으면 "00:00:00". */
export function formatCountdown(remainingMs: number): string {
  const total = Number.isFinite(remainingMs) ? Math.max(0, Math.floor(remainingMs / 1000)) : 0;
  const days = Math.floor(total / 86_400);
  const clock = `${pad(Math.floor((total % 86_400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return days > 0 ? `${days}일 ${clock}` : clock;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** 마감 띠 오른쪽 글자. 하루 넘게 남으면 "4일 남음", 하루 안이면 초까지 "03:05:09 남음". */
export function formatTimeLeft(remainingMs: number): string {
  if (remainingMs > DAY_MS) return `${Math.floor(remainingMs / DAY_MS)}일 남음`;
  return `${formatCountdown(remainingMs)} 남음`;
}

/**
 * 마감 띠를 다시 그릴 때까지 기다릴 시간(ms). 끝났거나 시각을 읽지 못하면 null(멈춘다).
 * 날수만 보이는 동안은 날수가 바뀌는 시점까지 기다린다(잠자기·시계 변경 대비 최대 1시간).
 */
export function timeLeftTickDelay(remainingMs: number): number | null {
  if (!(remainingMs > 0)) return null;
  if (remainingMs <= DAY_MS) return 1000;
  return Math.min((remainingMs % DAY_MS) + 1, HOUR_MS);
}

const KST_WEEKDAY = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short' });

/** 배송 시작 시각의 한국 요일로 "화 아침 도착" 태그를 만든다. 잘못된 값이면 null. */
export function deliveryDayTag(deliveryStartAt: string): string | null {
  const date = new Date(deliveryStartAt);
  if (Number.isNaN(date.getTime())) return null;
  return `${KST_WEEKDAY.format(date)} 아침 도착`;
}
