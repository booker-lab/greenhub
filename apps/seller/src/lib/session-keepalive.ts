/**
 * 판매자 앱 세션(API 토큰) 미리 갱신 (DOM·next-auth 없음, vitest로 검증).
 *
 * API 토큰은 1시간이면 만료되고, Auth.js jwt callback(auth.ts)은 세션을 다시 받을 때만 토큰을
 * 갱신한다(55분 기준). 화면은 기억해 둔 토큰으로 API를 부르므로, 주문·준비 화면을 켜 둔 채
 * 세션을 다시 받지 않으면 만료된 토큰을 보내 상태 변경이 401로 실패한다.
 *
 * 앱을 켜 둔 동안 2분마다 세션을 다시 확인해 jwt callback이 토큰을 미리 갱신하게 한다.
 * 탭이 숨겨져 있으면 주기 확인을 건너뛰고, 다시 보이게 되면 즉시 1회 확인한다.
 * 확인이 실패해도 세션을 비로그인으로 바꾸지 않고(약한 전파) 20초 뒤 한 번 더 확인하며, 새 토큰을
 * 받았을 때만 화면 세션을 갱신한다. 기사 앱 lib/session-refresh.ts와 같은 규칙이다.
 */

/** 세션 다시 확인 주기. API 토큰 1시간·jwt callback 갱신 기준 55분 사이에 여러 번 들어간다. */
export const SESSION_KEEPALIVE_INTERVAL_MS = 120_000;

/**
 * 확인이 실패했을 때 한 번 더 확인하기까지의 시간. 서버가 토큰을 회전했는데 그 응답만 잃었으면 다음 확인은
 * 직전 refresh token을 보낸다. 서버는 회전 뒤 60초까지만 그 토큰을 받고, 그 뒤에는 재사용으로 보아 그 사용자의
 * 모든 세션을 끊는다(docs/specs/api/auth.md). 그래서 확인 주기(2분)를 기다리지 않는다.
 */
export const SESSION_KEEPALIVE_RETRY_MS = 20_000;

/** 세션 다시 받기 대기 한도. */
export const SESSION_PROBE_TIMEOUT_MS = 15_000;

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

/**
 * 주기적으로 세션을 다시 확인한다. 확인이 끝나기 전에는 다음 확인을 겹쳐 보내지 않고,
 * 실패·기한 초과·빈 토큰이면 화면 세션은 그대로 두고 SESSION_KEEPALIVE_RETRY_MS 뒤 한 번만 더 확인한다(그것도
 * 실패하면 다음 주기를 기다린다). 화면을 연 세션이 이미 갱신할 때를 넘겼으면(refreshOverdue: 화면 요청이 회전
 * 응답을 잃었을 수 있다) 시작한 뒤에도 같은 간격으로 한 번 확인한다. 돌려준 함수를 부르면 멈춘다.
 *
 * isHidden이 true를 돌려주는 동안(숨은 탭)은 주기 확인을 건너뛴다. subscribeVisibilityChange로
 * 보이기 상태 변화를 알려 주면, 다시 보이게 된 순간 즉시 1회 확인한다.
 */
export function startSessionKeepAlive(args: {
  probeAccessToken: () => Promise<unknown>;
  currentAccessToken: () => string | null | undefined;
  syncSession: () => void;
  /** 시작할 때 화면 세션이 갱신할 때를 넘겼는지. */
  refreshOverdue?: boolean;
  isHidden?: () => boolean;
  subscribeVisibilityChange?: (onChange: () => void) => () => void;
  intervalMs?: number;
  probeTimeoutMs?: number;
}): () => void {
  let probing = false;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const isHidden = () => args.isHidden?.() === true;
  const scheduleRetry = () => {
    retryTimer = setTimeout(() => probe(false), SESSION_KEEPALIVE_RETRY_MS);
  };
  const probe = (retryOnFailure: boolean) => {
    if (stopped || probing) return;
    probing = true;
    clearTimeout(retryTimer);
    void settleWithin(args.probeAccessToken, args.probeTimeoutMs ?? SESSION_PROBE_TIMEOUT_MS)
      .then((probed) => {
        if (stopped) return;
        if (usableAccessToken(probed) === null) {
          // 탭이 숨어 있어도 다시 확인한다. 잃은 회전 응답은 유예 안에서만 되찾을 수 있다.
          if (retryOnFailure) scheduleRetry();
          return;
        }
        if (shouldSyncSessionAccessToken(probed, args.currentAccessToken())) args.syncSession();
      })
      .catch(() => undefined)
      .finally(() => {
        probing = false;
      });
  };
  if (args.refreshOverdue) scheduleRetry();
  const timer = setInterval(() => {
    if (isHidden()) return;
    probe(true);
  }, args.intervalMs ?? SESSION_KEEPALIVE_INTERVAL_MS);
  const unsubscribe = args.subscribeVisibilityChange?.(() => {
    if (!isHidden()) probe(true);
  });
  return () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(retryTimer);
    unsubscribe?.();
  };
}
