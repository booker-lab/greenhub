/**
 * 결제 시도 ID(`clientOrderRequestId`) 재사용(C-02, 2026-12-05).
 *
 * 결제창을 닫거나 취소할 때마다 새 ID로 주문하면 시도마다 회차 예약이 새로 잡혀, 세 번 취소하면 같은 회차
 * 결제 예약 한도(3건)에 걸려 15분 동안 결제할 수 없었다. 주문 내용(상품·수량·배송지·연락처·요청사항 등)이
 * 같으면 같은 ID를 다시 보내 기존 주문·예약을 이어 쓴다. 모바일은 결제사에서 돌아오며 페이지가 새로
 * 로드되므로 이 탭의 sessionStorage에 남긴다.
 *
 * API는 기존 주문이 결제 대기이고 예약이 살아 있을 때만 그 주문을 돌려주고, 아니면
 * `CHECKOUT_ATTEMPT_ENDED`(409)로 거절한다(`apps/api/src/orders/round-order-create.service.ts`).
 * 그 거절을 받으면 저장한 ID를 버리고 새 ID로 한 번 다시 주문한다. 앞 주문이 이미 결제됐으면
 * `CHECKOUT_ATTEMPT_PAID`(409)로 거절하고, 이때는 새로 주문하지 않고 이미 결제했다고 알린다.
 */

export const CHECKOUT_ATTEMPT_STORAGE_KEY = 'greenhub:checkout-attempt:v1';
// API `CHECKOUT_ATTEMPT_ENDED_CODE`와 같은 문자열이다.
export const CHECKOUT_ATTEMPT_ENDED_CODE = 'CHECKOUT_ATTEMPT_ENDED';
// API `CHECKOUT_ATTEMPT_PAID_CODE`와 같은 문자열이다. 이미 결제한 줄 모르고 다시 누른 것이라 새로 주문하지 않는다.
export const CHECKOUT_ATTEMPT_PAID_CODE = 'CHECKOUT_ATTEMPT_PAID';
// API가 이 거절에 싣는 문구와 같다. 이 브라우저의 결제 기록으로 먼저 알아봤을 때도 같은 문장을 보인다.
export const CHECKOUT_ALREADY_PAID_MESSAGE =
  '이미 결제를 마친 주문이에요. 주문 내역에서 확인해 주세요.';
export const CHECKOUT_BUY_AGAIN_LABEL = '하나 더 결제하기';
// 예약은 15분 뒤 만료된다. 그보다 오래된 기록은 API가 어차피 거절하므로 읽지 않는다.
export const CHECKOUT_ATTEMPT_MAX_AGE_MS = 30 * 60_000;

export interface CheckoutAttemptStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface StoredCheckoutAttempt {
  id: string;
  fingerprint: string;
  savedAt: number;
  /** 이 시도로 만든 주문. 주문 응답을 받은 뒤에 적는다. */
  orderId?: string;
}

function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
        .map((key) => [key, sortedJson((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * 주문 요청 본문에서 결제 시도 ID를 뺀 내용의 지문. 서버 중복 판정(payloadHash)보다 엄격하게(원문 그대로)
 * 비교해, 지문이 같으면 서버도 같은 내용으로 본다.
 */
export function checkoutAttemptFingerprint(storeId: string, body: Record<string, unknown>): string {
  const { clientOrderRequestId: _omit, ...rest } = body;
  return JSON.stringify(sortedJson({ storeId, body: rest }));
}

/** 같은 내용으로 이 탭에 남긴 결제 시도. 없거나 내용이 다르거나 오래됐으면 null이다. */
export function loadCheckoutAttempt(
  storage: CheckoutAttemptStorage | null,
  fingerprint: string,
  now: number,
): { id: string; orderId: string | null } | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredCheckoutAttempt>;
    if (
      typeof stored.id !== 'string' ||
      stored.id.length === 0 ||
      stored.fingerprint !== fingerprint ||
      typeof stored.savedAt !== 'number' ||
      now - stored.savedAt > CHECKOUT_ATTEMPT_MAX_AGE_MS ||
      now < stored.savedAt
    ) {
      return null;
    }
    return { id: stored.id, orderId: typeof stored.orderId === 'string' ? stored.orderId : null };
  } catch {
    return null;
  }
}

export function saveCheckoutAttempt(
  storage: CheckoutAttemptStorage | null,
  attempt: StoredCheckoutAttempt,
): void {
  if (!storage) return;
  try {
    storage.setItem(CHECKOUT_ATTEMPT_STORAGE_KEY, JSON.stringify(attempt));
  } catch {
    // 저장이 막혀도 이 화면 안에서는 메모리의 ID로 이어 쓴다.
  }
}

/** 이 결제가 남긴 기록일 때만 지운다. 떠난 뒤 새로 시작한 다른 결제의 기록은 남긴다. */
export function clearOwnCheckoutAttempt(
  storage: CheckoutAttemptStorage | null,
  own: { id: string | null; orderId?: string },
): void {
  if (!storage) return;
  try {
    const raw = storage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
    if (!raw) return;
    const stored = JSON.parse(raw) as Partial<StoredCheckoutAttempt>;
    const isOwn =
      (own.id !== null && stored.id === own.id) ||
      (own.orderId !== undefined && stored.orderId === own.orderId);
    if (isOwn) storage.removeItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
  } catch {
    // 읽거나 지우지 못해도 다음 시도에서 API가 끝난 시도를 거절한다.
  }
}

/** 이전 결제 시도가 끝나 기존 주문을 이어 쓸 수 없다는 거절인지(409 + 코드). */
export function isCheckoutAttemptEndedRejection(status: number, body: unknown): boolean {
  return (
    status === 409 &&
    typeof body === 'object' &&
    body !== null &&
    (body as { code?: unknown }).code === CHECKOUT_ATTEMPT_ENDED_CODE
  );
}

// API `PAYMENT_ON_HOLD_CODE`와 같은 문자열이다.
const PAYMENT_ON_HOLD_CODE = 'PAYMENT_ON_HOLD';

/** 손님은 결제했지만 서버가 확정을 멈춘 주문·재배송비라는 거절인지(409 + 코드). 다시 결제하면 이중 결제가 된다. */
export function isPaymentOnHoldRejection(status: number, body: unknown): boolean {
  return (
    status === 409 &&
    typeof body === 'object' &&
    body !== null &&
    (body as { code?: unknown }).code === PAYMENT_ON_HOLD_CODE
  );
}

/** 이 시도의 주문이 이미 결제됐다는 거절이면 그 주문 ID(없으면 null)를 돌려준다. 다른 응답이면 null이다. */
export function readCheckoutAttemptPaidRejection(
  status: number,
  body: unknown,
): { orderId: string | null } | null {
  if (status !== 409 || typeof body !== 'object' || body === null) return null;
  const { code, orderId } = body as { code?: unknown; orderId?: unknown };
  if (code !== CHECKOUT_ATTEMPT_PAID_CODE) return null;
  return { orderId: typeof orderId === 'string' && orderId.length > 0 ? orderId : null };
}
