const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * 접수된 알림톡의 실제 결과를 묻는 시각(보낸 때부터). 대부분 첫 조회에서 끝난다. 대체문자 발송 번호는 실패
 * 판정보다 늦게 붙을 수 있어 첫 조회를 10분 뒤에 한다. 알리고는 최종 결과가 24시간까지 늦을 수 있다고 하므로
 * 마지막 조회는 그 뒤에 한다. 중계 서버 사용량을 아끼려 모두 네 번만 묻는다.
 */
export const ALIMTALK_RESULT_CHECK_DELAYS_MS: readonly number[] = [
  10 * MINUTE,
  1 * HOUR,
  6 * HOUR,
  26 * HOUR,
];

export type AlimtalkResultCheck = {
  /** PENDING이면 아직 물어볼 것이 남았다. 나머지는 끝난 상태다. */
  status: 'PENDING' | 'DELIVERED' | 'SMS_FALLBACK' | 'FAILED' | 'UNCONFIRMED';
  attempts: number;
  sentAtMs: number;
  nextAtMs: number;
};

/** 알림톡으로 접수되고 메시지 ID가 있을 때만 결과를 물을 수 있다. */
export function newAlimtalkResultCheck(input: {
  accepted: boolean;
  channel: string;
  providerReceipt: string | null;
  nowMs: number;
}): AlimtalkResultCheck | null {
  if (!input.accepted || input.channel !== 'alimtalk' || !input.providerReceipt) return null;
  return {
    status: 'PENDING',
    attempts: 0,
    sentAtMs: input.nowMs,
    nextAtMs: input.nowMs + ALIMTALK_RESULT_CHECK_DELAYS_MS[0],
  };
}
