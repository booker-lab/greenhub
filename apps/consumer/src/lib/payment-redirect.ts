import { type PurchaseLine, readPurchaseLines } from '@/lib/checkout-purchase';

/**
 * PortOne V2 결제창의 리다이렉트 복귀 계약.
 *
 * `redirectUrl`을 주고 `forceRedirect`를 주지 않으면 PC는 기존처럼 Promise로 결과를 받고,
 * 모바일(카카오톡 인앱 브라우저·iOS Safari 등)은 같은 탭에서 결제사 화면으로 이동했다가
 * `redirectUrl`로 돌아온다. 이때 결과는 쿼리 문자열로만 온다.
 * - 공통: `paymentId`
 * - 실패·취소 시: `code`, `message` (`pgCode`, `pgMessage`는 PG 원문이라 화면에 쓰지 않는다)
 * - 선택: `transactionType`(일반결제는 항상 `PAYMENT`), `txId`
 *
 * 쿼리는 위·변조될 수 있으므로 성공 쿼리만으로 결제 완료를 확정하지 않는다.
 * 확정은 서버(웹훅으로 갱신되는 주문·재배송비 상태) 조회로만 한다.
 */

export const ORDER_PAYMENT_REDIRECT_PATH = '/order/success';
export const PENDING_ORDER_PAYMENT_STORAGE_KEY = 'greenhub_pending_order_payment';

const MAX_IDENTIFIER_LENGTH = 128;
const UNSAFE_IDENTIFIER_CHARACTERS = '/?#\\';
const MAX_MESSAGE_LENGTH = 200;
const MAX_ROUND_ITEMS = 100;
// 결제창에서 오래 머문 경우까지 고려하되, 남은 기록이 다른 결제의 정리에 쓰이지 않게 제한한다.
const PENDING_ORDER_PAYMENT_TTL_MS = 2 * 60 * 60 * 1000;
// 결과를 모르는 결제가 이어져도 앞 결제의 기록을 덮어쓰지 않게 주문마다 따로 둔다. 오래된 것부터 버린다.
const MAX_PENDING_ORDER_PAYMENTS = 5;

export const DEFAULT_PAYMENT_FAILURE_MESSAGE = '결제가 취소됐거나 완료되지 않았어요.';

export interface PaymentRedirectQuery {
  getAll(name: string): string[];
}

export type PaymentRedirectResult =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'failure'; paymentId: string | null; code: string; message: string | null }
  | { kind: 'success'; paymentId: string };

/** 결제창을 열기 전에 저장하고 결과가 정해지면 지우는 주문 결제 정보. 이 결제가 산 것(CheckoutPurchase)을 담는다. */
export interface PendingOrderPayment {
  version: 1;
  paymentId: string;
  /** 이 결제로 산 회차 상품 줄. 회차가 아닌 주문은 빈 배열, 이전 버전이 남긴 기록은 null(서버 주문에서 읽는다). */
  lines: PurchaseLine[] | null;
  /** 주문을 만든 결제 시도 ID. 모르면 null. */
  attemptId: string | null;
  /** legacy 장바구니에서 이번 결제 뒤 아직 결제되지 않은 상품 수. */
  unpaidItemCount: number;
  /** 실패·취소 뒤 다시 결제할 체크아웃 경로. */
  retryPath: string | null;
  createdAt: number;
  /** 결과를 모르는 앞 시도의 기록이 있던 주문을 다시 시도했다. 이번 시도를 취소해도 앞 시도가 결제됐을 수 있어 지우지 않는다. */
  retried?: true;
}

export type OrderPaymentReturn =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'failure'; message: string; retryPath: string | null }
  | {
      kind: 'confirm';
      orderId: string;
      unpaidItemCount: number;
    };

export type RedeliveryPaymentReturn =
  | { kind: 'none' }
  | { kind: 'rejected'; message: string }
  | { kind: 'uncertain'; message: string }
  | { kind: 'reconciling' }
  | { kind: 'done' };

interface PaymentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isSafePaymentIdentifier(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.length > MAX_IDENTIFIER_LENGTH ||
    value.trim() !== value
  ) {
    return false;
  }
  return ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || UNSAFE_IDENTIFIER_CHARACTERS.includes(character);
  });
}

function sanitizeMessage(value: string | undefined): string | null {
  if (value === undefined) return null;
  const cleaned = [...value]
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 31 || code === 127 ? ' ' : character;
    })
    .join('')
    .trim();
  if (cleaned.length === 0) return null;
  return cleaned.length > MAX_MESSAGE_LENGTH ? `${cleaned.slice(0, MAX_MESSAGE_LENGTH)}…` : cleaned;
}

/** 리다이렉트 복귀 쿼리를 해석한다. `code`가 있으면 값과 무관하게 실패로 본다(성공으로 오인 금지). */
export function parsePaymentRedirectResult(query: PaymentRedirectQuery): PaymentRedirectResult {
  const paymentIds = query.getAll('paymentId');
  const codes = query.getAll('code');
  if (paymentIds.length === 0 && codes.length === 0) return { kind: 'none' };

  const messages = query.getAll('message');
  const transactionTypes = query.getAll('transactionType');
  if (
    paymentIds.length > 1 ||
    codes.length > 1 ||
    messages.length > 1 ||
    transactionTypes.length > 1 ||
    (transactionTypes.length === 1 && transactionTypes[0] !== 'PAYMENT')
  ) {
    return { kind: 'invalid' };
  }

  const paymentId = paymentIds[0];
  if (paymentId !== undefined && !isSafePaymentIdentifier(paymentId)) return { kind: 'invalid' };

  const code = codes[0];
  if (code !== undefined) {
    return {
      kind: 'failure',
      paymentId: paymentId ?? null,
      code: code.trim() || 'UNKNOWN',
      message: sanitizeMessage(messages[0]),
    };
  }
  return paymentId === undefined ? { kind: 'invalid' } : { kind: 'success', paymentId };
}

/** 현재 origin 기준 절대 복귀 URL. http(s) origin과 같은 사이트 경로만 허용한다. */
export function buildPaymentRedirectUrl(origin: string, path: string): string | null {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return null;
  let base: URL;
  try {
    base = new URL(origin);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return null;
  const url = new URL(path, base.origin);
  return url.origin === base.origin ? url.href : null;
}

export function redeliveryPaymentRedirectPath(orderId: string): string {
  return `/mypage/orders/${encodeURIComponent(orderId)}`;
}

// 주문 상세에서 이어서 결제한 경우(빠진 기능 2순위) 실패 뒤 돌아갈 주문 상세 경로. 주문 ID는 문서 ID 형식만 받는다.
const ORDER_DETAIL_RETRY_PATH = /^\/mypage\/orders\/[A-Za-z0-9_-]{1,128}$/;

function isRetryPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 2048 &&
    (value === '/checkout' ||
      value.startsWith('/checkout?') ||
      ORDER_DETAIL_RETRY_PATH.test(value)) &&
    !value.includes('\\')
  );
}

export function createPendingOrderPayment(input: {
  paymentId: string;
  lines?: PurchaseLine[] | null;
  attemptId?: string | null;
  unpaidItemCount?: number;
  retryPath: string | null;
  now: number;
}): PendingOrderPayment | null {
  const lines = input.lines === undefined ? [] : input.lines;
  const unpaidItemCount = input.unpaidItemCount ?? 0;
  if (
    !isSafePaymentIdentifier(input.paymentId) ||
    (lines !== null &&
      (lines.length > MAX_ROUND_ITEMS ||
        !lines.every((line) => isSafePaymentIdentifier(line.roundItemId)))) ||
    !Number.isSafeInteger(unpaidItemCount) ||
    unpaidItemCount < 0 ||
    !Number.isSafeInteger(input.now)
  ) {
    return null;
  }
  return {
    version: 1,
    paymentId: input.paymentId,
    lines,
    attemptId: input.attemptId ?? null,
    unpaidItemCount,
    retryPath: isRetryPath(input.retryPath) ? input.retryPath : null,
    createdAt: input.now,
  };
}

function readPendingOrderPayment(value: unknown, now: number): PendingOrderPayment | null {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.createdAt !== 'number' ||
    !Number.isSafeInteger(value.createdAt) ||
    value.createdAt > now ||
    now - value.createdAt > PENDING_ORDER_PAYMENT_TTL_MS ||
    (value.retryPath !== null && !isRetryPath(value.retryPath))
  ) {
    return null;
  }
  const lines = value.lines == null ? null : readPurchaseLines(value.lines);
  if (value.lines != null && lines === null) return null;
  const pending = createPendingOrderPayment({
    paymentId: value.paymentId as string,
    lines,
    attemptId: typeof value.attemptId === 'string' ? value.attemptId : null,
    unpaidItemCount: value.unpaidItemCount as number,
    retryPath: value.retryPath as string | null,
    now: value.createdAt,
  });
  return pending && value.retried === true ? { ...pending, retried: true } : pending;
}

/** 남아 있는 결제 전 기록(주문마다 하나, 저장한 순서). 이전 버전은 배열이 아니라 기록 하나를 남겼다. */
export function readPendingOrderPayments(raw: string | null, now: number): PendingOrderPayment[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  return (Array.isArray(value) ? value : [value]).flatMap((entry) => {
    const pending = readPendingOrderPayment(entry, now);
    return pending ? [pending] : [];
  });
}

/**
 * 주문 결제 복귀 처리 방침.
 * - 실패·취소: 안내 + 체크아웃으로 돌아가는 길만 준다. 결제 시도 ID는 저장하지 않으므로
 *   다시 결제하면 새 clientOrderRequestId로 주문한다(#328 의미).
 * - 성공 쿼리: 주문 ID(= paymentId)로 서버 상태를 조회해 확정한다. 장바구니 정리도 서버가 결제를 확인한 뒤
 *   결제 전에 저장한 기록이 그 주문의 것일 때만 한다(lib/paid-checkout-cleanup settleConfirmedOrder).
 */
export function resolveOrderPaymentReturn(
  result: PaymentRedirectResult,
  pending: PendingOrderPayment | null,
): OrderPaymentReturn {
  if (result.kind === 'none' || result.kind === 'invalid') return result;
  const matchesPending =
    pending !== null && (result.paymentId === null || pending.paymentId === result.paymentId);

  if (result.kind === 'failure') {
    return {
      kind: 'failure',
      message: result.message ?? DEFAULT_PAYMENT_FAILURE_MESSAGE,
      retryPath: matchesPending ? pending.retryPath : null,
    };
  }
  return {
    kind: 'confirm',
    orderId: result.paymentId,
    unpaidItemCount: matchesPending ? pending.unpaidItemCount : 0,
  };
}

/**
 * 재배송비 결제 복귀 처리. 성공 쿼리여도 서버의 `redeliveryPayment.paid`가 true일 때만 완료로 본다.
 * `paid`가 undefined면 아직 서버 상태를 읽지 못한 것이다.
 */
export function resolveRedeliveryPaymentReturn(
  result: PaymentRedirectResult,
  paid: boolean | undefined,
): RedeliveryPaymentReturn {
  if (result.kind === 'none') return { kind: 'none' };
  if (result.kind === 'invalid') {
    return {
      kind: 'uncertain',
      message:
        '재배송비 결제 결과를 확인하지 못했어요. 다시 결제하기 전에 상태를 먼저 확인해 주세요.',
    };
  }
  // 서버가 이미 결제 완료로 확인했다면 쿼리보다 서버 상태를 따른다.
  if (paid === true) return { kind: 'done' };
  if (result.kind === 'failure') {
    return { kind: 'rejected', message: result.message ?? '재배송비 결제가 취소됐어요.' };
  }
  if (paid === undefined) return { kind: 'reconciling' };
  return {
    kind: 'uncertain',
    message:
      '결제 요청은 접수됐지만 아직 결제를 확인하지 못했어요. 다시 결제하기 전에 잠시 후 상태를 확인해 주세요.',
  };
}

/**
 * 모바일 재배송비 결제가 성공으로 돌아왔는데 서버가 아직 결제를 확인하지 못했으면(웹훅 반영 전)
 * 주문을 다시 읽어 확인할지. 주문 상태 자동 확인은 결제 대기(PENDING) 주문만 하므로
 * 보류·준비 중 주문의 재배송비 결제 확인은 이 판단으로 따로 한다. 실패·취소 복귀는 확정이라 다시 읽지 않는다.
 */
export function shouldRecheckRedeliveryPayment(
  result: PaymentRedirectResult | null,
  paid: boolean | undefined,
  elapsedMs: number,
  maxMs: number,
): boolean {
  if (result?.kind !== 'success' || paid === true) return false;
  return Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < maxMs;
}

// 재배송비 결제 뒤 서버 확인(웹훅 반영) 전이면 이 시점(기다리기 시작한 때 기준)에 서버에 재배송비 결제 확인을
// 요청한다(POST /payments/orders/:orderId/redelivery-charge/check). 웹훅이 늦거나 빠져도 서버가 PortOne에
// 직접 물어 이미 결제됐으면 바로 확정한다. 한 창에서 최대 3번이고, 서로 10초 이상 떨어져 서버의 청구별 조회
// 간격 하한(10초)에 걸리지 않는다(주문 결제 확인과 같은 시점).
export const REDELIVERY_PAYMENT_CHECK_AFTER_MS = [6_000, 20_000, 45_000] as const;

/** 재배송비 결제 확인을 요청할 차례인지. checksMade는 이번 창에서 이미 보낸 확인 수다. */
export function shouldCheckRedeliveryPayment(
  elapsedMs: number,
  checksMade: number,
  maxMs: number,
): boolean {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= maxMs) return false;
  if (!Number.isSafeInteger(checksMade) || checksMade < 0) return false;
  const nextAt = REDELIVERY_PAYMENT_CHECK_AFTER_MS[checksMade];
  return nextAt !== undefined && elapsedMs >= nextAt;
}

export function redeliveryPaymentCheckPath(orderId: string): string {
  return `/payments/orders/${encodeURIComponent(orderId)}/redelivery-charge/check`;
}

/** 재배송비 결제 확인 응답이 청구 상태가 바뀌었다(PENDING이 아님)고 답했는지. 바뀌었으면 주문을 다시 읽는다. */
export function isRedeliveryPaymentCheckSettled(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const status = (body as { status?: unknown }).status;
  return typeof status === 'string' && status !== 'PENDING' && status !== 'NONE';
}

function loadPendingOrderPayments(storage: PaymentStorage | null, now: number) {
  try {
    return readPendingOrderPayments(
      storage?.getItem(PENDING_ORDER_PAYMENT_STORAGE_KEY) ?? null,
      now,
    );
  } catch {
    return [];
  }
}

function writePendingOrderPayments(
  storage: PaymentStorage | null,
  records: PendingOrderPayment[],
): boolean {
  if (!storage) return false;
  try {
    if (records.length === 0) storage.removeItem(PENDING_ORDER_PAYMENT_STORAGE_KEY);
    else storage.setItem(PENDING_ORDER_PAYMENT_STORAGE_KEY, JSON.stringify(records));
    return true;
  } catch {
    // 저장소가 막혀도 결제는 진행한다.
    return false;
  }
}

/** 결제창을 열기 전에 이 주문의 기록을 남긴다. 다른 주문의 기록은 그대로 둔다. 저장했으면 true다. */
export function savePendingOrderPayment(
  storage: PaymentStorage | null,
  pending: PendingOrderPayment | null,
): boolean {
  if (!pending) return false;
  const records = loadPendingOrderPayments(storage, pending.createdAt);
  const others = records.filter((record) => record.paymentId !== pending.paymentId);
  const saved: PendingOrderPayment =
    others.length < records.length ? { ...pending, retried: true } : pending;
  return writePendingOrderPayments(storage, [...others, saved].slice(-MAX_PENDING_ORDER_PAYMENTS));
}

/**
 * 이번 결제창이 저장한 기록일 때만 지운다. 저장 시각까지 같아야 같은 시도다. 같은 주문의 결제창을 다시 연 뒤에 늦게 끝난
 * 이전 결제창이 새 기록을 지우지 않는다. 앞 시도의 결과를 모르는 주문(retried)이면 남긴다.
 */
export function clearOwnPendingOrderPayment(
  storage: PaymentStorage | null,
  owned: PendingOrderPayment | null,
): void {
  if (!owned) return;
  const records = loadPendingOrderPayments(storage, Date.now());
  const rest = records.filter(
    (record) =>
      record.paymentId !== owned.paymentId ||
      record.createdAt !== owned.createdAt ||
      record.retried,
  );
  if (rest.length < records.length) writePendingOrderPayments(storage, rest);
}

/** 이 주문의 기록. 결제 ID를 모르면 마지막 기록이다(다시 결제할 경로를 찾을 때만 쓴다). 지우지 않는다. */
export function findPendingOrderPayment(
  storage: PaymentStorage | null,
  paymentId: string | null,
  now: number,
): PendingOrderPayment | null {
  const records = loadPendingOrderPayments(storage, now);
  return (
    (paymentId === null
      ? records.at(-1)
      : records.find((record) => record.paymentId === paymentId)) ?? null
  );
}

/** 이 주문의 기록을 지우면서 돌려준다. 없거나 지우지 못했으면 null이다(두 번 정리하지 않게). */
export function takePendingOrderPayment(
  storage: PaymentStorage | null,
  paymentId: string,
): PendingOrderPayment | null {
  const records = loadPendingOrderPayments(storage, Date.now());
  const taken = records.find((record) => record.paymentId === paymentId);
  if (!taken) return null;
  return writePendingOrderPayments(
    storage,
    records.filter((record) => record !== taken),
  )
    ? taken
    : null;
}

export interface BrowserPaymentContext {
  origin: string;
  currentPath: string;
  storage: PaymentStorage | null;
}

export function readBrowserPaymentContext(): BrowserPaymentContext | null {
  if (typeof window === 'undefined') return null;
  let storage: PaymentStorage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  return {
    origin: window.location.origin,
    currentPath: `${window.location.pathname}${window.location.search}`,
    storage,
  };
}
