import type { SaleRound } from '@greenhub/shared';
import { countdownTarget } from '@/lib/round-countdown';
import {
  formatRoundNearTime,
  formatRoundTime,
  isRoundFull,
  isRoundOrderClosed,
  ROUND_FULL_DETAIL,
  ROUND_FULL_TITLE,
} from '@/lib/round-schedule-label';

// 마감 띠의 문구. 회차가 아직 안 열렸으면 주문 시작까지, 주문을 받는 중이면 마감까지 센다.
// 마감 뒤에는 세지 않고 마감됐다고만 말한다("지금 주문하세요"로 읽히는 문구를 만들지 않는다).

export interface RoundDeadline {
  /** 왼쪽 글자. 예: "일요일 밤 12시 주문 마감" */
  label: string;
  /** 오른쪽에서 남은 시간을 셀 시각. 마감됐거나 시각을 읽지 못하면 null. */
  countdownAt: string | null;
  /** 세지 않을 때 오른쪽에 쓰는 글자(마감된 시각). */
  detail: string | null;
  /** 띠 아래쪽에 한 줄 더 쓰는 설명. 자리가 모두 찬 회차에만 있다. */
  note?: string;
  closed: boolean;
}

/** fullDate면 날짜와 요일을 늘 함께 쓴다(기능 토글 countdown-date). */
export function roundDeadline(
  round: Pick<SaleRound, 'status' | 'schedule' | 'closeReason'>,
  nowMillis: number,
  { fullDate = false }: { fullDate?: boolean } = {},
): RoundDeadline {
  const readTime = (value: unknown) => {
    // new Date(null)은 1970년으로 읽히므로 글자가 아닌 값은 먼저 거른다.
    if (typeof value !== 'string') return null;
    return fullDate ? formatRoundTime(value) : formatRoundNearTime(value, nowMillis);
  };

  if (isRoundFull(round, nowMillis)) {
    return {
      label: ROUND_FULL_TITLE,
      countdownAt: null,
      detail: null,
      note: ROUND_FULL_DETAIL,
      closed: true,
    };
  }

  if (isRoundOrderClosed(round, nowMillis)) {
    return {
      label: '주문이 마감됐어요',
      countdownAt: null,
      detail: readTime(round.schedule.orderCloseAt),
      closed: true,
    };
  }

  const event = round.status === 'SCHEDULED' ? '주문 시작' : '주문 마감';
  const at = countdownTarget(round.status, round.schedule)?.at;
  const time = readTime(at);
  if (!at || !time) {
    return { label: `${event} 일정 확인 중`, countdownAt: null, detail: null, closed: false };
  }
  return { label: `${time} ${event}`, countdownAt: at, detail: null, closed: false };
}
