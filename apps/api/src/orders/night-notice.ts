import { DAY_MS, HOUR_MS, kstDayStartMillis, kstHour } from '../common/kst-clock';
import type { OrderStatus } from './dto/update-status.dto';

// 밤 시간 고객 알림(2026-12-25 사용자 결정). 서울 21:00~07:00에는 배송 시작 알림을 보내지 않고,
// 배송 완료 알림은 아침 7시부터 도는 감시 작업이 보낸다. 배송 보류와 그 밖의 알림은 바로 보낸다.
export const NIGHT_NOTICE_START_HOUR = 21;
export const NIGHT_NOTICE_END_HOUR = 7;

// 완료 시각은 상태를 저장하기 전에 정해져 알림 판단보다 조금 이르다. 21:00을 막 넘길 때 빠지지 않게 앞을 넓힌다.
const NIGHT_START_MARGIN_MS = 10 * 60_000;

export function isNightNoticeTime(nowMs: number): boolean {
  const hour = kstHour(nowMs);
  return hour >= NIGHT_NOTICE_START_HOUR || hour < NIGHT_NOTICE_END_HOUR;
}

/** 그 시각이 든 밤, 낮이면 방금 지난 밤의 시작(앞 여유 포함)과 끝(ms). */
export function recentNight(nowMs: number): { start: number; end: number } {
  const dayStart = kstDayStartMillis(nowMs);
  const day = kstHour(nowMs) >= NIGHT_NOTICE_START_HOUR ? dayStart + DAY_MS : dayStart;
  return {
    start: day - DAY_MS + NIGHT_NOTICE_START_HOUR * HOUR_MS - NIGHT_START_MARGIN_MS,
    end: day + NIGHT_NOTICE_END_HOUR * HOUR_MS,
  };
}

/** 밤 시간 규칙을 따르는 주문. 공동구매(참여자 묶음 알림)와 거점 수령 주문은 예전 그대로 둔다. */
export function followsNightNoticeRule(order: Record<string, unknown>): boolean {
  return order['saleType'] !== 'group' && order['deliveryMethod'] !== 'hub';
}

/**
 * 지금 보내지 않을 전이 알림인지.
 * - `skip`: 배송 시작·재배송 시작. 나중에도 보내지 않는다.
 * - `morning`: 배송 완료. 아침 감시 작업이 같은 멱등 키로 보낸다. 이 밤에 끝난 배송만 미룬다
 *   (낮에 끝난 배송을 밤에 다시 처리하는 경우는 아침 작업이 찾지 못하므로 바로 보낸다).
 */
export function nightNoticeDecision(
  order: Record<string, unknown>,
  to: OrderStatus,
  deliveredAtMs: number,
  nowMs: number,
): 'send' | 'skip' | 'morning' {
  if (!isNightNoticeTime(nowMs) || !followsNightNoticeRule(order)) return 'send';
  if (to === 'DELIVERING') return 'skip';
  if (to !== 'DELIVERED') return 'send';
  return Number.isFinite(deliveredAtMs) && deliveredAtMs < recentNight(nowMs).start
    ? 'send'
    : 'morning';
}
