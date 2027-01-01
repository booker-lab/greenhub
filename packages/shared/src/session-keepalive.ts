/**
 * 로그인한 화면의 세션(API 토큰) 미리 갱신. 소비자·판매자·기사 앱 공용 (DOM·next-auth 없음).
 *
 * API 토큰은 1시간이면 만료되고, Auth.js jwt callback(각 앱 auth.ts)은 세션을 다시 받을 때만 토큰을 갱신한다
 * (55분 기준). 화면은 기억해 둔 토큰으로 API를 부르므로, 앱을 켜 둔 동안 2분마다 세션을 다시 확인해 토큰을 미리
 * 갱신하게 한다. 확인이 실패해도 세션을 비로그인으로 바꾸지 않고(약한 전파) 15초 간격으로 세 번까지 더
 * 확인하며, 연결이 돌아오면 바로 확인한다. 새 토큰을 받았을 때만 화면 세션을 갱신한다.
 */

/** 세션 다시 확인 주기. API 토큰 1시간·jwt callback 갱신 기준 55분 사이에 여러 번 들어간다. */
export const SESSION_KEEPALIVE_INTERVAL_MS = 120_000;

/**
 * 실패한 확인을 시작한 때부터 다시 확인하기까지의 시간. 서버가 토큰을 회전했는데 그 응답만 잃었으면 다음 확인은
 * 직전 refresh token을 보낸다. 서버는 회전 뒤 60초까지만 그 토큰을 받으므로(docs/specs/api/auth.md) 확인
 * 주기(2분)를 기다리지 않는다. 확인마다 대기 한도(15초)를 다 써도 세 번 모두 60초 안에 시작한다.
 */
export const SESSION_KEEPALIVE_RETRY_MS = 15_000;

/** 확인이 이어서 실패할 때 다음 주기 전에 다시 확인하는 최대 횟수. */
export const SESSION_KEEPALIVE_RETRY_MAX = 3;

/** 대기 한도를 다 쓴 확인 바로 뒤에 두는 가장 짧은 간격. */
const SESSION_KEEPALIVE_RETRY_MIN_DELAY_MS = 1_000;

/** 세션 다시 받기 대기 한도. */
export const SESSION_PROBE_TIMEOUT_MS = 15_000;

/** 쓸 수 있는 토큰이면 그대로, 아니면 null. */
export function usableAccessToken(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** task 결과를 기한 안에 받는다. 실패·기한 초과는 null이다(던지지 않는다). */
export async function settleWithin(
  task: () => Promise<unknown>,
  timeoutMs: number,
): Promise<unknown> {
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

function subscribeBrowserOnline(onOnline: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('online', onOnline);
  return () => window.removeEventListener('online', onOnline);
}

/**
 * 주기적으로 세션을 다시 확인한다. 확인이 끝나기 전에는 다음 확인을 겹쳐 보내지 않고,
 * 실패·기한 초과·빈 토큰이면 화면 세션은 그대로 두고 SESSION_KEEPALIVE_RETRY_MS 간격으로
 * SESSION_KEEPALIVE_RETRY_MAX번까지 더 확인한다(모두 실패하면 다음 주기를 기다린다). 실패한 동안 연결이 돌아오면
 * (subscribeOnline) 바로 확인한다. 성공했으면 연결 알림에 확인하지 않아 정상일 때 요청 수는 주기 그대로다.
 * 화면을 연 세션이 이미 갱신할 때를 넘겼으면(refreshOverdue: 화면 요청이 회전 응답을 잃었을 수 있다) 시작한 뒤에도
 * 같은 재확인을 한다. stop을 부르면 멈춘다.
 * requestRecheck는 세션을 직접 받은 곳이 쓸 토큰을 얻지 못했을 때 같은 재확인을 청한다. 이미 예약했거나 확인하는
 * 중이거나 이번 주기의 횟수를 다 썼으면 더 하지 않는다.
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
  /** 연결이 돌아올 때 부를 함수를 등록하고, 등록을 푸는 함수를 돌려준다. 생략하면 브라우저의 online을 듣는다. */
  subscribeOnline?: (onOnline: () => void) => () => void;
}): { stop: () => void; requestRecheck: () => void } {
  let probing = false;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  // 이번 주기에 한 재확인 수. 주기·복귀 확인을 새로 하거나 확인에 성공하면 처음부터 센다.
  let rechecks = 0;
  // 마지막 확인이 실패해 쓸 토큰을 아직 받지 못했는가. 이때만 연결 알림에 확인한다.
  let failing = false;
  const scheduleRecheck = (delayMs: number) => {
    failing = true;
    if (stopped || retryTimer !== undefined || rechecks >= SESSION_KEEPALIVE_RETRY_MAX) return;
    retryTimer = setTimeout(() => {
      rechecks += 1;
      probe();
    }, delayMs);
  };
  const probe = () => {
    if (stopped || probing) return;
    probing = true;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    const startedAt = Date.now();
    void settleWithin(args.probeAccessToken, args.probeTimeoutMs ?? SESSION_PROBE_TIMEOUT_MS)
      .then((probed) => {
        if (stopped) return;
        if (usableAccessToken(probed) === null) {
          // 화면이 숨어 있어도 다시 확인한다. 잃은 회전 응답은 유예 안에서만 되찾을 수 있다.
          const elapsed = Date.now() - startedAt;
          scheduleRecheck(
            Math.max(SESSION_KEEPALIVE_RETRY_MIN_DELAY_MS, SESSION_KEEPALIVE_RETRY_MS - elapsed),
          );
          return;
        }
        rechecks = 0;
        failing = false;
        if (shouldSyncSessionAccessToken(probed, args.currentAccessToken())) args.syncSession();
      })
      .catch(() => undefined)
      .finally(() => {
        probing = false;
      });
  };
  const probeFresh = () => {
    if (!probing) rechecks = 0;
    probe();
  };
  if (args.refreshOverdue) scheduleRecheck(SESSION_KEEPALIVE_RETRY_MS);
  const timer = setInterval(() => {
    if (args.isHidden?.()) return;
    probeFresh();
  }, args.intervalMs ?? SESSION_KEEPALIVE_INTERVAL_MS);
  const unsubscribeVisible = args.subscribeVisible?.(probeFresh);
  const unsubscribeOnline = (args.subscribeOnline ?? subscribeBrowserOnline)(() => {
    if (failing) probe();
  });
  return {
    stop: () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(retryTimer);
      unsubscribeVisible?.();
      unsubscribeOnline();
    },
    requestRecheck: () => {
      if (!probing) scheduleRecheck(SESSION_KEEPALIVE_RETRY_MS);
    },
  };
}
