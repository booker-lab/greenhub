import type { SaleRound, SaleRoundStatus } from '@greenhub/shared';
import type { ChipTone } from '@/components/StatusChip';
import { isRoundCancelling } from '../../lib/today-stage';

/** 회차 상태 칩(ui-redesign-plan.md §5.1). 목록과 상세가 함께 쓴다. */
export const ROUND_STATUS: Record<SaleRoundStatus, { label: string; tone: ChipTone }> = {
  DRAFT: { label: '작성 중', tone: 'done' },
  SCHEDULED: { label: '판매 예정', tone: 'paid' },
  OPEN: { label: '판매 중', tone: 'prep' },
  CLOSED: { label: '주문 마감', tone: 'go' },
  COMPLETED: { label: '배송 완료', tone: 'done' },
  CANCELLED: { label: '취소', tone: 'done' },
};

export const CLOSE_REASON_LABEL = {
  SCHEDULE_ENDED: '일정 마감',
  CAPACITY: '한도 마감',
  MANUAL: '수동 마감',
} as const;

const KST_DATE_FORMAT = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'short',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 예: "9월 28일 (월) 00:00"(한국 시간). 읽지 못하는 값이면 null. */
export function formatRoundTime(value: string): string | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : KST_DATE_FORMAT.format(date);
}

export type RoundListItem = Pick<SaleRound, 'id' | 'status' | 'schedule' | 'cancellation'>;

export interface RoundGroups<T> {
  /** 취소가 끝나지 않은 회차 → 배송할 회차 → 주문받는 회차 → 시작 전 회차. */
  active: T[];
  draft: T[];
  /** 배송 완료·취소. 최근 배송부터. */
  finished: T[];
}

/** 지금 볼 회차가 먼저 오게 나눈다. 회차를 빼지 않는다. */
export function groupRounds<T extends RoundListItem>(rounds: readonly T[]): RoundGroups<T> {
  const time = (value: string) => Date.parse(value) || 0;
  const rank = (round: T) => {
    if (isRoundCancelling(round)) return 0;
    return round.status === 'CLOSED' ? 1 : round.status === 'OPEN' ? 2 : 3;
  };
  const delivery = (round: T) => time(round.schedule.deliveryStartAt);
  const isFinished = (round: T) => round.status === 'COMPLETED' || round.status === 'CANCELLED';
  return {
    active: rounds
      .filter((round) => !isFinished(round) && round.status !== 'DRAFT')
      .sort((a, b) => rank(a) - rank(b) || delivery(a) - delivery(b)),
    draft: rounds
      .filter((round) => round.status === 'DRAFT')
      .sort((a, b) => delivery(a) - delivery(b)),
    finished: rounds.filter(isFinished).sort((a, b) => delivery(b) - delivery(a)),
  };
}
