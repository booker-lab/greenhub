'use client';
import { Alert } from '@greenhub/ui/components/alert';
import { Badge } from '@greenhub/ui/components/badge';
import { StatusDot } from '@greenhub/ui/components/status-dot';
import { ShoppingBag } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signIn, useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, ButtonLabel, ButtonLink } from '@/components/Button';
import { CartArrivalLine, CartUpsell, IcheonPrecheck } from '@/components/benchmark/CartExtras';
import DeadlineStrip from '@/components/DeadlineStrip';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import PageFrame, { PURCHASE_BAR, TITLE_STYLE, TWO_COLUMNS } from '@/components/PageFrame';
import ProductPhoto from '@/components/ProductPhoto';
import RoundFullNotice from '@/components/RoundFullNotice';
import {
  type CartItem,
  clearStoredRound,
  isRoundCartItem,
  type RoundCartItem,
  useCart,
  useCartReady,
} from '@/hooks/useCart';
import { usePendingRoundOrder } from '@/hooks/usePendingRoundOrder';
import { usePublicSaleRound, useSaleRounds } from '@/hooks/useSaleRounds';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { getCartItemValidationIssues, getCartValidationError } from '@/lib/cartValidation';
import { isSameProductLine, purchaseLines } from '@/lib/checkout-purchase';
import { startCheckout } from '@/lib/checkout-start';
import {
  isRoundEnded,
  PAST_ROUND_CART_ACTION,
  PAST_ROUND_CART_TITLE,
  PAST_ROUND_CLEARED_NOTICE,
  roundAfterPastCart,
  roundSellingNotice,
} from '@/lib/ended-round';
import { takePastRoundClearedNotice } from '@/lib/ended-round-cart';
import { isFeatureOn } from '@/lib/features';
import { trackFixedBarHeight } from '@/lib/fixed-bar-height';
import { hasInternalTerm } from '@/lib/load-error-message';
import { RESUME_PAYMENT_LABEL } from '@/lib/order-payment-resume';
import {
  PENDING_ROUND_ORDER_DETAIL,
  PENDING_ROUND_ORDER_ITEM_LABEL,
  PENDING_ROUND_ORDER_TITLE,
  pendingRoundOrderPath,
} from '@/lib/pending-round-order';
import {
  formatOrderCloseLabel,
  formatRoundNearTime,
  formatRoundTime,
  isRoundFull,
  isRoundOrderClosed,
  ROUND_FULL_LABEL,
  roundPhase,
} from '@/lib/round-schedule-label';
import { buildSessionExpiredLoginUrl } from '@/lib/session-login';

const API_URL = getApiBaseUrl();
type RoundCartValidation =
  | { status: 'eligible'; currentUnitPrice: number }
  | { status: 'price_changed'; currentUnitPrice: number; reason: string }
  | { status: 'unavailable'; reason: string };
type ValidationByKey = Record<string, RoundCartValidation | undefined>;
type ValidationState =
  | { status: 'idle'; items: ValidationByKey }
  | { status: 'loading'; items: ValidationByKey }
  | { status: 'ready'; items: ValidationByKey };
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
// 장바구니에는 옵션을 고르는 칸이 없으므로, 옵션을 고르지 않고 담긴 상품은 상품 화면으로 돌아가게 안내한다.
const OPTION_REQUIRED_REASON =
  '옵션을 골라야 하는 상품이에요. 상품 화면에서 옵션을 고른 뒤 다시 담아 주세요.';
// 서버 안내 중 해결 방법이 문장에 들어 있는 것(옵션 재고, 한 분당 수량, 이전 결제 시도)은 그대로 보여 준다.
const ACTIONABLE_SERVER_REASON = /골라 주세요|한 분당|남았어요|다 팔렸어요|이전 결제 시도/;
/** 회차 주문 창이 닫혀 살 수 없다는 상품별 안내. */
const ROUND_CLOSED_REASON = '판매가 마감됐어요.';
/** 남은 수량이 모자라 살 수 없다는 상품별 안내. */
const QUANTITY_REASON = '요청한 수량을 구매할 수 없어요.';
const HANGUL = /[가-힣]/;
const MAX_SERVER_REASON_LENGTH = 160;
// 확인 요청이 실패했거나 응답을 믿을 수 없을 때 보이는 고객 문구. 내부 용어("서버")를 쓰지 않는다.
const UNVERIFIED_REASON = '구매 가능 여부를 아직 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';
// 안내를 문장 단위로 나눠 내부 용어가 든 문장만 뺀다. 남은 문장(해결 방법)은 그대로 이어 붙인다.
function withoutInternalSentences(text: string) {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !hasInternalTerm(sentence))
    .join(' ')
    .trim();
}

function unavailableReason(message?: string) {
  if (!message) return UNVERIFIED_REASON;
  const trimmed = message.trim();
  // 해결 방법이 든 안내를 먼저 본다. 내부 용어가 든 문장은 빼고 남은 문장으로 판정해, 해결 방법은 살리고
  // 내부 용어는 화면에 내지 않는다.
  // 옵션 안내는 원문 대신 고정 문구를 보이므로, 내부 용어와 같은 문장에 있어도 원문 전체로 판정한다.
  if (/옵션을 묶음마다/.test(trimmed)) return OPTION_REQUIRED_REASON;
  const actionable = withoutInternalSentences(trimmed);
  if (ACTIONABLE_SERVER_REASON.test(actionable) && actionable.length <= MAX_SERVER_REASON_LENGTH) {
    return actionable;
  }
  // 해결 방법이 없는데 내부 용어가 든 안내는 일반 문구로 바꾼다.
  if (hasInternalTerm(trimmed)) return UNVERIFIED_REASON;
  if (/수량|한도|품절/.test(trimmed)) return QUANTITY_REASON;
  if (/마감|현재 주문 가능한 회차|구매할 수 없는/.test(trimmed)) return ROUND_CLOSED_REASON;
  if (/찾을 수 없/.test(trimmed)) return '지금 구매할 수 없는 상품이에요.';
  // 그 밖의 한국어 안내는 손님에게 보여 주려고 쓴 문장이라 그대로 보인다. 검증 기술 메시지(영문)나
  // 지나치게 긴 응답은 일반 문구로 바꾼다.
  if (HANGUL.test(trimmed) && trimmed.length <= MAX_SERVER_REASON_LENGTH) return trimmed;
  return UNVERIFIED_REASON;
}
function readErrorMessage(value: unknown) {
  if (!isRecord(value)) return undefined;
  if (typeof value.message === 'string') return value.message;
  if (Array.isArray(value.message)) {
    return value.message.find((message): message is string => typeof message === 'string');
  }
  return undefined;
}
function cartItemKey(item: CartItem) {
  return isRoundCartItem(item)
    ? `${item.roundId}:${item.roundItemId}:${item.productId}`
    : `legacy:${item.productId}`;
}
function buildRoundCartValidationRequest(value: RoundCartItem | RoundCartItem[]) {
  const items = Array.isArray(value) ? value : [value];
  const item = items[0];
  if (!item) throw new Error('검증할 회차 상품이 없습니다.');
  return {
    productId: item.productId,
    quantity: item.quantity,
    saleType: 'normal' as const,
    deliveryMethod: 'direct' as const,
    // 기존 주문 DTO를 재사용하는 검증 API의 필수 형식이다. 고객 개인정보는 전송하지 않는다.
    requestedDeliveryDate: '1970-01-01',
    deliveryAddress: {
      address: '경기도 이천시',
      addressDetail: '',
      zipCode: '',
    },
    deliveryPhone: '00000000',
    roundId: item.roundId,
    roundItems: items.map(({ roundItemId, quantity, optionChoiceIds }) => ({
      roundItemId,
      quantity,
      // 옵션 시트(벤치마킹 비교 기능)로 고른 옵션. 없으면 기존 요청과 같다.
      ...(optionChoiceIds?.length ? { optionChoiceIds } : {}),
    })),
  };
}
function resolveRoundCartValidation(
  item: RoundCartItem,
  value: unknown,
  failureMessage?: string,
): RoundCartValidation {
  if (failureMessage) {
    return { status: 'unavailable', reason: unavailableReason(failureMessage) };
  }
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length !== 1) {
    return { status: 'unavailable', reason: UNVERIFIED_REASON };
  }
  const serverItem = value.items[0];
  if (
    value.ok !== true ||
    value.salesMode !== 'round_direct' ||
    value.roundId !== item.roundId ||
    !isRecord(serverItem) ||
    serverItem.roundItemId !== item.roundItemId ||
    serverItem.productId !== item.productId ||
    serverItem.quantity !== item.quantity ||
    value.itemQuantityTotal !== item.quantity ||
    !isPrice(serverItem.unitPrice) ||
    serverItem.subtotalAmount !== serverItem.unitPrice * item.quantity ||
    value.totalAmount !== serverItem.subtotalAmount
  ) {
    return { status: 'unavailable', reason: UNVERIFIED_REASON };
  }
  // 옵션을 고른 상품은 옵션 금액을 더한 가격(price)과 비교한다. 옵션이 없으면 price === roundPrice.
  if (serverItem.unitPrice !== item.price) {
    return {
      status: 'price_changed',
      currentUnitPrice: serverItem.unitPrice,
      reason: '가격이 바뀌어 확인이 필요해요.',
    };
  }
  return { status: 'eligible', currentUnitPrice: serverItem.unitPrice };
}
function unavailableValidations(items: RoundCartItem[], message?: string): ValidationByKey {
  return Object.fromEntries(
    items.map((item) => [
      cartItemKey(item),
      {
        status: 'unavailable',
        reason: message ? unavailableReason(message) : UNVERIFIED_REASON,
      },
    ]),
  );
}
function resolveRoundCartBatchValidation(items: RoundCartItem[], value: unknown): ValidationByKey {
  if (
    items.length === 0 ||
    !isRecord(value) ||
    value.ok !== true ||
    value.salesMode !== 'round_direct' ||
    value.roundId !== items[0]?.roundId ||
    !items.every((item) => item.roundId === value.roundId) ||
    !Array.isArray(value.items) ||
    value.items.length !== items.length
  ) {
    return unavailableValidations(items);
  }
  const resolved: ValidationByKey = {};
  let quantityTotal = 0;
  let totalAmount = 0;
  for (const item of items) {
    const matches = value.items.filter(
      (candidate) => isRecord(candidate) && candidate.roundItemId === item.roundItemId,
    );
    if (matches.length !== 1 || !isRecord(matches[0]) || !isPrice(matches[0].subtotalAmount)) {
      return unavailableValidations(items);
    }
    const serverItem = matches[0];
    resolved[cartItemKey(item)] = resolveRoundCartValidation(item, {
      ...value,
      itemQuantityTotal: item.quantity,
      totalAmount: serverItem.subtotalAmount,
      items: [serverItem],
    });
    quantityTotal += item.quantity;
    totalAmount += serverItem.subtotalAmount as number;
  }
  if (value.itemQuantityTotal !== quantityTotal || value.totalAmount !== totalAmount) {
    return unavailableValidations(items);
  }
  return resolved;
}
// 도착 안내와 이번 회차 추가 제안은 회차 주문을 받는 동안만 보인다. 마감 뒤에는 지킬 수 없는 도착 약속과
// 담아도 결제할 수 없는 제안이 되므로 숨긴다.
function roundExtrasRound<T>(cartRound: T | null, roundOrderClosed: boolean): T | null {
  return roundOrderClosed ? null : cartRound;
}
// 초록 띠: 언제까지 결제하면 언제 도착하는지. 도착 시각이나 마감 시각을 읽지 못하면 마감만 말한다.
function cartDeadlineLabel(
  schedule: { orderCloseAt: string; deliveryEndAt: string },
  nowMillis: number,
): string {
  const closeAt = formatRoundNearTime(schedule.orderCloseAt, nowMillis);
  const arriveAt = formatRoundTime(schedule.deliveryEndAt);
  if (!closeAt || !arriveAt) {
    return `${formatOrderCloseLabel(schedule.orderCloseAt)} 결제해야 이번 회차로 배송돼요.`;
  }
  return `${closeAt}까지 결제하면\n${arriveAt}까지 도착해요`;
}
function selectCheckoutItems(items: CartItem[], validationByKey: ValidationByKey) {
  if (!items.every(isRoundCartItem)) return items;
  return items.filter((item) => validationByKey[cartItemKey(item)]?.status === 'eligible');
}
async function postRoundCartValidation(
  items: RoundCartItem[],
  accessToken: string,
  signal: AbortSignal,
) {
  try {
    const response = await fetch(
      `${API_URL}/stores/${encodeURIComponent(items[0]?.storeId ?? '')}/orders/validate-cart`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(buildRoundCartValidationRequest(items)),
        signal,
      },
    );
    const body = (await response.json().catch(() => null)) as unknown;
    return response.ok
      ? ({ ok: true, body } as const)
      : ({ ok: false, message: readErrorMessage(body) } as const);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return { ok: false, message: undefined } as const;
  }
}
const VALIDATION_DEBOUNCE_MS = 300;
// 서버는 상품마다 따로(재고·회차·배송 지역) 판정하므로 묶음 검증이 통과하면 상품별 검증도 모두 통과한다.
// 그래서 묶음 1회를 먼저 보내고, 실패했을 때만 상품별로 보내 어느 상품이 왜 안 되는지 찾는다.
async function validateRoundCartItems(
  roundItems: RoundCartItem[],
  accessToken: string,
  signal: AbortSignal,
): Promise<ValidationByKey> {
  const batch = await postRoundCartValidation(roundItems, accessToken, signal);
  if (batch.ok) return resolveRoundCartBatchValidation(roundItems, batch.body);
  if (roundItems.length === 1) return unavailableValidations(roundItems, batch.message);

  const results = await Promise.all(
    roundItems.map(async (item) => {
      const response = await postRoundCartValidation([item], accessToken, signal);
      const result = response.ok
        ? resolveRoundCartValidation(item, response.body)
        : resolveRoundCartValidation(item, null, response.message);
      return [cartItemKey(item), result] as const;
    }),
  );
  let resolved = Object.fromEntries(results) as ValidationByKey;
  const candidates = roundItems.filter(
    (item) => resolved[cartItemKey(item)]?.status === 'eligible',
  );
  if (candidates.length > 1) {
    const response = await postRoundCartValidation(candidates, accessToken, signal);
    resolved = {
      ...resolved,
      ...(response.ok
        ? resolveRoundCartBatchValidation(candidates, response.body)
        : unavailableValidations(candidates, response.message)),
    };
  }
  return resolved;
}
function useRoundCartValidation(
  items: CartItem[],
  accessToken: string | undefined,
  sessionStatus: 'authenticated' | 'loading' | 'unauthenticated',
) {
  const [validation, setValidation] = useState<ValidationState>({ status: 'idle', items: {} });
  const validatedOnceRef = useRef(false);
  // "다시 확인"을 누를 때마다 1씩 늘려 같은 확인을 다시 실행한다.
  const [retryCount, setRetryCount] = useState(0);
  const handledRetryRef = useRef(0);
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);
  useEffect(() => {
    const isRetry = retryCount !== handledRetryRef.current;
    handledRetryRef.current = retryCount;
    const roundItems = items.filter(isRoundCartItem);
    if (roundItems.length === 0) {
      setValidation({ status: 'idle', items: {} });
      return;
    }
    if (sessionStatus === 'loading') {
      setValidation({ status: 'loading', items: {} });
      return;
    }
    if (!accessToken) {
      setValidation({
        status: 'ready',
        items: Object.fromEntries(
          roundItems.map((item) => [
            cartItemKey(item),
            { status: 'unavailable', reason: '로그인 후 구매 가능 여부를 확인해 주세요.' },
          ]),
        ),
      });
      return;
    }

    const controller = new AbortController();
    let active = true;
    // 다시 확인하는 동안은 앞선 실패 안내를 그대로 두고(버튼이 "확인 중"으로 남는다) 결과가 오면 바꾼다.
    setValidation((previous) => ({ status: 'loading', items: isRetry ? previous.items : {} }));
    // 수량 +/−를 연달아 누르는 동안은 요청을 보내지 않고 마지막 수량만 검증한다(첫 검증과 다시 확인은 바로).
    const delay = !isRetry && validatedOnceRef.current ? VALIDATION_DEBOUNCE_MS : 0;
    validatedOnceRef.current = true;
    const timer = setTimeout(() => {
      void validateRoundCartItems(roundItems, accessToken, controller.signal)
        .then((resolved) => {
          if (active) setValidation({ status: 'ready', items: resolved });
        })
        .catch((error: unknown) => {
          if (active && !(error instanceof Error && error.name === 'AbortError')) {
            setValidation({
              status: 'ready',
              items: unavailableValidations(roundItems),
            });
          }
        });
    }, delay);

    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [accessToken, items, sessionStatus, retryCount]);
  return { validation, retry };
}
/**
 * "다시 확인" 버튼 상태. 확인 요청이 실패한 상품이 있거나, 회차가 아직 끝나지 않았는데 자리나 수량이 모자라
 * 거절된 상품(결제하지 않은 자리가 풀리면 살 수 있다)이 있을 때만 보인다. 확인하는 동안은 누를 수 없게
 * "checking"으로 둔다(중복 요청을 막는다).
 */
function validationRetryState(
  validation: ValidationState,
  roundOrderClosed: boolean,
): 'hidden' | 'checking' | 'ready' {
  const canRetry = Object.values(validation.items).some(
    (item) =>
      item?.status === 'unavailable' &&
      (item.reason === UNVERIFIED_REASON ||
        (!roundOrderClosed &&
          (item.reason === ROUND_CLOSED_REASON || item.reason === QUANTITY_REASON))),
  );
  if (!canRetry) return 'hidden';
  return validation.status === 'ready' ? 'ready' : 'checking';
}
// 서버가 살 수 없다고 답한 상품이 있는지. 확인 요청 자체가 실패한 상품은 뺀다.
function hasUnavailableItem(items: RoundCartItem[], validation: ValidationState): boolean {
  return items.some((item) => {
    const result = validation.items[cartItemKey(item)];
    return result?.status === 'unavailable' && result.reason !== UNVERIFIED_REASON;
  });
}
// 수량 조절 버튼: 네모난 44px 누르는 영역(ui-redesign-plan.md §3.3).
const QUANTITY_BUTTON =
  'm-0 inline-flex size-11 cursor-pointer appearance-none items-center justify-center rounded-lg border-0 bg-transparent p-0 text-[19px] leading-none font-bold text-foreground select-none [font-family:inherit] [-webkit-tap-highlight-color:transparent] active:translate-y-px [@media(hover:hover)]:hover:bg-accent';
// 꺼진 수량 버튼: 꺼진 글자색, 누름·마우스 올림 반응 없음.
const QUANTITY_BUTTON_DISABLED =
  'disabled:cursor-default disabled:text-[var(--color-text-disabled)] disabled:active:translate-y-0 [@media(hover:hover)]:disabled:hover:bg-transparent';

/** 자리가 모두 찬 회차라 살 수 없다는 상품별 안내. */
const ROUND_FULL_REASON = `${ROUND_FULL_LABEL}.`;

/** 자리가 모두 찬 회차의 상품은 마감이 아니라 자리가 찼다고 말한다. */
function withRoundFullReason(
  validation: RoundCartValidation | undefined,
  roundFull: boolean,
): RoundCartValidation | undefined {
  return roundFull &&
    validation?.status === 'unavailable' &&
    validation.reason === ROUND_CLOSED_REASON
    ? { ...validation, reason: ROUND_FULL_REASON }
    : validation;
}

function RoundValidationNotice({
  validation,
  fullNoticeShown,
}: {
  validation: RoundCartValidation | undefined;
  /** 위에 자리가 모두 찼다는 안내(RoundFullNotice)가 있다. 그 안내가 읽히므로 상품마다 같은 말을 또 알리지 않는다. */
  fullNoticeShown: boolean;
}) {
  if (!validation) {
    return (
      <p
        className="m-0 mt-0.5 p-0 text-sm font-normal"
        style={{ color: 'var(--color-text-secondary)' }}
        role="status"
      >
        구매 가능 여부 확인 중
      </p>
    );
  }
  if (validation.status === 'eligible') {
    return (
      // 상태는 초록 글자가 아니라 점 + 글자다(초록은 행동에만, design-standard §5 "장바구니").
      <p className="m-0 mt-0.5 flex p-0">
        <StatusDot size={13} className="leading-[1.4] font-bold">
          구매 가능
        </StatusDot>
      </p>
    );
  }
  if (validation.status === 'price_changed') {
    return (
      <div className="mt-0.5 flex flex-col gap-0.5" role="alert">
        <p className="m-0 p-0 text-sm font-normal" style={{ color: 'var(--color-danger)' }}>
          가격이 바뀌었어요: 현재 회차 가격 {validation.currentUnitPrice.toLocaleString('ko-KR')}원
        </p>
        <p className="m-0 p-0 text-sm font-normal" style={{ color: 'var(--color-danger)' }}>
          결제 대상에서 빠졌어요.
        </p>
      </div>
    );
  }
  const alreadySaid = fullNoticeShown && validation.reason === ROUND_FULL_REASON;
  return (
    <div className="mt-0.5 flex flex-col gap-0.5" role={alreadySaid ? undefined : 'alert'}>
      <p className="m-0 p-0 text-sm font-normal" style={{ color: 'var(--color-danger)' }}>
        {validation.reason}
      </p>
      <p className="m-0 p-0 text-sm font-normal" style={{ color: 'var(--color-danger)' }}>
        결제 대상에서 빠졌어요.
      </p>
    </div>
  );
}
export default function CartPage() {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const { items, updateQuantity, removeItem, clearCart } = useCart();
  const cartReady = useCartReady();
  // 비회원 장바구니(guest-cart): 로그인 전에는 담은 상품만 보여주고, 주문할 때 로그인한다.
  const isGuest = isFeatureOn('guest-cart') && sessionStatus === 'unauthenticated';
  // 비회원 장바구니가 아닌데 비로그인이면 화면을 연 채 로그인이 끝난 것이다.
  const loggedOut = !isGuest && sessionStatus === 'unauthenticated';
  const { validation, retry: retryValidation } = useRoundCartValidation(
    items,
    session?.user?.accessToken,
    sessionStatus,
  );
  const isRoundCart = items.length > 0 && items.every(isRoundCartItem);
  const checkoutItems = selectCheckoutItems(items, validation.items);
  const checkoutAmount = checkoutItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const checkoutCount = checkoutItems.reduce((sum, item) => sum + item.quantity, 0);
  const legacyItems = items.filter((item) => !isRoundCartItem(item));
  const legacyValidationError = getCartValidationError(legacyItems);
  const hasLegacyValidationIssues = legacyValidationError !== null;
  const isChecking = isRoundCart && validation.status !== 'ready';
  const guestAmount = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  function handleCheckout() {
    if (isGuest) {
      void signIn(undefined, { callbackUrl: '/cart' });
      return;
    }
    if (checkoutItems.length === 0 || isChecking || hasLegacyValidationIssues) return;
    startCheckout(checkoutItems);
    router.push('/checkout?from=cart');
  }
  // 회차 장바구니면 같은 회차의 주문 마감 시각을 가져와 노란 안내에 쓴다(실패하면 안내만 숨긴다).
  const firstRoundItem = items.find(isRoundCartItem) ?? null;
  const saleRounds = useSaleRounds(isRoundCart ? (firstRoundItem?.storeId ?? null) : null);
  const cartRound =
    firstRoundItem && saleRounds.currentRound?.id === firstRoundItem.roundId
      ? saleRounds.currentRound
      : null;
  // 장바구니 회차의 주문이 끝났는지 공개 회차 정보로 판정한다(로그인 전에도). 다음 회차가 열리면 지금 회차가
  // 바뀌므로 받은 회차 목록 전체에서 찾고, 목록에 없는 오래된 회차는 그 회차만 따로 읽는다. 그래도 없으면 알 수
  // 없으므로 막지 않는다(로그인 뒤 서버 검증이 정한다).
  const listedRound = firstRoundItem
    ? (saleRounds.rounds.find((round) => round.id === firstRoundItem.roundId) ?? null)
    : null;
  const roundsRead = saleRounds.status !== 'loading' && saleRounds.status !== 'error';
  const unlistedRound = usePublicSaleRound(
    firstRoundItem?.storeId ?? null,
    isRoundCart && roundsRead && !listedRound ? (firstRoundItem?.roundId ?? null) : null,
  );
  const itemsRound = listedRound ?? unlistedRound.round;
  const roundOrderClosed =
    isRoundCart && itemsRound !== null && isRoundOrderClosed(itemsRound, Date.now());
  const retryState = validationRetryState(validation, roundOrderClosed);
  // 자리가 모두 찬 회차는 마감이 아니다. 자리가 나면 다시 열리므로 담은 상품을 두고 기다릴 수 있게 안내한다.
  const roundFull = isRoundCart && itemsRound !== null && isRoundFull(itemsRound, Date.now());
  // 회차가 다시 열리거나 품절이 풀리면(또는 그 반대면) 상품별 확인을 새로 한다.
  const roundSignature = itemsRound
    ? [
        roundPhase(itemsRound, Date.now()),
        ...itemsRound.items.filter((item) => item.status === 'SOLD_OUT').map((item) => item.id),
      ].join()
    : null;
  const seenSignature = useRef(roundSignature);
  useEffect(() => {
    const previous = seenSignature.current;
    seenSignature.current = roundSignature;
    if (previous !== null && roundSignature !== null && previous !== roundSignature) {
      retryValidation();
    }
  }, [roundSignature, retryValidation]);
  // 상품 확인은 마감이나 수량 부족이라는데 가진 회차 정보는 팔고 있다고 하면 회차를 새로 읽는다. 마감인지 자리가 찬
  // 것인지 가리고, 품절로 읽히면 풀릴 때까지 회차를 따라간다(hooks/useSaleRounds).
  const refetchRounds = saleRounds.refetch;
  const roundLooksOpen = itemsRound !== null && !roundOrderClosed;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 새 확인 결과마다 한 번만 읽는다. 회차가 바뀔 때는 위에서 다시 확인한다.
  useEffect(() => {
    if (validation.status !== 'ready' || !roundLooksOpen) return;
    const refusedWhileSelling = items.filter(isRoundCartItem).some((item) => {
      const result = validation.items[cartItemKey(item)];
      if (result?.status !== 'unavailable') return false;
      if (result.reason === ROUND_CLOSED_REASON) return true;
      return (
        result.reason === QUANTITY_REASON &&
        itemsRound?.items.find(({ id }) => id === item.roundItemId)?.status === 'ACTIVE'
      );
    });
    if (refusedWhileSelling) refetchRounds();
  }, [validation]);
  // 마감·품절로 보이는 상품을 내 결제 대기 주문이 잡고 있으면, 마감 대신 그 주문을 이어서 결제하게 한다.
  const roundItems = items.filter(isRoundCartItem);
  const pendingOrder = usePendingRoundOrder({
    enabled:
      isRoundCart && !isGuest && (roundOrderClosed || hasUnavailableItem(roundItems, validation)),
    items: roundItems,
    user: session?.user,
    sessionLoading: sessionStatus === 'loading',
  });
  const resumeOrder = pendingOrder.order;
  const heldByPendingOrder = (item: RoundCartItem) =>
    resumeOrder !== null &&
    validation.items[cartItemKey(item)]?.status === 'unavailable' &&
    purchaseLines([item]).some((line) =>
      resumeOrder.lines.some((held) => isSameProductLine(held, line)),
    );
  const excludedCount = isRoundCart
    ? items.length - checkoutItems.length - roundItems.filter(heldByPendingOrder).length
    : 0;
  // 지금 결제할 상품이 없으면 하단 버튼이 이어서 결제하기가 되고, 금액도 그 주문의 금액이다.
  const resumeOnly = resumeOrder !== null && checkoutItems.length === 0;
  const payCount = resumeOnly
    ? resumeOrder.lines.reduce((sum, line) => sum + line.quantity, 0)
    : checkoutCount;
  const payAmount = resumeOnly ? resumeOrder.amount : isGuest ? guestAmount : checkoutAmount;
  const goResume = () => {
    if (resumeOrder) router.push(pendingRoundOrderPath(resumeOrder));
  };
  // 자리가 모두 찬 회차는 띠 대신 RoundFullNotice가 말한다.
  const deadlineNotice = roundFull
    ? null
    : roundOrderClosed
      ? '이번 회차 주문이 마감됐어요.'
      : cartRound
        ? cartDeadlineLabel(cartRound.schedule, Date.now())
        : null;
  const showRoundFull = roundFull && !resumeOrder && !pendingOrder.checking;
  // 끝난 회차에 담아 둔 상품인데 갈 회차(열림·예정·자리 참)가 따로 있으면, 마감이라고 하지 않고 비우고 그 회차로 가게 한다.
  const nextRound =
    isRoundCart && itemsRound && isRoundEnded(itemsRound, Date.now())
      ? roundAfterPastCart(saleRounds.currentRound, itemsRound.id, Date.now())
      : null;
  const pastRoundNotice =
    nextRound && !resumeOrder && !pendingOrder.checking
      ? roundSellingNotice(nextRound, Date.now())
      : null;
  function goToNextRound() {
    // 이 화면을 열어 둔 사이 다른 탭에서 새 회차 상품을 담았을 수 있으므로, 지난 회차라고 말한 그 회차 상품만 비운다.
    if (itemsRound) clearStoredRound(itemsRound.id);
    router.push('/');
  }
  // 새 회차 상품을 담으면서 지난 회차 상품을 비웠으면 옮겨 온 이 화면에서 한 번 알린다.
  const [pastRoundCleared, setPastRoundCleared] = useState(false);
  useEffect(() => {
    if (takePastRoundClearedNotice()) setPastRoundCleared(true);
  }, []);
  const extrasRound = roundExtrasRound(cartRound, roundOrderClosed);

  // 상품을 지우면 누른 버튼도 사라진다. 초점을 그 자리에 온 다음 상품(없으면 앞 상품, 다 지웠으면 빈 장바구니 안내)으로 옮긴다.
  const listRef = useRef<HTMLDivElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  const removedAt = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 담은 상품이 바뀌어 새 목록이 그려진 뒤에 옮긴다.
  useEffect(() => {
    if (removedAt.current === null) return;
    const names = listRef.current?.querySelectorAll<HTMLElement>('[data-cart-item-name]') ?? [];
    (names[Math.min(removedAt.current, names.length - 1)] ?? emptyRef.current)?.focus();
    removedAt.current = null;
  }, [items]);

  // 담은 상품을 읽기 전에는 비었다고 말하지 않고, 아래 사업자 정보가 보였다 밀려나지 않게 화면 높이를 채운다.
  if (!cartReady) {
    return (
      <PageFrame title="장바구니">
        <p className="m-0 min-h-dvh py-5" role="status">
          불러오는 중...
        </p>
      </PageFrame>
    );
  }
  if (items.length === 0) {
    return (
      <PageFrame title="장바구니">
        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-4 pb-14 text-center">
          <EmptyStateIcon icon={ShoppingBag} />
          <p
            ref={emptyRef}
            tabIndex={-1}
            className="m-0"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            장바구니가 비어 있어요.
          </p>
          <ButtonLink render={<Link href="/" />} className="min-h-14 min-w-[200px] text-[17px]">
            <ButtonLabel>쇼핑하러 가기</ButtonLabel>
          </ButtonLink>
        </div>
      </PageFrame>
    );
  }
  return (
    <PageFrame
      title="장바구니"
      wide={isRoundCart}
      action={
        <Button
          variant="ghost"
          size="compact-sm"
          className="text-muted-foreground"
          onClick={() => {
            removedAt.current = 0;
            clearCart();
          }}
        >
          전체 삭제
        </Button>
      }
    >
      <div className={TWO_COLUMNS}>
        <div className="pt-1 pc:pt-0">
          {isRoundCart && (
            <div className="mb-5 flex flex-col gap-3">
              {pastRoundCleared && (
                <p role="status" className="m-0 rounded-lg bg-card px-4 py-3 text-sm font-bold">
                  {PAST_ROUND_CLEARED_NOTICE}.
                </p>
              )}
              {pastRoundNotice && (
                <div
                  className="p-4"
                  role="status"
                  data-testid="cart-past-round"
                  style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
                >
                  <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
                    {PAST_ROUND_CART_TITLE}
                  </p>
                  <p className="m-0 mt-1 text-sm">{pastRoundNotice}.</p>
                  <Button
                    className="mt-3 min-h-14 w-full text-[17px] pc:w-auto"
                    onClick={goToNextRound}
                  >
                    {PAST_ROUND_CART_ACTION}
                  </Button>
                </div>
              )}
              {resumeOrder && (
                <div
                  className="p-4"
                  role="alert"
                  data-testid="cart-pending-order"
                  style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
                >
                  <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
                    {PENDING_ROUND_ORDER_TITLE}
                  </p>
                  <p className="m-0 mt-1 text-sm">{PENDING_ROUND_ORDER_DETAIL}</p>
                  {!resumeOnly && (
                    <Button variant="outline" className="mt-3 w-full" onClick={goResume}>
                      {RESUME_PAYMENT_LABEL}
                    </Button>
                  )}
                </div>
              )}
              {showRoundFull && (
                <RoundFullNotice
                  checking={saleRounds.isRefreshing || (!isGuest && isChecking)}
                  error={saleRounds.isStale ? saleRounds.error : null}
                  onRetry={() => {
                    refetchRounds();
                    retryValidation();
                  }}
                />
              )}
              {deadlineNotice &&
                !pastRoundNotice &&
                !(roundOrderClosed && (resumeOrder || pendingOrder.checking)) && (
                  <DeadlineStrip
                    deadline={{
                      label: deadlineNotice,
                      countdownAt: null,
                      detail: null,
                      closed: roundOrderClosed,
                    }}
                  />
                )}
              {extrasRound && <CartArrivalLine round={extrasRound} />}
              {!pastRoundNotice && (
                <>
                  <div className="flex flex-nowrap items-start justify-between gap-4">
                    <div>
                      <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
                        이번 주 판매
                      </p>
                      <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                        이번 회차 상품을 한 번에 결제해요.
                      </p>
                    </div>
                    {/* 비로그인 장바구니는 서버 확인을 하지 않으므로 확인 표시를 두지 않는다. */}
                    {!isGuest && !loggedOut && (
                      <StatusDot
                        tone={isChecking ? 'done' : 'default'}
                        className="shrink-0 leading-[1.55] font-bold"
                      >
                        {isChecking ? '확인 중' : '확인 완료'}
                      </StatusDot>
                    )}
                  </div>
                  {isGuest && !roundOrderClosed && (
                    <p className="m-0 rounded-lg bg-card px-4 py-3 text-sm font-bold">
                      로그인하면 구매 가능 여부와 최신 가격을 확인하고 바로 주문할 수 있어요.
                    </p>
                  )}
                  <IcheonPrecheck />
                </>
              )}
            </div>
          )}
          <div
            ref={listRef}
            className="mb-5 flex flex-col border-0 border-b border-solid border-border"
          >
            {items.map((item, index) => {
              const roundItem = isRoundCartItem(item) ? item : null;
              const itemIssues = roundItem ? [] : getCartItemValidationIssues(item);
              const productHref = roundItem
                ? `/products/${item.productId}?round=${encodeURIComponent(roundItem.roundId)}`
                : `/products/${item.productId}`;
              const itemValidation = roundItem
                ? validation.items[cartItemKey(roundItem)]
                : undefined;
              const held = roundItem !== null && heldByPendingOrder(roundItem);
              // 공개 회차가 품절로 보이는 상품은 이유를 알 수 있게 태그를 단다(결제 제외는 서버 검증이 정한다).
              // 내 결제 대기 주문이 잡아 둔 상품은 살 수 있으므로 달지 않는다.
              const soldOut =
                roundItem !== null &&
                !held &&
                cartRound?.items.some(
                  (candidate) =>
                    candidate.id === roundItem.roundItemId && candidate.status === 'SOLD_OUT',
                ) === true;
              return (
                <div
                  key={cartItemKey(item)}
                  // 수량 버튼(44px 둘과 숫자)이 사진 옆에 들어가지 않을 만큼 좁으면(화면 확대 200%) 내용이 사진 아래로 내려간다.
                  className="flex flex-wrap items-start gap-4 border-0 border-t border-solid border-border py-[18px]"
                >
                  {/* 사진이 없으면 그림에 이름이 없으므로 링크 이름을 상품 이름으로 고정한다. */}
                  <Link
                    href={productHref}
                    aria-label={item.name}
                    className="block w-24 shrink-0 min-[380px]:w-[104px] pc:w-[120px]"
                  >
                    <ProductPhoto
                      src={item.image}
                      alt={item.name}
                      size="row"
                      sizes="120px"
                      className="[--photo-ratio:0.825]"
                    />
                  </Link>
                  {/* 첫 줄은 이름과 44px "삭제", 둘째 줄은 가격·상태, 셋째 줄은 수량과 금액이다. 긴 이름은 자르지 않고 줄을 나눈다. */}
                  <div className="grid min-h-[126px] min-w-[calc(7rem+2px)] flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_1fr_auto] gap-x-1 pc:min-h-[145px]">
                    <Link
                      href={productHref}
                      data-cart-item-name=""
                      // 누르는 높이 44px: 글자 줄 위아래로 넓히고 같은 만큼 음수 여백으로 배치는 그대로 둔다. 아래 가격 줄에 덮이지 않게 앞으로 올린다.
                      className="relative z-[1] -my-[9px] block min-w-0 justify-self-start py-[9px] text-[19px] leading-[1.4] no-underline [overflow-wrap:anywhere]"
                      style={TITLE_STYLE}
                    >
                      {item.name}
                    </Link>
                    <Button
                      variant="ghost"
                      size="compact-sm"
                      // 이름이 여러 줄이어도 첫 줄에 남는다. 오른쪽 음수 여백만큼 칸보다 넓다.
                      className="-mt-[9px] -mr-2 max-w-none self-start text-muted-foreground"
                      aria-label={`${item.name} 삭제`}
                      onClick={() => {
                        removedAt.current = index;
                        removeItem(item.productId);
                      }}
                    >
                      삭제
                    </Button>
                    <div className="col-span-2 min-w-0">
                      {roundItem ? (
                        <>
                          <span
                            className="text-sm tabular-nums"
                            style={{ color: 'var(--color-text-secondary)' }}
                          >
                            회차 가격 {roundItem.roundPrice.toLocaleString('ko-KR')}원
                          </span>
                          {roundItem.optionLabel && (
                            <p
                              className="m-0 text-sm"
                              style={{ color: 'var(--color-text-secondary)' }}
                            >
                              {roundItem.optionLabel}
                              {roundItem.optionPriceDelta
                                ? ` (+${roundItem.optionPriceDelta.toLocaleString('ko-KR')}원)`
                                : ''}
                            </p>
                          )}
                          {roundItem.asksTagText && (
                            <p
                              className="m-0 text-sm"
                              style={{ color: 'var(--color-text-secondary)' }}
                            >
                              문구는 결제 화면에서 적어요
                            </p>
                          )}
                          {soldOut && (
                            <span className="ml-1.5 inline-block rounded-sm bg-secondary px-[7px] py-0.5 text-[13px] leading-[1.4] font-bold">
                              품절
                            </span>
                          )}
                          {/* 지난 회차 상품은 위 안내가 까닭을 말한다. */}
                          {!isGuest &&
                            !pastRoundNotice &&
                            (held ? (
                              <p className="m-0 mt-0.5 flex p-0">
                                <StatusDot
                                  size={13}
                                  className="leading-[1.4] font-bold whitespace-normal"
                                >
                                  {PENDING_ROUND_ORDER_ITEM_LABEL}
                                </StatusDot>
                              </p>
                            ) : (
                              <RoundValidationNotice
                                fullNoticeShown={showRoundFull}
                                // 내 결제 대기 주문이 잡은 자리인지 확인하는 동안에는 구매할 수 없다고 단정하지 않는다.
                                validation={
                                  pendingOrder.checking && itemValidation?.status === 'unavailable'
                                    ? undefined
                                    : withRoundFullReason(itemValidation, roundFull)
                                }
                              />
                            ))}
                        </>
                      ) : (
                        <>
                          {item.saleType === 'group' && (
                            <Badge size="xs" variant="light" className="mt-1 rounded-sm">
                              공동구매
                            </Badge>
                          )}
                          {item.requestedDeliveryDate && (
                            <p
                              className="m-0 mt-1 p-0 text-sm font-normal"
                              style={{ color: 'var(--color-text-secondary)' }}
                            >
                              배송 희망일{' '}
                              {new Date(item.requestedDeliveryDate).toLocaleDateString('ko-KR', {
                                month: 'long',
                                day: 'numeric',
                                weekday: 'short',
                              })}
                            </p>
                          )}
                          {itemIssues.length > 0 && (
                            <Alert role="alert" variant="warning" className="mt-2 p-3">
                              <div className="overflow-hidden text-[15px] text-ellipsis text-ui-ink">
                                <div className="flex flex-col gap-1">
                                  {itemIssues.map((issue) => (
                                    <p key={issue.code} className="m-0 p-0 text-sm font-normal">
                                      {issue.itemMessage}
                                    </p>
                                  ))}
                                  <ButtonLink
                                    render={<Link href={productHref} />}
                                    variant="secondary"
                                    size="xs"
                                    className="mt-1"
                                  >
                                    <ButtonLabel>다시 선택하기</ButtonLabel>
                                  </ButtonLink>
                                </div>
                              </div>
                            </Alert>
                          )}
                        </>
                      )}
                    </div>
                    <div className="col-span-2 mt-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex items-center rounded-lg border border-solid border-input bg-card">
                        {/* 수량 1에서 줄이면 확인 없이 상품이 빠지므로 막는다. 빼기는 "삭제" 버튼으로만 한다. */}
                        <button
                          type="button"
                          className={`${QUANTITY_BUTTON} ${QUANTITY_BUTTON_DISABLED}`}
                          aria-label={`${item.name} 수량 줄이기`}
                          disabled={item.quantity <= 1}
                          onClick={() => updateQuantity(item.productId, item.quantity - 1)}
                        >
                          −
                        </button>
                        <p
                          className="m-0 min-w-6 text-center tabular-nums"
                          aria-live="polite"
                          style={{ fontWeight: 'var(--fw-bold)' }}
                        >
                          {item.quantity}
                        </p>
                        <button
                          type="button"
                          className={QUANTITY_BUTTON}
                          aria-label={`${item.name} 수량 늘리기`}
                          onClick={() => updateQuantity(item.productId, item.quantity + 1)}
                        >
                          +
                        </button>
                      </div>
                      <p
                        className="m-0 ml-auto max-w-full min-w-0 text-end text-[19px] leading-[1.5] tabular-nums [overflow-wrap:anywhere]"
                        style={{ fontWeight: 'var(--fw-bold)' }}
                      >
                        {(item.price * item.quantity).toLocaleString('ko-KR')}원
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {extrasRound && <CartUpsell round={extrasRound} items={items} />}
          {excludedCount > 0 &&
            !isGuest &&
            !pendingOrder.checking &&
            !showRoundFull &&
            !pastRoundNotice && (
              <div
                className="mb-5 p-4"
                role="alert"
                style={{ background: 'var(--color-danger-surface)', borderRadius: 'var(--radius)' }}
              >
                <p
                  className="m-0 p-0 text-sm"
                  style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-danger)' }}
                >
                  변경·마감·구매 불가 상품 {excludedCount}개는 장바구니에 남아 있고 결제 대상에서
                  빠져요.
                </p>
                {/* 확인하지 못했거나 자리가 풀리면 살 수 있는 상품이 있으면 새로고침 없이 같은 확인을 다시 실행한다. */}
                {retryState !== 'hidden' && (
                  <Button
                    type="button"
                    variant="light-destructive"
                    className="mt-2.5"
                    disabled={retryState === 'checking'}
                    onClick={() => {
                      if (retryState === 'ready') retryValidation();
                    }}
                  >
                    {retryState === 'checking' ? '다시 확인하는 중' : '다시 확인'}
                  </Button>
                )}
              </div>
            )}
        </div>
        {/* PC 오른쪽 단: 금액과 결제 버튼이 스크롤을 따라온다. 휴대폰에서는 상자가 없는 것처럼 두어 바가 화면 아래에 붙는다. 지난 회차 상품은 결제할 수 없으므로 두지 않는다. */}
        {!pastRoundNotice && (
          <div className="contents pc:sticky pc:top-6 pc:block pc:rounded-lg pc:bg-card pc:p-6">
            {/* 상품 금액은 회차 장바구니에만 보인다. 회차가 아닌 장바구니는 상품 수만 보이던 그대로다(Q11). */}
            <div className="mb-5 flex items-baseline justify-between gap-4 tabular-nums">
              <p className="m-0" style={{ color: 'var(--color-text-secondary)' }}>
                {isRoundCart && !isGuest ? '결제할 상품' : '상품'}{' '}
                {isGuest ? items.reduce((sum, item) => sum + item.quantity, 0) : payCount}개
              </p>
              {isRoundCart && <p className="m-0">{payAmount.toLocaleString('ko-KR')}원</p>}
            </div>
            {/* 하단 고정 바(2026-11-20 사용자 결정 Q1-A): 총 결제 금액과 결제 버튼이 하단 메뉴 바로 위에 붙어 보인다. */}
            <div
              ref={trackFixedBarHeight}
              data-purchase-bar="cart"
              className={`${PURCHASE_BAR} bottom-[calc(64px+env(safe-area-inset-bottom))] pb-4`}
            >
              <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="m-0">총 결제 금액</p>
                <p
                  className="m-0 min-w-0 text-[24px] leading-[34px] tabular-nums"
                  style={{ fontWeight: 'var(--fw-bold)' }}
                >
                  {payAmount.toLocaleString('ko-KR')}원
                </p>
              </div>
              {hasLegacyValidationIssues && (
                <p
                  className="m-0 mb-2.5 p-0 text-center text-sm font-normal"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  문제 있는 상품을 다시 선택하면 결제할 수 있어요.
                </p>
              )}
              {isGuest ? (
                // 비로그인 장바구니(guest-cart): 로그인한 뒤 같은 장바구니로 돌아온다.
                // 회차 주문이 끝났으면 로그인해도 주문할 수 없으므로 버튼을 막고 이유를 보인다.
                <>
                  {roundOrderClosed && (
                    <p
                      className="m-0 mb-2.5 p-0 text-center text-sm font-normal"
                      style={{ color: 'var(--color-text-secondary)' }}
                    >
                      {roundFull
                        ? '자리가 모두 차서 지금은 주문할 수 없어요.'
                        : '이번 회차 주문이 마감돼서 지금은 주문할 수 없어요.'}
                    </p>
                  )}
                  <Button
                    className="min-h-14 w-full text-[17px]"
                    disabled={roundOrderClosed}
                    onClick={handleCheckout}
                  >
                    로그인하고 주문하기
                  </Button>
                </>
              ) : loggedOut && !(roundOrderClosed && !roundFull) ? (
                <>
                  <div role="status" className="mb-2.5">
                    <p className="m-0" style={{ fontWeight: 'var(--fw-bold)' }}>
                      로그인이 끝났어요.
                    </p>
                    <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                      다시 로그인하면 담은 상품 그대로 이 화면으로 돌아와요.
                    </p>
                  </div>
                  <Button
                    className="min-h-14 w-full text-[17px]"
                    onClick={() =>
                      router.push(
                        buildSessionExpiredLoginUrl(
                          window.location.pathname,
                          window.location.search,
                        ),
                      )
                    }
                  >
                    다시 로그인
                  </Button>
                </>
              ) : resumeOnly ? (
                <Button className="min-h-14 w-full px-2 text-[17px]" onClick={goResume}>
                  {RESUME_PAYMENT_LABEL}
                </Button>
              ) : (
                <Button
                  className="min-h-14 w-full px-2 text-[17px]"
                  disabled={checkoutItems.length === 0 || isChecking || hasLegacyValidationIssues}
                  onClick={handleCheckout}
                >
                  {isChecking || (pendingOrder.checking && checkoutItems.length === 0)
                    ? '구매 가능 여부 확인 중'
                    : roundOrderClosed && checkoutItems.length === 0
                      ? roundFull
                        ? ROUND_FULL_LABEL
                        : '주문 마감'
                      : isRoundCart
                        ? `${checkoutCount}개 상품 한 번에 결제`
                        : '결제하기'}
                </Button>
              )}
            </div>
          </div>
        )}
      </div>
    </PageFrame>
  );
}
