'use client';

import type { CreateOrderRequest, TagText } from '@greenhub/shared';
import { useEffect, useRef, useState } from 'react';
import { type CartItem, isRoundCartItem, type RoundCartItem } from '@/hooks/useCart';
import { useScreenGone } from '@/hooks/useScreenGone';
import { getApiBaseUrl } from '@/lib/api-base-url';
import {
  checkoutAttemptFingerprint,
  clearOwnCheckoutAttempt,
  isCheckoutAttemptEndedRejection,
  loadCheckoutAttemptId,
  readCheckoutAttemptPaidRejection,
  saveCheckoutAttempt,
} from '@/lib/checkout-attempt';
import {
  CHECKOUT_HOLD_LIMIT_MESSAGE,
  isCheckoutHoldLimitRejection,
} from '@/lib/checkout-hold-limit';
import {
  CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE,
  CheckoutMessageError,
  checkoutPaymentErrorMessage,
  orderCreateRejectionMessage,
  PAYMENT_WINDOW_FAILED_MESSAGE,
} from '@/lib/checkout-messages';
import { purchaseLines } from '@/lib/checkout-purchase';
import {
  isRoundOrderClosedRejection,
  ROUND_ORDER_CLOSED_MESSAGE,
} from '@/lib/checkout-round-closed';
import {
  acknowledgeOrders,
  attachCheckoutOrder,
  type CheckoutStart,
  currentCheckoutStart,
  mergeAcknowledged,
  readCheckoutStart,
  startCheckout,
} from '@/lib/checkout-start';
import { settleConfirmedOrder, settlePaidPurchase } from '@/lib/paid-checkout-cleanup';
import {
  isPaymentWindowFailure,
  isPaymentWindowSuccess,
  type PaymentFailureKind,
  type PaymentFailureNotice,
  paymentFailureNotice,
} from '@/lib/payment-failure-message';
import { attachPaymentPageGuard } from '@/lib/payment-page-guard';
import {
  buildPaymentRedirectUrl,
  clearOwnPendingOrderPayment,
  createPendingOrderPayment,
  ORDER_PAYMENT_REDIRECT_PATH,
  readBrowserPaymentContext,
  savePendingOrderPayment,
} from '@/lib/payment-redirect';
import {
  buildPortonePayMethodRequest,
  type PortoneBuyer,
  type PortonePaymentMethod,
  readPortonePaymentConfiguration,
} from '@/lib/portone-config';
import { randomUuid } from '@/lib/random-uuid';
import {
  checkPreviousPayment,
  PREVIOUS_PAYMENT_UNCHECKED_MESSAGE,
  readSameItemOrders,
  readServerOrder,
} from '@/lib/same-item-order';

export type PaymentMethod = PortonePaymentMethod;
export type PaymentState = 'idle' | 'creating' | 'paying' | 'done' | 'error';

interface BasePaymentOptions {
  storeId: string;
  accessToken: string;
  paymentMethod: PaymentMethod;
  /** 카드 결제창에 기본값으로 넘길 구매자 이름·전화. */
  buyer?: PortoneBuyer;
}

export type RoundPaymentOrderRequest = Pick<
  CreateOrderRequest,
  'deliveryAddress' | 'deliveryPhone'
> &
  Partial<
    Pick<
      CreateOrderRequest,
      'requestedDeliveryDate' | 'acquisition' | 'requestNote' | 'gift' | 'packageLabel'
    >
  >;

export type UsePaymentOptions = BasePaymentOptions &
  (
    | {
        orderRequest: CreateOrderRequest;
        roundItems?: undefined;
      }
    | {
        orderRequest: RoundPaymentOrderRequest;
        roundItems: RoundCartItem[];
        /** 문구 택을 고른 회차 상품의 화분마다 새길 글(정리한 글, 화분 순서). */
        tagTexts?: Readonly<Record<string, TagText[]>>;
      }
  );

interface UsePaymentResult {
  state: PaymentState;
  orderId: string | null;
  /** 화면에 보일 안내. 고객이 결제창을 닫은 경우만 kind가 canceled이고 그 밖의 실패·거절은 failed다. */
  error: PaymentFailureNotice | null;
  /** 회차 결제에서 주문 생성 API가 회차 주문 마감으로 거절했는지(C-13). 한 번 알아보면 이 화면에서는 유지한다. */
  roundOrderClosed: boolean;
  /**
   * 회차 결제에서 결제를 마치지 않은 이전 시도가 같은 회차 결제 예약 한도를 채워 주문 생성이 거절됐는지(C-02).
   * 다음 결제를 누르거나 같은 탭 복귀로 결제 전 상태가 되면 다시 false가 된다.
   */
  checkoutHoldLimited: boolean;
  /**
   * 같은 상품의 앞 결제가 됐는지 서버에서 확인하지 못해 새 주문을 만들지 않고 멈췄는지. 주문 내역으로 가는 길을 준다.
   * 다음 결제를 누르면 다시 false가 된다.
   */
  previousPaymentUnchecked: boolean;
  /**
   * 회차 결제에서 서버가 이미 결제했다고 알려 준 상품(회차 상품 ID). 새 주문은 만들지 않았다. 없으면 null이다.
   * 손님이 하나 더 사겠다고 고르면 buyAgain으로 이어 간다.
   */
  alreadyPaidItemIds: string[] | null;
  requestPayment: () => Promise<void>;
  /** 이미 결제했다는 안내를 보고도 같은 상품을 하나 더 산다. 새 결제로 시작한다. */
  buyAgain: () => Promise<void>;
}

interface PreparedOrderRequest {
  body: CreateOrderRequest & { clientOrderRequestId: string };
  expectedAmount?: number;
}

interface OrderPaymentResponse {
  orderId: string;
  paymentId: string;
  name: string;
  amount: number;
}

const MAX_IDENTIFIER_LENGTH = 128;
const UNSAFE_IDENTIFIER_CHARACTERS = '/?#\\';
// 결제 전 확인에 실패하면 화면에 보일 고객 문구(해요체).
const ROUND_AMOUNT_UNCHECKED_MESSAGE =
  '결제 금액을 확인하지 못했어요. 상품을 다시 골라 결제해 주세요.';
const ORDER_RESPONSE_UNCHECKED_MESSAGE =
  '결제 정보를 확인하지 못해 결제를 시작하지 않았어요. 잠시 후 다시 시도해 주세요.';

/** 결제 모듈을 받는다. 한 번 받으면 다시 내려받지 않고, 실패하면 다음에 부를 때 다시 받는다. */
function loadPaymentModule() {
  return import('@portone/browser-sdk/v2');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isSafeIdentifier(value: unknown): value is string {
  if (!isNonEmptyString(value) || value.length > MAX_IDENTIFIER_LENGTH || value.trim() !== value) {
    return false;
  }
  return ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || UNSAFE_IDENTIFIER_CHARACTERS.includes(character);
  });
}

function isPositiveQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isMoney(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isValidRoundPaymentItem(value: unknown, storeId: string): value is RoundCartItem {
  if (!isRecord(value)) return false;
  const item = value as unknown as CartItem;
  return (
    isRoundCartItem(item) &&
    isSafeIdentifier(item.productId) &&
    isNonEmptyString(item.name) &&
    typeof item.image === 'string' &&
    isPositiveQuantity(item.quantity) &&
    item.saleType === 'normal' &&
    item.deliveryMethod === 'direct' &&
    item.storeId === storeId &&
    isMoney(item.price) &&
    isMoney(item.roundPrice)
  );
}

function prepareRoundOrderRequest(
  options: Extract<UsePaymentOptions, { roundItems: RoundCartItem[] }>,
  clientOrderRequestId: string,
): PreparedOrderRequest {
  const { orderRequest, roundItems, storeId, tagTexts } = options;
  if (roundItems.length === 0) {
    throw new CheckoutMessageError('결제할 상품이 없어요. 상품을 다시 골라 결제해 주세요.');
  }
  if (!roundItems.every((item) => isValidRoundPaymentItem(item, storeId))) {
    throw new CheckoutMessageError('상품 정보를 확인하지 못했어요. 상품을 다시 골라 결제해 주세요.');
  }

  const firstItem = roundItems[0];
  if (!firstItem || roundItems.some((item) => item.roundId !== firstItem.roundId)) {
    throw new CheckoutMessageError('같은 회차 상품만 함께 결제할 수 있어요.');
  }
  const roundItemIds = roundItems.map((item) => item.roundItemId);
  if (new Set(roundItemIds).size !== roundItemIds.length) {
    throw new CheckoutMessageError('같은 상품이 두 번 담겨 있어요. 장바구니에서 확인해 주세요.');
  }

  const expectedAmount = roundItems.reduce((sum, item) => {
    // 옵션을 고른 상품은 옵션 금액을 더한 price, 아니면 price === roundPrice.
    const subtotal = item.price * item.quantity;
    if (!Number.isSafeInteger(subtotal) || subtotal < 0) {
      throw new CheckoutMessageError(ROUND_AMOUNT_UNCHECKED_MESSAGE);
    }
    return sum + subtotal;
  }, 0);
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0) {
    throw new CheckoutMessageError(ROUND_AMOUNT_UNCHECKED_MESSAGE);
  }

  return {
    body: {
      productId: firstItem.productId,
      quantity: firstItem.quantity,
      saleType: 'normal',
      deliveryMethod: 'direct',
      deliveryAddress: orderRequest.deliveryAddress,
      deliveryPhone: orderRequest.deliveryPhone,
      ...(orderRequest.requestedDeliveryDate
        ? { requestedDeliveryDate: orderRequest.requestedDeliveryDate }
        : {}),
      ...(orderRequest.acquisition ? { acquisition: orderRequest.acquisition } : {}),
      ...(orderRequest.requestNote ? { requestNote: orderRequest.requestNote } : {}),
      ...(orderRequest.gift ? { gift: orderRequest.gift } : {}),
      ...(orderRequest.packageLabel ? { packageLabel: orderRequest.packageLabel } : {}),
      roundId: firstItem.roundId,
      roundItems: roundItems.map((item) => ({
        roundItemId: item.roundItemId,
        quantity: item.quantity,
        ...(item.optionChoiceIds?.length ? { optionChoiceIds: item.optionChoiceIds } : {}),
        ...(item.asksTagText && tagTexts?.[item.roundItemId]
          ? { tagTexts: tagTexts[item.roundItemId] }
          : {}),
      })),
      clientOrderRequestId,
    },
    expectedAmount,
  };
}

function prepareOrderRequest(
  options: UsePaymentOptions,
  clientOrderRequestId: string,
): PreparedOrderRequest {
  if (options.roundItems !== undefined) {
    return prepareRoundOrderRequest(
      options as Extract<UsePaymentOptions, { roundItems: RoundCartItem[] }>,
      clientOrderRequestId,
    );
  }
  return {
    body: {
      ...options.orderRequest,
      clientOrderRequestId,
    },
  };
}

function readOrderPaymentResponse(value: unknown, expectedAmount?: number): OrderPaymentResponse {
  if (!isRecord(value) || !isSafeIdentifier(value.orderId)) {
    throw new CheckoutMessageError(ORDER_RESPONSE_UNCHECKED_MESSAGE);
  }
  if ('paymentId' in value && value.paymentId !== value.orderId) {
    throw new CheckoutMessageError(ORDER_RESPONSE_UNCHECKED_MESSAGE);
  }

  const parameters = value.portonePaymentParams;
  if (
    !isRecord(parameters) ||
    !isNonEmptyString(parameters.name) ||
    !isMoney(parameters.amount) ||
    parameters.amount <= 0
  ) {
    throw new CheckoutMessageError(ORDER_RESPONSE_UNCHECKED_MESSAGE);
  }
  if ('paymentId' in parameters && parameters.paymentId !== value.orderId) {
    throw new CheckoutMessageError(ORDER_RESPONSE_UNCHECKED_MESSAGE);
  }
  if (expectedAmount !== undefined && parameters.amount !== expectedAmount) {
    throw new CheckoutMessageError(
      '결제 금액이 화면과 달라 결제를 시작하지 않았어요. 상품과 금액을 다시 확인해 주세요.',
    );
  }

  return {
    orderId: value.orderId,
    paymentId: value.orderId,
    name: parameters.name,
    amount: parameters.amount,
  };
}

/**
 * 서버가 이번 요청으로 주문을 만들지 않고 확정 거절한 4xx인지 판정한다.
 * 408(요청 시간 초과)·429(요청 제한)는 재시도 대상이라 결제 시도 ID를 유지한다.
 */
function isSettledRejection(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

async function readRejection(response: Response): Promise<Record<string, any>> {
  return response.json().catch(() => ({}));
}

/** 이미 결제했다고 알릴 상품과 그 주문. 하나 더 사겠다고 고르면 이 주문들을 확인 목록에 넣는다. */
interface AlreadyPaid {
  orderIds: string[];
  itemIds: string[];
}

export function usePayment(options: UsePaymentOptions): UsePaymentResult {
  const [state, setState] = useState<PaymentState>('idle');
  const [orderId, setOrderId] = useState<string | null>(null);
  const [error, setError] = useState<PaymentFailureNotice | null>(null);
  const [roundOrderClosed, setRoundOrderClosed] = useState(false);
  const [checkoutHoldLimited, setCheckoutHoldLimited] = useState(false);
  const [previousPaymentUnchecked, setPreviousPaymentUnchecked] = useState(false);
  const [alreadyPaid, setAlreadyPaid] = useState<AlreadyPaid | null>(null);
  // 이 화면이 맡은 결제. 손님이 이미 아는 주문(확인 목록)과 이 결제로 만든 주문을 담는다.
  const checkoutStart = useRef<CheckoutStart | null>(null);
  if (options.roundItems !== undefined) checkoutStart.current ??= currentCheckoutStart();
  const paymentAttemptId = useRef<string | null>(null);
  // paymentAttemptId를 만든 주문 내용의 지문. 내용이 바뀌면 같은 ID를 쓰지 않는다(C-02).
  const paymentAttemptFingerprint = useRef<string | null>(null);
  // 페이지 복원 처리(effect)가 최신 주문 종류를 읽도록 ref에 둔다.
  const isRoundOrderRef = useRef(false);
  isRoundOrderRef.current = options.roundItems !== undefined;
  const currentState = useRef<PaymentState>('idle');
  // 같은 탭 복귀로 결제 상태를 되돌리면 올라간다. 끝나지 않은 이전 결제창 결과가 늦게 와도 화면을 바꾸지 않는다.
  const attemptGeneration = useRef(0);

  function transition(nextState: PaymentState) {
    currentState.current = nextState;
    setState(nextState);
  }

  // 주문 생성 중에만 이탈 확인창을 띄우고, 결제사 화면에서 뒤로 와 페이지가 그대로 복원되면
  // "처리 중..."에 고정되지 않게 결제 전 상태로 되돌린다(C-01). 단계는 동기적으로 갱신되는 ref로 판단한다.
  useEffect(
    () =>
      attachPaymentPageGuard(window, {
        getPhase: () => currentState.current,
        onRestore: () => {
          attemptGeneration.current += 1;
          // 회차 주문은 내용이 같으면 같은 결제 시도 ID로 기존 주문·예약을 이어 쓴다(C-02). API가 끝난 시도를
          // 거절하면 새 ID로 바꾼다. 회차가 아닌 주문은 예전처럼 새 ID로 주문한다(#328).
          if (!isRoundOrderRef.current) paymentAttemptId.current = null;
          currentState.current = 'idle';
          setCheckoutHoldLimited(false);
          setPreviousPaymentUnchecked(false);
          setAlreadyPaid(null);
          // 결제 화면은 복원되면 결제 상품을 다시 읽는다. 그 상품을 시작한 결제로 맞춘다.
          checkoutStart.current = readCheckoutStart() ?? checkoutStart.current;
          setState('idle');
          setError(null);
        },
      }),
    [],
  );
  const screenGone = useScreenGone();

  // 결제 모듈은 화면이 열릴 때 미리 받는다. 여기서 실패해도 결제를 누를 때 다시 받으므로 알리지 않는다.
  useEffect(() => {
    loadPaymentModule().catch(() => undefined);
  }, []);

  function forgetAttempt() {
    paymentAttemptId.current = null;
    paymentAttemptFingerprint.current = null;
  }

  /** 주문을 만들지 않고 이미 결제한 상품이라고 알린다. 화면은 결제 전 상태로 둔다. */
  function reportAlreadyPaid(paid: AlreadyPaid) {
    setError(null);
    setAlreadyPaid(paid);
    transition('idle');
  }

  /** 이미 결제했다는 주문을 서버에서 읽어, 결제가 확인된 것만 정리한다. 취소·환불 중이거나 읽지 못하면 그대로 둔다. */
  function settlePaidOrders(orderIds: string[]) {
    for (const id of orderIds) {
      void readServerOrder(id, options.accessToken).then(settleConfirmedOrder);
    }
  }

  async function buyAgain() {
    if (!options.roundItems || !alreadyPaid || currentState.current !== 'idle') return;
    const known = mergeAcknowledged(
      checkoutStart.current?.acknowledgedOrders ?? [],
      alreadyPaid.orderIds.map((orderId) => ({ orderId, paymentState: 'paid' })),
    );
    try {
      // 앞 결제를 정리하면서 결제 상품이 지워졌을 수 있어 다시 저장한다. 새 시작이라 늦게 끝난 정리가 지우지 않는다.
      checkoutStart.current = startCheckout(options.roundItems, known);
    } catch {
      checkoutStart.current = acknowledgeOrders(currentCheckoutStart(), known);
    }
    await requestPayment();
  }

  async function requestPayment() {
    if (currentState.current !== 'idle' && currentState.current !== 'error') return;
    const lines = options.roundItems ? purchaseLines(options.roundItems) : [];
    const generation = attemptGeneration.current;
    // 손님이 떠난 화면은 결제창을 열지 않는다. 결제가 돼도 장바구니 정리·완료 화면 이동을 할 화면이 없다. 이미 만든
    // 주문은 결제 대기와 예약으로 남고, 결제 시도 기록도 지우지 않아 돌아와 다시 결제하면 같은 ID로 이어 쓴다(C-02).
    const abandoned = () => generation !== attemptGeneration.current || screenGone.current;
    transition('creating');
    setCheckoutHoldLimited(false);
    setPreviousPaymentUnchecked(false);
    setAlreadyPaid(null);
    setRoundOrderClosed(false);
    setError(null);
    const isRoundOrder = options.roundItems !== undefined;
    const attemptStorage = isRoundOrder ? (readBrowserPaymentContext()?.storage ?? null) : null;
    // 결제 시도 ID 규칙(C-02, 2026-12-05):
    // - 서버가 확정 거절(4xx)하면 아무것도 만들지 않았으므로 다음에는 새 ID로 주문한다.
    // - 응답 없음·5xx처럼 서버 처리 여부가 불확실하면 같은 ID로 멱등 재시도한다.
    // - 회차 주문은 결제창을 닫거나 취소해도 주문 내용이 같으면 같은 ID로 기존 주문·예약을 이어 쓴다.
    //   시도마다 예약이 쌓여 한도(3건)에 걸리지 않게 한다. API는 기존 주문이 결제 대기이고 예약이 살아
    //   있을 때만 돌려주고, 끝난 시도면 CHECKOUT_ATTEMPT_ENDED로 거절해 새 ID로 한 번 다시 주문한다.
    // - 그 주문이 이미 결제됐으면 CHECKOUT_ATTEMPT_PAID, 다른 주문으로 같은 상품을 이미 샀으면
    //   SAME_ITEM_ORDER_EXISTS다. 새로 주문하지 않고 이미 결제했다고 알린다(2026-12-24).
    let attemptSettled = false;
    // 이 요청이 쓴 결제 시도 ID. 늦게 온 거절이 그사이 새로 시작한 결제의 기록을 지우지 않게 이 값으로만 지운다.
    let attemptId: string | null = null;
    let paymentWindowFailed = false;
    // 고객이 결제창을 닫은 경우만 canceled로 바꾼다. 화면은 이 값으로 안내 면(중립·빨강)을 고른다.
    let failureKind: PaymentFailureKind = 'failed';

    try {
      let configuration: ReturnType<typeof readPortonePaymentConfiguration>;
      try {
        configuration = readPortonePaymentConfiguration(options.paymentMethod);
      } catch {
        // 결제 설정 오류 원문 대신 고객 문구를 보인다.
        throw new CheckoutMessageError(CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE);
      }
      const firstRequest = prepareOrderRequest(options, '').body;
      // 결제 모듈을 받은 뒤에만 주문을 만든다. 주문부터 만들면 결제할 수 없는데 수량과 배송지가 잡힌다.
      let PortOne: Awaited<ReturnType<typeof loadPaymentModule>>;
      try {
        PortOne = await loadPaymentModule();
      } catch {
        throw new CheckoutMessageError(PAYMENT_WINDOW_FAILED_MESSAGE);
      }
      if (abandoned()) return;
      const fingerprint = checkoutAttemptFingerprint(
        options.storeId,
        firstRequest as unknown as Record<string, unknown>,
      );
      const beginNewAttempt = () => {
        const id = randomUuid();
        paymentAttemptId.current = id;
        paymentAttemptFingerprint.current = fingerprint;
        saveCheckoutAttempt(attemptStorage, { id, fingerprint, savedAt: Date.now() });
        return id;
      };
      if (!paymentAttemptId.current || paymentAttemptFingerprint.current !== fingerprint) {
        const storedId = loadCheckoutAttemptId(attemptStorage, fingerprint, Date.now());
        if (storedId) {
          paymentAttemptId.current = storedId;
          paymentAttemptFingerprint.current = fingerprint;
        } else {
          beginNewAttempt();
        }
      }
      attemptId = paymentAttemptId.current as string;

      let prepared = prepareOrderRequest(options, attemptId);
      const postOrder = () =>
        fetch(`${getApiBaseUrl()}/stores/${encodeURIComponent(options.storeId)}/orders`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.accessToken}`,
          },
          // 손님이 이미 아는 주문을 늘 함께 보낸다(같은 시도를 이어 쓸 때도). 주문 내용이 아니므로 결제 시도 지문에는 넣지 않는다.
          body: JSON.stringify(
            isRoundOrder
              ? {
                  ...prepared.body,
                  acknowledgedOrders: checkoutStart.current?.acknowledgedOrders ?? [],
                }
              : prepared.body,
          ),
        });
      let res = await postOrder();
      let body = res.ok ? {} : await readRejection(res);
      if (isRoundOrder && isCheckoutAttemptEndedRejection(res.status, body)) {
        if (abandoned()) return;
        // 이전 시도의 주문이 결제되지 않고 끝났다(취소·만료). 새 ID로 한 번만 다시 주문한다.
        attemptId = beginNewAttempt();
        prepared = prepareOrderRequest(options, attemptId);
        res = await postOrder();
        body = res.ok ? {} : await readRejection(res);
      }
      const settledOrderIds = new Set<string>();
      let sameItemOrders = isRoundOrder ? readSameItemOrders(res.status, body) : null;
      if (sameItemOrders && sameItemOrders.length > 0 && !sameItemOrders.some((it) => it.paid)) {
        // 같은 상품의 앞 주문이 모두 결제 대기다. 정말 결제되지 않았는지 확인하고, 모두 그렇다면 한 번만 다시 보낸다.
        if (abandoned()) return;
        const checked = await Promise.all(
          sameItemOrders.map(async (sameItem) => ({
            sameItem,
            ...(await checkPreviousPayment(sameItem.orderId, options.accessToken)),
          })),
        );
        // 결제를 확인하면서 읽은 주문으로 바로 정리한다. 아래에서 같은 주문을 다시 읽지 않는다.
        for (const { sameItem, payment, order } of checked) {
          if (payment !== 'paid') continue;
          settleConfirmedOrder(order);
          settledOrderIds.add(sameItem.orderId);
        }
        if (abandoned()) return;
        checkoutStart.current = acknowledgeOrders(
          checkoutStart.current ?? currentCheckoutStart(),
          checked
            .filter((it) => it.payment === 'unpaid')
            .map((it) => ({ orderId: it.sameItem.orderId, paymentState: 'pending' })),
        );
        if (checked.every((it) => it.payment === 'unpaid')) {
          res = await postOrder();
          body = res.ok ? {} : await readRejection(res);
          sameItemOrders = readSameItemOrders(res.status, body);
        } else {
          sameItemOrders = checked.map((it) => ({ ...it.sameItem, paid: it.payment === 'paid' }));
        }
      }
      if (sameItemOrders) {
        const paidOrders = sameItemOrders.filter((order) => order.paid);
        if (paidOrders.length > 0) {
          const orderIds = paidOrders.map((order) => order.orderId);
          if (!abandoned()) {
            reportAlreadyPaid({
              orderIds,
              itemIds: [...new Set(paidOrders.flatMap((order) => order.roundItemIds))],
            });
          }
          settlePaidOrders(orderIds.filter((id) => !settledOrderIds.has(id)));
          return;
        }
        // 앞 결제가 됐는지 모른다. 새로 주문하면 두 번 결제될 수 있어 멈춘다.
        setPreviousPaymentUnchecked(true);
        throw new CheckoutMessageError(PREVIOUS_PAYMENT_UNCHECKED_MESSAGE);
      }
      if (!res.ok) {
        const paidAttempt = isRoundOrder
          ? readCheckoutAttemptPaidRejection(res.status, body)
          : null;
        if (paidAttempt) {
          // 이 시도는 끝났다. 손님이 하나 더 사겠다고 고르면 새 시도로 주문한다.
          if (paymentAttemptId.current === attemptId) forgetAttempt();
          clearOwnCheckoutAttempt(attemptStorage, attemptId);
          const orderIds = paidAttempt.orderId ? [paidAttempt.orderId] : [];
          if (!abandoned()) {
            reportAlreadyPaid({ orderIds, itemIds: lines.map((line) => line.roundItemId) });
          }
          settlePaidOrders(orderIds);
          return;
        }
        attemptSettled = isSettledRejection(res.status);
        // 회차 주문 창이 닫혀 거절되면(예약·주문을 만들지 않는다) 화면이 마감 안내로 바꿀 수 있게 알린다.
        if (options.roundItems !== undefined && isRoundOrderClosedRejection(res.status, body)) {
          setRoundOrderClosed(true);
          throw new CheckoutMessageError(ROUND_ORDER_CLOSED_MESSAGE);
        }
        // 결제를 마치지 않은 이전 시도가 예약 한도를 채워 거절되면(예약·주문을 만들지 않는다)
        // 언제 다시 결제할 수 있는지와 주문 내역으로 가는 길을 보이도록 알린다(C-02).
        if (options.roundItems !== undefined && isCheckoutHoldLimitRejection(res.status, body)) {
          setCheckoutHoldLimited(true);
          throw new CheckoutMessageError(CHECKOUT_HOLD_LIMIT_MESSAGE);
        }
        throw new CheckoutMessageError(orderCreateRejectionMessage(body));
      }
      const payment = readOrderPaymentResponse(await res.json(), prepared.expectedAmount);
      setOrderId(payment.orderId);
      if (checkoutStart.current) attachCheckoutOrder(checkoutStart.current.id, payment.orderId);

      transition('paying');
      // 결제창을 열기 직전 확인. 여기부터 requestPayment까지는 기다리는 일이 없어야 한다.
      if (abandoned()) return;
      // 모바일은 같은 탭에서 결제사로 이동했다가 redirectUrl로 돌아온다(PC는 그대로 Promise).
      // 페이지가 새로 로드되므로 복귀 뒤 정리에 필요한, 이 결제가 산 것만 sessionStorage에 남긴다.
      const browser = readBrowserPaymentContext();
      const redirectUrl = browser
        ? buildPaymentRedirectUrl(browser.origin, ORDER_PAYMENT_REDIRECT_PATH)
        : null;
      const pending = createPendingOrderPayment({
        paymentId: payment.paymentId,
        lines,
        attemptId,
        retryPath: browser?.currentPath ?? null,
        now: Date.now(),
      });
      const recorded = savePendingOrderPayment(browser?.storage ?? null, pending);
      const response = await PortOne.requestPayment({
        storeId: configuration.portoneStoreId,
        paymentId: payment.paymentId,
        orderName: payment.name,
        totalAmount: payment.amount,
        currency: 'KRW' as const,
        channelKey: configuration.channelKey,
        ...buildPortonePayMethodRequest(configuration.paymentMethod, options.buyer),
        ...(redirectUrl ? { redirectUrl } : {}),
      });
      // 결제가 끝났으면 화면이 남아 있는지와 상관없이 여기서 바로 정리한다. 화면의 effect에 맡기면 떠난 뒤에는 돌지 않아
      // 결제한 상품이 장바구니에 남는다. 취소·실패면 기록만 지운다. 응답이 없거나 결제창이 오류로 끝나면 결제됐는지
      // 모르므로, 결과 화면이 서버에서 확인하도록 기록을 남겨 둔다.
      if (isRoundOrder && isPaymentWindowSuccess(response)) {
        settlePaidPurchase({ orderId: payment.orderId, attemptId, lines }, recorded);
      } else if (response) {
        clearOwnPendingOrderPayment(browser?.storage ?? null, pending);
      }
      if (generation !== attemptGeneration.current) return;

      if (isPaymentWindowFailure(response)) {
        paymentWindowFailed = true;
        // PG 원문 코드("[PAY_PROCESS_CANCELED] …")는 화면에 쓰지 않고 고객 문구로 바꾼다.
        const notice = paymentFailureNotice(response);
        failureKind = notice.kind;
        throw new CheckoutMessageError(notice.message);
      }

      transition('done');
    } catch (e: unknown) {
      if (generation !== attemptGeneration.current) return;
      // 회차가 아닌 주문은 결제창 실패 뒤에도 예전처럼 새 ID로 주문한다.
      if (attemptSettled || (paymentWindowFailed && !isRoundOrder)) {
        if (paymentAttemptId.current === attemptId) forgetAttempt();
        clearOwnCheckoutAttempt(attemptStorage, attemptId);
      }
      setError({ kind: failureKind, message: checkoutPaymentErrorMessage(e) });
      transition('error');
    }
  }

  return {
    state,
    orderId,
    error,
    roundOrderClosed,
    checkoutHoldLimited,
    previousPaymentUnchecked,
    alreadyPaidItemIds: alreadyPaid?.itemIds ?? null,
    requestPayment,
    buyAgain,
  };
}
