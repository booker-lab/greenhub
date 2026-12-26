// 로그인 후 복귀할 주소(callbackUrl)를 같은 출처의 상대 경로로만 좁힌다.
// 열린 리다이렉트를 막기 위해 허용하지 않는 값은 모두 홈('/')으로 바꾼다.

export const DEFAULT_CALLBACK_PATH = '/';

const PROBE_ORIGIN = 'http://callback-check.invalid';
// 판매자 앱(`lib/login-callback.ts`)·기사 앱(`lib/login-redirect.ts`)과 같은 길이까지 받는다.
const MAX_CALLBACK_LENGTH = 2048;

// 브라우저 URL 파서는 탭·줄바꿈 등 제어 문자를 지우고 `\`를 `/`로 바꾼다.
// 그래서 `/\evil.com`, `/\t/evil.com` 같은 값이 `//evil.com`(다른 출처)으로 바뀔 수 있다.
// 제어 문자와 역슬래시는 위치와 상관없이 거부한다.
// biome-ignore lint/suspicious/noControlCharactersInRegex: 제어 문자 거부가 목적이다.
const FORBIDDEN_CHARS = /[\u0000-\u001f\u007f\\]/;

function isSafeRelativePath(path: string): boolean {
  if (path.length > MAX_CALLBACK_LENGTH) return false;
  if (!path.startsWith('/')) return false;
  if (path.startsWith('//')) return false;
  if (FORBIDDEN_CHARS.test(path)) return false;

  try {
    // 임의의 기준 출처로 해석해도 출처가 바뀌지 않아야 같은 출처의 경로다.
    const url = new URL(path, PROBE_ORIGIN);
    if (url.origin !== PROBE_ORIGIN) return false;
    // `.`·`..`을 정리하고 `%2F` 같은 표기를 푼 경로에도 같은 기준을 댄다(판매자·기사 앱과 같은 규칙).
    const decoded = decodeURIComponent(url.pathname);
    return ![url.pathname, decoded].some(
      (value) => value.startsWith('//') || FORBIDDEN_CHARS.test(value),
    );
  } catch {
    return false;
  }
}

/**
 * callbackUrl 값을 안전한 같은 출처 상대 경로로 바꾼다.
 *
 * - `/`로 시작하는 상대 경로만 허용한다(`//`, `/\`, 제어 문자 포함은 거부).
 * - `origin`을 주면, Auth.js가 만들어 주는 같은 출처 절대 주소
 *   (`https://현재출처/checkout?...`)는 경로+쿼리+해시로 바꿔 허용한다.
 *   다른 출처이거나 `javascript:` 같은 스킴은 거부한다.
 * - 허용하지 않는 값은 모두 `/`.
 */
export function safeCallbackPath(raw: string | null | undefined, origin?: string): string {
  if (typeof raw !== 'string' || raw.length === 0) return DEFAULT_CALLBACK_PATH;

  let candidate = raw;
  if (!raw.startsWith('/')) {
    if (!origin || FORBIDDEN_CHARS.test(raw)) return DEFAULT_CALLBACK_PATH;
    try {
      const url = new URL(raw);
      if (url.origin !== origin) return DEFAULT_CALLBACK_PATH;
      candidate = `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return DEFAULT_CALLBACK_PATH;
    }
  }

  return isSafeRelativePath(candidate) ? candidate : DEFAULT_CALLBACK_PATH;
}

/**
 * 복귀 주소가 주문 흐름(장바구니·결제)인지. 로그인 화면의 "주문하려면 로그인이 필요해요" 안내에만 쓴다.
 * Auth.js는 복귀 주소를 같은 출처 절대 주소로 넘기므로 `safeCallbackPath`로 같은 출처 경로로 좁힌 뒤 판정한다.
 * `origin`이 없으면(서버 렌더) 상대 경로만 판정한다.
 */
export function isOrderCallback(raw: string | null | undefined, origin?: string): boolean {
  return /^\/(cart|checkout)(\/|\?|#|$)/.test(safeCallbackPath(raw, origin));
}

/** 복귀 주소가 결제 화면인지. 장바구니 없이 "바로 구매"로 온 손님도 고른 상품이 있다. */
export function isCheckoutCallback(raw: string | null | undefined, origin?: string): boolean {
  return /^\/checkout(\/|\?|#|$)/.test(safeCallbackPath(raw, origin));
}

// 결제사가 손님을 돌려보내는 화면(lib/payment-redirect.ts): 주문 결제 결과와 재배송비를 낸 주문 상세.
const PAYMENT_RESULT_PATH = /^\/order\/success\/?$/;
const REDELIVERY_RESULT_PATH = /^\/mypage\/orders\/[^/]+\/?$/;

/**
 * 결제하고 돌아오던 길인지. 결제를 시작한 앱이 아닌 다른 브라우저로 돌아오면 로그인이 없어 로그인 화면부터 본다.
 * 주소는 누구나 꾸밀 수 있으므로 결제됐는지는 말하지 않고, 결과를 볼 수 있는 곳만 알리는 데 쓴다.
 * - `failed`: 실패·취소 표시(`code`)를 달고 돌아왔다.
 * - `unknown`: 그 밖의 복귀. 결과는 로그인한 뒤 서버에서 읽는다.
 */
export function paymentReturnState(
  raw: string | null | undefined,
  origin?: string,
): 'failed' | 'unknown' | null {
  const { pathname, searchParams } = new URL(safeCallbackPath(raw, origin), PROBE_ORIGIN);
  const isOrderResult = PAYMENT_RESULT_PATH.test(pathname);
  if (!isOrderResult && !REDELIVERY_RESULT_PATH.test(pathname)) return null;
  if (searchParams.has('code')) return 'failed';
  // PC는 결제창이 닫힌 뒤 주문번호(`orderId`)로 결과 화면을 연다.
  const hasPayment = searchParams.has('paymentId') || (isOrderResult && searchParams.has('orderId'));
  return hasPayment ? 'unknown' : null;
}

/**
 * 이미 로그인한 손님을 로그인 화면에서 보낼 곳. 복귀 주소가 로그인 화면 자신이면(`/login?callbackUrl=%2Flogin`)
 * 같은 화면으로 다시 보내 빈 화면에 갇히므로 홈으로 보낸다.
 */
export function signedInRedirectPath(raw: string | null | undefined, origin?: string): string {
  const path = safeCallbackPath(raw, origin);
  const pathname = new URL(path, 'http://callback-check.invalid').pathname;
  return pathname === '/login' || pathname.startsWith('/login/') ? DEFAULT_CALLBACK_PATH : path;
}
