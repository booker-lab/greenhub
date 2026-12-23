import type { SaleRound } from '@greenhub/shared';
import {
  formatRoundDay,
  formatRoundDeliveryPromise,
  formatRoundTime,
  formatRoundWeekdayPart,
  isRoundOrderClosed,
} from '@/lib/round-schedule-label';

// 홈 제목 구역의 상태. 제목·배송 줄·단계별 날짜가 회차 상태마다 어떻게 달라지는지 여기 한 곳에서 정한다.
// 문구는 회차 일정에서 읽은 사실로만 만든다. 주문할 수 없는 상태에서는 주문을 권하는 말로 읽히지 않게 쓴다.

export type HomeRoundStepKey = 'order' | 'close' | 'auction' | 'delivery';

export interface HomeRoundStep {
  key: HomeRoundStepKey;
  label: string;
  /** 그 단계의 날짜·시각. */
  time: string;
  /** 지금 단계인지. 판매 예정 회차는 아직 어느 단계도 아니다. */
  current: boolean;
}

export interface HomeRoundHeroState {
  /** none: 보일 회차가 없음, scheduled: 주문 시작 전, open: 주문 받는 중, closed: 주문이 끝남. */
  kind: 'none' | 'scheduled' | 'open' | 'closed';
  /** 두 줄 제목. 예: ["화요일 아침,", "문 앞에 꽃이 와요"] */
  title: readonly [string, string];
  /** 배송 날짜 한 줄. 회차가 없으면 null. */
  delivery: string | null;
  /** "주문 — 마감 — 새벽 경매 — 문 앞" 순서. 회차가 없으면 빈 배열. */
  steps: HomeRoundStep[];
}

const TIME_UNKNOWN = '일정 확인 중';

const NO_ROUND: HomeRoundHeroState = {
  kind: 'none',
  title: ['지금은 주문받는', '회차가 없어요'],
  delivery: null,
  steps: [],
};

function readTime(value: unknown): string | null {
  // new Date(null)은 1970년으로 읽히므로 글자가 아닌 값은 먼저 거른다.
  return typeof value === 'string' ? formatRoundTime(value) : null;
}

function withSuffix(time: string | null, suffix: string): string {
  return time ? `${time}${suffix}` : TIME_UNKNOWN;
}

function heroTitle(
  kind: 'scheduled' | 'open' | 'closed',
  /** "화요일 아침". 도착일을 읽지 못하면 null. */
  arrival: string | null,
  delivered: boolean,
): readonly [string, string] {
  if (kind === 'scheduled') {
    return [arrival ? `${arrival}에 올 꽃,` : '다음 회차 꽃,', '주문을 준비 중이에요'];
  }
  if (kind === 'open') {
    return arrival ? [`${arrival},`, '문 앞에 꽃이 와요'] : ['이번 회차 꽃,', '주문을 받고 있어요'];
  }
  if (!arrival || delivered) return ['이번 회차는', '주문이 끝났어요'];
  return ['주문을 마감했어요.', `${arrival}에 배송해요`];
}

/** 홈에 보이는 회차로 제목 구역의 상태를 정한다. 시각은 인자로 받는다. */
export function homeRoundHeroState(
  round: Pick<SaleRound, 'status' | 'schedule'> | null | undefined,
  nowMillis: number,
): HomeRoundHeroState {
  if (!round?.schedule) return NO_ROUND;
  const { status, schedule } = round;
  if (status !== 'SCHEDULED' && status !== 'OPEN' && status !== 'CLOSED') return NO_ROUND;

  const closed = isRoundOrderClosed(round, nowMillis);
  const kind = closed ? 'closed' : status === 'SCHEDULED' ? 'scheduled' : 'open';
  const deliveryAt = typeof schedule.deliveryEndAt === 'string' ? schedule.deliveryEndAt : '';
  const arrival = formatRoundWeekdayPart(deliveryAt);
  // 도착 시각이 지난 회차에는 "~까지 문 앞 배송"처럼 앞으로 올 일로 읽히는 말을 쓰지 않는다.
  const delivered = Date.parse(deliveryAt) <= nowMillis;
  let delivery = '배송 일정 확인 중';
  if (arrival) {
    delivery =
      closed && delivered
        ? `배송일 ${formatRoundDay(deliveryAt)}`
        : formatRoundDeliveryPromise(deliveryAt);
  }

  const closeTime = readTime(schedule.orderCloseAt);
  const steps: HomeRoundStep[] = [
    {
      key: 'order',
      label: '주문',
      time: withSuffix(readTime(schedule.orderOpenAt), '부터'),
      current: kind === 'open',
    },
    {
      key: 'close',
      label: '마감',
      // 지난 마감에는 "까지"를 붙이지 않는다(formatOrderCloseStatus와 같은 규칙).
      time: closed ? (closeTime ?? TIME_UNKNOWN) : withSuffix(closeTime, '까지'),
      current: kind === 'closed',
    },
    {
      key: 'auction',
      label: '새벽 경매',
      time: readTime(schedule.auctionAt) ?? TIME_UNKNOWN,
      current: false,
    },
    {
      key: 'delivery',
      label: '문 앞',
      time: withSuffix(readTime(schedule.deliveryEndAt), '까지'),
      current: false,
    },
  ];

  return { kind, title: heroTitle(kind, arrival, delivered), delivery, steps };
}
