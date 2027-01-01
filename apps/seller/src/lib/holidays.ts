import type { SaleRoundSchedule } from '@greenhub/shared';

/**
 * 경매와 배송이 쉴 수 있는 설·추석 연휴(한국 날짜, 대체공휴일 포함). 회차 화면이 겹치면 알린다.
 * 한국천문연구원이 해마다 6월쯤 발표하는 이듬해 월력요항으로 확인해 이 표에 한 해씩 더한다.
 */
const HOLIDAYS = [
  { name: '설 연휴', from: '2027-02-06', to: '2027-02-09' },
  { name: '추석 연휴', from: '2027-09-14', to: '2027-09-16' },
] as const;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 한국 날짜(YYYY-MM-DD). 읽지 못하는 값이면 null. */
function kstDay(ms: number): string | null {
  return Number.isFinite(ms) ? new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10) : null;
}

const monthDay = (day: string) => `${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일`;

/** 경매일이나 배송일이 설·추석 연휴와 겹치면 알리는 한 줄, 아니면 null. 저장은 막지 않는다. */
export function holidayNotice(
  schedule: Pick<SaleRoundSchedule, 'auctionAt' | 'deliveryStartAt' | 'deliveryEndAt'>,
): string | null {
  const auction = kstDay(Date.parse(schedule.auctionAt));
  const start = kstDay(Date.parse(schedule.deliveryStartAt));
  // 자정에 끝나는 배송은 그 전날까지다.
  const end = kstDay(Date.parse(schedule.deliveryEndAt) - 1);
  for (const { name, from, to } of HOLIDAYS) {
    const days = [
      auction && auction >= from && auction <= to && '경매일',
      start && end && start <= to && end >= from && '배송일',
    ].filter(Boolean);
    if (days.length > 0) {
      return `${days.join('과 ')}이 ${name}(${monthDay(from)}~${monthDay(to)})와 겹쳐요. 날짜를 한 번 더 확인해 주세요.`;
    }
  }
  return null;
}
