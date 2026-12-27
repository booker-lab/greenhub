import {
  settleWithin,
  startSessionKeepAlive as startSharedSessionKeepAlive,
  usableAccessToken,
} from '@greenhub/shared';

/**
 * 기사 앱 세션(API 토큰) 갱신의 순수 판단 (DOM·next-auth 없음, node:test로 검증).
 *
 * API 토큰은 1시간이면 만료되고, Auth.js jwt callback(auth.ts)은 세션을 다시 받을 때만 토큰을
 * 갱신한다. 화면은 기억해 둔 토큰으로 API를 부르므로, 세션을 다시 받지 않은 채 앱을 오래 켜 두면
 * 만료된 토큰을 보내 401이 나고 "로그인이 필요합니다"에 막힌다.
 *
 * 1) 조회(GET)는 401이면 세션을 한 번 다시 받아 새 토큰으로 같은 조회를 한 번만 다시 보낸다.
 *    명령(PATCH·POST)은 절대 다시 보내지 않는다. 명령은 응답이 불확실하면 상태를 다시 조회해
 *    수렴한다(#379).
 * 2) 앱을 켜 둔 동안 2분마다 세션을 다시 확인해 jwt callback이 토큰을 미리 갱신하게 한다.
 *    화면이 숨어 있는 동안은 건너뛰고 다시 보이면 즉시 한 번 확인한다. 확인이 실패해도 세션을
 *    비로그인으로 바꾸지 않고(약한 전파) 15초 간격으로 세 번까지 더 확인하며, 연결이 돌아오면 바로 확인한다.
 *    새 토큰을 받았을 때만 화면 세션을 갱신한다.
 *    이 부분은 세 앱 공용이다(packages/shared/src/session-keepalive.ts).
 */

export {
  isAccessTokenRefreshOverdue,
  probedAccessToken,
  SESSION_KEEPALIVE_INTERVAL_MS,
  SESSION_KEEPALIVE_RETRY_MAX,
  SESSION_KEEPALIVE_RETRY_MS,
  shouldSyncSessionAccessToken,
} from '@greenhub/shared';

/** 세션 다시 받기 대기 한도. 조회 시간 제한(api-timeout.ts API_READ_TIMEOUT_MS)과 같다. */
export const SESSION_REFRESH_TIMEOUT_MS = 15_000;

/**
 * 조회 1회. 401이면 refreshAccessToken으로 세션을 한 번 다시 받아, 쓸 수 있는 토큰이면 같은
 * 조회를 그 토큰으로 한 번만 다시 보낸다. 다시 받지 못했으면 처음 401 응답을 그대로 돌려준다.
 * 401이 아닌 응답과 네트워크 오류는 손대지 않는다.
 */
export async function retryReadOnceOnUnauthorized(args: {
  read: (token: string) => Promise<Response>;
  token: string;
  refreshAccessToken: () => Promise<unknown>;
  refreshTimeoutMs?: number;
}): Promise<Response> {
  const first = await args.read(args.token);
  if (first.status !== 401) return first;
  const refreshed = usableAccessToken(
    await settleWithin(
      args.refreshAccessToken,
      args.refreshTimeoutMs ?? SESSION_REFRESH_TIMEOUT_MS,
    ),
  );
  if (!refreshed) return first;
  return args.read(refreshed);
}

let requestActiveRecheck: (() => void) | null = null;

/**
 * 세션을 직접 받은 곳(사진 대기열)이 쓸 토큰을 얻지 못했을 때(probedAccessToken이 null) 부른다. 켜져 있는 세션 유지가
 * SESSION_KEEPALIVE_RETRY_MS 뒤부터 확인한다. 이미 예약했거나 이번 주기의 횟수를 다 썼으면 더 하지 않는다.
 */
export function requestSessionRecheck(): void {
  requestActiveRecheck?.();
}

/** 공용 세션 유지를 켜고, 켜져 있는 동안 requestSessionRecheck가 그 재확인을 청하게 한다. 돌려준 함수를 부르면 멈춘다. */
export function startSessionKeepAlive(
  args: Parameters<typeof startSharedSessionKeepAlive>[0],
): () => void {
  const { stop, requestRecheck } = startSharedSessionKeepAlive(args);
  requestActiveRecheck = requestRecheck;
  return () => {
    if (requestActiveRecheck === requestRecheck) requestActiveRecheck = null;
    stop();
  };
}
