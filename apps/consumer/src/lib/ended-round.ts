import type { SaleRound } from '@greenhub/shared';
import {
  formatRoundMonthDay,
  formatRoundTime,
  type RoundPhase,
  roundPhase,
} from '@/lib/round-schedule-label';

// 끝난 회차에 머문 손님(지난 장바구니·예전 상품 주소)을 지금 회차로 이어 주는 판정과 문구.
// 회차의 때는 roundPhase 하나로 정한다.

type RoundSource = Pick<SaleRound, 'id' | 'status' | 'schedule' | 'closeReason'>;

const KNOWN_STATUSES = new Set<unknown>(['SCHEDULED', 'OPEN', 'CLOSED', 'COMPLETED', 'CANCELLED']);

/**
 * 주문이 끝나 다시 살 수 없는 회차라고 확신할 수 있는지. 장바구니를 비우는 판정이라 roundPhase보다 엄격하다.
 * 상태나 마감 시각을 읽을 수 없거나, 마감 시각 전에 닫힌 까닭을 모르면(자리가 찬 것일 수 있다) 끝난 것으로 보지 않는다.
 */
export function isRoundEnded(round: Omit<RoundSource, 'id'>, nowMillis: number): boolean {
  const closeAt: unknown = round.schedule?.orderCloseAt;
  const closeMillis = typeof closeAt === 'string' ? Date.parse(closeAt) : Number.NaN;
  if (!KNOWN_STATUSES.has(round.status) || !Number.isFinite(closeMillis)) return false;
  if (
    round.status === 'CLOSED' &&
    closeMillis > nowMillis &&
    round.closeReason !== 'SCHEDULE_ENDED' &&
    round.closeReason !== 'MANUAL'
  ) {
    return false;
  }
  const phase = roundPhase(round, nowMillis);
  return phase === 'closed' || phase === 'delivered';
}

/**
 * 끝난 회차의 상품을 파는 회차. 주문받는 회차 → 가장 먼저 열릴 회차 → 자리가 모두 찬 회차(자리가 나면 다시 열린다) 순이다. 없으면 null.
 * accepts는 그 상품이 있는 회차인지 답한다.
 */
export function findSellingRound<T extends RoundSource>(
  rounds: readonly T[],
  endedRoundId: string,
  nowMillis: number,
  accepts: (round: T) => boolean,
): T | null {
  const others = rounds.filter((round) => round.id !== endedRoundId && accepts(round));
  const inPhase = (phase: RoundPhase) =>
    others.filter((round) => roundPhase(round, nowMillis) === phase);
  const openAt = (round: T) => Date.parse(round.schedule.orderOpenAt);
  return (
    inPhase('open')[0] ??
    inPhase('scheduled').sort((a, b) => openAt(a) - openAt(b))[0] ??
    inPhase('full')[0] ??
    null
  );
}

/**
 * 지난 장바구니를 비우고 갈 회차. 비우면 홈으로 가므로 홈이 보이는 회차(useSaleRounds의 currentRound)만 말한다.
 * 그 회차가 담긴 회차이거나 이미 끝났으면 null.
 */
export function roundAfterPastCart<T extends RoundSource>(
  homeRound: T | null,
  endedRoundId: string,
  nowMillis: number,
): T | null {
  if (!homeRound || homeRound.id === endedRoundId) return null;
  const phase = roundPhase(homeRound, nowMillis);
  return phase === 'closed' || phase === 'delivered' ? null : homeRound;
}

/** 줄이 바뀔 때 "1월 28일(목)", "오전 10시", "배송 회차"가 갈라지지 않게 잇는다. */
function keepTogether(text: string): string {
  return text.replace('(', '\u2060(').replace(/(월|오전|오후|밤|배송) /g, '$1\u00a0');
}

/** 예: "2월 2일 배송 회차". 배송일을 읽지 못하면 "새 회차". */
function deliveryRoundName(round: Pick<SaleRound, 'schedule'>): string {
  const day = formatRoundMonthDay(round.schedule.deliveryEndAt);
  return day ? keepTogether(`${day} 배송 회차`) : '새 회차';
}

/**
 * 아직 열리지 않은 회차면 여는 때. 예: "2월 2일 배송 회차가 1월 28일(목) 오전 10시에 열려요". 주문받는 중이면 null.
 * 서버가 아직 열지 않았는데 시각이 지났으면(또는 읽지 못하면) "곧"이라고 한다.
 */
function openingNotice(round: Omit<RoundSource, 'id'>, nowMillis: number): string | null {
  if (roundPhase(round, nowMillis) !== 'scheduled') return null;
  const { orderOpenAt } = round.schedule;
  const time = Date.parse(orderOpenAt) > nowMillis ? formatRoundTime(orderOpenAt) : null;
  return `${deliveryRoundName(round)}가 ${time ? `${keepTogether(time)}에` : '곧'} 열려요`;
}

/** 자리가 모두 찬 회차면 그 말. 예: "2월 2일 배송 회차는 지금 자리가 모두 찼어요". 아니면 null. */
function fullNotice(round: Omit<RoundSource, 'id'>, nowMillis: number): string | null {
  return roundPhase(round, nowMillis) === 'full'
    ? `${deliveryRoundName(round)}는 지금 자리가 모두 찼어요`
    : null;
}

/** 같은 상품을 파는 회차 안내. 예: "지금 2월 2일 배송 회차에서 팔고 있어요". */
export function productSellingNotice(round: Omit<RoundSource, 'id'>, nowMillis: number): string {
  return (
    openingNotice(round, nowMillis) ??
    fullNotice(round, nowMillis) ??
    `지금 ${deliveryRoundName(round)}에서 팔고 있어요`
  );
}

/** 지난 장바구니에서 갈 회차 안내. 담은 상품이 그 회차에도 있다고 읽히지 않게 쓴다. */
export function roundSellingNotice(round: Omit<RoundSource, 'id'>, nowMillis: number): string {
  const full = fullNotice(round, nowMillis);
  if (full) return `${full}. 자리가\u00a0나면 다시 열려요`;
  return openingNotice(round, nowMillis) ?? `지금은 ${deliveryRoundName(round)} 주문을 받고 있어요`;
}

export const PAST_ROUND_CART_TITLE = '지난 회차에 담은 상품이에요';
export const PAST_ROUND_CART_ACTION = '비우고 이번 회차 보기';
/** 새 회차 상품을 담으면서 끝난 회차 상품을 비웠을 때의 알림. */
export const PAST_ROUND_CLEARED_NOTICE = '지난 회차 상품은 비웠어요';
