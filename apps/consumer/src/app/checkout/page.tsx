'use client';

import type {
  CreateOrderRequest,
  DeliveryAddress,
  DeliveryMethod,
  OrderAcquisitionSnapshot,
  Product,
  SaleType,
} from '@greenhub/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import Script from 'next/script';
import { useSession } from 'next-auth/react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import { EMPTY_GIFT, type GiftState, giftPayload } from '@/components/benchmark/GiftFields';
import {
  EMPTY_PACKAGE_LABEL,
  type PackageLabelState,
  packageLabelPayload,
} from '@/components/benchmark/PackageLabelFields';
import { AUTO_RETRY_NOTE } from '@/components/LoadState';
import PageFrame from '@/components/PageFrame';
import RoundFullNotice from '@/components/RoundFullNotice';
import {
  type CartItem,
  isRoundCartItem,
  parseCartSnapshot,
  type RoundCartItem,
  useCart,
} from '@/hooks/useCart';
import { useAutoRetry } from '@/hooks/useAutoRetry';
import { type PaymentMethod, usePayment } from '@/hooks/usePayment';
import { usePendingRoundOrder } from '@/hooks/usePendingRoundOrder';
import {
  type PublicSaleRound,
  type SaleRoundsRequestStatus,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import { useScreenGone } from '@/hooks/useScreenGone';
import { getAcquisitionSnapshot } from '@/lib/acquisition';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { buyAgainPlace } from '@/lib/buy-again-place';
import { getCartValidationError } from '@/lib/cartValidation';
import { hasDeliveryAddress } from '@/lib/checkout-address';
import {
  CHECKOUT_HOLD_LIMIT_ORDERS_LABEL,
  CHECKOUT_HOLD_LIMIT_ORDERS_PATH,
} from '@/lib/checkout-hold-limit';
import {
  CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE,
  orderCreateRejectionMessage,
  PAYMENT_WINDOW_FAILED_MESSAGE,
} from '@/lib/checkout-messages';
import { pickCheckoutPrefill, prefillAddress, prefillPhone } from '@/lib/checkout-prefill';
import {
  canReorderAfterCancel,
  checkoutRoundBlock,
  isPendingItemLimitMessage,
  isRoundCapacityMessage,
  msUntilRoundOrderClose,
  needsItemChange,
  ROUND_ORDER_CLOSED_MESSAGE,
} from '@/lib/checkout-round-closed';
import { attachCheckoutOrder, currentCheckoutStart } from '@/lib/checkout-start';
import { isFeatureOn } from '@/lib/features';
import { isKoreanMobilePhone, ROUND_DELIVERY_PHONE_ERROR } from '@/lib/korean-mobile-phone';
import { CONNECTION_UNSTABLE_MESSAGE } from '@/lib/load-error-message';
import { RESUME_PAYMENT_LABEL } from '@/lib/order-payment-resume';
import {
  checkoutDraftCartKey,
  loadCheckoutDraft,
  readCheckoutDraftStorage,
  saveCheckoutDraft,
} from '@/lib/payment-checkout-draft';
import {
  failedPaymentNotice,
  isPaymentWindowFailure,
  type PaymentFailureNotice,
  paymentFailureNotice,
} from '@/lib/payment-failure-message';
import { DEFAULT_PAYMENT_METHOD } from '@/lib/payment-method-options';
import { attachPaymentPageGuard, type PaymentPagePhase } from '@/lib/payment-page-guard';
import {
  buildPaymentRedirectUrl,
  clearOwnPendingOrderPayment,
  createPendingOrderPayment,
  ORDER_PAYMENT_REDIRECT_PATH,
  readBrowserPaymentContext,
  savePendingOrderPayment,
} from '@/lib/payment-redirect';
import {
  PENDING_ROUND_ORDER_DETAIL,
  PENDING_ROUND_ORDER_KEPT_NOTICE,
  PENDING_ROUND_ORDER_REORDER_NOTICE,
  PENDING_ROUND_ORDER_TITLE,
  pendingRoundOrderPath,
} from '@/lib/pending-round-order';
import {
  buildPortonePayMethodRequest,
  readPortonePaymentConfiguration,
} from '@/lib/portone-config';
import { randomUuid } from '@/lib/random-uuid';
import { formatRoundTime } from '@/lib/round-schedule-label';
import {
  ALREADY_PAID_ITEM_DETAIL,
  ALREADY_PAID_ITEM_TITLE,
  CHECKOUT_BUY_AGAIN_LABEL,
} from '@/lib/same-item-order';
import { buildSessionExpiredLoginUrl } from '@/lib/session-login';
import {
  EMPTY_TAG_TEXT_INPUT,
  fitTagTextInput,
  type TagTextInput,
  tagTextPayload,
} from '@/lib/tag-text-fields';
import CheckoutForm from './_components/CheckoutForm';

declare global {
  interface Window {
    daum: {
      Postcode: new (options: {
        oncomplete: (data: { address: string; zonecode: string }) => void;
      }) => { open: () => void };
    };
  }
}

const API_URL = getApiBaseUrl();
const PHONE_PATTERN = /^[0-9+\-\s()]{8,20}$/;
const EMPTY_DELIVERY_ADDRESS: DeliveryAddress = { address: '', addressDetail: '', zipCode: '' };

type CheckoutCart =
  | { kind: 'invalid'; items: [] }
  | { kind: 'legacy'; items: CartItem[] }
  | { kind: 'round'; items: RoundCartItem[] };

type LoadedCheckoutCart = CheckoutCart | { kind: 'loading'; items: [] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasRoundMetadata(value: unknown) {
  return isRecord(value) && ('roundId' in value || 'roundItemId' in value || 'roundPrice' in value);
}

function parseCheckoutCart(raw: string | null): CheckoutCart {
  if (!raw) return { kind: 'invalid', items: [] };

  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return { kind: 'invalid', items: [] };
  }
  if (!Array.isArray(stored) || stored.length === 0) {
    return { kind: 'invalid', items: [] };
  }

  const items = parseCartSnapshot(raw);
  if (items.length !== stored.length) {
    return { kind: 'invalid', items: [] };
  }

  if (items.every(isRoundCartItem)) {
    const firstItem = items[0];
    if (
      !firstItem ||
      items.some(
        (item) =>
          item.roundId !== firstItem.roundId ||
          item.storeId !== firstItem.storeId ||
          item.saleType !== 'normal' ||
          item.deliveryMethod !== 'direct',
      ) ||
      new Set(items.map((item) => item.roundItemId)).size !== items.length
    ) {
      return { kind: 'invalid', items: [] };
    }
    return { kind: 'round', items };
  }

  if (items.some(isRoundCartItem) || stored.some(hasRoundMetadata)) {
    return { kind: 'invalid', items: [] };
  }
  return { kind: 'legacy', items };
}

function dateInSeoul(value: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  const year = part('year');
  const month = part('month');
  const day = part('day');
  return year && month && day ? `${year}-${month}-${day}` : null;
}

function resolveRoundCheckoutSchedule(
  items: RoundCartItem[],
  rounds: PublicSaleRound[],
): { round: PublicSaleRound; requestedDeliveryDate: string } | null {
  const firstItem = items[0];
  if (
    !firstItem ||
    items.some(
      (item) =>
        item.roundId !== firstItem.roundId ||
        item.storeId !== firstItem.storeId ||
        item.saleType !== 'normal' ||
        item.deliveryMethod !== 'direct',
    )
  ) {
    return null;
  }

  const round = rounds.find(
    (candidate) => candidate.id === firstItem.roundId && candidate.storeId === firstItem.storeId,
  );
  if (!round || round.schedule.timezone !== 'Asia/Seoul') return null;

  const deliveryStart = new Date(round.schedule.deliveryStartAt);
  const deliveryEnd = new Date(round.schedule.deliveryEndAt);
  const requestedDeliveryDate = dateInSeoul(round.schedule.deliveryStartAt);
  if (
    !Number.isFinite(deliveryStart.getTime()) ||
    !Number.isFinite(deliveryEnd.getTime()) ||
    deliveryStart.getTime() >= deliveryEnd.getTime() ||
    !requestedDeliveryDate ||
    dateInSeoul(round.schedule.deliveryEndAt) !== requestedDeliveryDate
  ) {
    return null;
  }

  const matchesRoundItems = items.every((item) =>
    round.items.some(
      (roundItem) =>
        roundItem.id === item.roundItemId &&
        roundItem.roundId === item.roundId &&
        roundItem.storeId === item.storeId &&
        roundItem.productId === item.productId &&
        roundItem.roundPrice === item.roundPrice,
    ),
  );
  return matchesRoundItems ? { round, requestedDeliveryDate } : null;
}

const ROUND_STALE_PAY_MESSAGE =
  '최신 회차 정보를 불러오지 못해 지금은 결제할 수 없어요. 다시 시도한 뒤 결제해 주세요.';
const ROUND_REOPENED_MESSAGE = '지금은 주문할 수 있어요. 결제 버튼을 한 번 더 눌러 주세요.';
const ROUND_CHANGED_PAY_MESSAGE =
  '상품·가격·회차 정보가 바뀌어 결제할 수 없어요. 장바구니에서 바뀐 내용을 다시 확인해 주세요.';
const ROUND_CHANGED_BUY_NOW_MESSAGE =
  '상품·가격·회차 정보가 바뀌어 결제할 수 없어요. 상품을 다시 골라 주세요.';

/**
 * 회차 결제 버튼 옆에 보일 회차 확인 안내. 같은 뜻을 괄호로 덧붙이지 않고 한 문장으로만 안내한다.
 * - error: 회차 조회 실패 안내(이미 고객 문구)를 그대로 쓴다.
 * - stale: 이전 결과로는 결제하지 않으므로 다시 시도를 안내한다.
 * - 조회는 됐지만 장바구니와 맞는 회차가 없으면 바뀐 내용을 확인하게 한다.
 */
function resolveRoundScheduleError(
  status: SaleRoundsRequestStatus,
  error: string | null,
  hasSchedule: boolean,
  inCart = true,
): string | null {
  if (status === 'error') return error;
  if (status === 'stale') return ROUND_STALE_PAY_MESSAGE;
  if ((status === 'success' || status === 'empty' || status === 'refreshing') && !hasSchedule) {
    return inCart ? ROUND_CHANGED_PAY_MESSAGE : ROUND_CHANGED_BUY_NOW_MESSAGE;
  }
  return null;
}

/**
 * 오래된 회차 정보 안내 아래에 덧붙일 원인. "판매 회차를 불러오지 못했어요"처럼 위 안내와 뜻이 같으면
 * 보이지 않고, 연결이 불안정한 경우처럼 고객이 할 일이 달라지는 원인만 보인다.
 */
function staleRoundsDetail(error: string | null): string | null {
  return error === CONNECTION_UNSTABLE_MESSAGE ? error : null;
}

/**
 * 단건 결제 화면의 표시 금액. URL 쿼리의 금액 값은 받지 않고 서버가 돌려준 상품 가격과
 * 주문 요청에 그대로 쓰는 수량으로만 계산한다. 실제 청구 금액은 주문 생성 응답이 정하고
 * 결제창도 그 값만 쓴다. null은 서버 상품을 확인하는 중, 0은 표시할 금액이 없음을 뜻한다.
 */
function resolveSingleCheckoutAmount(
  product: Pick<Product, 'price'> | null,
  quantity: number,
  productUnavailable: boolean,
): number | null {
  if (productUnavailable) return 0;
  if (!product) return null;
  const { price } = product;
  if (
    !Number.isSafeInteger(price) ||
    price < 0 ||
    !Number.isSafeInteger(quantity) ||
    quantity <= 0
  ) {
    return 0;
  }
  const amount = price * quantity;
  return Number.isSafeInteger(amount) ? amount : 0;
}

/** 화면을 연 채 로그인이 끝났으면(다른 탭에서 로그아웃 등) 이 화면으로 돌아오는 로그인으로 보낸다. 확인 중이면 undefined. */
function useRelogin(): (() => void) | undefined {
  const { status } = useSession();
  const router = useRouter();
  if (status !== 'unauthenticated') return undefined;
  return () =>
    router.push(buildSessionExpiredLoginUrl(window.location.pathname, window.location.search));
}

function SingleCheckoutContent() {
  const { data: session } = useSession();
  const onLogin = useRelogin();
  const params = useSearchParams();
  const router = useRouter();

  const productId = params.get('productId') ?? '';
  const quantity = Number(params.get('quantity') ?? 1);
  const saleType = (params.get('saleType') ?? 'normal') as SaleType;
  const deliveryMethod = (params.get('deliveryMethod') ?? 'direct') as DeliveryMethod;
  const requestedDeliveryDate = params.get('requestedDeliveryDate') ?? undefined;

  const [product, setProduct] = useState<Product | null>(null);
  const [productLoadFailed, setProductLoadFailed] = useState(false);

  useEffect(() => {
    if (!productId) return;
    fetch(`${API_URL}/products/${encodeURIComponent(productId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setProduct(data as Product);
        else setProductLoadFailed(true);
      })
      .catch(() => setProductLoadFailed(true));
  }, [productId]);

  const productUnavailable = !productId || productLoadFailed;
  const totalAmount = resolveSingleCheckoutAmount(product, quantity, productUnavailable);

  const [address, setAddress] = useState<DeliveryAddress>({
    address: '',
    addressDetail: '',
    zipCode: '',
  });
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(DEFAULT_PAYMENT_METHOD);

  const orderRequest: CreateOrderRequest = {
    productId,
    quantity,
    saleType,
    deliveryMethod,
    deliveryAddress: address,
    deliveryPhone: deliveryPhone.trim(),
    ...(requestedDeliveryDate ? { requestedDeliveryDate } : {}),
    ...(saleType === 'group' && {
      groupBuyConsent: { agreed: true, agreedAt: new Date().toISOString() },
    }),
  };

  const { state, orderId, error, requestPayment } = usePayment({
    storeId: product?.storeId ?? '',
    orderRequest,
    accessToken: session?.user?.accessToken ?? '',
    paymentMethod,
    buyer: { name: session?.user?.name, phone: deliveryPhone.trim() },
  });

  if (state === 'done' && orderId) {
    router.replace(`/order/success?orderId=${orderId}`);
    return null;
  }

  const isLoading = state === 'creating' || state === 'paying';
  const canPay =
    !isLoading &&
    hasDeliveryAddress(address) &&
    PHONE_PATTERN.test(deliveryPhone.trim()) &&
    !!session;

  return (
    <CheckoutForm
      items={[]}
      totalAmount={totalAmount}
      address={address}
      onAddressChange={setAddress}
      deliveryPhone={deliveryPhone}
      onDeliveryPhoneChange={setDeliveryPhone}
      paymentMethod={paymentMethod}
      onPaymentMethodChange={setPaymentMethod}
      isLoading={isLoading}
      canPay={canPay}
      error={
        error ??
        (productUnavailable
          ? failedPaymentNotice('상품 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
          : null)
      }
      onPay={requestPayment}
      onLogin={onLogin}
      singleSummary={{ quantity, deliveryMethod, requestedDeliveryDate }}
    />
  );
}
function LegacyCartCheckoutContent({ cartItems }: { cartItems: CartItem[] }) {
  const { data: session } = useSession();
  const onLogin = useRelogin();
  const router = useRouter();

  const [address, setAddress] = useState<DeliveryAddress>({
    address: '',
    addressDetail: '',
    zipCode: '',
  });
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(DEFAULT_PAYMENT_METHOD);
  const [state, setState] = useState<PaymentPagePhase>('idle');
  // 문구와 종류를 함께 둔다: 고객이 결제창을 닫은 안내(canceled)만 중립 면, 그 밖은 빨강 면으로 그린다.
  const [error, setError] = useState<PaymentFailureNotice | null>(null);
  const paymentAttemptIds = useRef(new Map<string, string>());
  // 이탈 경고·같은 탭 복귀 판단은 렌더를 기다리지 않고 이 값으로 한다(C-01).
  const phase = useRef<PaymentPagePhase>('idle');
  const attemptGeneration = useRef(0);
  const screenGone = useScreenGone();

  function transition(next: PaymentPagePhase) {
    phase.current = next;
    setState(next);
  }

  useEffect(
    () =>
      attachPaymentPageGuard(window, {
        getPhase: () => phase.current,
        onRestore: () => {
          attemptGeneration.current += 1;
          // 새로 로드된 복귀와 같게 다음 결제는 새 결제 시도 ID로 주문한다.
          paymentAttemptIds.current.clear();
          phase.current = 'idle';
          setState('idle');
          setError(null);
        },
      }),
    [],
  );

  const totalAmount = cartItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const cartValidationError = getCartValidationError(cartItems);
  const isLoading = state === 'creating' || state === 'paying';
  const canPay =
    !cartValidationError &&
    !isLoading &&
    hasDeliveryAddress(address) &&
    PHONE_PATTERN.test(deliveryPhone.trim()) &&
    !!session &&
    cartItems.length > 0;

  async function handlePay() {
    if (state !== 'idle' && state !== 'error') return;
    const generation = attemptGeneration.current;
    if (cartValidationError) {
      setError(failedPaymentNotice(cartValidationError));
      transition('error');
      return;
    }
    setError(null);

    const accessToken = session?.user?.accessToken ?? '';
    let configuration: ReturnType<typeof readPortonePaymentConfiguration>;
    try {
      configuration = readPortonePaymentConfiguration(paymentMethod);
    } catch {
      // 결제 설정 원문 대신 고객 문구를 보인다.
      setError(failedPaymentNotice(CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE));
      transition('error');
      return;
    }
    let PortOne: typeof import('@portone/browser-sdk/v2');
    try {
      PortOne = await import('@portone/browser-sdk/v2');
    } catch {
      setError(failedPaymentNotice(PAYMENT_WINDOW_FAILED_MESSAGE));
      transition('error');
      return;
    }
    // 모바일은 같은 탭 리다이렉트로 결과가 오므로 첫 결제 뒤 이 반복문은 이어지지 않는다.
    // 복귀 화면이 남은 미결제 상품 수를 안내할 수 있게 결제 전 기록에 남긴다.
    const browser = readBrowserPaymentContext();
    const redirectUrl = browser
      ? buildPaymentRedirectUrl(browser.origin, ORDER_PAYMENT_REDIRECT_PATH)
      : null;

    let lastOrderId: string | null = null;

    // 손님이 떠난 화면은 다음 주문을 만들지도, 결제창을 열지도 않는다.
    const abandoned = () => generation !== attemptGeneration.current || screenGone.current;

    for (const [index, item] of cartItems.entries()) {
      if (abandoned()) return;
      const itemKey = [
        item.storeId,
        item.productId,
        item.saleType,
        item.deliveryMethod,
        item.requestedDeliveryDate ?? '',
      ].join(':');
      const clientOrderRequestId = paymentAttemptIds.current.get(itemKey) ?? randomUuid();
      paymentAttemptIds.current.set(itemKey, clientOrderRequestId);
      transition('creating');
      const res = await fetch(`${API_URL}/stores/${item.storeId}/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          clientOrderRequestId,
          productId: item.productId,
          quantity: item.quantity,
          saleType: item.saleType,
          deliveryMethod: item.deliveryMethod,
          deliveryAddress: address,
          deliveryPhone: deliveryPhone.trim(),
          ...(item.requestedDeliveryDate
            ? { requestedDeliveryDate: item.requestedDeliveryDate }
            : {}),
          ...(item.saleType === 'group' && {
            groupBuyConsent: { agreed: true, agreedAt: new Date().toISOString() },
          }),
        } satisfies CreateOrderRequest & { clientOrderRequestId: string }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(failedPaymentNotice(orderCreateRejectionMessage(body)));
        transition('error');
        return;
      }
      const { orderId, portonePaymentParams } = await res.json();
      if (abandoned()) return;
      lastOrderId = orderId;
      attachCheckoutOrder(currentCheckoutStart().id, orderId);

      transition('paying');
      const pending = createPendingOrderPayment({
        paymentId: orderId,
        unpaidItemCount: cartItems.length - index - 1,
        // 앞 상품이 이미 결제됐다면 같은 장바구니로 다시 결제하면 중복 주문이 되므로 첫 상품만 재시도 경로를 둔다.
        retryPath: index === 0 ? (browser?.currentPath ?? null) : null,
        now: Date.now(),
      });
      savePendingOrderPayment(browser?.storage ?? null, pending);
      let response: Awaited<ReturnType<typeof PortOne.requestPayment>>;
      try {
        response = await PortOne.requestPayment({
          storeId: configuration.portoneStoreId,
          paymentId: orderId,
          orderName: portonePaymentParams.name,
          totalAmount: portonePaymentParams.amount,
          currency: 'KRW' as const,
          channelKey: configuration.channelKey,
          ...buildPortonePayMethodRequest(configuration.paymentMethod, {
            name: session?.user?.name,
            phone: deliveryPhone.trim(),
          }),
          ...(redirectUrl ? { redirectUrl } : {}),
        });
      } finally {
        // 같은 탭 복귀 뒤 새 결제가 저장한 기록은 지우지 않고 이 시도가 저장한 기록만 지운다.
        clearOwnPendingOrderPayment(browser?.storage ?? null, pending);
      }
      // 같은 탭 복귀로 상태를 되돌린 뒤 늦게 끝난 이전 결제창 결과는 무시한다.
      if (generation !== attemptGeneration.current) return;
      if (isPaymentWindowFailure(response)) {
        // PG 원문 코드는 화면에 쓰지 않고 고객 문구로 바꾼다. 취소인지 실패인지도 함께 담는다.
        setError(paymentFailureNotice(response));
        transition('error');
        return;
      }
      transition('idle');
    }

    sessionStorage.removeItem('checkout_cart');
    transition('done');
    // 결제창이 열린 사이 다른 화면으로 떠났으면 그 화면에서 갑자기 옮기지 않는다.
    if (lastOrderId && !screenGone.current) router.replace(`/order/success?orderId=${lastOrderId}`);
  }

  return (
    <CheckoutForm
      items={cartItems}
      totalAmount={totalAmount}
      address={address}
      onAddressChange={setAddress}
      deliveryPhone={deliveryPhone}
      onDeliveryPhoneChange={setDeliveryPhone}
      paymentMethod={paymentMethod}
      onPaymentMethodChange={setPaymentMethod}
      isLoading={isLoading}
      canPay={canPay}
      error={cartValidationError ? failedPaymentNotice(cartValidationError) : error}
      onPay={handlePay}
      onLogin={onLogin}
    />
  );
}
/**
 * 회차 주문이 마감됐을 때 결제 버튼 바로 위에 보이는 안내(C-13). 결제 버튼은 꺼지고 돌아갈 길만 준다.
 * 다음 회차 알림은 발송 기능이 없어 넣지 않는다.
 */
function RoundClosedNotice({
  placeLabel,
  onPlace,
  onHome,
}: {
  /** 다시 살 곳(lib/buy-again-place)으로 가는 버튼 이름. */
  placeLabel: string;
  onPlace: () => void;
  onHome: () => void;
}) {
  return (
    <div
      className="mb-3 p-3"
      role="alert"
      style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
    >
      <p className="m-0 text-base leading-[1.55]" style={{ fontWeight: 'var(--fw-bold)' }}>
        {ROUND_ORDER_CLOSED_MESSAGE}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className="flex-auto" onClick={onPlace}>
          {placeLabel}
        </Button>
        <Button variant="ghost" onClick={onHome}>
          홈으로
        </Button>
      </div>
    </div>
  );
}

/** 내 결제 대기 주문이 자리나 1인 상한을 잡고 있을 때, 마감·거절 안내 대신 그 주문을 이어서 결제하게 한다. */
function PendingOrderNotice({
  canReorder,
  placeLabel,
  onResume,
  onPlace,
}: {
  /** 그 주문을 취소하면 고친 내용으로 다시 주문할 수 있는지. */
  canReorder: boolean;
  /** 다시 살 곳(lib/buy-again-place)으로 가는 버튼 이름. */
  placeLabel: string;
  onResume: () => void;
  onPlace: () => void;
}) {
  return (
    <div
      className="mb-3 p-3"
      role="alert"
      data-testid="checkout-pending-order"
      style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
    >
      <p className="m-0 text-base leading-[1.55]" style={{ fontWeight: 'var(--fw-bold)' }}>
        {PENDING_ROUND_ORDER_TITLE}
      </p>
      <p className="m-0 mt-1 text-sm leading-[1.55]">{PENDING_ROUND_ORDER_DETAIL}</p>
      <p className="m-0 mt-1 text-sm leading-[1.55]">
        {PENDING_ROUND_ORDER_KEPT_NOTICE}
        {canReorder && ` ${PENDING_ROUND_ORDER_REORDER_NOTICE}`}
      </p>
      {/* 글자를 크게 쓰는 손님은 두 버튼이 한 줄에 들어가지 않는다. 글자가 잘리지 않게 줄을 바꾼다. */}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className="flex-auto" onClick={onResume}>
          {RESUME_PAYMENT_LABEL}
        </Button>
        <Button variant="ghost" onClick={onPlace}>
          {placeLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * 이미 결제한 줄 모르고 다시 눌렀을 때 결제 버튼 바로 위에 보이는 안내. 새 주문은 만들지 않았다.
 * 하나 더 사는 것은 막지 않으므로, 알고도 사려는 손님은 여기서 이어 간다.
 */
function AlreadyPaidNotice({
  itemNames,
  canPay,
  blockersId,
  onOrders,
  onBuyAgain,
}: {
  /** 이번 상품 가운데 일부만 결제됐을 때 그 이름. 모두 결제됐으면 비어 있다. */
  itemNames: string[];
  /** 결제 버튼과 같은 조건(주소·연락처·확인 체크 등)을 모두 채웠는지. */
  canPay: boolean;
  blockersId: string | undefined;
  onOrders: () => void;
  onBuyAgain: () => void;
}) {
  return (
    <div
      className="mb-3 p-3"
      role="alert"
      data-testid="checkout-already-paid"
      style={{ background: 'var(--color-apricot)', borderRadius: 'var(--radius)' }}
    >
      <p className="m-0 text-base leading-[1.55]" style={{ fontWeight: 'var(--fw-bold)' }}>
        {ALREADY_PAID_ITEM_TITLE}
      </p>
      {itemNames.length > 0 && (
        <p className="m-0 mt-1 text-sm leading-[1.55]">결제한 상품: {itemNames.join(', ')}</p>
      )}
      <p className="m-0 mt-1 text-sm leading-[1.55]">{ALREADY_PAID_ITEM_DETAIL}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className="flex-auto" onClick={onOrders}>
          {CHECKOUT_HOLD_LIMIT_ORDERS_LABEL}
        </Button>
        <Button
          variant="ghost"
          disabled={!canPay}
          aria-describedby={blockersId}
          onClick={onBuyAgain}
        >
          {CHECKOUT_BUY_AGAIN_LABEL}
        </Button>
      </div>
    </div>
  );
}

function RoundCartCheckoutContent({ cartItems }: { cartItems: RoundCartItem[] }) {
  const { data: session, status: sessionStatus } = useSession();
  const onLogin = useRelogin();
  const router = useRouter();
  // 결제사 화면에서 뒤로 오거나 "다시 결제하기"로 돌아오면 같은 장바구니에서 쓰던 입력값을 복원한다(C-05).
  // 기록은 계정에 묶여 있어, 로그인한 계정이 확인된 뒤에 그 계정의 기록만 복원한다.
  const userId = session?.user?.id ?? '';
  const draftCartKey = checkoutDraftCartKey(cartItems);
  const [address, setAddress] = useState<DeliveryAddress>(EMPTY_DELIVERY_ADDRESS);
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [requestNote, setRequestNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(DEFAULT_PAYMENT_METHOD);
  const [acquisition, setAcquisition] = useState<OrderAcquisitionSnapshot | null>(null);
  const storeId = cartItems[0]?.storeId ?? '';
  const saleRounds = useSaleRounds(storeId || null);
  const schedule = resolveRoundCheckoutSchedule(cartItems, saleRounds.rounds);
  // 벤치마킹 비교 기능: 선물하기(gift)
  const [gift, setGift] = useState<GiftState>(EMPTY_GIFT);
  const giftInfo = isFeatureOn('gift') ? giftPayload(gift, deliveryPhone) : null;
  // 포장 라벨(무료, 옵션 시트와 함께 켠다). 선물이면 보내는 분 이름이 라벨이라 따로 보내지 않는다.
  const [packageLabel, setPackageLabel] = useState<PackageLabelState>(EMPTY_PACKAGE_LABEL);
  // 문구 택: 고른 화분마다 새길 글. 택을 고른 상품이 없으면 칸도 요청도 없다.
  const [tagTextInput, setTagTextInput] = useState<TagTextInput>(EMPTY_TAG_TEXT_INPUT);
  const asksTagText = cartItems.some((item) => item.asksTagText);
  const tagTexts = tagTextPayload(cartItems, tagTextInput);
  const draftTagTexts = asksTagText ? tagTextInput : undefined;
  // 입력값 복원을 마친 계정. 이 값이 현재 계정과 같아진 뒤에만 저장한다.
  const [draftOwnerId, setDraftOwnerId] = useState<string | null>(null);
  const giftOn = isFeatureOn('gift') && gift.enabled;
  const packageLabelValue =
    isFeatureOn('option-sheet') && !giftOn ? packageLabelPayload(packageLabel) : null;

  useEffect(() => {
    setAcquisition(getAcquisitionSnapshot());
  }, []);

  // 계정이 확인되면 그 계정의 입력값을 한 번 복원한다. 다른 계정의 기록은 복원하지 않고 지운다.
  // 아래 자동 채움 effect보다 먼저 두어, 자동 채움이 복원값 위에서 빈 칸만 채우게 한다.
  useEffect(() => {
    if (!userId || draftOwnerId === userId) return;
    const restored = loadCheckoutDraft(
      readCheckoutDraftStorage(),
      draftCartKey,
      userId,
      Date.now(),
    );
    if (restored || draftOwnerId !== null) {
      // 같은 화면에서 계정이 바뀌었으면 이전 계정의 입력을 남기지 않는다.
      setAddress(restored?.address ?? EMPTY_DELIVERY_ADDRESS);
      setDeliveryPhone(restored?.deliveryPhone ?? '');
      setRequestNote(restored?.requestNote ?? '');
      setPackageLabel(restored?.packageLabel ?? EMPTY_PACKAGE_LABEL);
      setTagTextInput(
        restored?.tagTexts ? fitTagTextInput(cartItems, restored.tagTexts) : EMPTY_TAG_TEXT_INPUT,
      );
    }
    setDraftOwnerId(userId);
  }, [cartItems, draftCartKey, draftOwnerId, userId]);

  // 뒤로 와 화면이 그대로 복원되면 결제 상품만 새로 읽는다. 그사이 장바구니가 달라졌으면 앞 상품에 적은 택 문구가
  // 새 상품에 새겨지지 않게 빈 칸으로 시작하고, 같은 장바구니면 되살릴 때와 같은 규칙으로 맞춘다.
  const tagTextCart = useRef({ cartItems, draftCartKey });
  useEffect(() => {
    const before = tagTextCart.current;
    if (before.cartItems === cartItems) return;
    tagTextCart.current = { cartItems, draftCartKey };
    setTagTextInput((current) =>
      before.draftCartKey === draftCartKey
        ? fitTagTextInput(cartItems, current)
        : EMPTY_TAG_TEXT_INPUT,
    );
  }, [cartItems, draftCartKey]);

  // 계정에 저장된 기본 배송지·전화번호로 빈 칸만 채운다(결제 실패 뒤 다시 들어와도 그대로).
  const accessToken = session?.user?.accessToken;
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    void fetch(`${API_URL}/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((profile) => {
        if (cancelled || !profile) return;
        const prefill = pickCheckoutPrefill(profile);
        setAddress((current) => prefillAddress(current, prefill));
        setDeliveryPhone((current) => prefillPhone(current, prefill));
      })
      .catch(() => {
        // 자동 채움은 편의 기능이라 실패해도 직접 입력으로 진행한다.
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const {
    state,
    orderId,
    error,
    roundOrderClosed,
    checkoutHoldLimited,
    previousPaymentUnchecked,
    alreadyPaidItemIds,
    requestPayment,
    buyAgain,
  } = usePayment({
    storeId,
    orderRequest: {
      deliveryAddress: address,
      deliveryPhone: deliveryPhone.trim(),
      ...(requestNote.trim() ? { requestNote: requestNote.trim() } : {}),
      ...(schedule ? { requestedDeliveryDate: schedule.requestedDeliveryDate } : {}),
      ...(acquisition ? { acquisition } : {}),
      ...(giftInfo ? { gift: giftInfo } : {}),
      ...(typeof packageLabelValue === 'string' ? { packageLabel: packageLabelValue } : {}),
    },
    roundItems: cartItems,
    ...(asksTagText && tagTexts ? { tagTexts } : {}),
    accessToken: session?.user?.accessToken ?? '',
    paymentMethod,
    buyer: { name: session?.user?.name, phone: deliveryPhone.trim() },
  });

  // 입력이 바뀔 때마다 탭 저장소에만 남긴다(개인정보라 탭을 닫으면 사라진다).
  // 로그인이 끝난 뒤 적은 것도 이 화면을 연 계정의 것으로 남겨, 같은 계정으로 다시 로그인하면 복원한다.
  // 결제가 끝나면 usePayment가 기록을 지운다. 완료 화면으로 옮겨 가는 사이 로그인이 끝나도 다시 남기지 않는다.
  // 결제 단계(state)가 바뀔 때마다 저장하면 이미 결제한 주문을 정리하며 지운 기록이 되살아나므로 끝났는지만 본다.
  const paid = state === 'done';
  useEffect(() => {
    if (paid) return;
    if (!draftOwnerId || (userId && draftOwnerId !== userId)) return;
    saveCheckoutDraft(
      readCheckoutDraftStorage(),
      { address, deliveryPhone, requestNote, packageLabel, tagTexts: draftTagTexts },
      draftCartKey,
      draftOwnerId,
      Date.now(),
    );
  }, [
    address,
    deliveryPhone,
    draftCartKey,
    draftOwnerId,
    draftTagTexts,
    packageLabel,
    paid,
    requestNote,
    userId,
  ]);

  // 장바구니·결제 상품·입력값은 usePayment가 결제 성공 직후 정리했다. 여기서는 완료 화면으로만 옮긴다.
  useEffect(() => {
    if (state !== 'done' || !orderId) return;
    router.replace(`/order/success?orderId=${orderId}`);
  }, [orderId, router, state]);

  // 화면을 연 채 주문 마감 시각이 지나면 그 시각에 다시 그려 마감을 알아본다(C-13).
  // 타이머가 이르게 끝나 아직 마감 전이면 tick이 바뀌어 남은 시간만큼 다시 건다.
  const orderCloseAt = schedule?.round.schedule.orderCloseAt ?? null;
  const [closeTick, setCloseTick] = useState(0);
  useEffect(() => {
    void closeTick;
    if (!orderCloseAt) return;
    const delay = msUntilRoundOrderClose(orderCloseAt, Date.now());
    if (delay === null) return;
    const timer = window.setTimeout(() => setCloseTick((tick) => tick + 1), delay);
    return () => window.clearTimeout(timer);
  }, [closeTick, orderCloseAt]);

  // 옵션을 고른 상품은 옵션 금액을 더한 price를 쓴다(옵션이 없으면 price === roundPrice).
  const totalAmount = cartItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const isLoading = state === 'creating' || state === 'paying';
  // 주문이 회차 때문에 거절되면 회차를 새로 읽어 마감인지 자리가 찬 것인지 가린다. 다시 열려 있으면 결제를 막지 않는다.
  const currentRound = schedule?.round ?? null;
  const [refusedRound, setRefusedRound] = useState<typeof currentRound>(null);
  const refetchRounds = saleRounds.refetch;
  // 회차를 한 번도 읽지 못한 화면은 결제할 길이 없다. 서버나 신호가 돌아오면 저절로 다시 읽는다.
  const roundsUnread = saleRounds.status === 'error';
  const autoRetry = useAutoRetry(roundsUnread ? refetchRounds : null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 거절된 그때 화면이 가진 회차만 기억한다.
  useEffect(() => {
    if (!roundOrderClosed) return;
    setRefusedRound(currentRound);
    refetchRounds();
  }, [roundOrderClosed]);
  const roundBlock = checkoutRoundBlock({
    round: currentRound,
    nowMillis: Date.now(),
    closedByOrderResponse: roundOrderClosed,
    rereadAfterResponse: refusedRound !== null && refusedRound !== currentRound,
    paymentInFlight: isLoading || state === 'done',
  });
  const roundClosed = roundBlock !== null;
  const { items: savedCart } = useCart();
  const buyAgainAt = buyAgainPlace(savedCart, cartItems);
  const scheduleError = resolveRoundScheduleError(
    saleRounds.status,
    saleRounds.error,
    !!schedule,
    buyAgainAt.inCart,
  );
  const roundItemsChanged =
    scheduleError === ROUND_CHANGED_PAY_MESSAGE || scheduleError === ROUND_CHANGED_BUY_NOW_MESSAGE;
  const staleDetail = staleRoundsDetail(saleRounds.error);
  // 내 결제 대기 주문이 마지막 자리나 1인 상한을 잡고 있어 막힌 것일 수 있다. 그러면 그 주문을 이어서 결제하게 한다.
  const pendingOrder = usePendingRoundOrder({
    enabled:
      !isLoading &&
      state !== 'done' &&
      (roundClosed ||
        isRoundCapacityMessage(error?.message) ||
        isPendingItemLimitMessage(error?.message)),
    items: cartItems,
    user: session?.user,
    sessionLoading: sessionStatus === 'loading',
  });
  const resumeOrder = pendingOrder.order;
  // 마감 안내가 보이면 같은 뜻의 오류(API 거절 문구·회차 확인 안내)를 겹쳐 보이지 않는다.
  // 거절된 뒤 회차를 새로 읽어 보니 주문을 받고 있으면 마감 문구 대신 다시 눌러 달라고 한다.
  // 실패가 아니라 다시 살 수 있다는 소식이라 빨강 면이 아닌 중립 면에 둔다.
  const payError: PaymentFailureNotice | null =
    roundOrderClosed && !roundClosed
      ? { kind: 'canceled', message: ROUND_REOPENED_MESSAGE }
      : error;
  const formError =
    roundClosed || resumeOrder
      ? null
      : scheduleError
        ? failedPaymentNotice(scheduleError)
        : payError;
  const deliveryPhoneValid = isKoreanMobilePhone(deliveryPhone.trim());
  const canPay =
    !roundClosed &&
    !resumeOrder &&
    !isLoading &&
    !!schedule &&
    !saleRounds.isStale &&
    hasDeliveryAddress(address) &&
    deliveryPhoneValid &&
    !!session;
  // 선물을 켰으면 받는 분·보내는 분 이름을 모두 적어야 결제한다(gift).
  const giftReady = !isFeatureOn('gift') || !gift.enabled || giftInfo !== null;
  // 포장 라벨에 "문구 넣기"를 골랐으면 문구를 적어야 결제한다.
  const packageLabelReady = packageLabelValue !== 'invalid';

  return (
    <CheckoutForm
      items={cartItems}
      totalAmount={totalAmount}
      address={address}
      onAddressChange={setAddress}
      deliveryPhone={deliveryPhone}
      onDeliveryPhoneChange={setDeliveryPhone}
      deliveryPhoneError={deliveryPhoneValid ? null : ROUND_DELIVERY_PHONE_ERROR}
      requestNote={requestNote}
      onRequestNoteChange={setRequestNote}
      paymentMethod={paymentMethod}
      onPaymentMethodChange={setPaymentMethod}
      isLoading={isLoading}
      // 결제가 끝나 완료 화면으로 옮겨 가는 동안에도 고칠 수 없다. 고치면 지운 입력값이 다시 저장된다.
      inputsLocked={isLoading || paid}
      canPay={canPay && giftReady && packageLabelReady && tagTexts !== null}
      error={formError}
      errorAction={
        // 결제를 마치지 않은 이전 시도로 막혔거나 앞 결제를 확인하지 못했으면 주문 내역으로 가는 길을 둔다(C-02).
        // 회차 확인 오류(scheduleError)가 대신 보일 때는 이 버튼을 붙이지 않는다.
        formError && formError === error && (checkoutHoldLimited || previousPaymentUnchecked) ? (
          <Button
            variant="outline"
            size="md"
            className="mt-3 w-full"
            onClick={() => router.push(CHECKOUT_HOLD_LIMIT_ORDERS_PATH)}
          >
            {CHECKOUT_HOLD_LIMIT_ORDERS_LABEL}
          </Button>
        ) : formError && roundsUnread ? (
          <>
            <Button variant="outline" size="md" className="mt-3 w-full" onClick={refetchRounds}>
              다시 시도
            </Button>
            {autoRetry && (
              <p className="m-0 mt-2 text-center text-sm text-muted-foreground">
                {AUTO_RETRY_NOTE}
              </p>
            )}
          </>
        ) : formError && (scheduleError ? roundItemsChanged : needsItemChange(formError.message)) ? (
          // 상품이나 수량을 바꿔야 하는 안내에는 바꾸러 갈 곳을 둔다. 결제 화면에서는 고칠 수 없다.
          <Button
            variant="outline"
            size="md"
            className="mt-3 w-full"
            onClick={() => router.push(buyAgainAt.href)}
          >
            {buyAgainAt.label}
          </Button>
        ) : undefined
      }
      onPay={requestPayment}
      onLogin={onLogin}
      paidNotice={
        alreadyPaidItemIds && !roundClosed
          ? ({ canPay: canBuyAgain, blockersId }) => (
              <AlreadyPaidNotice
                itemNames={
                  alreadyPaidItemIds.length < cartItems.length
                    ? cartItems
                        .filter((item) => alreadyPaidItemIds.includes(item.roundItemId))
                        .map((item) => item.name)
                    : []
                }
                canPay={canBuyAgain}
                blockersId={blockersId}
                onOrders={() => router.push(CHECKOUT_HOLD_LIMIT_ORDERS_PATH)}
                onBuyAgain={() => {
                  // 앞 결제를 정리하면서 입력값 기록도 지워졌을 수 있다. 결제사에서 돌아와도 남도록 다시 적는다.
                  saveCheckoutDraft(
                    readCheckoutDraftStorage(),
                    { address, deliveryPhone, requestNote, packageLabel, tagTexts: draftTagTexts },
                    draftCartKey,
                    userId,
                    Date.now(),
                  );
                  void buyAgain();
                }}
              />
            )
          : undefined
      }
      tagTexts={asksTagText ? { value: tagTextInput, onChange: setTagTextInput } : undefined}
      roundPayReadiness={{ phoneValid: deliveryPhoneValid, giftReady, packageLabelReady }}
      closedNotice={
        resumeOrder ? (
          <PendingOrderNotice
            canReorder={canReorderAfterCancel(schedule?.round ?? null, Date.now())}
            onResume={() => router.push(pendingRoundOrderPath(resumeOrder))}
            placeLabel={buyAgainAt.label}
            onPlace={() => router.push(buyAgainAt.href)}
          />
        ) : roundClosed &&
          (pendingOrder.checking || (roundBlock !== 'full' && saleRounds.isRefreshing)) ? (
          <p className="m-0 mb-3 text-center text-sm text-muted-foreground" role="status">
            구매 가능 여부 확인 중
          </p>
        ) : roundBlock === 'full' ? (
          <RoundFullNotice
            className="mb-3"
            checking={saleRounds.isRefreshing}
            error={saleRounds.isStale ? saleRounds.error : null}
            inCart={buyAgainAt.inCart}
            onRetry={refetchRounds}
          >
            <Button type="button" variant="ghost" onClick={() => router.push(buyAgainAt.href)}>
              {buyAgainAt.label}
            </Button>
          </RoundFullNotice>
        ) : roundClosed ? (
          <RoundClosedNotice
            placeLabel={buyAgainAt.label}
            onPlace={() => router.push(buyAgainAt.href)}
            onHome={() => router.push('/')}
          />
        ) : undefined
      }
      roundDeliveryEndAt={schedule?.round.schedule.deliveryEndAt ?? null}
      benchmark={{
        arrivalLabel:
          isFeatureOn('arrival-everywhere') && schedule
            ? formatRoundTime(schedule.round.schedule.deliveryEndAt)
            : null,
        gift: isFeatureOn('gift') ? { value: gift, onChange: setGift } : undefined,
        packageLabel: isFeatureOn('option-sheet')
          ? { value: packageLabel, onChange: setPackageLabel }
          : undefined,
      }}
      notice={
        <>
          {saleRounds.isRefreshing && (
            <p className="m-0 mb-3 text-center text-sm text-muted-foreground" aria-live="polite">
              최신 회차 정보를 확인하는 중...
            </p>
          )}
          {saleRounds.isStale && (
            <div className="mb-4 rounded-lg bg-card p-4" role="alert">
              <p className="m-0 font-bold">최신 회차 정보를 불러오지 못했어요.</p>
              {staleDetail && (
                <p className="m-0 mt-1 text-sm text-muted-foreground">{staleDetail}</p>
              )}
              <Button variant="secondary" className="mt-2.5" onClick={saleRounds.refetch}>
                다시 시도
              </Button>
            </div>
          )}
        </>
      }
    />
  );
}

function CartCheckoutContent() {
  const router = useRouter();
  const { items: savedCart } = useCart();
  const [cart, setCart] = useState<LoadedCheckoutCart>({ kind: 'loading', items: [] });

  useEffect(() => {
    const readCart = () => {
      try {
        setCart(parseCheckoutCart(sessionStorage.getItem('checkout_cart')));
      } catch {
        setCart({ kind: 'invalid', items: [] });
      }
    };
    readCart();
    // 결제사 화면에서 뒤로 와 페이지가 메모리에서 그대로 복원되면(C-01) 결제 상태는 결제 전으로 되돌아간다.
    // 그사이 결제가 끝나 결제 상품이 비워졌을 수 있으니 같은 상품을 다시 결제하지 않게 새로 읽는다.
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) readCart();
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  if (cart.kind === 'loading') {
    return (
      <PageFrame title="결제">
        <p className="m-0 min-h-dvh py-5">결제 상품을 확인하는 중...</p>
      </PageFrame>
    );
  }
  if (cart.kind === 'invalid') {
    // 새 탭·주소 직접 열기처럼 탭 저장소에 결제할 상품이 없으면 막다른 화면 대신 돌아갈 길을 준다.
    const place = buyAgainPlace(savedCart, []);
    return (
      <PageFrame title="결제">
        <div className="mx-auto flex min-h-[50vh] max-w-[400px] flex-col justify-center gap-2 text-center">
          <p className="m-0 mb-4">결제할 상품 정보가 없어요. {place.how} 다시 결제해 주세요.</p>
          <Button
            className="min-h-14 w-full text-[17px] pc:mx-auto pc:w-[240px]"
            onClick={() => router.push(place.href)}
          >
            {place.label}
          </Button>
          {/* 장바구니가 비었으면 위 버튼이 이미 홈으로 간다. */}
          {place.inCart && (
            <Button
              variant="ghost"
              size="md"
              className="w-full pc:mx-auto pc:w-[240px]"
              onClick={() => router.push('/')}
            >
              홈으로
            </Button>
          )}
        </div>
      </PageFrame>
    );
  }
  return cart.kind === 'round' ? (
    <RoundCartCheckoutContent cartItems={cart.items} />
  ) : (
    <LegacyCartCheckoutContent cartItems={cart.items} />
  );
}
function CheckoutContent() {
  const params = useSearchParams();
  const fromCart = params.get('from') === 'cart';
  return fromCart ? <CartCheckoutContent /> : <SingleCheckoutContent />;
}

export default function CheckoutPage() {
  return (
    <>
      <Script
        src="https://t1.daumcdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js"
        strategy="lazyOnload"
      />
      <Suspense
        fallback={
          <PageFrame title="결제">
            <p className="m-0 min-h-dvh py-5">로딩 중...</p>
          </PageFrame>
        }
      >
        <CheckoutContent />
      </Suspense>
    </>
  );
}
