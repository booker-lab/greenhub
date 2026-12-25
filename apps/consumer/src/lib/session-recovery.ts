/**
 * 화면이 쓰는 로그인 상태의 판정과 되살리기 (React·next-auth 없음).
 *
 * next-auth의 SessionProvider는 세션 조회가 실패해도(네트워크 오류·5xx) 빈 세션을 받은 것과 똑같이 비로그인으로
 * 바꾸고 다시 묻지 않는다. 그러면 로그인한 손님도 새로고침하기 전까지 로그아웃된 것처럼 보인다. 그래서 세션 조회의
 * 응답을 직접 보고, 정상인 빈 응답만 비로그인으로 판정하며, 첫 조회가 실패했으면 잠시 다시 확인한다.
 */

const SESSION_PATH = '/api/auth/session';

/** 세션 조회 대기 한도. */
export const SESSION_READ_TIMEOUT_MS = 15_000;

/**
 * 첫 조회가 실패했을 때 다시 확인하는 간격. 서버가 토큰을 갱신했는데 그 응답만 잃었으면 60초 안에 다시 물어야
 * 되찾으므로(docs/specs/api/auth.md) 그 안에 모두 시작한다.
 */
export const SESSION_RECOVERY_DELAYS_MS = [1_000, 3_000, 7_000, 15_000, 30_000];

export type SessionRead<S> =
  | { kind: 'session'; session: S }
  /** 서버가 정상으로 답했고 세션이 없다(손님·끝난 세션). */
  | { kind: 'empty' }
  /** 네트워크 오류·5xx·시간 초과·읽을 수 없는 응답. 로그인 여부를 모른다. */
  | { kind: 'failed' };

export type SessionView<S> =
  | { status: 'unread' | 'recovering' | 'unauthenticated'; session: null }
  | { status: 'authenticated'; session: S };

export const UNREAD_SESSION: SessionView<never> = { status: 'unread', session: null };

function sameUser(a: { user?: unknown }, b: { user?: unknown }): boolean {
  return JSON.stringify(a.user) === JSON.stringify(b.user);
}

/**
 * 세션 조회 결과로 화면의 로그인 상태를 정한다. 실패는 아는 상태를 바꾸지 않는다.
 * 사용자 정보가 그대로면 같은 객체를 돌려줘, 주기 확인마다 화면이 다시 그려지지 않게 한다.
 */
export function nextSessionView<S extends { user?: unknown }>(
  view: SessionView<S>,
  read: SessionRead<S>,
): SessionView<S> {
  switch (read.kind) {
    case 'session':
      return view.status === 'authenticated' && sameUser(view.session, read.session)
        ? view
        : { status: 'authenticated', session: read.session };
    case 'empty':
      return view.status === 'unauthenticated'
        ? view
        : { status: 'unauthenticated', session: null };
    case 'failed':
      return view.status === 'unread' ? { status: 'recovering', session: null } : view;
  }
}

async function classify<S>(response: Response): Promise<SessionRead<S>> {
  if (!response.ok) return { kind: 'failed' };
  try {
    const body: unknown = await response.clone().json();
    const signedIn = typeof body === 'object' && body !== null && 'user' in body && !!body.user;
    return signedIn ? { kind: 'session', session: body as S } : { kind: 'empty' };
  } catch {
    return { kind: 'failed' };
  }
}

interface FetchTarget {
  fetch: typeof fetch;
  location: { origin: string };
}

/**
 * 이 창의 세션 조회를 지켜보고 결과를 알린다. 부른 쪽(next-auth)이 응답을 받기 전에 알린다.
 *
 * - 조회(GET)에는 대기 한도를 둔다. next-auth는 한도 없이 기다린다.
 * - 갱신 요청(POST)은 세션을 받았을 때만 알린다. 끝난 세션은 거절 재확인(recheckSessionAfterRejection)이 가린다.
 * - 먼저 보낸 조회가 늦게 끝나면 버려, 로그아웃 뒤에 옛 세션이 되살아나지 않게 한다.
 */
export function watchSessionReads<S>({
  target,
  onRead,
  timeoutMs = SESSION_READ_TIMEOUT_MS,
}: {
  target: FetchTarget;
  onRead: (read: SessionRead<S>) => void;
  timeoutMs?: number;
}): () => void {
  const original = target.fetch;
  let stopped = false;
  let started = 0;
  let answered = 0;

  const isSessionRequest = (input: RequestInfo | URL): boolean => {
    if (typeof input !== 'string' && !(input instanceof URL)) return false;
    const url = new URL(input, target.location.origin);
    return url.origin === target.location.origin && url.pathname === SESSION_PATH;
  };

  const watched: typeof fetch = async (input, init) => {
    if (stopped || !isSessionRequest(input)) return original.call(target, input, init);
    const isRead = (init?.method ?? 'GET').toUpperCase() === 'GET';
    started += 1;
    const order = started;
    const report = (read: SessionRead<S>) => {
      if (stopped || order < answered) return;
      if (!isRead && read.kind !== 'session') return;
      if (read.kind !== 'failed') answered = order;
      onRead(read);
    };

    const timeout = isRead && !init?.signal ? new AbortController() : null;
    const timer = timeout
      ? setTimeout(
          () => timeout.abort(new DOMException('세션 조회 시간 초과', 'TimeoutError')),
          timeoutMs,
        )
      : undefined;
    try {
      const response = await original.call(
        target,
        input,
        timeout ? { ...init, signal: timeout.signal } : init,
      );
      report(await classify<S>(response));
      return response;
    } catch (error) {
      report({ kind: 'failed' });
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  target.fetch = watched;
  return () => {
    stopped = true;
    // 뒤에 다른 코드가 fetch를 감쌌으면 되돌리지 않는다. 그때는 위에서 그대로 통과시킨다.
    if (target.fetch === watched) target.fetch = original;
  };
}

/**
 * 로그인 여부를 모르는 동안 세션을 다시 확인한다. 정한 간격을 다 쓰면 멈추고, 연결이 돌아오거나 화면이 다시
 * 보이면(subscribeWake) 바로 확인한 뒤 처음 간격부터 다시 한다. 답을 받으면 부른 쪽이 stop으로 끝낸다.
 */
export function startSessionRecovery({
  recover,
  subscribeWake,
  delaysMs = SESSION_RECOVERY_DELAYS_MS,
}: {
  recover: () => Promise<unknown>;
  subscribeWake: (onWake: () => void) => () => void;
  delaysMs?: readonly number[];
}): () => void {
  let stopped = false;
  let running = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    if (stopped || attempt >= delaysMs.length) return;
    timer = setTimeout(run, delaysMs[attempt]);
    attempt += 1;
  };
  const run = () => {
    if (stopped || running) return;
    running = true;
    clearTimeout(timer);
    void recover()
      .catch(() => undefined)
      .finally(() => {
        running = false;
        schedule();
      });
  };

  schedule();
  const unsubscribeWake = subscribeWake(() => {
    attempt = 0;
    run();
  });
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribeWake();
  };
}
