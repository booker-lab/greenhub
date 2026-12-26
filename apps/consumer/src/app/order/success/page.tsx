'use client';

import type { OrderStatus } from '@greenhub/shared';
import { StatusDot } from '@greenhub/ui/components/status-dot';
import { CircleAlert, CircleX, Clock } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { OrchidDrawing } from '@/components/ProductPhoto';
import { Button } from '@/components/Button';
import OrderSuccessGuide from '@/components/benchmark/OrderSuccessGuide';
import SiteHeader from '@/components/SiteHeader';
import { useCart } from '@/hooks/useCart';
import { useOrderStatus } from '@/hooks/useOrderStatus';
import { usePublicSaleRound } from '@/hooks/useSaleRounds';
import { buyAgainPlaceOfOrder } from '@/lib/buy-again-place';
import { isFeatureOn } from '@/lib/features';
import { formatCancelReason, isPaymentTimeoutCancelled } from '@/lib/order-cancel-reason';
import { orderCardHeadline } from '@/lib/order-card-line';
import { formatOrderDeliveryDate, formatOrderDeliveryNotice } from '@/lib/order-delivery-date';
import {
  ORDER_CANCELLING_TITLE,
  orderDisplayStatus,
  orderStatusLabel,
  orderStatusTone,
} from '@/lib/order-status';
import { settleConfirmedOrder } from '@/lib/paid-checkout-cleanup';
import { paymentFailureMessage } from '@/lib/payment-failure-message';
import {
  type OrderPaymentReturn,
  findPendingOrderPayment,
  type PaymentRedirectResult,
  parsePaymentRedirectResult,
  readBrowserPaymentContext,
  resolveOrderPaymentReturn,
  takePendingOrderPayment,
} from '@/lib/payment-redirect';

const ORDER_STATUSES = new Set<OrderStatus>([
  'PENDING',
  'RECRUITING',
  'CONFIRMED',
  'ACCEPTED',
  'PREPARING',
  'DELIVERING',
  'DELIVERY_HELD',
  'HUB_ARRIVED',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
  'REVIEWED',
  'CLOSED_UNDELIVERED',
]);
const SUCCESS_STATUSES = new Set<OrderStatus>(['ACCEPTED', 'RECRUITING']);
const WAITING_OR_CANCELLED_STATUSES = new Set<OrderStatus>(['PENDING', 'CANCELLED']);
const MAX_IDENTIFIER_LENGTH = 128;
const UNSAFE_IDENTIFIER_CHARACTERS = '/?#\\';
const ROUND_ORDER_NUMBER_PATTERN = /^\d{8}-\d{6}$/;

interface SuccessOrderItem {
  id: string;
  productName: string;
  quantity: number;
  subtotalAmount: number;
}

interface SuccessOrderView {
  orderNumber: string;
  isRoundOrder: boolean;
  items: SuccessOrderItem[];
  totalQuantity: number;
  totalAmount: number;
}

type ValidOrderRecord = Record<string, unknown> & {
  id: string;
  status: OrderStatus;
};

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

function isMoney(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function parseOrderId(values: string[]): string | null {
  return values.length === 1 && isSafeIdentifier(values[0]) ? values[0] : null;
}

/**
 * 조회할 주문 ID. 모바일 결제 리다이렉트 복귀는 `paymentId`(= 주문 ID)로 오고,
 * 기존 Promise 완료 경로는 `orderId`로 온다. 실패·손상 복귀는 조회하지 않는다.
 */
function resolveSuccessOrderId(
  orderIdValues: string[],
  redirectResult: PaymentRedirectResult,
): string | null {
  if (redirectResult.kind === 'failure' || redirectResult.kind === 'invalid') return null;
  if (redirectResult.kind === 'success') {
    if (orderIdValues.length > 0 && parseOrderId(orderIdValues) !== redirectResult.paymentId) {
      return null;
    }
    return redirectResult.paymentId;
  }
  return parseOrderId(orderIdValues);
}

function readOrderRecord(value: unknown, requestedOrderId: string): ValidOrderRecord | null {
  if (
    !isRecord(value) ||
    !isSafeIdentifier(value.id) ||
    value.id !== requestedOrderId ||
    typeof value.status !== 'string' ||
    !ORDER_STATUSES.has(value.status as OrderStatus)
  ) {
    return null;
  }
  return value as ValidOrderRecord;
}

function readRoundOrderItems(value: unknown): SuccessOrderItem[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;

  const items: SuccessOrderItem[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !isSafeIdentifier(item.roundItemId) ||
      !isSafeIdentifier(item.productId) ||
      !isNonEmptyString(item.productName) ||
      !isMoney(item.unitPrice) ||
      !isPositiveQuantity(item.quantity) ||
      !isMoney(item.subtotalAmount)
    ) {
      return null;
    }
    const expectedSubtotal = item.unitPrice * item.quantity;
    if (!Number.isSafeInteger(expectedSubtotal) || item.subtotalAmount !== expectedSubtotal) {
      return null;
    }
    items.push({
      id: item.roundItemId,
      productName: item.productName,
      quantity: item.quantity,
      subtotalAmount: item.subtotalAmount,
    });
  }
  return new Set(items.map((item) => item.id)).size === items.length ? items : null;
}

function readSuccessOrder(value: unknown, requestedOrderId: string): SuccessOrderView | null {
  const order = readOrderRecord(value, requestedOrderId);
  if (!order || !SUCCESS_STATUSES.has(order.status)) return null;

  const hasRoundIdentity =
    order.schemaVersion === 2 || (order.roundId !== undefined && order.roundId !== null);
  if (!hasRoundIdentity) {
    if (order.orderNumber !== undefined && !isSafeIdentifier(order.orderNumber)) return null;
    return {
      orderNumber: order.orderNumber ?? requestedOrderId,
      isRoundOrder: false,
      items: [],
      totalQuantity: 0,
      totalAmount: 0,
    };
  }

  if (
    order.schemaVersion !== 2 ||
    !isSafeIdentifier(order.roundId) ||
    typeof order.orderNumber !== 'string' ||
    !ROUND_ORDER_NUMBER_PATTERN.test(order.orderNumber) ||
    order.saleType !== 'normal' ||
    order.deliveryMethod !== 'direct' ||
    order.deliveryFee !== 0 ||
    !isMoney(order.totalAmount)
  ) {
    return null;
  }

  const items = readRoundOrderItems(order.orderItems);
  if (!items) return null;
  const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const totalAmount = items.reduce((sum, item) => sum + item.subtotalAmount, 0);
  if (
    !Number.isSafeInteger(totalQuantity) ||
    !Number.isSafeInteger(totalAmount) ||
    order.totalAmount !== totalAmount
  ) {
    return null;
  }

  return {
    orderNumber: order.orderNumber,
    isRoundOrder: true,
    items,
    totalQuantity,
    totalAmount,
  };
}

// 결제 확인(PENDING)·성공(ACCEPTED/RECRUITING)·취소 외의 유효 상태는 이미 결제가 끝나
// 다음 단계로 진행된 주문이다(뒤로 가기·재진입 등). 빈 화면 대신 접수 안내를 보인다.
function isReceivedStatus(status: OrderStatus): boolean {
  return (
    ORDER_STATUSES.has(status) &&
    !SUCCESS_STATUSES.has(status) &&
    !WAITING_OR_CANCELLED_STATUSES.has(status)
  );
}

// 결과 화면 맨 위의 그림(ui-redesign-plan.md §3.3): 주문이 됐으면 난초 선 그림, 아니면 상태 아이콘이다.
// 뜻은 바로 아래 제목이 전하므로 보조 기술에는 숨긴다.
const STATUS_ICON = { waiting: Clock, danger: CircleX, alert: CircleAlert };

function StatusMark({ icon }: { icon: 'success' | keyof typeof STATUS_ICON }) {
  const Icon = icon === 'success' ? null : STATUS_ICON[icon];
  return (
    <div
      aria-hidden
      className="mb-5 flex h-[100px] w-20 pc:mb-4 pc:h-20 items-center justify-center rounded-(--photo-radius)"
      style={{
        background: 'var(--color-apricot)',
        color: icon === 'waiting' ? 'var(--color-text)' : 'var(--color-danger)',
      }}
    >
      {Icon ? <Icon size={34} strokeWidth={1.9} /> : <OrchidDrawing className="w-14" />}
    </div>
  );
}

const TITLE_FONT = {
  color: 'var(--color-text)',
  fontFamily: 'var(--font-title)',
  fontWeight: 'var(--fw-bold)',
  letterSpacing: '-0.03em',
} as const;
const RESULT_TITLE = 'm-0 text-[34px] leading-[1.26] pc:text-[42px]';
const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
// PC에서는 버튼을 글 폭만큼 늘리지 않고 왼쪽 글 아래에 나란히 둔다.
const ACTIONS = 'flex flex-col gap-2 pc:flex-row pc:items-center';
const PRIMARY_ACTION = 'min-h-14 w-full text-[17px] pc:w-[240px]';
const HOME_ACTION = 'w-full pc:w-auto pc:px-5';

/** 주문 완료 화면의 틀. PC는 공용 머리와 읽기 좋은 폭의 한 단이다. */
function ResultFrame({ children }: { children: ReactNode }) {
  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <div className="mx-auto max-w-[600px] px-5 pt-12 pb-10 pc:pt-4 pc:pb-20">{children}</div>
    </div>
  );
}

function OrderResultActions({ onOrders, onHome }: { onOrders: () => void; onHome: () => void }) {
  return (
    <div className={`mt-8 ${ACTIONS}`}>
      <Button className={PRIMARY_ACTION} onClick={onOrders}>
        주문 내역 보기
      </Button>
      <Button variant="ghost" size="md" className={HOME_ACTION} onClick={onHome}>
        홈으로
      </Button>
    </div>
  );
}

function ErrorHeadline({ message }: { message: string }) {
  return (
    <>
      <StatusMark icon="alert" />
      <h1 className={RESULT_TITLE} style={TITLE_FONT}>
        주문 정보를 확인할 수 없어요
      </h1>
      <p className="m-0 mt-2" style={SECONDARY}>
        {message}
      </p>
    </>
  );
}

function OrderSuccessContent() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  // 로그인하지 않은 것이 확인되면 null을 넘겨 기다리지 않는다. 확인하는 동안(undefined)에는 기다린다.
  const accessToken = sessionStatus === 'unauthenticated' ? null : session?.user?.accessToken;
  const redirectResult = parsePaymentRedirectResult(params);
  const redirectSearch = redirectResult.kind === 'none' ? null : params.toString();
  const orderId = resolveSuccessOrderId(params.getAll('orderId'), redirectResult);
  const [paymentReturn, setPaymentReturn] = useState<OrderPaymentReturn | null>(null);
  const handledRedirect = useRef<string | null>(null);
  // 결제 확인 중(PENDING)이 이어지면 서버가 PortOne에 직접 결제를 확인한다(웹훅 지연·누락 대비).
  const { order, loading, error, pollingExpired, refetch } = useOrderStatus(orderId, accessToken, {
    checkPendingPayment: true,
    awaitLatePayment: true,
    userId: session?.user?.id,
  });
  const { items: cartItems } = useCart();
  const buyAgain = buyAgainPlaceOfOrder(cartItems, order);
  const validOrder = orderId ? readOrderRecord(order, orderId) : null;
  const successOrder = !loading && !error && orderId ? readSuccessOrder(order, orderId) : null;
  // 화면 상태는 MY·주문 상세와 같은 함수가 정한다. 취소가 진행 중인 주문은 제목·상태 이름이 취소를 말하고,
  // 오지 않으므로 도착 약속(아래 배송 안내)을 보이지 않는다.
  const displayStatus = validOrder ? orderDisplayStatus(validOrder) : null;
  const cancelling = displayStatus === 'CANCELLING';
  // 배송 안내의 도착 시각은 그 회차의 것이다. 회차를 읽지 못하면 날짜만 약속한다.
  const { round } = usePublicSaleRound(
    successOrder?.isRoundOrder ? (order?.storeId ?? null) : null,
    order?.roundId ?? null,
  );
  const deliveryEndAt = round?.schedule.deliveryEndAt ?? null;
  // 주문 완료의 굵은 도착일 줄. 날짜를 읽을 수 있을 때만 MY 주문 카드와 같은 표기를 쓴다("11월 24일(화) 도착 예정").
  const arrivalHeadline =
    validOrder && formatOrderDeliveryDate(order?.requestedDeliveryDate)
      ? orderCardHeadline({
          status: validOrder.status,
          saleType: order?.saleType,
          deliveryMethod: order?.deliveryMethod,
          requestedDeliveryDate: order?.requestedDeliveryDate,
        })
      : null;

  useEffect(() => {
    if (!orderId && !redirectSearch) router.replace('/');
  }, [orderId, redirectSearch, router]);

  // 서버가 결제를 확인하면, 결제 전에 남긴 기록이 이 주문의 것일 때 결제한 상품을 정리한다(#328). 모바일 복귀와
  // 결제창이 결과를 주지 않은 결제가 여기로 온다. 이미 정리했거나 다른 주문의 기록이면 아무것도 하지 않는다.
  useEffect(() => {
    settleConfirmedOrder(order);
  }, [order]);

  // 모바일 결제 리다이렉트 복귀: 결제 전 기록으로 재시도 경로·남은 상품 수를 정한다. 실패·취소로 끝난 결제의 기록만
  // 여기서 지우고, 성공 복귀의 기록은 위에서 서버가 결제를 확인한 뒤 지운다.
  useEffect(() => {
    if (!redirectSearch || handledRedirect.current === redirectSearch) return;
    handledRedirect.current = redirectSearch;
    const storage = readBrowserPaymentContext()?.storage ?? null;
    const result = parsePaymentRedirectResult(new URLSearchParams(redirectSearch));
    const paymentId = 'paymentId' in result ? result.paymentId : null;
    const pending = findPendingOrderPayment(storage, paymentId, Date.now());
    // 복귀 주소에 결제 ID가 없으면 어느 결제가 실패했는지 모르므로 아무 기록도 지우지 않는다. 앞 시도의 결과를 모르는
    // 주문을 다시 시도한 것이면, 앞 시도가 결제됐을 수 있어 남긴다.
    if (result.kind === 'failure' && paymentId && !pending?.retried) {
      takePendingOrderPayment(storage, paymentId);
    }
    setPaymentReturn(resolveOrderPaymentReturn(result, pending));
  }, [redirectSearch]);

  // 결제에 15분을 넘기면 주문이 먼저 닫히고, 승인된 결제는 그 뒤에 확인된다. 다시 읽는 동안은 취소라고 단정하지 않는다.
  const timedOut = validOrder !== null && isPaymentTimeoutCancelled(validOrder);
  const isPending = !error && (validOrder?.status === 'PENDING' || (timedOut && !pollingExpired));
  const isCancelled = !error && validOrder?.status === 'CANCELLED' && !isPending;

  useEffect(() => {
    if (!isCancelled) return;
    // 결제 실패 화면 유지(payment-fail-stay): 다시 결제하기를 누를 수 있게 자동으로 홈에 보내지 않는다.
    if (isFeatureOn('payment-fail-stay')) return;
    const timer = setTimeout(() => router.replace('/'), 4000);
    return () => clearTimeout(timer);
  }, [router, isCancelled]);

  const isReceived = !loading && !error && !!validOrder && isReceivedStatus(validOrder.status);
  const responseError =
    !loading &&
    !error &&
    !!orderId &&
    (!order ||
      !validOrder ||
      (validOrder && SUCCESS_STATUSES.has(validOrder.status) && !successOrder));
  const paymentFailure = redirectResult.kind === 'failure' ? redirectResult : null;
  const retryPath = paymentReturn?.kind === 'failure' ? paymentReturn.retryPath : null;
  const unpaidItemCount = paymentReturn?.kind === 'confirm' ? paymentReturn.unpaidItemCount : 0;
  const errorMessage = paymentFailure
    ? null
    : redirectResult.kind === 'invalid'
      ? '결제 결과를 확인하지 못했어요. 주문 내역에서 결제 상태를 확인해 주세요.'
      : !orderId
        ? '주문번호를 확인하지 못했어요. 주문 내역에서 다시 확인해 주세요.'
        : error ||
          (responseError
            ? '주문 정보를 확인하지 못했어요. 주문 내역에서 다시 확인해 주세요.'
            : null);

  // 결과를 말하는 묶음. 아래 알림 자리(role=status) 하나 안에서 바뀌어, 기다리던 손님의 읽기 도구가 바뀐 결과를 알린다.
  const headline = errorMessage ? (
    <ErrorHeadline message={errorMessage} />
  ) : orderId && (loading || isPending) ? (
    <>
      <StatusMark icon="waiting" />
      <h1 className={RESULT_TITLE} style={TITLE_FONT}>
        {cancelling ? ORDER_CANCELLING_TITLE : '결제를 확인하고 있어요'}
      </h1>
      {/* 결제 전 주문이 취소 중이면 결제를 기다리라는 안내 대신 상태 이름을 보인다. */}
      {cancelling && displayStatus ? (
        <p className="m-0 mt-3">
          <StatusDot tone={orderStatusTone(displayStatus)} className="font-bold">
            {orderStatusLabel(displayStatus)}
          </StatusDot>
        </p>
      ) : (
        <p className="m-0 mt-2" style={SECONDARY}>
          {isPending && pollingExpired
            ? '결제 확인이 늦어지고 있어요. 잠시 후 다시 확인해 주세요.'
            : '잠시만 기다려 주세요. 결제가 확인되면 화면이 자동으로 바뀌어요.'}
        </p>
      )}
    </>
  ) : successOrder && displayStatus ? (
    <>
      <StatusMark icon="success" />
      <h1 className={RESULT_TITLE} style={TITLE_FONT}>
        {cancelling ? ORDER_CANCELLING_TITLE : '주문이 완료됐어요'}
      </h1>
      {/* 상태는 초록 글자가 아니라 점 + 글자다(design-standard §5). 문단의 글자는 상태 이름 하나다(회차 E2E 계약). */}
      <p className="m-0 mt-3">
        {/* 상태 이름은 MY·주문 상세·알림과 같은 공용 표를 써서 같은 주문을 같은 이름(결제 완료 등)으로 부른다. */}
        <StatusDot tone={orderStatusTone(displayStatus)} className="font-bold">
          {orderStatusLabel(displayStatus)}
        </StatusDot>
      </p>
      {!cancelling && validOrder?.status === 'RECRUITING' && (
        <p className="m-0 mt-2" style={SECONDARY}>
          공동구매 목표를 달성하면 주문이 확정돼요.
        </p>
      )}
      <p className="m-0 mt-1 text-sm tabular-nums" style={SECONDARY}>
        {successOrder.isRoundOrder ? '회차 주문번호' : '주문번호'}: {successOrder.orderNumber}
      </p>
    </>
  ) : isReceived && displayStatus ? (
    <>
      <StatusMark icon="success" />
      <h1 className={RESULT_TITLE} style={TITLE_FONT}>
        {cancelling ? ORDER_CANCELLING_TITLE : '주문이 접수됐어요'}
      </h1>
      <p className="m-0 mt-3" style={{ fontWeight: 'var(--fw-bold)' }}>
        현재 상태: {orderStatusLabel(displayStatus)}
      </p>
      {!cancelling && (
        <p className="m-0 mt-2" style={SECONDARY}>
          결제가 완료된 주문이에요. 진행 상황은 주문 내역에서 확인해 주세요.
        </p>
      )}
    </>
  ) : isCancelled && validOrder ? (
    <>
      <StatusMark icon="danger" />
      <h1 className={RESULT_TITLE} style={TITLE_FONT}>
        결제가 취소됐어요
      </h1>
      <p className="m-0 mt-2" style={SECONDARY}>
        {formatCancelReason(validOrder.cancelReason) ?? '결제를 처리하지 못했어요.'}
      </p>
      {timedOut && (
        <p className="m-0 mt-2" style={SECONDARY}>
          결제하셨다면 자동으로 확인해 알려 드려요.
        </p>
      )}
      {!isFeatureOn('payment-fail-stay') && (
        <p className="m-0 mt-2" style={SECONDARY}>
          잠시 후 홈 화면으로 이동해요.
        </p>
      )}
    </>
  ) : paymentFailure ? (
    <>
      <StatusMark icon="danger" />
      <h1 className={RESULT_TITLE} style={TITLE_FONT}>
        결제가 완료되지 않았어요
      </h1>
      <p className="m-0 mt-2" style={SECONDARY}>
        {/* 복귀 쿼리의 code·message는 PG 원문이라 고객 문구로 바꿔 보인다. */}
        {paymentFailureMessage(paymentFailure)}
      </p>
    </>
  ) : null;

  return (
    <ResultFrame>
      <div role="status">{headline}</div>

      {isPending && pollingExpired && (
        <div className={`mt-8 ${ACTIONS}`}>
          <Button className={PRIMARY_ACTION} onClick={() => void refetch()}>
            다시 확인
          </Button>
          <Button
            variant="ghost"
            size="md"
            className={HOME_ACTION}
            onClick={() => router.push('/mypage')}
          >
            주문 내역 보기
          </Button>
        </div>
      )}

      {successOrder && displayStatus && (
        <>
          {successOrder.isRoundOrder && (
            <>
              {/* 도착일이 주문 상품보다 먼저 읽히게 주문번호 바로 아래에 둔다(2026-11-20 사용자 결정 Q2-A).
                    굵은 첫 줄은 MY 주문 카드와 같은 도착일 표기이고, 날짜를 읽지 못하면 "배송 안내"다. */}
              {!cancelling && !isFeatureOn('order-success-guide') && (
                <div className="mt-7">
                  {arrivalHeadline ? (
                    <p
                      className="m-0 mb-1 text-[21px] leading-[1.4] tabular-nums"
                      style={TITLE_FONT}
                    >
                      {arrivalHeadline}
                    </p>
                  ) : (
                    <p className="m-0 mb-1 text-[21px] leading-[1.4]" style={TITLE_FONT}>
                      배송 안내
                    </p>
                  )}
                  <p className="m-0" style={SECONDARY}>
                    {/* 날짜는 주문의 배송 예정일에서 읽는다(읽지 못하면 고정 문구). */}
                    {formatOrderDeliveryNotice(order?.requestedDeliveryDate, deliveryEndAt)}
                  </p>
                </div>
              )}
              <div className="mt-7 border-0 border-t border-solid border-border pt-5">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
                  <h2 className="m-0 text-[21px] leading-[1.4]" style={TITLE_FONT}>
                    주문 상품
                  </h2>
                  <p className="m-0 text-sm" style={SECONDARY}>
                    총 {successOrder.items.length}개 상품 · {successOrder.totalQuantity}개
                  </p>
                </div>
                <div className="flex flex-col gap-2 tabular-nums">
                  {successOrder.items.map((item) => (
                    <div key={item.id} className="flex items-baseline justify-between gap-4">
                      <p className="m-0 min-w-0 [overflow-wrap:anywhere]">
                        {item.productName} × {item.quantity}
                      </p>
                      <p
                        className="m-0 shrink-0 whitespace-nowrap"
                        style={{ fontWeight: 'var(--fw-bold)' }}
                      >
                        {item.subtotalAmount.toLocaleString()}원
                      </p>
                    </div>
                  ))}
                  <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 border-0 border-t border-b border-solid border-border py-4">
                    <p className="m-0 text-[18px]" style={TITLE_FONT}>
                      결제 금액
                    </p>
                    <p
                      className="m-0 max-w-full min-w-0 text-end text-[24px] leading-[1.4] [overflow-wrap:anywhere]"
                      style={{ fontWeight: 'var(--fw-bold)' }}
                    >
                      {successOrder.totalAmount.toLocaleString()}원
                    </p>
                  </div>
                </div>
              </div>

              {!cancelling && isFeatureOn('order-success-guide') && (
                <OrderSuccessGuide
                  requestedDeliveryDate={order?.requestedDeliveryDate ?? null}
                  deliveryEndAt={deliveryEndAt}
                />
              )}
            </>
          )}

          <OrderResultActions
            onOrders={() => router.push('/mypage')}
            onHome={() => router.push('/')}
          />
        </>
      )}

      {isReceived && displayStatus && !errorMessage && (
        <OrderResultActions
          onOrders={() => router.push('/mypage')}
          onHome={() => router.push('/')}
        />
      )}

      {/* 결제 실패 화면 유지(payment-fail-stay): 홈으로 보내는 대신 다시 결제할 길을 준다. */}
      {isCancelled && !errorMessage && isFeatureOn('payment-fail-stay') && (
        <div className={`mt-8 ${ACTIONS}`}>
          <Button className={PRIMARY_ACTION} onClick={() => router.push(buyAgain.href)}>
            {buyAgain.payLabel}
          </Button>
          <Button
            variant="ghost"
            size="md"
            className={HOME_ACTION}
            onClick={() => router.push('/')}
          >
            홈으로
          </Button>
        </div>
      )}

      {paymentFailure && retryPath && (
        <div className={`mt-8 ${ACTIONS}`}>
          <Button className={PRIMARY_ACTION} onClick={() => router.replace(retryPath)}>
            다시 결제하기
          </Button>
          <Button
            variant="ghost"
            size="md"
            className={HOME_ACTION}
            onClick={() => router.push('/')}
          >
            홈으로
          </Button>
        </div>
      )}

      {/* 다른 브라우저로 돌아와 다시 결제할 곳을 모르면, 결제를 이어 갈 수 있는 주문 내역으로 보낸다. */}
      {paymentReturn?.kind === 'failure' && !retryPath && (
        <OrderResultActions
          onOrders={() => router.push('/mypage')}
          onHome={() => router.push('/')}
        />
      )}

      {unpaidItemCount > 0 && !errorMessage && (
        <p className="m-0 mt-5" style={SECONDARY}>
          장바구니의 다른 상품 {unpaidItemCount}개는 아직 결제되지 않았어요. 장바구니에서 이어서
          결제해 주세요.
        </p>
      )}

      {errorMessage && (
        <OrderResultActions
          onOrders={() => router.push('/mypage')}
          onHome={() => router.push('/')}
        />
      )}
    </ResultFrame>
  );
}

export default function OrderSuccessPage() {
  return (
    <Suspense
      fallback={
        <ResultFrame>
          <p className="m-0">로딩 중...</p>
        </ResultFrame>
      }
    >
      <OrderSuccessContent />
    </Suspense>
  );
}
