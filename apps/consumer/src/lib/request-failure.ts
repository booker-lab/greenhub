/**
 * 실패한 요청을 손님 문구로 바꾸고 최신 값을 다시 읽게 한다(주문 상세의 취소·구매 확정·재배송비, 배송지 관리).
 *
 * 서버 글과 브라우저 원문은 어떤 것이든 화면에 옮기지 않는다. 한글이어도 내부 상태 이름이나 판매자용 설명일 수 있다.
 * 거절은 대개 화면을 열어 둔 사이 값이 바뀐 것이라, 문구를 고르는 자리에서 늘 함께 다시 읽는다.
 */
import { CONNECTION_UNSTABLE_MESSAGE, isConnectionFailure } from '@/lib/load-error-message';

/** 401. 화면은 스스로 로그인을 다시 확인한다(app/providers.tsx). */
export const SESSION_RECHECK_MESSAGE =
  '로그인을 다시 확인하고 있어요. 잠시 뒤 다시 눌러 주세요.';

export interface RequestFailure {
  /** 응답을 받았으면 그 상태 번호. */
  httpStatus?: number;
  /** 응답을 받지 못했으면 fetch가 던진 오류. */
  error?: unknown;
  /** 그 밖의 실패에 보일 고정 문구. */
  message: string;
  /** 최신 값을 다시 읽는다. */
  reread: () => unknown;
}

/** 화면에 보일 문구를 돌려준다. */
export function settleRequestFailure({
  httpStatus,
  error,
  message,
  reread,
}: RequestFailure): string {
  // 끝난 토큰으로 다시 읽으면 또 거절돼 보던 내용이 사라진다. 새 토큰을 받으면 조회 훅이 스스로 다시 읽는다.
  if (httpStatus === 401) return SESSION_RECHECK_MESSAGE;
  void reread();
  return isConnectionFailure(error) ? CONNECTION_UNSTABLE_MESSAGE : message;
}
