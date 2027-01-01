import type { Order, SaleRound } from '@greenhub/shared';
import { isCancellationUnfinished } from './order-cancellation';
import { countRoundOrders, type RoundOrderCounts } from './round-orders';
import { isDeliveryOver } from './round-purchase-list';

// "오늘" 화면의 지금 할 일(ui-redesign-plan.md §5.4). 회차 상태·일정과 그 회차의 진행 중 주문 건수만 본다.

/** 단계 막대의 칸 이름. */
export const TODAY_STEPS = ['주문받기', '꽃 사기', '포장·준비', '배송', '끝'] as const;

export type TodayStage =
  /** 주문 시작 전 */
  | 'SCHEDULED'
  /** 주문받는 중 */
  | 'OPEN'
  /** 마감 뒤, 경매 시각 전 */
  | 'AUCTION'
  /** 경매 시각 뒤, 준비 시작을 안 누른 주문이 있다 */
  | 'PREPARE'
  /** 모두 준비 시작했고 기사가 아직 출발하지 않았다 */
  | 'READY'
  | 'DELIVERING'
  /** 배송 보류만 남았다 */
  | 'HELD'
  /** 결제 대기만 남았다 */
  | 'PAYMENT'
  /** 취소가 끝나지 않은 주문만 남았다 */
  | 'CANCELLING'
  /** 남은 주문이 없다 — 회차 완료를 누를 차례 */
  | 'FINISHED';

/** 지금까지 온 단계 수(TODAY_STEPS 기준). */
export const TODAY_STAGE_STEP: Record<TodayStage, number> = {
  SCHEDULED: 0,
  OPEN: 1,
  AUCTION: 2,
  PREPARE: 3,
  READY: 3,
  DELIVERING: 4,
  HELD: 4,
  PAYMENT: 4,
  CANCELLING: 4,
  FINISHED: 5,
};

export type TodayRound = Pick<SaleRound, 'id' | 'status' | 'schedule' | 'cancellation'>;

/** 회차 취소를 처리하는 중이거나 처리하다 멈춘 회차. 할 일 카드로 고르지 않고 문제 줄로 보인다. */
export function isRoundCancelling(round: Pick<SaleRound, 'status' | 'cancellation'>): boolean {
  return (
    round.status !== 'CANCELLED' &&
    round.cancellation !== null &&
    round.cancellation.status !== 'COMPLETED'
  );
}

const time = (value: string) => Date.parse(value);

/**
 * 진행 중인 회차를 오늘 화면에 보일 순서로 놓는다. 첫 번째가 할 일 카드다.
 * 남은 주문이 있는 마감 회차(배송이 이른 것부터) → 끝난 마감 회차 → 주문받는 회차(마감이 이른 것부터) → 주문 시작 전 회차.
 * 배송 종료 시각이 지난 회차는 다른 마감 회차 뒤에 둔다. 지난 회차의 보류가 새 회차에서 살 꽃을 가리지 않게 한다.
 */
export function orderTodayRounds<T extends TodayRound>(
  rounds: readonly T[],
  activeOrders: ReadonlyArray<{ roundId?: string | null }>,
  nowMs: number,
): T[] {
  const withOrders = new Set(activeOrders.map((order) => order.roundId));
  const rank = (round: T) => {
    if (round.status === 'CLOSED') {
      return (isDeliveryOver(round, nowMs) ? 2 : 0) + (withOrders.has(round.id) ? 0 : 1);
    }
    return round.status === 'OPEN' ? 4 : 5;
  };
  const due = (round: T) => {
    if (round.status === 'OPEN') return time(round.schedule.orderCloseAt);
    if (round.status === 'SCHEDULED') return time(round.schedule.orderOpenAt);
    return time(round.schedule.deliveryStartAt);
  };
  return rounds
    .filter(
      (round) =>
        (round.status === 'CLOSED' || round.status === 'OPEN' || round.status === 'SCHEDULED') &&
        !isRoundCancelling(round),
    )
    .sort((a, b) => rank(a) - rank(b) || due(a) - due(b));
}

/** 취소가 끝나지 않아 회차를 끝내지 못하게 하는 주문. 배송을 마친 주문의 환불은 회차를 끝내는 데 걸리지 않는다. */
export function blocksRoundEnd(order: Pick<Order, 'status' | 'cancellationProgress'>): boolean {
  const { DONE, CANCELLED } = countRoundOrders([order]).byBucket;
  return isCancellationUnfinished(order) && DONE + CANCELLED === 0;
}

/**
 * 할 일을 정할 때 세는 이 회차 주문. 취소가 끝나지 않은 주문은 포장하거나 보낼 것이 아니므로 counts에서 빼고,
 * 회차를 끝내지 못하게 하는 것만 cancelling으로 따로 센다.
 */
export function countTodayOrders(
  orders: ReadonlyArray<Pick<Order, 'status' | 'cancellationProgress'>>,
): { counts: RoundOrderCounts; cancelling: number } {
  return {
    counts: countRoundOrders(orders.filter((order) => !isCancellationUnfinished(order))),
    cancelling: orders.filter(blocksRoundEnd).length,
  };
}

/** 회차 상태와 진행 중 주문 건수로 지금 단계를 정한다. 진행 중이 아닌 회차는 null. */
export function resolveTodayStage(
  round: Pick<SaleRound, 'status' | 'schedule'>,
  counts: RoundOrderCounts,
  now: number,
  /** 취소가 끝나지 않은 주문 수. 서버는 이 주문이 남아 있으면 회차를 끝내지 않는다. */
  cancelling = 0,
): TodayStage | null {
  if (round.status === 'SCHEDULED') return 'SCHEDULED';
  if (round.status === 'OPEN') return 'OPEN';
  if (round.status !== 'CLOSED') return null;
  const { PAID, PREPARING, DELIVERING, HELD, PAYMENT_PENDING } = counts.byBucket;
  if (PAID > 0) return now < time(round.schedule.auctionAt) ? 'AUCTION' : 'PREPARE';
  if (DELIVERING > 0) return 'DELIVERING';
  if (PREPARING > 0) return 'READY';
  if (HELD > 0) return 'HELD';
  if (PAYMENT_PENDING > 0) return 'PAYMENT';
  if (cancelling > 0) return 'CANCELLING';
  return 'FINISHED';
}

const WEEKDAY = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'long' });
const DAY_TIME = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 예: "목요일" */
export const formatWeekday = (value: string) => WEEKDAY.format(new Date(value));
/**
 * 판매자 화면이 날짜와 시각을 적는 하나의 방법(한국 시간). 예: "10월 2일 (금) 09:00".
 * 회차의 자정 마감이 "오전 12:00"으로 보이지 않게 24시간 표기를 쓴다. 읽지 못하는 값은 "—"다.
 */
export function formatDayTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : DAY_TIME.format(date);
}

const HOUR_MS = 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * HOUR_MS;

/**
 * 자정과 0시대를 손님 화면처럼 전날 밤으로 읽은 말. 예: 월요일 00:00 → "일요일 밤 12시", 00:30 → "일요일 밤 12시 30분".
 * 그 밖의 시각이거나 읽지 못하는 값이면 null.
 */
export function midnightText(value: string): string | null {
  const at = Date.parse(value);
  const kst = new Date(at + KST_OFFSET_MS);
  if (Number.isNaN(at) || kst.getUTCHours() !== 0) return null;
  const minute = kst.getUTCMinutes();
  return `${WEEKDAY.format(at - HOUR_MS)} 밤 12시${minute > 0 ? ` ${minute}분` : ''}`;
}
