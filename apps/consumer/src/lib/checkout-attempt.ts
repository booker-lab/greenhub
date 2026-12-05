// 회차 결제를 다시 할 때 이전 결제 시도 ID를 다시 쓰는 규칙(UX 감사 C-02, docs/ux-audit/consumer/plan.md 10절).
//
// 결제창을 닫을 때마다 새 결제 시도 ID로 주문하면, 결제 실패 알림이 오지 않는 한 이전 시도의 결제 예약이
// 15분 동안 남아 같은 회차 예약 한도(3건)를 채운다. 그래서 상품·금액·입력이 그대로면 같은 ID로 다시 주문한다.
// API는 그 시도가 아직 결제 대기이고 예약이 만료 전일 때만 같은 주문을 돌려주고, 아니면 409와
// CHECKOUT_ATTEMPT_CLOSED 코드로 거절한다(apps/api/src/orders/round-order-create.service.ts). 그때만 새 ID로 한 번 다시 주문한다.
// 모바일은 결제사로 이동했다가 새로 로드되므로 ID를 탭 범위(sessionStorage)에 둔다.

/** sessionStorage의 쓰는 부분만(브라우저 밖·막힌 저장소는 null). */
type AttemptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** API가 다시 쓸 수 없는 결제 시도에 붙이는 코드(round-order-create.service.ts의 CHECKOUT_ATTEMPT_CLOSED). */
export const CHECKOUT_ATTEMPT_CLOSED_CODE = 'CHECKOUT_ATTEMPT_CLOSED';
export const CHECKOUT_ATTEMPT_STORAGE_KEY = 'greenhub:checkout-attempt';
/** 결제 예약 유효 시간(15분)이 지나면 API가 어차피 거절하므로 저장한 ID를 버린다. */
const CHECKOUT_ATTEMPT_MAX_AGE_MS = 15 * 60_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 주문 생성 응답이 "이 결제 시도는 끝났으니 새 시도로 주문하라"는 거절인지. */
export function isCheckoutAttemptClosedRejection(status: number, body: unknown): boolean {
  return status === 409 && isRecord(body) && body.code === CHECKOUT_ATTEMPT_CLOSED_CODE;
}

/** 결제 시도 ID를 뺀 주문 요청 내용. 내용이 같을 때만 같은 ID를 다시 쓴다(다르면 API가 409로 거절한다). */
export function checkoutAttemptFingerprint(body: { clientOrderRequestId?: string }): string {
  const { clientOrderRequestId: _ignored, ...rest } = body;
  return JSON.stringify(rest);
}

/** 같은 내용으로 저장해 둔 결제 시도 ID. 없거나 내용이 다르거나 오래됐으면 null. */
export function readCheckoutAttempt(
  storage: AttemptStorage | null,
  fingerprint: string,
  nowMillis: number,
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) return null;
    if (value.fingerprint !== fingerprint || typeof value.savedAt !== 'number') return null;
    const age = nowMillis - value.savedAt;
    if (!(age >= 0 && age < CHECKOUT_ATTEMPT_MAX_AGE_MS)) return null;
    return value.id;
  } catch {
    return null;
  }
}

export function saveCheckoutAttempt(
  storage: AttemptStorage | null,
  attempt: { id: string; fingerprint: string },
  nowMillis: number,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      CHECKOUT_ATTEMPT_STORAGE_KEY,
      JSON.stringify({ id: attempt.id, fingerprint: attempt.fingerprint, savedAt: nowMillis }),
    );
  } catch {
    // 저장하지 못하면 이 화면 안에서만 다시 쓴다(새로 로드되면 새 ID로 주문한다).
  }
}

export function clearCheckoutAttempt(storage: AttemptStorage | null): void {
  if (!storage) return;
  try {
    storage.removeItem(CHECKOUT_ATTEMPT_STORAGE_KEY);
  } catch {
    // 지우지 못해도 15분이 지나거나 API가 거절하면 새 ID로 넘어간다.
  }
}
