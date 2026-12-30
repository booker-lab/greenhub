import { getApiBaseUrl } from '@/lib/api-base-url';

/** API 응답이 2xx가 아닐 때 던지는 에러. `.message`는 화면에 그대로 보여도 되는 한국어 안내. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** 조회(GET)를 기다리는 시간. */
export const API_READ_TIMEOUT_MS = 30_000;
/** 저장·처리 요청을 기다리는 시간. 주문이 많은 회차 취소처럼 서버가 오래 일하는 요청이 있어 넉넉히 둔다. */
export const API_WRITE_TIMEOUT_MS = 120_000;

/** 조회 응답을 받지 못했을 때 보여줄 안내(손님 앱과 같은 문구). */
export const CONNECTION_UNSTABLE_MESSAGE = '연결이 불안정해요. 잠시 후 다시 시도해 주세요.';
/** 저장·처리 응답을 받지 못했을 때 보여줄 안내. 서버에서는 처리됐을 수 있다. */
export const WRITE_RESULT_UNKNOWN_MESSAGE =
  '처리됐는지 확인하지 못했어요. 다시 누르기 전에 지금 상태를 먼저 확인해 주세요.';

/**
 * 서버 응답을 받지 못했다(연결 끊김·시간 초과). `status`가 없어 "거절"이 아니라 "결과 모름"으로 다룬다.
 * `.message`는 화면에 그대로 보여도 되는 한국어 안내.
 */
export class ApiConnectionError extends Error {
  constructor(method: string | undefined, cause: unknown) {
    super(isRead(method) ? CONNECTION_UNSTABLE_MESSAGE : WRITE_RESULT_UNKNOWN_MESSAGE, { cause });
    this.name = 'ApiConnectionError';
  }
}

function isRead(method = 'GET'): boolean {
  return method.toUpperCase() === 'GET';
}

export type ApiRequestOptions = RequestInit & {
  /** 응답을 기다리는 시간. 빼면 조회·저장 기본값을 쓴다. */
  timeoutMs?: number;
};

/**
 * Railway API에 인증 헤더를 붙여 fetch. 응답 검사 없이 raw Response 반환.
 * 연결이 끊기거나 시간 안에 응답이 없으면 `ApiConnectionError`를 던진다. 부른 쪽이 signal로 멈춘 요청은
 * 원래 오류를 그대로 던진다.
 */
export async function apiFetch(
  path: string,
  token: string,
  { timeoutMs, ...options }: ApiRequestOptions = {},
): Promise<Response> {
  const timeout = AbortSignal.timeout(
    timeoutMs ?? (isRead(options.method) ? API_READ_TIMEOUT_MS : API_WRITE_TIMEOUT_MS),
  );
  return fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  }).catch((error: unknown) => {
    if (options.signal?.aborted) throw error;
    throw new ApiConnectionError(options.method, error);
  });
}

/** 저장(POST·PATCH 등)이 서버 문제로 실패했을 때 보여줄 안내. */
export const SERVER_SAVE_FAILED_MESSAGE =
  '서버에서 문제가 생겨 저장하지 못했어요. 입력은 그대로 있어요. 잠시 뒤 다시 시도해 주세요.';
/** 조회(GET)가 서버 문제로 실패했을 때 보여줄 안내. */
export const SERVER_LOAD_FAILED_MESSAGE =
  '서버에서 문제가 생겨 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.';

const HANGUL = /[\uAC00-\uD7A3]/;

/**
 * 실패 응답을 화면에 보여줄 문구로 바꾼다.
 * - 4xx의 서버 메시지는 그대로 둔다(서버가 판매자에게 하는 한국어 안내).
 * - 본문 메시지가 없거나, 5xx인데 한국어 안내가 아니면(Nest 기본 "Internal server error" 등)
 *   영문 원문 대신 한국어 안내를 쓴다. 5xx라도 서버가 일부러 담은 한국어 안내(503 재시도 안내 등)는 살린다.
 */
export function apiErrorMessage(status: number, bodyMessage: unknown, method = 'GET'): string {
  // 입력 검증 실패(400)는 메시지가 배열로 온다. 예전처럼 문자열로 이어 붙여 보여준다.
  const message =
    typeof bodyMessage === 'string' || Array.isArray(bodyMessage) ? String(bodyMessage).trim() : '';
  if (message && (status < 500 || HANGUL.test(message))) return message;
  return isRead(method) ? SERVER_LOAD_FAILED_MESSAGE : SERVER_SAVE_FAILED_MESSAGE;
}

/**
 * apiFetch + 응답 검사 + JSON 파싱을 묶은 헬퍼.
 * 2xx가 아니면 `apiErrorMessage`로 고른 문구와 상태코드를 담아 `ApiError`를 던진다.
 * 저장·처리 요청은 본문이 없으면 빈 객체를 반환(상태 변경 PATCH 등 응답 바디 없는 경우 대응).
 * 조회는 본문이 비었거나 깨졌거나 받다가 끊기면 빈 결과로 속이지 않고 `ApiConnectionError`를 던진다.
 * 값이 없을 때 빈 본문을 주는 조회만 `nullable`을 켠다. 그때 빈 본문은 null이다.
 */
export async function apiJson<T = unknown>(
  path: string,
  token: string,
  { nullable = false, ...options }: ApiRequestOptions & { nullable?: boolean } = {},
): Promise<T> {
  const res = await apiFetch(path, token, options);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: unknown } | null;
    throw new ApiError(res.status, apiErrorMessage(res.status, body?.message, options.method));
  }
  try {
    const text = await res.text();
    return (nullable && text === '' ? null : JSON.parse(text)) as T;
  } catch (error) {
    // 2xx를 받은 저장 요청은 이미 처리됐으므로 본문을 잃어도 실패로 바꾸지 않는다.
    if (!isRead(options.method)) return {} as T;
    throw options.signal?.aborted ? error : new ApiConnectionError(options.method, error);
  }
}
