'use client';

import type { OrderStatus } from '@greenhub/shared';
import { StatusDot } from '@greenhub/ui/components/status-dot';
import { CircleAlert, CircleCheck, CircleX, Clock } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/Button';
import OrderSuccessGuide from '@/components/benchmark/OrderSuccessGuide';
import { useCart } from '@/hooks/useCart';
import { useOrderStatus } from '@/hooks/useOrderStatus';
import { isFeatureOn } from '@/lib/features';
import { formatCancelReason } from '@/lib/order-cancel-reason';
import { orderCardHeadline } from '@/lib/order-card-line';
import { formatOrderDeliveryDate, formatOrderDeliveryNotice } from '@/lib/order-delivery-date';
import { isPaymentOnHold, PAYMENT_ON_HOLD_NOTICE } from '@/lib/order-pending-payment';
import {
  ORDER_CANCELLING_TITLE,
  orderDisplayStatus,
  orderStatusLabel,
  orderStatusTone,
} from '@/lib/order-status';
import { clearCheckoutDraft } from '@/lib/payment-checkout-draft';
import { paymentFailureMessage } from '@/lib/payment-failure-message';
import {
  type OrderPaymentReturn,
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

type StatusTone = 'success' | 'waiting' | 'danger';

const STATUS_TONE: Record<StatusTone, { background: string; color: string }> = {
  success: { background: 'var(--color-primary-surface)', color: 'var(--color-primary)' },
  // 결제 확인 중은 마감이 아니라 노랑을 쓰지 않는다(design-direction.md §3.1 "노랑은 주문 마감에만"). 연회색 원 + 검정 아이콘.
  waiting: { background: 'var(--color-surface-muted)', color: 'var(--color-text)' },
  danger: { background: 'var(--color-danger-surface)', color: 'var(--color-danger)' },
};

const STATUS_ICON = { success: CircleCheck, waiting: Clock, danger: CircleX, alert: CircleAlert };

// 결과 화면 맨 위의 둥근 상태 아이콘(디자인 기준: 이모지 대신 색 원 + 선 아이콘)
function StatusMark({ tone, icon }: { tone: StatusTone; icon: keyof typeof STATUS_ICON }) {
  const Icon = STATUS_ICON[icon];
  return (
    <div
      aria-hidden
      className="mb-1"
      style={{
        ...STATUS_TONE[tone],
        alignItems: 'center',
        borderRadius: 'var(--radius-full)',
        display: 'flex',
        height: 72,
        justifyContent: 'center',
        width: 72,
      }}
    >
      <Icon size={36} strokeWidth={2.2} />
    </div>
  );
}

const resultTitleStyle = {
  fontSize: 22,
  fontWeight: 'var(--fw-extrabold)',
  letterSpacing: '-0.01em',
  textAlign: 'center',
} as const;

function OrderResultActions({ onOrders, onHome }: { onOrders: () => void; onHome: () => void }) {
  return (
    <>
      <Button size="lg" className="mt-5 w-full" onClick={onOrders}>
        주문 내역 보기
      </Button>
      <Button variant="ghost" size="md" className="w-full" onClick={onHome}>
        홈으로
      </Button>
    </>
  );
}

function ErrorState({ message, onHome }: { message: string; onHome: () => void }) {
  return (
    <>
      <StatusMark tone="danger" icon="alert" />
      <h1 className="m-0 leading-[1.3]" style={resultTitleStyle}>
        주문 정보를 확인할 수 없어요
      </h1>
      <p
        className="m-0 leading-[1.55]"
        style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
      >
        {message}
      </p>
      <Button size="lg" className="mt-4 w-full" onClick={onHome}>
        홈으로
      </Button>
    </>
  );
}

function OrderSuccessContent() {
  const params = useSearchParams();
  const router = useRouter();
  const { data: session } = useSession();
  const { removeRoundItems } = useCart();
  const redirectResult = parsePaymentRedirectResult(params);
  const redirectSearch = redirectResult.kind === 'none' ? null : params.toString();
  const orderId = resolveSuccessOrderId(params.getAll('orderId'), redirectResult);
  const [paymentReturn, setPaymentReturn] = useState<OrderPaymentReturn | null>(null);
  const handledRedirect = useRef<string | null>(null);
  // 결제 확인 중(PENDING)이 이어지면 서버가 PortOne에 직접 결제를 확인한다(웹훅 지연·누락 대비).
  const { order, loading, error, pollingExpired, refetch } = useOrderStatus(
    orderId,
    session?.user?.accessToken,
    { checkPendingPayment: true },
  );
  const validOrder = orderId ? readOrderRecord(order, orderId) : null;
  const successOrder = !loading && !error && orderId ? readSuccessOrder(order, orderId) : null;
  // 화면 상태는 MY·주문 상세와 같은 함수가 정한다. 취소가 진행 중인 주문은 제목·상태 이름이 취소를 말하고,
  // 오지 않으므로 도착 약속(아래 배송 안내)을 보이지 않는다.
  const displayStatus = validOrder ? orderDisplayStatus(validOrder) : null;
  const cancelling = displayStatus === 'CANCELLING';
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

  // 모바일 결제 리다이렉트 복귀: 결제 전 기록을 한 번만 꺼내 장바구니 정리(#328)·재시도 경로를 정한다.
  // 결제 확정은 아래 주문 상태 조회(서버)로만 한다.
  useEffect(() => {
    if (!redirectSearch || handledRedirect.current === redirectSearch) return;
    handledRedirect.current = redirectSearch;
    const browser = readBrowserPaymentContext();
    const resolved = resolveOrderPaymentReturn(
      parsePaymentRedirectResult(new URLSearchParams(redirectSearch)),
      takePendingOrderPayment(browser?.storage ?? null, Date.now()),
    );
    if (resolved.kind === 'confirm') {
      try {
        if (resolved.clearCheckoutCart) {
          browser?.storage?.removeItem('checkout_cart');
          // 결제한 체크아웃의 입력값(연락처·요청사항 등)도 함께 지운다(C-05).
          clearCheckoutDraft(browser?.storage ?? null);
        }
        if (resolved.roundItemIds.length > 0) removeRoundItems(resolved.roundItemIds);
      } catch {
        // 저장소 접근이 막혀도 결제 결과 확인은 막지 않는다.
      }
    }
    setPaymentReturn(resolved);
  }, [redirectSearch, removeRoundItems]);

  useEffect(() => {
    if (validOrder?.status !== 'CANCELLED' || validOrder.paymentOnHold === true) return;
    // 결제 실패 화면 유지(payment-fail-stay): 다시 결제하기를 누를 수 있게 자동으로 홈에 보내지 않는다.
    if (isFeatureOn('payment-fail-stay')) return;
    const timer = setTimeout(() => router.replace('/'), 4000);
    return () => clearTimeout(timer);
  }, [router, validOrder?.status, validOrder?.paymentOnHold]);

  // 손님은 결제했지만 서버가 확정을 멈췄다. 취소로 끝난 주문이어도 다시 결제하게 하지 않는다.
  const onHold = !error && isPaymentOnHold(validOrder);
  const isPending = !error && validOrder?.status === 'PENDING';
  const isCancelled = !error && !onHold && validOrder?.status === 'CANCELLED';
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
        ? '올바른 주문번호가 필요해요.'
        : error ||
          (responseError
            ? '주문 정보를 확인하지 못했어요. 주문 내역에서 다시 확인해 주세요.'
            : null);

  return (
    // Mantine Container(sm 720px·px md·py 60)·Stack(align center·gap xs 10px) 계산값
    <div className="mx-auto max-w-[720px] px-4 py-[60px]">
      <div className="flex flex-col items-center justify-start gap-2.5">
        {!!orderId && !errorMessage && (loading || isPending || onHold) && (
          <>
            <StatusMark tone="waiting" icon="waiting" />
            <h1 className="m-0 leading-[1.3]" style={resultTitleStyle}>
              {cancelling ? ORDER_CANCELLING_TITLE : '결제 확인 중...'}
            </h1>
            {/* 결제 전 주문이 취소 중이면 결제를 기다리라는 안내 대신 상태 이름을 보인다. */}
            {cancelling && displayStatus && (
              <p className="m-0">
                <StatusDot tone={orderStatusTone(displayStatus)} className="font-bold">
                  {orderStatusLabel(displayStatus)}
                </StatusDot>
              </p>
            )}
            {/* 결제 확인이 멈춘 주문은 취소 중이어도 다시 결제하지 말라는 안내를 남긴다. */}
            {(onHold || !cancelling) && (
              <p
                className="m-0 text-center leading-[1.55] break-keep"
                style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
              >
                {onHold
                  ? PAYMENT_ON_HOLD_NOTICE
                  : isPending && pollingExpired
                    ? '결제 확인이 늦어지고 있어요. 잠시 후 다시 확인해 주세요.'
                    : '잠시만 기다려 주세요. 결제가 확인되면 화면이 자동으로 바뀌어요.'}
              </p>
            )}
            {isPending && pollingExpired && (
              <Button size="lg" className="mt-4 w-full" onClick={() => void refetch()}>
                다시 확인
              </Button>
            )}
          </>
        )}

        {successOrder && displayStatus && (
          <>
            <StatusMark tone="success" icon="success" />
            <h1 className="m-0 leading-[1.3]" style={resultTitleStyle}>
              {cancelling ? ORDER_CANCELLING_TITLE : '주문이 완료됐어요'}
            </h1>
            {/* 상태는 초록 글자가 아니라 점 + 글자다(design-standard §5). 문단의 글자는 상태 이름 하나다(회차 E2E 계약). */}
            <p className="m-0">
              {/* 상태 이름은 MY·주문 상세·알림과 같은 공용 표를 써서 같은 주문을 같은 이름(결제 완료 등)으로 부른다. */}
              <StatusDot tone={orderStatusTone(displayStatus)} className="font-bold">
                {orderStatusLabel(displayStatus)}
              </StatusDot>
            </p>
            {validOrder?.status === 'RECRUITING' && (
              <p
                className="m-0 leading-[1.55]"
                style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
              >
                공동구매 목표를 달성하면 주문이 확정돼요.
              </p>
            )}
            <p
              className="m-0 mt-2.5 leading-[1.55]"
              style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
            >
              {successOrder.isRoundOrder ? '회차 주문번호' : '주문번호'}: {successOrder.orderNumber}
            </p>

            {successOrder.isRoundOrder && (
              <>
                {/* 도착일이 주문 상품보다 먼저 읽히게 주문번호 바로 아래에 둔다(2026-11-20 사용자 결정 Q2-A).
                    굵은 첫 줄은 MY 주문 카드와 같은 도착일 표기이고, 날짜를 읽지 못하면 "배송 안내"다. */}
                {!cancelling && !isFeatureOn('order-success-guide') && (
                  <div
                    className="mt-5 w-full p-4"
                    style={{
                      background: 'var(--color-primary-surface)',
                      borderRadius: 'var(--radius)',
                    }}
                  >
                    {arrivalHeadline ? (
                      <p
                        className="m-0 mb-1 leading-[1.4]"
                        style={{
                          fontSize: 'var(--font-size-lg)',
                          fontVariantNumeric: 'tabular-nums',
                          fontWeight: 'var(--fw-extrabold)',
                        }}
                      >
                        {arrivalHeadline}
                      </p>
                    ) : (
                      <p className="m-0 mb-1 text-sm" style={{ fontWeight: 'var(--fw-extrabold)' }}>
                        배송 안내
                      </p>
                    )}
                    <p className="m-0 text-sm">
                      {/* 날짜는 주문의 배송 예정일에서 읽는다(읽지 못하면 고정 문구). */}
                      {formatOrderDeliveryNotice(order?.requestedDeliveryDate)}
                    </p>
                  </div>
                )}
                <div
                  className={`${isFeatureOn('order-success-guide') ? 'mt-5' : 'mt-3'} w-full p-4`}
                  style={{
                    background: 'var(--color-surface-muted)',
                    borderRadius: 'var(--radius)',
                  }}
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
                    <p className="m-0 text-base" style={{ fontWeight: 'var(--fw-extrabold)' }}>
                      주문 상품
                    </p>
                    <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                      총 {successOrder.items.length}개 상품 · {successOrder.totalQuantity}개
                    </p>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {successOrder.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-wrap items-start justify-between gap-4"
                      >
                        <p className="m-0 text-sm">
                          {item.productName} × {item.quantity}
                        </p>
                        <p className="m-0 text-sm">{item.subtotalAmount.toLocaleString()}원</p>
                      </div>
                    ))}
                    <div
                      className="mt-2.5 flex flex-wrap items-baseline justify-between gap-4 pt-2.5"
                      style={{ borderTop: '1px solid var(--color-border)' }}
                    >
                      <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
                        결제 금액
                      </p>
                      <p
                        className="m-0 leading-[1.55]"
                        style={{
                          fontSize: 22,
                          fontVariantNumeric: 'tabular-nums',
                          fontWeight: 'var(--fw-extrabold)',
                        }}
                      >
                        {successOrder.totalAmount.toLocaleString()}원
                      </p>
                    </div>
                  </div>
                </div>

                {!cancelling && isFeatureOn('order-success-guide') && (
                  <OrderSuccessGuide requestedDeliveryDate={order?.requestedDeliveryDate ?? null} />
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
          <>
            <StatusMark tone="success" icon="success" />
            <h1 className="m-0 leading-[1.3]" style={resultTitleStyle}>
              {cancelling ? ORDER_CANCELLING_TITLE : '주문이 접수됐어요'}
            </h1>
            <p
              className="m-0 text-base"
              style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-primary-dark)' }}
            >
              현재 상태: {orderStatusLabel(displayStatus)}
            </p>
            <p
              className="m-0 text-center leading-[1.55]"
              style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
            >
              결제가 완료된 주문이에요. 진행 상황은 주문 내역에서 확인해 주세요.
            </p>
            <OrderResultActions
              onOrders={() => router.push('/mypage')}
              onHome={() => router.push('/')}
            />
          </>
        )}

        {isCancelled && validOrder && !errorMessage && (
          <>
            <StatusMark tone="danger" icon="danger" />
            <h1 className="m-0 leading-[1.3]" style={resultTitleStyle}>
              결제가 취소됐어요
            </h1>
            <p
              className="m-0 text-center leading-[1.55]"
              style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
            >
              {formatCancelReason(validOrder.cancelReason) ?? '결제를 처리하지 못했어요.'}
            </p>
            {!isFeatureOn('payment-fail-stay') && (
              <p
                className="m-0 leading-[1.55]"
                style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
              >
                잠시 후 홈 화면으로 이동해요.
              </p>
            )}
            {/* 결제 실패 화면 유지(payment-fail-stay): 홈으로 보내는 대신 장바구니에서 다시 결제할 길을 준다. */}
            {isFeatureOn('payment-fail-stay') && (
              <>
                <Button size="lg" className="mt-5 w-full" onClick={() => router.push('/cart')}>
                  장바구니에서 다시 결제하기
                </Button>
                <Button
                  variant="ghost"
                  size="md"
                  className="w-full"
                  onClick={() => router.push('/')}
                >
                  홈으로
                </Button>
              </>
            )}
          </>
        )}

        {paymentFailure && (
          <>
            <StatusMark tone="danger" icon="danger" />
            <h1 className="m-0 leading-[1.3]" style={resultTitleStyle}>
              결제가 완료되지 않았어요
            </h1>
            <p
              className="m-0 text-center leading-[1.55]"
              style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
            >
              {/* 복귀 쿼리의 code·message는 PG 원문이라 고객 문구로 바꿔 보인다. */}
              {paymentFailureMessage(paymentFailure)}
            </p>
            {retryPath && (
              <Button size="lg" className="mt-5 w-full" onClick={() => router.replace(retryPath)}>
                다시 결제하기
              </Button>
            )}
            <Button variant="ghost" size="md" className="w-full" onClick={() => router.push('/')}>
              홈으로
            </Button>
          </>
        )}

        {unpaidItemCount > 0 && !errorMessage && (
          <p
            className="m-0 mt-4 text-center leading-[1.55]"
            style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
          >
            장바구니의 다른 상품 {unpaidItemCount}개는 아직 결제되지 않았어요. 장바구니에서 이어서
            결제해 주세요.
          </p>
        )}

        {errorMessage && <ErrorState message={errorMessage} onHome={() => router.push('/')} />}
      </div>
    </div>
  );
}

export default function OrderSuccessPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[720px] px-4 py-[60px]">
          <p className="m-0 text-center text-base">로딩 중...</p>
        </div>
      }
    >
      <OrderSuccessContent />
    </Suspense>
  );
}
