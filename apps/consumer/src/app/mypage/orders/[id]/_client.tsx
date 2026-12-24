'use client';

import { type OrderStatus, POST_DELIVERY_REFUNDABLE_STATUSES } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { StatusDot } from '@greenhub/ui/components/status-dot';
import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { type ReactNode, use, useEffect, useId, useState } from 'react';
import { Button, ButtonLabel, ButtonLink } from '@/components/Button';
import OrderDetailExtras from '@/components/benchmark/OrderDetailExtras';
import { ConfirmDialog, type ConfirmDialogState } from '@/components/ConfirmDialog';
import { LoadingButton } from '@/components/LoadingButton';
import { useCart } from '@/hooks/useCart';
import {
  isDeliveryWatchStatus,
  ORDER_STATUS_POLL_INTERVAL_MS,
  ORDER_STATUS_POLL_MAX_MS,
  useOrderStatus,
} from '@/hooks/useOrderStatus';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { isCheckoutAttemptEndedRejection, isPaymentOnHoldRejection } from '@/lib/checkout-attempt';
import { orderCancelConfirmContent } from '@/lib/confirm-dialog-content';
import { formatCancelReason } from '@/lib/order-cancel-reason';
import {
  CLOSED_UNDELIVERED_MESSAGE,
  CLOSED_UNDELIVERED_TITLE,
  customerFaultClosureWarning,
} from '@/lib/order-closure-notice';
import {
  deliveryHoldNotice,
  isRedeliveryFeePayable,
  nextDeliveryLabel,
  REDELIVERY_UNPAID_NOTICE,
} from '@/lib/order-delivery-hold-notice';
import { orderCardHeadline, orderCardMethodLine } from '@/lib/order-card-line';
import {
  formatOrderDeliveryDate,
  type OrderArrivalSource,
  orderScheduledDate,
} from '@/lib/order-delivery-date';
import { orderDeliveryWatchNote } from '@/lib/order-delivery-watch';
import {
  RESUME_PAYMENT_ENDED_MESSAGE,
  RESUME_PAYMENT_HINT,
  RESUME_PAYMENT_LABEL,
  RESUME_PAYMENT_NOT_STARTED_MESSAGE,
  readResumePaymentResponse,
} from '@/lib/order-payment-resume';
import {
  ORDER_DETAIL_STALE_MESSAGE,
  orderDetailReadFailureMessage,
} from '@/lib/order-detail-message';
import {
  canViewOrderReceipt,
  ORDER_RECEIPT_FAILED_MESSAGE,
  ORDER_RECEIPT_LABEL,
  orderReceiptFailureMessage,
  readOrderReceiptUrl,
} from '@/lib/order-receipt';
import {
  isPaymentPendingOrder,
  orderDetailPendingPaymentGuide,
  PAYMENT_ON_HOLD_NOTICE,
} from '@/lib/order-pending-payment';
import {
  customerRedeliveryPaymentReturn,
  REDELIVERY_PAYMENT_NEEDS_SUPPORT_MESSAGE,
  REDELIVERY_PAYMENT_UNCERTAIN_MESSAGE,
  type RedeliveryPaymentStage,
  redeliveryPaymentFailureMessage,
  redeliveryPaymentUnexpectedFailure,
} from '@/lib/order-redelivery-message';
import {
  orderDisplayStatus,
  orderStatusLabel,
  orderStatusTone,
  orderTimelineStepLabel,
} from '@/lib/order-status';
import {
  copyOrderNumber,
  kakaoChannelChatUrl,
  ORDER_DEFECT_NOTICE_BODY,
  ORDER_DEFECT_NOTICE_TITLE,
} from '@/lib/order-support';
import { isPaymentWindowFailure, paymentFailureMessage } from '@/lib/payment-failure-message';
import { DEFAULT_PAYMENT_METHOD, PAYMENT_METHOD_OPTIONS } from '@/lib/payment-method-options';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import {
  buildPaymentRedirectUrl,
  clearOwnPendingOrderPayment,
  createPendingOrderPayment,
  isRedeliveryPaymentCheckSettled,
  ORDER_PAYMENT_REDIRECT_PATH,
  type PaymentRedirectResult,
  parsePaymentRedirectResult,
  readBrowserPaymentContext,
  redeliveryPaymentCheckPath,
  redeliveryPaymentRedirectPath,
  resolveRedeliveryPaymentReturn,
  shouldCheckRedeliveryPayment,
  savePendingOrderPayment,
  shouldRecheckRedeliveryPayment,
} from '@/lib/payment-redirect';
import {
  buildPortonePayMethodRequest,
  type PortonePaymentMethod,
  readPortonePaymentConfiguration,
} from '@/lib/portone-config';
import { DeliveryInfoEdit } from './_delivery-info-edit';
import {
  type CommandOutcome,
  classifyCommandFailure,
  formatDateTime,
  hasAuthoritativeOrderStatus,
  IDLE_COMMAND_OUTCOME,
  isDeliveryHoldActive,
  isNonEmptyString,
  isRecord,
  isSafeIdentifier,
  isStaleOrderRead,
  type OrderDetailView,
  readCommandConfirmation,
  readOrderBenchmarkExtras,
  readOrderDetail,
  readRedeliveryPaymentResponse,
} from './_detail';
import { currentMyPageLoginUrl } from '../../_login';

const API_URL = getApiBaseUrl();
// 취소 요청 뒤 결과를 모를 때(연결 끊김·응답 확인 실패) 보이는 문구. 아래 '상태 다시 확인' 안내와 함께 보인다.
const CANCEL_UNCERTAIN_MESSAGE = '취소가 처리됐는지 아직 확인하지 못했어요.';
// 구매 확정 요청 뒤 결과를 모를 때 보이는 문구. 취소와 같이 '상태 다시 확인' 안내와 함께 보인다.
const REVIEW_UNCERTAIN_MESSAGE = '구매 확정이 처리됐는지 아직 확인하지 못했어요.';

// 서버에 재배송비 결제 확인을 요청한다. 웹훅이 늦거나 빠져도 서버가 PortOne에 직접 물어 확정한다.
// 청구 상태가 바뀌었다고 답하면 true다. 실패·시간 초과는 손님에게 따로 알리지 않는다(false).
async function requestRedeliveryPaymentCheck(
  orderId: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}${redeliveryPaymentCheckPath(orderId)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal,
    });
    if (!res.ok) return false;
    return isRedeliveryPaymentCheckSettled(await res.json().catch(() => null));
  } catch {
    return false;
  }
}

function getTimelineSteps(order: OrderDetailView): OrderStatus[] {
  if (order.saleType === 'group') {
    return ['RECRUITING', 'CONFIRMED', 'PREPARING', 'DELIVERING', 'DELIVERED'];
  }
  if (order.deliveryMethod === 'hub') {
    return ['ACCEPTED', 'PREPARING', 'DELIVERING', 'HUB_ARRIVED', 'PICKED_UP'];
  }
  return ['ACCEPTED', 'PREPARING', 'DELIVERING', 'DELIVERED'];
}

// ① 외형 유지(UI 교체 P5): Mantine Alert(light·radius lg)와 같은 접근성 구조. role=alert, 제목이 있으면
// 제목으로 이름을 붙이고(aria-labelledby), 본문은 aria-describedby로 잇는다.
// Mantine SegmentedControl(fullWidth·size sm·withItemsBorders·theme 기본 반경 16px) 계산값과 DOM.
// 바깥 div role=radiogroup, 항목마다 숨긴 input type=radio(name 공유, id = name-value) + label(htmlFor).
// 바탕 gray-1·안쪽 여백 4px, 글자 15px·600·좌우 10px·한 줄 높이 44px(눌리는 영역, Mantine 값은 줄 높이 1.55·위아래 3px),
// 기본 gray-7, 고른 항목 검정,
// 고른 항목 아래 흰 면 + shadow-xs(모서리 16 - 4 = 12px), 항목 사이 1px gray-3 구분선(첫 항목·고른 항목 앞뒤는 없음).
// 비활성이면 글자 gray-5·not-allowed. Mantine은 흰 면(FloatingIndicator)을 JS로 고른 항목 위치에 옮기지만,
// 정지 상태의 위치·크기는 고른 항목(label)과 같으므로 그 항목 안의 면으로 그린다.
// 주의: 소비자 globals.css는 Mantine SegmentedControl.css를 불러오지 않아 교체 전 화면은 이 값이 아니라
// 스타일 없는 모양(브라우저 기본 라디오)이었다.
function SegmentedChoice<T extends string>({
  value,
  onChange,
  data,
  disabled,
  className,
  'aria-label': ariaLabel,
}: {
  value: T;
  onChange: (value: T) => void;
  data: { value: T; label: string }[];
  disabled?: boolean;
  className?: string;
  'aria-label': string;
}) {
  const name = useId();
  const activeIndex = data.findIndex((item) => item.value === value);
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-disabled={disabled || undefined}
      className={`relative flex flex-row overflow-hidden rounded-[16px] bg-ui-gray-1 p-1 ${className ?? ''}`}
    >
      {data.map((item, index) => {
        const selected = item.value === value;
        const separator = index > 0 && !selected && index - 1 !== activeIndex;
        const id = `${name}-${item.value}`;
        return (
          <div key={item.value} className="relative z-[2] flex-1">
            {separator && (
              <span aria-hidden className="absolute top-0 bottom-0 left-0 w-px bg-ui-gray-3" />
            )}
            <input
              type="radio"
              name={name}
              value={item.value}
              id={id}
              checked={selected}
              disabled={disabled}
              onChange={() => onChange(item.value)}
              className="peer absolute h-0 w-0 overflow-hidden whitespace-nowrap opacity-0"
            />
            <label
              htmlFor={id}
              data-active={(selected && !disabled) || undefined}
              data-disabled={disabled || undefined}
              // 한 줄 라벨의 줄 높이를 44px로 두어 눌리는 영역을 맞춘다(design-standard §4).
              className={`relative block cursor-pointer overflow-hidden rounded-[12px] px-2.5 py-0 text-center text-[15px] leading-11 font-normal text-ellipsis whitespace-nowrap select-none [-webkit-tap-highlight-color:transparent] peer-focus-visible:outline-2 peer-focus-visible:outline-primary peer-focus-visible:outline-solid ${
                disabled
                  ? 'cursor-not-allowed text-ui-gray-5'
                  : selected
                    ? 'font-bold text-ui-ink'
                    : 'text-ui-gray-7 [@media(hover:hover)]:hover:text-ui-ink'
              }`}
            >
              {selected && (
                <span
                  aria-hidden
                  className="absolute inset-0 z-[-1] rounded-[12px] border-2 border-solid border-[var(--color-text)] bg-background"
                />
              )}
              <span className="relative">{item.label}</span>
            </label>
          </div>
        );
      })}
    </div>
  );
}

function DetailAlert({
  variant,
  title,
  className,
  children,
}: {
  variant: 'destructive' | 'warning' | 'secondary';
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <Alert
      variant={variant}
      role="alert"
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={bodyId}
      className={className}
    >
      {title && <AlertTitle id={titleId}>{title}</AlertTitle>}
      <AlertDescription id={bodyId}>{children}</AlertDescription>
    </Alert>
  );
}

// Mantine Button variant="transparent" pl={0}(글자 brand light-color, 아이콘과 글자가 한 글자 칸).
function BackButton({ onClick, className }: { onClick: () => void; className: string }) {
  return (
    <Button
      variant="subtle"
      className={`hover:bg-transparent ${className}`}
      style={{ paddingLeft: 0 }}
      onClick={onClick}
    >
      <ButtonLabel>
        <ChevronLeft size={16} /> 뒤로
      </ButtonLabel>
    </Button>
  );
}

// 배송 현황 단계 표시(design-direction.md §3.1·§3.2, 2026-11-20 사용자 결정 Q1-A): 번호 원·초록 채움·연결선 없이
// 순서 목록(ol)의 점 + 글자로 쓴다. 순서는 위치가 말하고, 초록은 지금 단계에만 쓴다(홈의 단계 표시와 같은 규칙).
// - 지난 단계: 검정 점·검정 글자 / 지금 단계: 초록 점·굵은 검정 글자(aria-current="step") / 남은 단계: 회색 점·보조 글자
function DeliverySteps({ labels, active }: { labels: string[]; active: number }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {labels.map((label, index) => {
        const completed = active > index;
        const progress = active === index;
        return (
          <li
            key={label}
            aria-current={progress ? 'step' : undefined}
            className="m-0 flex items-center gap-2.5 text-sm leading-[1.45]"
            style={{
              color: completed || progress ? 'var(--color-text)' : 'var(--color-text-secondary)',
              fontWeight: progress ? 'var(--fw-bold)' : 'var(--fw-regular)',
            }}
          >
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full"
              style={{
                background: progress
                  ? 'var(--color-primary)'
                  : completed
                    ? 'var(--color-text)'
                    : 'var(--color-text-disabled)',
              }}
            />
            {label}
          </li>
        );
      })}
    </ol>
  );
}

export default function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: rawOrderId } = use(params);
  const orderId = isSafeIdentifier(rawOrderId) ? rawOrderId : null;
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const accessToken =
    sessionStatus === 'authenticated'
      ? session?.user?.accessToken
      : sessionStatus === 'unauthenticated'
        ? null
        : undefined;
  // 결제 확인 중(PENDING) 주문은 결제 완료 화면처럼 서버에 결제 확인을 요청한다.
  // 상품 준비·배송 중 주문은 화면을 열어 둔 동안 1분마다 다시 읽는다(빠진 기능 8순위).
  const { order, loading, status, checkedAt, refetch } = useOrderStatus(orderId, accessToken, {
    checkPendingPayment: true,
    watchDelivery: true,
  });
  const [cancelOutcome, setCancelOutcome] = useState<CommandOutcome>(IDLE_COMMAND_OUTCOME);
  // 문의하기의 주문번호 복사 결과 문구(빠진 기능 4순위).
  const [supportCopyMessage, setSupportCopyMessage] = useState<string | null>(null);
  // 영수증 보기(빠진 기능 7순위): 조회 중 여부와 실패 문구.
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptMessage, setReceiptMessage] = useState<string | null>(null);
  // 취소 확인창: 닫힘 → 열림 → 처리 중(확정 뒤 요청·재확인이 끝날 때까지) 중 하나다.
  const [cancelDialog, setCancelDialog] = useState<ConfirmDialogState>('closed');
  const [reviewOutcome, setReviewOutcome] = useState<CommandOutcome>(IDLE_COMMAND_OUTCOME);
  const [redeliveryOutcome, setRedeliveryOutcome] = useState<CommandOutcome>(IDLE_COMMAND_OUTCOME);
  // 재배송비도 주문 결제와 같은 결제수단 중에서 고른다(카카오페이가 없는 손님도 카드로 낼 수 있게).
  const [redeliveryMethod, setRedeliveryMethod] = useState<PortonePaymentMethod>(DEFAULT_PAYMENT_METHOD);
  // 결제 대기 회차 주문의 이어서 결제(빠진 기능 2순위). 결제창이 열려 있는 동안 busy다.
  const [resumeMethod, setResumeMethod] = useState<PortonePaymentMethod>(DEFAULT_PAYMENT_METHOD);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [resumeMessage, setResumeMessage] = useState<string | null>(null);
  const { removeRoundItems } = useCart();
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const detail = orderId ? readOrderDetail(order, orderId) : null;
  const isStaleRead = detail !== null && isStaleOrderRead(status);
  const isAuthoritativelyCancelled = hasAuthoritativeOrderStatus(detail, 'CANCELLED');
  const isAuthoritativelyReviewed = hasAuthoritativeOrderStatus(detail, 'REVIEWED');
  const cancelBusy = cancelOutcome.kind === 'executing' || cancelOutcome.kind === 'reconciling';
  const reviewBusy = reviewOutcome.kind === 'executing' || reviewOutcome.kind === 'reconciling';
  const redeliveryBusy =
    redeliveryOutcome.kind === 'executing' || redeliveryOutcome.kind === 'reconciling';
  const [redeliveryRedirect, setRedeliveryRedirect] = useState<PaymentRedirectResult | null>(null);
  const redeliveryPaid = detail && !isStaleRead ? detail.redeliveryPayment.paid : undefined;

  async function handleRetry() {
    setRetrying(true);
    try {
      await refetch();
    } finally {
      setRetrying(false);
    }
  }

  // 취소 버튼: 취소할 수 있는 상태인지 본 뒤 확인창을 연다. 요청은 확인창의 확정(handleCancel)이 보낸다.
  function openCancelDialog() {
    if (!session?.user?.accessToken || !detail?.canRequestCancellation) return;
    if (isAuthoritativelyCancelled) return;
    if (isStaleRead) {
      setActionError(ORDER_DETAIL_STALE_MESSAGE);
      return;
    }
    setCancelDialog('open');
  }

  async function handleCancel() {
    if (
      !session?.user?.accessToken ||
      !detail?.canRequestCancellation ||
      isAuthoritativelyCancelled
    ) {
      setCancelDialog('closed');
      return;
    }
    if (isStaleRead) {
      setCancelDialog('closed');
      setActionError(ORDER_DETAIL_STALE_MESSAGE);
      return;
    }
    // 처리 중에는 확인창이 Esc·바깥 누름으로 닫히지 않는다. 끝나면(성공·실패 모두) 닫고 결과는 화면이 알린다.
    setCancelDialog('submitting');
    setCancelOutcome({ kind: 'executing' });
    setActionError(null);
    try {
      let response: Response;
      try {
        response = await fetch(
          `${API_URL}/stores/${encodeURIComponent(detail.storeId)}/orders/${detail.id}/cancel`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.user.accessToken}`,
            },
            body: JSON.stringify({ reason: '고객 요청' }),
          },
        );
      } catch {
        throw {
          kind: 'uncertain',
          message: CANCEL_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const failure = classifyCommandFailure({ httpStatus: response.status, hasResponse: true });
        const serverMessage =
          isRecord(body) && isNonEmptyString(body.message) ? body.message : null;
        if (failure === 'rejected') {
          throw {
            kind: 'rejected',
            message: serverMessage ?? '주문을 취소할 수 없어요.',
          } satisfies Extract<CommandOutcome, { kind: 'rejected' }>;
        }
        throw {
          kind: 'uncertain',
          message: CANCEL_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      if (!readCommandConfirmation(body, { orderId: detail.id, status: 'CANCELLED' })) {
        throw {
          kind: 'uncertain',
          message: CANCEL_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      setCancelOutcome({ kind: 'reconciling' });
      const latestOrder = await refetch().catch(() => undefined);
      const latestDetail = latestOrder ? readOrderDetail(latestOrder, detail.id) : null;
      if (latestDetail && hasAuthoritativeOrderStatus(latestDetail, 'CANCELLED')) {
        setCancelOutcome({ kind: 'done' });
        return;
      }
      // Server confirmed the cancel, but the authoritative re-read did not
      // converge. This is not a cancel failure: keep the acknowledgement and
      // ask for an explicit status re-check instead of a blind retry.
      setCancelOutcome({ kind: 'reconcile-failed' });
    } catch (caught) {
      if (isRecord(caught) && typeof caught.message === 'string') {
        if (caught.kind === 'rejected') {
          setCancelOutcome({ kind: 'rejected', message: caught.message });
          setActionError(caught.message);
          return;
        }
        if (caught.kind === 'uncertain') {
          setCancelOutcome({ kind: 'uncertain', message: caught.message });
          setActionError(caught.message);
          return;
        }
      }
      // 그 밖의 예외도 내부 오류 글자 대신 같은 고객 문구로 상태 확인을 안내한다.
      setCancelOutcome({ kind: 'uncertain', message: CANCEL_UNCERTAIN_MESSAGE });
      setActionError(CANCEL_UNCERTAIN_MESSAGE);
    } finally {
      setCancelDialog('closed');
    }
  }

  // 영수증 주소를 API에서 받아 새 창으로 연다. 팝업 차단을 피하려고 누른 즉시 빈 창을 먼저 열고,
  // 창을 못 열면 이 탭에서 연다. 실패하면 빈 창을 닫고 문구를 보인다.
  async function handleViewReceipt() {
    if (!session?.user?.accessToken || !detail || receiptBusy) return;
    setReceiptBusy(true);
    setReceiptMessage(null);
    const popup = typeof window === 'undefined' ? null : window.open('', '_blank');
    try {
      const response = await fetch(
        `${API_URL}/payments/orders/${encodeURIComponent(detail.id)}/receipt`,
        { headers: { Authorization: `Bearer ${session.user.accessToken}` } },
      );
      const body = await response.json().catch(() => null);
      const receiptUrl = response.ok ? readOrderReceiptUrl(body) : null;
      if (!receiptUrl) {
        popup?.close();
        setReceiptMessage(
          response.ok ? ORDER_RECEIPT_FAILED_MESSAGE : orderReceiptFailureMessage(response.status, body),
        );
        return;
      }
      if (popup) {
        popup.opener = null;
        popup.location.href = receiptUrl;
      } else {
        window.location.assign(receiptUrl);
      }
    } catch {
      popup?.close();
      setReceiptMessage(ORDER_RECEIPT_FAILED_MESSAGE);
    } finally {
      setReceiptBusy(false);
    }
  }

  async function handleResumePayment() {
    if (!session?.user?.accessToken || !detail?.isRoundOrder || resumeBusy) return;
    if (isStaleRead) {
      setResumeMessage(ORDER_DETAIL_STALE_MESSAGE);
      return;
    }
    setResumeBusy(true);
    setResumeMessage(null);
    const roundItemIds = detail.items.map((item) => item.id);
    let pending: ReturnType<typeof createPendingOrderPayment> = null;
    const browser = readBrowserPaymentContext();
    try {
      // 결제창을 열기 직전에 API가 주문자·결제 대기·예약 유효를 다시 확인한다.
      let response: Response;
      try {
        response = await fetch(
          `${API_URL}/stores/${encodeURIComponent(detail.storeId)}/orders/${detail.id}/payment-resume`,
          { method: 'POST', headers: { Authorization: `Bearer ${session.user.accessToken}` } },
        );
      } catch {
        setResumeMessage(RESUME_PAYMENT_NOT_STARTED_MESSAGE);
        return;
      }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setResumeMessage(
          isPaymentOnHoldRejection(response.status, body)
            ? PAYMENT_ON_HOLD_NOTICE
            : isCheckoutAttemptEndedRejection(response.status, body)
              ? RESUME_PAYMENT_ENDED_MESSAGE
              : RESUME_PAYMENT_NOT_STARTED_MESSAGE,
        );
        // 끝난 주문이면 최신 상태(자동 취소 등)를 다시 읽어 안내를 바꾼다.
        if (response.status === 409) void refetch().catch(() => undefined);
        return;
      }
      const payment = readResumePaymentResponse(body, {
        orderId: detail.id,
        amount: detail.totalAmount,
      });
      if (!payment) {
        setResumeMessage(RESUME_PAYMENT_NOT_STARTED_MESSAGE);
        return;
      }
      let configuration: ReturnType<typeof readPortonePaymentConfiguration>;
      let PortOne: typeof import('@portone/browser-sdk/v2');
      try {
        configuration = readPortonePaymentConfiguration(resumeMethod);
        PortOne = await import('@portone/browser-sdk/v2');
      } catch {
        setResumeMessage(RESUME_PAYMENT_NOT_STARTED_MESSAGE);
        return;
      }
      // 모바일은 결제사로 이동했다가 결제 완료 화면(/order/success)으로 돌아온다. 그 화면이 결제를 확인하고
      // 이 회차 상품을 장바구니에서 뺀다. PC는 아래에서 직접 처리한다.
      const redirectUrl = browser
        ? buildPaymentRedirectUrl(browser.origin, ORDER_PAYMENT_REDIRECT_PATH)
        : null;
      pending = createPendingOrderPayment({
        paymentId: payment.paymentId,
        roundItemIds,
        clearCheckoutCart: false,
        retryPath: browser?.currentPath ?? null,
        now: Date.now(),
      });
      savePendingOrderPayment(browser?.storage ?? null, pending);
      const result = await PortOne.requestPayment({
        storeId: configuration.portoneStoreId,
        paymentId: payment.paymentId,
        orderName: payment.name,
        totalAmount: payment.amount,
        currency: 'KRW',
        channelKey: configuration.channelKey,
        ...buildPortonePayMethodRequest(configuration.paymentMethod, { name: session.user.name }),
        ...(redirectUrl ? { redirectUrl } : {}),
      });
      if (isPaymentWindowFailure(result)) {
        // PG 원문 코드·메시지는 쓰지 않고 고객 문구로 바꾼다. 주문은 결제 대기로 남아 다시 이어서 결제할 수 있다.
        setResumeMessage(paymentFailureMessage(result));
        return;
      }
      if (roundItemIds.length > 0) removeRoundItems(roundItemIds);
      router.replace(`/order/success?orderId=${encodeURIComponent(detail.id)}`);
    } catch {
      // 결제창이 열린 뒤의 예상하지 못한 오류는 결제됐을 수 있으므로 주문 상태를 다시 읽는다.
      setResumeMessage(RESUME_PAYMENT_NOT_STARTED_MESSAGE);
      void refetch().catch(() => undefined);
    } finally {
      clearOwnPendingOrderPayment(browser?.storage ?? null, pending);
      setResumeBusy(false);
    }
  }

  async function handleRedeliveryPayment() {
    const fee = detail?.deliveryHold?.redeliveryFee;
    if (
      !session?.user?.accessToken ||
      !detail?.redeliveryPayment.canPay ||
      detail.redeliveryPayment.requiresRecovery ||
      typeof fee !== 'number' ||
      fee <= 0
    ) {
      return;
    }
    if (isStaleRead) {
      setActionError(ORDER_DETAIL_STALE_MESSAGE);
      return;
    }
    setRedeliveryOutcome({ kind: 'executing' });
    setActionError(null);
    // 예상하지 못한 예외가 결제창을 열기 전인지 뒤인지 가르기 위해 진행 단계를 적어 둔다.
    let stage: RedeliveryPaymentStage = 'requesting';
    try {
      let response: Response;
      try {
        response = await fetch(
          `${API_URL}/stores/${encodeURIComponent(detail.storeId)}/orders/${detail.id}/redelivery-fee`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.user.accessToken}`,
            },
            body: JSON.stringify({ idempotencyKey: `redelivery:${detail.id}:first` }),
          },
        );
      } catch {
        throw {
          kind: 'uncertain',
          message: REDELIVERY_PAYMENT_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const failure = classifyCommandFailure({ httpStatus: response.status, hasResponse: true });
        const serverMessage =
          isRecord(body) && isNonEmptyString(body.message) ? body.message : null;
        if (failure === 'rejected') {
          throw {
            kind: 'rejected',
            message: serverMessage ?? '재배송비 결제를 시작할 수 없어요.',
          } satisfies Extract<CommandOutcome, { kind: 'rejected' }>;
        }
        throw {
          kind: 'uncertain',
          message: REDELIVERY_PAYMENT_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      const payment = readRedeliveryPaymentResponse(body, {
        orderId: detail.id,
        storeId: detail.storeId,
        amount: fee,
      });
      if (payment.status === 'FAILED' || payment.status === 'REFUNDED') {
        throw {
          kind: 'rejected',
          message: REDELIVERY_PAYMENT_NEEDS_SUPPORT_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'rejected' }>;
      }
      if (payment.status === 'PENDING') {
        // 결제 설정 읽기·결제 모듈 불러오기는 결제창을 열기 전이라 실패해도 결제가 시작되지 않는다.
        stage = 'opening-window';
        const configuration = readPortonePaymentConfiguration(redeliveryMethod);
        const PortOne = await import('@portone/browser-sdk/v2');
        const browser = readBrowserPaymentContext();
        const redirectUrl = browser
          ? buildPaymentRedirectUrl(browser.origin, redeliveryPaymentRedirectPath(detail.id))
          : null;
        // 여기부터는 결제창이 열려 손님이 결제했을 수 있다.
        stage = 'paying';
        const result = await PortOne.requestPayment({
          storeId: configuration.portoneStoreId,
          paymentId: payment.paymentId,
          orderName: payment.name,
          totalAmount: payment.amount,
          currency: 'KRW',
          channelKey: configuration.channelKey,
          ...buildPortonePayMethodRequest(configuration.paymentMethod, {
            name: session.user.name,
          }),
          ...(redirectUrl ? { redirectUrl } : {}),
        });
        if (isPaymentWindowFailure(result)) {
          // PG 원문 코드·메시지는 화면에 쓰지 않고 고객 문구로 바꾼다.
          throw {
            kind: 'rejected',
            message: redeliveryPaymentFailureMessage(result),
          } satisfies Extract<CommandOutcome, { kind: 'rejected' }>;
        }
      }

      stage = 'confirming';
      setRedeliveryOutcome({ kind: 'reconciling' });
      // 결제창이 성공으로 끝났으니 웹훅을 기다리지 않고 서버에 결제 확인을 한 번 요청한 뒤 다시 읽는다.
      await requestRedeliveryPaymentCheck(detail.id, session.user.accessToken);
      const latestOrder = await refetch().catch(() => undefined);
      const latestDetail = latestOrder ? readOrderDetail(latestOrder, detail.id) : null;
      if (!latestDetail?.redeliveryPayment.paid) {
        throw {
          kind: 'uncertain',
          message: REDELIVERY_PAYMENT_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      setRedeliveryOutcome({ kind: 'done' });
    } catch (caught) {
      if (isRecord(caught) && typeof caught.message === 'string') {
        if (caught.kind === 'rejected') {
          setRedeliveryOutcome({ kind: 'rejected', message: caught.message });
          setActionError(caught.message);
          return;
        }
        if (caught.kind === 'uncertain') {
          setRedeliveryOutcome({ kind: 'uncertain', message: caught.message });
          setActionError(caught.message);
          return;
        }
      }
      // 그 밖의 예외는 내부 오류 글자 대신 고객 문구로 보인다. 결제창을 열기 전(결제 설정 누락·결제 모듈
      // 불러오기 실패)이면 '시작하지 못했어요'로 다시 시도를, 그 뒤(응답 확인 실패·결제창 오류·완료 확인)면
      // 결제됐을 수 있으므로 '확인하지 못했어요'와 상태 다시 확인을 안내한다.
      const outcome = redeliveryPaymentUnexpectedFailure(stage);
      setRedeliveryOutcome(outcome);
      setActionError(outcome.message);
    }
  }

  // 모바일 재배송비 결제는 같은 탭 리다이렉트로 이 주문 상세에 돌아온다. 결과 쿼리는 한 번만 읽고 지운다.
  useEffect(() => {
    const result = parsePaymentRedirectResult(new URLSearchParams(window.location.search));
    if (result.kind === 'none') return;
    setRedeliveryRedirect(result);
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  // 성공 쿼리여도 서버 redeliveryPayment.paid(웹훅 반영)를 확인할 때만 완료로 본다.
  useEffect(() => {
    if (!redeliveryRedirect) return;
    // 복귀 쿼리의 PG 원문은 화면에 쓰지 않는다. 판정은 그대로 두고 문구만 고객 문구로 바꾼다.
    const outcome = customerRedeliveryPaymentReturn(
      redeliveryRedirect,
      resolveRedeliveryPaymentReturn(redeliveryRedirect, redeliveryPaid),
    );
    if (outcome.kind === 'none') {
      setRedeliveryRedirect(null);
      return;
    }
    if (outcome.kind === 'reconciling') {
      setRedeliveryOutcome({ kind: 'reconciling' });
      return;
    }
    if (outcome.kind === 'done') {
      setRedeliveryOutcome({ kind: 'done' });
      setActionError(null);
      setRedeliveryRedirect(null);
      return;
    }
    setRedeliveryOutcome(outcome);
    setActionError(outcome.message);
    // 실패·취소는 확정이다. 성공 쿼리인데 아직 미확인이면 아래 재확인으로 paid가 올 때까지 계속 본다.
    if (outcome.kind === 'rejected') setRedeliveryRedirect(null);
  }, [redeliveryRedirect, redeliveryPaid]);

  // 성공으로 돌아왔는데 서버 결제 확인(웹훅) 전이면 3초마다 다시 읽는다(최대 2분).
  // 주문 상태 자동 확인은 결제 대기(PENDING) 주문만 하므로 보류·준비 중 주문은 여기서 따로 본다.
  const awaitingRedeliveryPaid = shouldRecheckRedeliveryPayment(
    redeliveryRedirect,
    redeliveryPaid,
    0,
    ORDER_STATUS_POLL_MAX_MS,
  );
  // 기다리는 동안 6·20·45초에는 서버에 재배송비 결제 확인도 요청한다(한 번에 하나, 다시 읽기를 막지 않음).
  const redeliveryCheckToken = session?.user?.accessToken ?? null;
  const redeliveryCheckOrderId = detail?.id ?? null;
  useEffect(() => {
    if (!awaitingRedeliveryPaid) return;
    const startedAt = Date.now();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let checksMade = 0;
    let checkController: AbortController | null = null;
    const maybeCheckPayment = () => {
      if (checkController || !redeliveryCheckToken || !redeliveryCheckOrderId) return;
      if (
        !shouldCheckRedeliveryPayment(Date.now() - startedAt, checksMade, ORDER_STATUS_POLL_MAX_MS)
      ) {
        return;
      }
      checksMade += 1;
      const controller = new AbortController();
      checkController = controller;
      void requestRedeliveryPaymentCheck(
        redeliveryCheckOrderId,
        redeliveryCheckToken,
        controller.signal,
      )
        .then((settled) => {
          if (settled && !stopped) void refetch();
        })
        .finally(() => {
          if (checkController === controller) checkController = null;
        });
    };
    // 다시 읽기가 끝난 뒤에만 다음 확인을 예약한다(요청이 겹치지 않는다).
    const scheduleRecheck = () => {
      if (
        stopped ||
        Date.now() - startedAt + ORDER_STATUS_POLL_INTERVAL_MS >= ORDER_STATUS_POLL_MAX_MS
      ) {
        return;
      }
      timer = setTimeout(() => {
        maybeCheckPayment();
        void refetch().finally(scheduleRecheck);
      }, ORDER_STATUS_POLL_INTERVAL_MS);
    };
    scheduleRecheck();
    return () => {
      stopped = true;
      checkController?.abort();
      if (timer) clearTimeout(timer);
    };
  }, [awaitingRedeliveryPaid, refetch, redeliveryCheckToken, redeliveryCheckOrderId]);

  async function handleConfirm() {
    if (!session?.user?.accessToken || !detail) return;
    if (isAuthoritativelyReviewed) return;
    if (isStaleRead) {
      setActionError(ORDER_DETAIL_STALE_MESSAGE);
      return;
    }
    setReviewOutcome({ kind: 'executing' });
    setActionError(null);
    try {
      let response: Response;
      try {
        response = await fetch(
          `${API_URL}/stores/${encodeURIComponent(detail.storeId)}/orders/${detail.id}/review`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.user.accessToken}`,
            },
          },
        );
      } catch {
        throw {
          kind: 'uncertain',
          message: REVIEW_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const failure = classifyCommandFailure({ httpStatus: response.status, hasResponse: true });
        const serverMessage =
          isRecord(body) && isNonEmptyString(body.message) ? body.message : null;
        if (failure === 'rejected') {
          throw {
            kind: 'rejected',
            message: serverMessage ?? '구매 확정을 하지 못했어요.',
          } satisfies Extract<CommandOutcome, { kind: 'rejected' }>;
        }
        throw {
          kind: 'uncertain',
          message: REVIEW_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      if (!readCommandConfirmation(body, { orderId: detail.id, status: 'REVIEWED' })) {
        throw {
          kind: 'uncertain',
          message: REVIEW_UNCERTAIN_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'uncertain' }>;
      }
      setReviewOutcome({ kind: 'reconciling' });
      const latestOrder = await refetch().catch(() => undefined);
      const latestDetail = latestOrder ? readOrderDetail(latestOrder, detail.id) : null;
      if (latestDetail && hasAuthoritativeOrderStatus(latestDetail, 'REVIEWED')) {
        setReviewOutcome({ kind: 'done' });
        return;
      }
      // Server confirmed the review, but the authoritative re-read did not
      // converge. This is not a review failure: keep the acknowledgement and
      // ask for an explicit status re-check instead of a blind retry.
      setReviewOutcome({ kind: 'reconcile-failed' });
    } catch (caught) {
      if (isRecord(caught) && typeof caught.message === 'string') {
        if (caught.kind === 'rejected') {
          setReviewOutcome({ kind: 'rejected', message: caught.message });
          setActionError(caught.message);
          return;
        }
        if (caught.kind === 'uncertain') {
          setReviewOutcome({ kind: 'uncertain', message: caught.message });
          setActionError(caught.message);
          return;
        }
      }
      // 그 밖의 예외도 내부 오류 글자 대신 같은 고객 문구로 상태 확인을 안내한다.
      setReviewOutcome({ kind: 'uncertain', message: REVIEW_UNCERTAIN_MESSAGE });
      setActionError(REVIEW_UNCERTAIN_MESSAGE);
    }
  }

  if (sessionStatus === 'loading' || (loading && !detail && status === 'loading')) {
    return (
      <div className="py-[60px] text-center">
        <p className="m-0 text-base" style={{ color: 'var(--color-text-secondary)' }}>
          로딩 중...
        </p>
      </div>
    );
  }

  if (sessionStatus === 'unauthenticated' || status === 'auth') {
    // 로그인하지 않은 손님만 로그인으로 보낸다. 로그인한 채 거절(401/403, 남의 주문 등)되면 로그인 화면이
    // 활성 세션을 복귀 주소(이 주문)로 곧바로 돌려보내 버튼이 아무 일도 하지 않는 것처럼 보이므로 목록만 둔다.
    const needsLogin = sessionStatus === 'unauthenticated';
    return (
      <div className="mx-auto max-w-[720px] px-4 py-5">
        <BackButton className="mb-4" onClick={() => router.push('/mypage')} />
        <div className="flex flex-col items-center justify-start gap-3 py-10">
          <p className="m-0 text-center text-sm" style={{ color: 'var(--color-danger)' }}>
            {needsLogin
              ? '로그인이 필요해요. 로그인하면 이 주문으로 돌아와요.'
              : '이 주문을 볼 수 없어요. 내 주문 목록에서 다시 골라 주세요.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {needsLogin && (
              <LoadingButton onClick={() => router.push(currentMyPageLoginUrl())} loading={retrying}>
                로그인
              </LoadingButton>
            )}
            <Button variant="outline" onClick={() => router.push('/mypage')}>
              주문 목록으로 돌아가기
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!orderId || status === 'not-found') {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-5">
        <BackButton className="mb-4" onClick={() => router.push('/mypage')} />
        <div className="flex flex-col items-center justify-start gap-3 py-10">
          <p className="m-0 text-center text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            찾을 수 없는 주문이에요. 주문 번호를 확인하거나 주문 목록으로 돌아가 주세요.
          </p>
          <Button variant="outline" onClick={() => router.push('/mypage')}>
            주문 목록으로 돌아가기
          </Button>
        </div>
      </div>
    );
  }

  if (!detail && (status === 'network' || status === 'server')) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-5">
        <BackButton className="mb-4" onClick={() => router.push('/mypage')} />
        <div className="flex flex-col items-center justify-start gap-3 py-10">
          <p className="m-0 text-center text-sm" style={{ color: 'var(--color-danger)' }}>
            {orderDetailReadFailureMessage(status)}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <LoadingButton onClick={handleRetry} loading={retrying} disabled={retrying}>
              다시 시도
            </LoadingButton>
            <Button variant="outline" onClick={() => router.push('/mypage')}>
              주문 목록으로 돌아가기
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!detail) {
    if (loading) {
      return (
        <div className="py-[60px] text-center">
          <p className="m-0 text-base" style={{ color: 'var(--color-text-secondary)' }}>
            로딩 중...
          </p>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-[720px] px-4 py-5">
        <BackButton className="mb-4" onClick={() => router.push('/mypage')} />
        <div className="flex flex-col items-center justify-start gap-3 py-10">
          <p className="m-0 text-center text-sm" style={{ color: 'var(--color-danger)' }}>
            주문 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <LoadingButton onClick={handleRetry} loading={retrying} disabled={retrying}>
              다시 시도
            </LoadingButton>
            <Button variant="outline" onClick={() => router.push('/mypage')}>
              주문 목록으로 돌아가기
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isCancelled = isAuthoritativelyCancelled || cancelOutcome.kind === 'done';
  // 화면 상태. 취소가 진행 중인 도착 전 주문은 '취소 처리 중'이다. 상태를 보고 보일 말을 고를 때는 detail.status 대신 쓴다.
  const displayStatus = orderDisplayStatus({
    status: detail.status,
    cancellation: { status: detail.cancellationStatus },
  });
  const cancelling = displayStatus === 'CANCELLING';
  // 결제 확인 중(PENDING)은 결제를 끝내지 않은 시도일 수도 있어 배송 현황 단계 대신 안내와 다음 행동을 보인다.
  const pendingPaymentGuide = orderDetailPendingPaymentGuide(displayStatus, {
    cancelled: isCancelled,
  });
  const cancelReasonText = formatCancelReason(detail.cancelReason);
  // 제목 아래 굵은 도착일 줄(design-standard §5: 주문 상세의 주인공은 도착일과 상태). MY 주문 카드와 같은 규칙을 쓴다:
  // 진행 중 "11월 24일(화) 도착 예정", 도착 뒤 "… 도착", 취소(진행 중 포함)·배송 종결은 줄 없음. 도착일 대신 수령 방식이 나오는
  // 주문(택배·거점·공동구매, 날짜 없음)은 아래 "배송 방식" 줄이 이미 말하므로 그리지 않는다.
  const headlineSource = {
    status: isCancelled ? 'CANCELLED' : detail.status,
    saleType: detail.saleType,
    deliveryMethod: detail.deliveryMethod,
    requestedDeliveryDate: detail.requestedDeliveryDate,
    // 읽을 수 없는 보류는 detail에서 null이 되므로, 보류가 있었다는 사실이 남게 응답 값을 그대로 넘긴다.
    deliveryHold: order?.deliveryHold,
    redeliveryPayment: detail.redeliveryPayment,
    deliveredAt: (order as OrderArrivalSource | null)?.deliveredAt,
    cancellation: { status: detail.cancellationStatus },
  };
  // 배송 예정일은 '11월 10일(화)'(한국 시간)로 보인다. 형식을 읽지 못한 드문 값만 날짜 부분을 그대로 둔다.
  // 보류가 있었던 주문은 재배송 날짜를 쓰고, 없으면 줄을 숨긴다. 이름이 예정일이므로 실제 완료일은 넣지 않는다.
  const scheduledDate = orderScheduledDate(headlineSource);
  const deliveryDateText = scheduledDate
    ? (formatOrderDeliveryDate(scheduledDate) ?? scheduledDate.slice(0, 10))
    : null;
  const cardHeadline = orderCardHeadline(headlineSource);
  // 배송 보류 중에는 그리지 않는다. 그날 배송하지 못해 멈춘 주문에 지난 날짜로 "도착 예정"을 굵게 쓰면 틀린 약속이 된다
  // (재배송 일정은 아래 보류 안내가 말한다).
  const arrivalHeadline =
    cardHeadline &&
    cardHeadline !== orderCardMethodLine(headlineSource) &&
    detail.status !== 'DELIVERY_HELD'
      ? cardHeadline
      : null;
  const showCancelReconcileWarning =
    !isAuthoritativelyCancelled && cancelOutcome.kind === 'reconcile-failed';
  const showCancelCommand =
    detail.canRequestCancellation && !isAuthoritativelyCancelled && cancelOutcome.kind !== 'done';
  const isReviewable =
    !isAuthoritativelyReviewed &&
    (detail.status === 'DELIVERED' || detail.status === 'PICKED_UP') &&
    reviewOutcome.kind !== 'done';
  const showReviewConfirmed = isAuthoritativelyReviewed || reviewOutcome.kind === 'done';
  const showReviewSection = isReviewable || reviewOutcome.kind !== 'idle' || showReviewConfirmed;
  const showReviewReconcileWarning =
    !isAuthoritativelyReviewed && reviewOutcome.kind === 'reconcile-failed';
  const reviewLabel = showReviewConfirmed
    ? '구매 확정 완료'
    : reviewOutcome.kind === 'reconciling'
      ? '상태 확인 중...'
      : reviewOutcome.kind === 'reconcile-failed'
        ? '구매 확정 확인 필요'
        : reviewOutcome.kind === 'executing'
          ? '구매 확정 중...'
          : '구매 확정';
  const needsStatusRecheck =
    cancelOutcome.kind === 'uncertain' ||
    cancelOutcome.kind === 'reconcile-failed' ||
    reviewOutcome.kind === 'uncertain' ||
    reviewOutcome.kind === 'reconcile-failed' ||
    redeliveryOutcome.kind === 'uncertain';
  const showPickupCode =
    detail.pickupCode && ['HUB_ARRIVED', 'PICKED_UP', 'REVIEWED'].includes(detail.status);
  const steps = getTimelineSteps(detail);
  const currentStep =
    detail.status === 'REVIEWED' ? steps.length : Math.max(0, steps.indexOf(detail.status));
  const paymentIsDone = detail.redeliveryPayment.paid;
  // 재배송비를 결제했지만 확인이 멈췄다. 결제 버튼과 결제를 재촉하는 안내를 모두 뺀다.
  const redeliveryOnHold = detail.redeliveryPayment.onHold;
  // 재배송비 칸. 취소 중이면 배송이 다시 시작되지 않으므로 고객센터 확인 안내나 다시 결제하지 말라는 안내가 필요한
  // 주문에만 보인다.
  const showRedeliveryFee =
    detail.redeliveryPayment.required &&
    (!cancelling || detail.redeliveryPayment.requiresRecovery || redeliveryOnHold);
  const deliveryWatchNote = orderDeliveryWatchNote({
    watching: isDeliveryWatchStatus(detail.status),
    isStaleRead,
    checkedAt,
  });
  const nextDeliveryLine = nextDeliveryLabel(detail.redeliveryPayment, detail.cancellationStatus);
  // 배송 보류 안내는 사유 코드별 고정 문구(C-28)로 보이고, 직접 적은 사유는 '담당자 메모'로 따로 보인다.
  const deliveryHoldCopy = detail.deliveryHold
    ? deliveryHoldNotice({
        reasonCode: detail.deliveryHold.reasonCode,
        customerResponsible: detail.deliveryHold.customerResponsible,
        redeliveryFee: detail.deliveryHold.redeliveryFee,
        redeliveryPayable: isRedeliveryFeePayable(detail.redeliveryPayment),
      })
    : null;
  // 고객 책임 보류에서 재배송비를 기다리는 동안 환불 없는 종결 가능성을 미리 알린다.
  const closureWarning = customerFaultClosureWarning({
    isRoundOrder: detail.isRoundOrder,
    deliveryMethod: detail.deliveryMethod,
    status: displayStatus,
    deliveryHold: detail.deliveryHold,
    redeliveryPaid: paymentIsDone || redeliveryOnHold,
    // 고객 사유 종결 기능이 꺼져 있으면(API customerFaultClosureEnabled가 true가 아님) 알리지 않는다.
    closureEnabled: detail.customerFaultClosureEnabled,
  });
  const isClosedUndelivered = detail.status === 'CLOSED_UNDELIVERED';

  return (
    // ① 외형 유지(UI 교체 P5): Mantine Container(sm·px md·pt lg·pb 80)·Paper·Group·Stack·Text·Title·Alert·
    // Divider·Image·Stepper 계산값.
    <div className="mx-auto max-w-[720px] px-4 pt-5 pb-20">
      <BackButton className="mb-3" onClick={() => router.push('/mypage')} />
      {(status === 'network' || status === 'server') && (
        <DetailAlert variant="warning" className="mb-5" title="최신 정보를 불러오지 못했어요">
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-sm">{orderDetailReadFailureMessage(status)}</p>
            <p className="m-0 text-sm">보이는 정보가 최신이 아닐 수 있어요.</p>
            <p className="m-0 text-sm">
              최신 상태를 확인하기 전까지 취소·구매 확정·재배송비 결제를 시작할 수 없어요.
            </p>
            <LoadingButton
              className="mt-2.5"
              variant="outline"
              loading={retrying}
              disabled={retrying}
              onClick={handleRetry}
            >
              {' '}
              다시 시도{' '}
            </LoadingButton>
          </div>
        </DetailAlert>
      )}
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1
            className="m-0 leading-[1.3]"
            style={{ fontSize: 22, fontWeight: 'var(--fw-extrabold)', letterSpacing: '-0.01em' }}
          >
            주문 상세
          </h1>
          {arrivalHeadline && (
            <p
              className="m-0 mt-1 leading-[1.4]"
              style={{
                fontSize: 'var(--font-size-lg)',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 'var(--fw-extrabold)',
              }}
            >
              {arrivalHeadline}
            </p>
          )}
          <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            주문번호: {detail.orderNumber}
          </p>
        </div>
        {/* 접근성 트리의 문단(p)을 유지한다. */}
        <p className="m-0 shrink-0 leading-[1.55]">
          <StatusDot tone={orderStatusTone(displayStatus)} className="font-extrabold">
            {orderStatusLabel(displayStatus)}
          </StatusDot>
        </p>
      </div>

      {detail.paymentOnHold && (
        <div
          className="mb-5 rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-4"
          data-testid="order-payment-on-hold"
        >
          <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
            {PAYMENT_ON_HOLD_NOTICE}
          </p>
        </div>
      )}

      {pendingPaymentGuide && !detail.paymentOnHold && (
        <div
          className="mb-5 rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-4"
          data-testid="order-pending-payment"
        >
          <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
            {pendingPaymentGuide.autoCancelNotice}
          </p>
          <p className="m-0 mt-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            {detail.isRoundOrder ? RESUME_PAYMENT_HINT : pendingPaymentGuide.retryHint}
          </p>
          {detail.isRoundOrder && (
            <div data-testid="order-resume-payment">
              {PAYMENT_METHOD_OPTIONS.length > 1 && (
                <SegmentedChoice
                  className="mt-3"
                  aria-label="이어서 결제할 결제 수단"
                  value={resumeMethod}
                  onChange={(value) => setResumeMethod(value as PortonePaymentMethod)}
                  disabled={resumeBusy || isStaleRead}
                  data={PAYMENT_METHOD_OPTIONS.map(({ method, label }) => ({
                    value: method,
                    label,
                  }))}
                />
              )}
              <LoadingButton
                className="mt-3 w-full"
                loading={resumeBusy}
                disabled={resumeBusy || isStaleRead}
                onClick={handleResumePayment}
              >
                {RESUME_PAYMENT_LABEL}
              </LoadingButton>
              {resumeMessage && (
                <p role="alert" className="m-0 mt-2 text-sm" style={{ color: 'var(--color-text)' }}>
                  {resumeMessage}
                </p>
              )}
            </div>
          )}
          <ButtonLink
            className="mt-2 w-full"
            variant="outline"
            render={<Link href={pendingPaymentGuide.cartHref} />}
          >
            {pendingPaymentGuide.cartLabel}
          </ButtonLink>
        </div>
      )}

      <div
        className="mb-5 p-4"
        style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-4">
          <p className="m-0 text-base" style={{ fontWeight: 'var(--fw-extrabold)' }}>
            주문 상품
          </p>
          {detail.items.length > 0 && (
            <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              총 {detail.items.length}개 상품 ·{' '}
              {detail.items.reduce((sum, item) => sum + item.quantity, 0)}개
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2.5">
          {detail.items.map((item) => (
            <div key={item.id} className="flex flex-wrap items-start justify-between gap-4">
              <p className="m-0 text-sm">
                {item.productName} × {item.quantity}
              </p>
              <p className="m-0 text-sm tabular-nums">{item.subtotalAmount.toLocaleString('ko-KR')}원</p>
            </div>
          ))}
          {/* Mantine Divider(gray-3 1px 위 테두리, 구분선 역할) */}
          <hr className="m-0 h-0 border-0 border-t border-solid border-ui-gray-3" />
          {detail.deliveryFee > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                배송비
              </p>
              <p className="m-0 text-sm tabular-nums">{detail.deliveryFee.toLocaleString('ko-KR')}원</p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="m-0 text-base" style={{ fontWeight: 'var(--fw-bold)' }}>
              결제 금액
            </p>
            <p
              className="m-0 leading-[1.55]"
              style={{
                fontSize: 20,
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 'var(--fw-extrabold)',
              }}
            >
              {detail.totalAmount.toLocaleString('ko-KR')}원
            </p>
          </div>
          {canViewOrderReceipt(detail.status) && (
            <div className="flex flex-col items-end">
              <button
                type="button"
                className="m-0 border-0 bg-transparent p-0 text-sm underline"
                style={{ color: 'var(--color-text-secondary)', minHeight: 'var(--touch-target)' }}
                onClick={() => void handleViewReceipt()}
                disabled={receiptBusy}
                aria-busy={receiptBusy || undefined}
                data-testid="order-receipt"
              >
                {receiptBusy ? '영수증 여는 중...' : ORDER_RECEIPT_LABEL}
              </button>
              {receiptMessage && (
                <p
                  role="status"
                  className="m-0 text-sm"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {receiptMessage}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 벤치마킹 비교 기능(옵션·선물 표시, 후기, 관리 안내, 다시 주문) */}
      <OrderDetailExtras
        orderId={detail.id}
        storeId={detail.storeId}
        status={detail.status}
        isRoundOrder={detail.isRoundOrder}
        paymentOnHold={detail.paymentOnHold}
        items={detail.items}
        extras={readOrderBenchmarkExtras(order)}
      />

      <div className="mb-5 rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-4">
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              배송 방식
            </p>
            <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
              {detail.deliveryMethod === 'hub'
                ? '거점 픽업'
                : detail.deliveryMethod === 'parcel'
                  ? '택배'
                  : '직배송'}
              {detail.saleType === 'group' && ' (공동구매)'}
            </p>
          </div>
          {detail.deliveryAddress && (
            <div className="flex flex-wrap items-start justify-between gap-4">
              <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                배송지
              </p>
              <p className="m-0 text-right text-sm">
                {detail.deliveryAddress.address} {detail.deliveryAddress.addressDetail}
              </p>
            </div>
          )}
          {/* 취소된 주문은 오지 않으므로 배송 예정일을 보이지 않는다(MY 주문 카드가 도착일 줄을 숨기는 것과 같다).
              배송 보류 주문도 원래 날짜가 지난 약속이 되므로 숨긴다(2026-11-22 결정 #881과 같게, 재배송 일정은 보류 안내가 말한다). */}
          {deliveryDateText && !isCancelled && detail.status !== 'DELIVERY_HELD' && (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                배송 예정일
              </p>
              <p className="m-0 text-sm">{deliveryDateText}</p>
            </div>
          )}
          {/* 주문 뒤 배송지 변경(빠진 기능 6순위): 서버가 마감 전이라고 할 때만 버튼이 보인다. */}
          {detail.isRoundOrder && (
            <DeliveryInfoEdit
              apiUrl={API_URL}
              order={order}
              orderId={detail.id}
              storeId={detail.storeId}
              accessToken={session?.user?.accessToken}
              isStaleRead={isStaleRead}
              refetch={refetch}
            />
          )}
        </div>
      </div>

      {detail.deliveryHold && isDeliveryHoldActive(detail) && (
        <DetailAlert variant="destructive" className="mb-5" title={deliveryHoldCopy?.title}>
          <div className="flex flex-col gap-1.5">
            {deliveryHoldCopy?.lines.map((line) => (
              <p key={line} className="m-0 text-sm">
                {line}
              </p>
            ))}
            <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              담당자 메모: {detail.deliveryHold.reasonMessage}
            </p>
            {detail.deliveryHold.nextContactAt && (
              <p className="m-0 text-sm">
                다음 연락: {formatDateTime(detail.deliveryHold.nextContactAt)}
              </p>
            )}
            {nextDeliveryLine && detail.deliveryHold.nextDeliveryAt && (
              <p className="m-0 text-sm">
                {nextDeliveryLine}: {formatDateTime(detail.deliveryHold.nextDeliveryAt)}
              </p>
            )}
            {closureWarning && (
              <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
                {closureWarning}
              </p>
            )}
            {showRedeliveryFee && (
              <div className="mt-2.5 flex flex-col gap-1.5">
                {paymentIsDone && (
                  <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
                    재배송비 결제가 완료됐어요. 배송이 다시 시작되기를 기다리고 있어요.
                  </p>
                )}
                {redeliveryOnHold && (
                  <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
                    {PAYMENT_ON_HOLD_NOTICE}
                  </p>
                )}
                {!paymentIsDone && !redeliveryOnHold && detail.redeliveryPayment.requiresRecovery && (
                  <p className="m-0 text-sm" style={{ color: 'var(--color-danger)' }}>
                    {REDELIVERY_PAYMENT_NEEDS_SUPPORT_MESSAGE}
                  </p>
                )}
                {!paymentIsDone &&
                  !redeliveryOnHold &&
                  !detail.redeliveryPayment.requiresRecovery &&
                  detail.redeliveryPayment.canPay && (
                    <>
                      {PAYMENT_METHOD_OPTIONS.length > 1 && (
                        <SegmentedChoice
                          className="mt-2.5"
                          aria-label="재배송비 결제 수단"
                          value={redeliveryMethod}
                          onChange={(value) => setRedeliveryMethod(value as PortonePaymentMethod)}
                          disabled={redeliveryBusy || isStaleRead}
                          data={PAYMENT_METHOD_OPTIONS.map(({ method, label }) => ({
                            value: method,
                            label,
                          }))}
                        />
                      )}
                      {/* 결제는 행동이라 기본 초록(--primary)이다. 빨강은 둘레의 보류 안내 면에만 쓴다(design-standard §2). */}
                      <LoadingButton
                        className="mt-2.5"
                        loading={redeliveryBusy}
                        disabled={redeliveryBusy || isStaleRead}
                        onClick={handleRedeliveryPayment}
                      >
                        {redeliveryOutcome.kind === 'reconciling'
                          ? '결제 확인 중...'
                          : detail.redeliveryPayment.status === 'PENDING'
                            ? '재배송비 결제 계속하기'
                            : '재배송비 결제'}
                      </LoadingButton>
                      <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                        {REDELIVERY_UNPAID_NOTICE}
                      </p>
                    </>
                  )}
              </div>
            )}
          </div>
        </DetailAlert>
      )}

      {detail.deliveryPhotoUrl && (
        <div className="mb-5 rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-4">
          <p className="m-0 mb-3 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
            배송 완료 사진
          </p>
          {/* Mantine Image(radius lg·fit cover·mah 420): 블록·폭 100%·flex 0 */}
          {/* biome-ignore lint/performance/noImgElement: Mantine Image와 같은 img 요소를 그린다 */}
          <img
            src={detail.deliveryPhotoUrl}
            alt="배송 완료 사진"
            className="block w-full flex-[0] rounded-lg object-cover"
            style={{ maxHeight: 420 }}
          />
        </div>
      )}

      {showPickupCode && (
        <div className="mb-5 rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-5 text-center">
          <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)', color: 'var(--brand-ink)' }}>
            픽업 코드
          </p>
          <p
            className="m-0 leading-[1.55]"
            style={{
              fontSize: 36,
              fontFamily: 'monospace',
              fontWeight: 'var(--fw-bold)',
              letterSpacing: 8,
            }}
          >
            {detail.pickupCode}
          </p>
          <p className="m-0 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            코드를 제시하고 수령하세요
          </p>
        </div>
      )}

      {showCancelCommand && (
        <DetailAlert
          variant="secondary"
          className="mb-5"
          title={detail.isRoundOrder ? '주문 마감 전 취소' : '공동구매 모집 중'}
        >
          <p className="m-0 mb-3 text-sm">
            {!detail.isRoundOrder
              ? '모집 중인 공동구매 참여를 취소할 수 있어요.'
              : detail.paymentOnHold
                ? '필요 없으면 지금 취소할 수 있어요.'
                : isPaymentPendingOrder(detail.status)
                  ? // 결제를 마치지 않은 시도는 환불할 결제가 없으므로 환불 약속을 하지 않는다(UX 감사 C-06).
                    '결제를 마치지 않은 주문이에요. 필요 없으면 지금 취소할 수 있어요.'
                  : '주문 마감 전까지 취소할 수 있어요. 결제한 수단으로 환불돼요.'}
          </p>
          {isStaleRead && <p className="m-0 mb-3 text-sm">{ORDER_DETAIL_STALE_MESSAGE}</p>}
          {cancelOutcome.kind === 'reconciling' && (
            <p className="m-0 mb-3 text-sm">취소가 접수됐어요. 최신 주문 상태를 확인하고 있어요.</p>
          )}
          {/* ② 방향(design-standard §5): 여는 버튼은 검정 글자 외곽선. 되돌릴 수 없음은 확인창이 알린다. */}
          <LoadingButton
            className="w-full"
            variant="plain"
            loading={cancelBusy}
            disabled={cancelBusy || isStaleRead || cancelOutcome.kind === 'reconcile-failed'}
            onClick={openCancelDialog}
          >
            {detail.isRoundOrder ? '주문 취소' : '공동구매 참여 취소'}
          </LoadingButton>
        </DetailAlert>
      )}

      <ConfirmDialog
        state={cancelDialog}
        content={orderCancelConfirmContent({
          orderNumber: detail.orderNumber,
          isRoundOrder: detail.isRoundOrder,
          paymentPending: isPaymentPendingOrder(detail.status),
          paymentOnHold: detail.paymentOnHold,
          totalAmount: detail.totalAmount,
          productNames: detail.items.map((item) => item.productName),
        })}
        onConfirm={handleCancel}
        onClose={() => setCancelDialog('closed')}
      />

      {showCancelReconcileWarning && (
        <DetailAlert variant="warning" className="mb-5" title="취소 확인됨 · 상태 재확인 필요">
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-sm">
              취소는 접수됐지만 최신 주문 화면을 다시 불러오지 못했어요. 취소 실패가 아니니 바로
              다시 취소하지 말고 아래 ‘다시 시도’를 눌러 상태를 확인해 주세요.
            </p>
            <LoadingButton
              className="mt-2.5"
              variant="outline"
              loading={retrying}
              disabled={retrying}
              onClick={handleRetry}
            >
              {' '}
              다시 시도{' '}
            </LoadingButton>
          </div>
        </DetailAlert>
      )}

      {isClosedUndelivered && (
        <DetailAlert variant="warning" className="mb-5" title={CLOSED_UNDELIVERED_TITLE}>
          <p className="m-0 text-sm" data-testid="order-closed-undelivered">
            {CLOSED_UNDELIVERED_MESSAGE}
          </p>
        </DetailAlert>
      )}

      {isCancelled && (
        // 취소는 문제 상태가 아니라 끝난 상태라 빨강 대신 중립 면이다(design-standard.md §2·§5).
        <DetailAlert variant="secondary" className="mb-5">
          <p className="m-0 text-base" style={{ fontWeight: 'var(--fw-bold)' }}>
            주문이 취소됐어요
          </p>
          {cancelReasonText && <p className="m-0 text-sm">사유: {cancelReasonText}</p>}
        </DetailAlert>
      )}

      {actionError && (
        <DetailAlert variant="destructive" className="mb-5">
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-sm">{actionError}</p>
            {needsStatusRecheck && (
              <p className="m-0 text-sm">다시 요청하기 전에 아래 ‘상태 다시 확인’을 눌러 주세요.</p>
            )}
            {needsStatusRecheck && (
              <LoadingButton
                className="mt-2.5"
                variant="outline"
                loading={retrying}
                disabled={retrying}
                onClick={handleRetry}
              >
                {' '}
                상태 다시 확인{' '}
              </LoadingButton>
            )}
          </div>
        </DetailAlert>
      )}

      {showReviewSection && (
        <div className="mb-5 flex flex-col gap-1.5">
          <LoadingButton
            className="w-full"
            disabled={
              reviewBusy || showReviewConfirmed || showReviewReconcileWarning || isStaleRead
            }
            loading={reviewBusy}
            variant={showReviewConfirmed ? 'outline' : 'default'}
            onClick={handleConfirm}
          >
            {reviewLabel}
          </LoadingButton>
          {isStaleRead && isReviewable && (
            <p className="m-0 text-center text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              {ORDER_DETAIL_STALE_MESSAGE}
            </p>
          )}
          {reviewOutcome.kind === 'reconciling' && (
            <p className="m-0 text-center text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              구매 확정이 접수됐어요. 최신 주문 상태를 확인하고 있어요.
            </p>
          )}
        </div>
      )}

      {showReviewReconcileWarning && (
        <DetailAlert variant="warning" className="mb-5" title="구매 확정 확인됨 · 상태 재확인 필요">
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-sm">
              구매 확정은 접수됐지만 최신 주문 화면을 다시 불러오지 못했어요. 확정 실패가 아니니 바로
              다시 확정하지 말고 아래 ‘다시 시도’를 눌러 상태를 확인해 주세요.
            </p>
            <LoadingButton
              className="mt-2.5"
              variant="outline"
              loading={retrying}
              disabled={retrying}
              onClick={handleRetry}
            >
              {' '}
              다시 시도{' '}
            </LoadingButton>
          </div>
        </DetailAlert>
      )}

      {/* 취소 중이면 단계와 자동 확인 안내만 숨긴다. 1분마다 다시 읽는 동작(useOrderStatus)은 그대로라 취소가 끝나면 바뀐다. */}
      {!cancelling && !isCancelled && detail.status !== 'DELIVERY_HELD' && !isClosedUndelivered && (
        <div>
          <p className="m-0 mb-4 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
            배송 현황
          </p>
          {pendingPaymentGuide ? (
            <p
              className="m-0 text-sm"
              style={{ color: 'var(--color-text-secondary)' }}
              data-testid="order-pending-timeline"
            >
              {pendingPaymentGuide.timelineNotice}
            </p>
          ) : (
            <>
              <DeliverySteps active={currentStep} labels={steps.map(orderTimelineStepLabel)} />
              {deliveryWatchNote && (
                <p
                  className="m-0 mt-3 text-sm"
                  style={{ color: 'var(--color-text-secondary)' }}
                  data-testid="order-delivery-watch"
                  aria-live="polite"
                >
                  {deliveryWatchNote}
                </p>
              )}
            </>
          )}
        </div>
      )}

      {/* 문의하기: 공개 사업자 정보의 카카오톡 채널 상담·고객센터 전화. 주문번호를 보이고 복사할 수 있게 한다. */}
      <div
        className="mt-5 rounded-[var(--radius)] bg-[var(--color-surface-muted)] p-4"
        data-testid="order-support"
      >
        <p className="m-0 text-base" style={{ fontWeight: 'var(--fw-extrabold)' }}>
          문의하기
        </p>
        {/* 배송 완료 주문은 하자 반품을 카카오톡 사진 접수로 안내한다(빠진 기능 3순위, 2026-12-05 결정). */}
        {POST_DELIVERY_REFUNDABLE_STATUSES.includes(detail.status) && (
          <div className="mt-2" data-testid="order-defect-notice">
            <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
              {ORDER_DEFECT_NOTICE_TITLE}
            </p>
            <p
              className="m-0 mt-0.5 text-sm break-keep"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {ORDER_DEFECT_NOTICE_BODY}
            </p>
          </div>
        )}
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          문의하실 때 아래 주문번호를 알려 주세요.
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <p className="m-0 text-sm" style={{ fontWeight: 'var(--fw-bold)' }}>
            주문번호 {detail.orderNumber}
          </p>
          <button
            type="button"
            className="m-0 border-0 bg-transparent p-0 text-sm underline"
            style={{ color: 'var(--color-text-secondary)', minHeight: 'var(--touch-target)' }}
            onClick={async () => {
              setSupportCopyMessage(
                await copyOrderNumber(
                  typeof navigator === 'undefined' ? undefined : navigator.clipboard,
                  detail.orderNumber,
                ),
              );
            }}
          >
            주문번호 복사
          </button>
        </div>
        {supportCopyMessage && (
          <p
            role="status"
            className="m-0 mt-1 text-sm"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {supportCopyMessage}
          </p>
        )}
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          상담 시간 {PUBLIC_BUSINESS_INFO.supportHours}
        </p>
        <a
          className="mt-3 flex w-full items-center justify-center"
          href={kakaoChannelChatUrl(PUBLIC_BUSINESS_INFO.kakaoChannel.url)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`카카오톡 채널 ${PUBLIC_BUSINESS_INFO.kakaoChannel.name} 상담 새 창에서 열기`}
          style={{
            // 카카오 노랑은 채널 버튼에만 쓴다(KakaoChannelCta와 같은 색).
            background: '#FEE500',
            borderRadius: 'var(--radius-full)',
            color: '#191600',
            fontSize: 'var(--font-size-sm)',
            fontWeight: 'var(--fw-extrabold)',
            minHeight: 'var(--touch-target)',
            textDecoration: 'none',
          }}
        >
          카카오톡으로 문의하기
        </a>
        <ButtonLink className="mt-2 w-full" variant="outline" href={PUBLIC_BUSINESS_INFO.phoneHref}>
          전화로 문의하기 {PUBLIC_BUSINESS_INFO.phone}
        </ButtonLink>
      </div>
    </div>
  );
}
