import { toDateStrKST } from '@greenhub/shared';
import { timestampMillis } from '../../sale-rounds/sale-round-state.contract';

/**
 * 정산 확정(pending → confirmed) 일정의 한 곳. 확정 작업의 실행 시각·대상 경계와 화면에 알리는
 * "이체할 수 있게 되는 첫날"(사용자 결정 Q77)이 모두 여기서 나온다.
 */
const CONFIRM_HOUR_KST = 4;
export const SETTLEMENT_CONFIRM_CRON = `0 ${CONFIRM_HOUR_KST} * * *`;
export const SETTLEMENT_CONFIRM_TIME_ZONE = 'Asia/Seoul';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;
/** UTC 자정 기준으로 KST 04:00 실행 시각이 놓이는 자리(한국은 서머타임이 없어 하루가 늘 24시간이다). */
const RUN_OFFSET_MS = CONFIRM_HOUR_KST * HOUR_MS - KST_OFFSET_MS;

/** 이 시각보다 먼저 배송 완료된 대기 정산만 확정한다. */
export function confirmCutoff(nowMs: number, delayDays: number): Date {
  return new Date(nowMs - delayDays * DAY_MS);
}

/**
 * 대기 정산이 확정될 수 있는 첫 작업 날(KST, YYYY-MM-DD).
 * 작업은 `settledAt < 실행 시각 - 대기일`만 확정하므로 `settledAt + 대기일`보다 **뒤에 오는** 첫 04:00이다.
 * 04:00에 딱 맞춰 끝난 주문은 다음 날로 본다. 보류가 풀려 그날이 이미 지났으면 지금부터 첫 작업 날이다.
 * 배송 완료 시각이나 대기일을 읽을 수 없으면 null이다.
 */
export function firstConfirmDateKST(
  settledAt: unknown,
  delayDays: number,
  nowMs: number,
): string | null {
  const after = Math.max(timestampMillis(settledAt) + delayDays * DAY_MS, nowMs);
  if (!Number.isFinite(after)) return null;
  const run = (Math.floor((after - RUN_OFFSET_MS) / DAY_MS) + 1) * DAY_MS + RUN_OFFSET_MS;
  return toDateStrKST(new Date(run));
}
