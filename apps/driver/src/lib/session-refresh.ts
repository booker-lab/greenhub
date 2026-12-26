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
 *    비로그인으로 바꾸지 않고(약한 전파) 20초 뒤 한 번 더 확인하며, 새 토큰을 받았을 때만 화면 세션을 갱신한다.
 */

/** 세션 다시 확인 주기. API 토큰 1시간·jwt callback 갱신 기준 55분 사이에 여러 번 들어간다. */
export const SESSION_KEEPALIVE_INTERVAL_MS = 120_000;

/**
 * 확인이 실패했을 때 한 번 더 확인하기까지의 시간. 서버가 토큰을 회전했는데 그 응답만 잃었으면 다음 확인은
 * 직전 refresh token을 보낸다. 서버는 회전 뒤 60초까지만 그 토큰을 받으므로(docs/specs/api/auth.md) 확인
 * 주기(2분)를 기다리지 않는다. 대기 한도(15초)를 다 쓴 뒤 다시 확인해도 60초 안이다.
 */
export const SESSION_KEEPALIVE_RETRY_MS = 20_000;

/** 세션 다시 받기 대기 한도. 조회 시간 제한(api-timeout.ts API_READ_TIMEOUT_MS)과 같다. */
export const SESSION_REFRESH_TIMEOUT_MS = 15_000;

function usableAccessToken(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** task 결과를 기한 안에 받는다. 실패·기한 초과는 null이다(던지지 않는다). */
async function settleWithin(task: () => Promise<unknown>, timeoutMs: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(task), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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

/** 토큰을 갱신할 때(Auth.js jwt callback 기준)가 지났는가. 갱신에 성공했으면 만료 시각이 늘어 false다. */
export function isAccessTokenRefreshOverdue(accessTokenExpires: unknown, now: number): boolean {
  return typeof accessTokenExpires === 'number' && now >= accessTokenExpires;
}

/**
 * 세션 확인 응답에서 쓸 토큰. 서버가 토큰을 바꾼 응답을 Auth.js가 잃으면 옛 토큰이 든 세션이 정상 응답으로
 * 온다. 만료 시각이 늘지 않은(refreshOverdue) 세션은 실패로 보아 회전 유예 안에 한 번 더 확인하게 한다.
 */
export function probedAccessToken(
  user: { accessToken?: string; refreshOverdue?: boolean } | null | undefined,
): string | null {
  return user && user.refreshOverdue !== true ? usableAccessToken(user.accessToken) : null;
}

/** 다시 확인한 세션의 토큰이 화면 세션과 다를 때만 화면 세션을 갱신한다. */
export function shouldSyncSessionAccessToken(
  probed: unknown,
  current: string | null | undefined,
): boolean {
  const token = usableAccessToken(probed);
  return token !== null && token !== current;
}

let requestActiveRecheck: (() => void) | null = null;

/**
 * 세션을 직접 받은 곳(사진 대기열)이 쓸 토큰을 얻지 못했을 때(probedAccessToken이 null) 부른다. 켜져 있는 세션 유지가
 * SESSION_KEEPALIVE_RETRY_MS 뒤 한 번 확인한다. 이미 예약했거나 이번 주기에 했으면 더 하지 않는다.
 */
export function requestSessionRecheck(): void {
  requestActiveRecheck?.();
}

/**
 * 주기적으로 세션을 다시 확인한다. 확인이 끝나기 전에는 다음 확인을 겹쳐 보내지 않고,
 * 실패·기한 초과·빈 토큰이면 화면 세션은 그대로 두고 SESSION_KEEPALIVE_RETRY_MS 뒤 한 번만 더 확인한다
 * (그것도 실패하면 다음 주기를 기다린다). 화면을 연 세션이 이미 갱신할 때를 넘겼으면(refreshOverdue: 화면 요청이
 * 회전 응답을 잃었을 수 있다) 시작한 뒤에도 같은 간격으로 한 번 확인한다. 돌려준 함수를 부르면 멈춘다.
 *
 * 화면이 숨어 있으면(isHidden) 주기 확인을 건너뛰어 휴대폰을 깨우지 않는다. 다시 보이게 되면
 * (subscribeVisible) 즉시 한 번 확인한다. 명령(PATCH)은 401을 다시 보내지 않으므로, 오래 숨어
 * 있다 돌아온 직후 누르는 명령이 만료 토큰으로 나가지 않게 복귀 확인이 먼저 토큰을 갱신한다.
 */
export function startSessionKeepAlive(args: {
  probeAccessToken: () => Promise<unknown>;
  currentAccessToken: () => string | null | undefined;
  syncSession: () => void;
  intervalMs?: number;
  probeTimeoutMs?: number;
  /** 시작할 때 화면 세션이 갱신할 때를 넘겼는지. */
  refreshOverdue?: boolean;
  /** 화면이 숨어 있는지. 생략하면 항상 보이는 것으로 본다. */
  isHidden?: () => boolean;
  /** 화면이 다시 보일 때 부를 함수를 등록하고, 등록을 푸는 함수를 돌려준다. */
  subscribeVisible?: (onVisible: () => void) => () => void;
}): () => void {
  let probing = false;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  // 재확인은 주기마다 한 번이다. 주기·복귀 확인을 새로 하거나 확인에 성공하면 다시 할 수 있다.
  let rechecked = false;
  const scheduleRecheck = () => {
    if (stopped || rechecked) return;
    rechecked = true;
    retryTimer = setTimeout(() => probe(false), SESSION_KEEPALIVE_RETRY_MS);
  };
  const probe = (retryOnFailure: boolean) => {
    if (stopped || probing) return;
    probing = true;
    clearTimeout(retryTimer);
    if (retryOnFailure) rechecked = false;
    void settleWithin(args.probeAccessToken, args.probeTimeoutMs ?? SESSION_REFRESH_TIMEOUT_MS)
      .then((probed) => {
        if (stopped) return;
        if (usableAccessToken(probed) === null) {
          // 화면이 숨어 있어도 다시 확인한다. 잃은 회전 응답은 유예 안에서만 되찾을 수 있다.
          if (retryOnFailure) scheduleRecheck();
          return;
        }
        rechecked = false;
        if (shouldSyncSessionAccessToken(probed, args.currentAccessToken())) args.syncSession();
      })
      .catch(() => undefined)
      .finally(() => {
        probing = false;
      });
  };
  if (args.refreshOverdue) scheduleRecheck();
  requestActiveRecheck = scheduleRecheck;
  const timer = setInterval(() => {
    if (args.isHidden?.()) return;
    probe(true);
  }, args.intervalMs ?? SESSION_KEEPALIVE_INTERVAL_MS);
  const unsubscribeVisible = args.subscribeVisible?.(() => probe(true));
  return () => {
    stopped = true;
    if (requestActiveRecheck === scheduleRecheck) requestActiveRecheck = null;
    clearInterval(timer);
    clearTimeout(retryTimer);
    unsubscribeVisible?.();
  };
}
