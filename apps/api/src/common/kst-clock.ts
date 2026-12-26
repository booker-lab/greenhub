const KST_OFFSET_MS = 9 * 60 * 60_000;
export const HOUR_MS = 60 * 60_000;
export const DAY_MS = 24 * HOUR_MS;

/** 그 시각이 든 서울 날짜의 0시(ms). 서울은 서머타임이 없어 고정 시차로 계산한다. */
export function kstDayStartMillis(millis: number): number {
  return Math.floor((millis + KST_OFFSET_MS) / DAY_MS) * DAY_MS - KST_OFFSET_MS;
}

/** 서울 시각의 시(0~23). */
export function kstHour(millis: number): number {
  return new Date(millis + KST_OFFSET_MS).getUTCHours();
}

/** 사람이 읽는 서울 시각. 예: `1월 17일 10:00` */
export function formatKstDateTime(millis: number): string {
  const date = new Date(millis + KST_OFFSET_MS);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
}
