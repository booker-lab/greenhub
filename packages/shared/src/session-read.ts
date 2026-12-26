/**
 * 화면의 세션 조회(GET /api/auth/session) 결과 판정. 소비자·판매자 앱 공용 (DOM·next-auth 없음).
 *
 * next-auth의 getSession()은 세션이 없는 것과 조회 실패를 모두 null로 돌려줘 둘을 가릴 수 없다.
 */
import { SESSION_PROBE_TIMEOUT_MS } from './session-keepalive.js';

export type SessionRead<S> =
  | { kind: 'session'; session: S }
  /** 서버가 정상으로 답했고 세션이 없다(손님·끝난 세션). */
  | { kind: 'empty' }
  /** 네트워크 오류·5xx·시간 초과·읽을 수 없는 응답. 로그인 여부를 모른다. */
  | { kind: 'failed' };

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** 세션 조회 응답을 가른다. 본문이 null이거나 빈 객체일 때만 세션 없음이다. 본문은 복사해 읽는다. */
export async function classifySessionResponse<S>(response: Response): Promise<SessionRead<S>> {
  if (!response.ok) return { kind: 'failed' };
  try {
    const body: unknown = await response.clone().json();
    if (body === null) return { kind: 'empty' };
    if (typeof body !== 'object' || Array.isArray(body)) return { kind: 'failed' };
    if ('user' in body && body.user) return { kind: 'session', session: body as S };
    return Object.keys(body).length === 0 ? { kind: 'empty' } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/** 세션을 조회해 결과를 가른다. 던지지 않는다. */
export async function readSession<S>(
  fetchImpl: FetchLike,
  {
    sessionUrl = '/api/auth/session',
    timeoutMs = SESSION_PROBE_TIMEOUT_MS,
  }: { sessionUrl?: string; timeoutMs?: number } = {},
): Promise<SessionRead<S>> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    return await classifySessionResponse<S>(
      await fetchImpl(sessionUrl, { signal: timeout.signal }),
    );
  } catch {
    return { kind: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}
