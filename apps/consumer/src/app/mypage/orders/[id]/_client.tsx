'use client';

import { type OrderStatus, POST_DELIVERY_REFUNDABLE_STATUSES } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { StatusDot } from '@greenhub/ui/components/status-dot';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { type ReactNode, use, useEffect, useId, useRef, useState } from 'react';
import { PhotoPending } from '@/components/ProductPhoto';
import { Button, ButtonLink } from '@/components/Button';
import OrderDetailExtras from '@/components/benchmark/OrderDetailExtras';
import { ConfirmDialog, type ConfirmDialogState } from '@/components/ConfirmDialog';
import { LoadingButton } from '@/components/LoadingButton';
import PageFrame, { SECTION_TITLE, TITLE_STYLE, TWO_COLUMNS } from '@/components/PageFrame';
import PaymentMethodPicker from '@/components/PaymentMethodPicker';
import ResilientImage from '@/components/ResilientImage';
import SiteHeader from '@/components/SiteHeader';
import { useCart } from '@/hooks/useCart';
import {
  isDeliveryWatchStatus,
  ORDER_STATUS_POLL_INTERVAL_MS,
  ORDER_STATUS_POLL_MAX_MS,
  useOrderStatus,
} from '@/hooks/useOrderStatus';
import { useRedrawAt } from '@/hooks/useRedrawAt';
import { usePublicSaleRound, useSaleRounds } from '@/hooks/useSaleRounds';
import { useScreenGone } from '@/hooks/useScreenGone';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { buyAgainPlaceOfOrder } from '@/lib/buy-again-place';
import {
  CHECKOUT_ALREADY_PAID_MESSAGE,
  isCheckoutAttemptEndedRejection,
  readCheckoutAttemptPaidRejection,
} from '@/lib/checkout-attempt';
import { type CheckoutPurchase, purchaseLinesOfOrder } from '@/lib/checkout-purchase';
import { ORDER_CANCEL_AGAIN_LABEL, orderCancelConfirmContent } from '@/lib/confirm-dialog-content';
import { formatCancelReason } from '@/lib/order-cancel-reason';
import { ORDER_CANCEL_CLOSED_MESSAGE, ORDER_CANCEL_CLOSED_TITLE } from '@/lib/order-cancel-closed';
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
  isCancellingBeforeArrival,
  needsRoundArrivalTime,
  type OrderArrivalSource,
  orderArrivalBy,
  orderScheduledDate,
} from '@/lib/order-delivery-date';
import { orderDeliveryWatchNote } from '@/lib/order-delivery-watch';
import {
  RESUME_PAYMENT_HINT,
  RESUME_PAYMENT_LABEL,
  RESUME_PAYMENT_NOT_STARTED_MESSAGE,
  readResumePaymentResponse,
  resumePaymentEndedMessage,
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
import { isPaymentPendingOrder, orderDetailPendingPaymentGuide } from '@/lib/order-pending-payment';
import {
  customerRedeliveryPaymentReturn,
  REDELIVERY_PAYMENT_NEEDS_SUPPORT_MESSAGE,
  REDELIVERY_PAYMENT_UNCERTAIN_MESSAGE,
  type RedeliveryPaymentStage,
  redeliveryFeeChangedMessage,
  redeliveryPaymentFailureMessage,
  redeliveryPaymentUnexpectedFailure,
} from '@/lib/order-redelivery-message';
import { orderRefundNotice } from '@/lib/order-refund-notice';
import {
  orderDisplayStatus,
  orderStatusLabel,
  orderStatusTitle,
  orderStatusTone,
  orderTimelineStepLabel,
} from '@/lib/order-status';
import {
  copyOrderNumber,
  kakaoChannelChatUrl,
  ORDER_DEFECT_NOTICE_BODY,
  ORDER_DEFECT_NOTICE_TITLE,
} from '@/lib/order-support';
import { settleConfirmedOrder, settlePaidPurchase } from '@/lib/paid-checkout-cleanup';
import {
  isPaymentWindowFailure,
  isPaymentWindowSuccess,
  paymentFailureMessage,
} from '@/lib/payment-failure-message';
import { DEFAULT_PAYMENT_METHOD, PAYMENT_METHOD_OPTIONS } from '@/lib/payment-method-options';
import { attachPaymentPageGuard, type PaymentPagePhase } from '@/lib/payment-page-guard';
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
import { SESSION_RECHECK_MESSAGE, settleRequestFailure } from '@/lib/request-failure';
import { formatRoundTime } from '@/lib/round-schedule-label';
import { DeliveryInfoEdit } from './_delivery-info-edit';
import {
  type CommandOutcome,
  classifyCommandFailure,
  hasAuthoritativeOrderStatus,
  IDLE_COMMAND_OUTCOME,
  isCommandSettled,
  isDeliveryHoldActive,
  isRecord,
  isSafeIdentifier,
  isStaleOrderRead,
  type OrderDetailView,
  outcomeAfterRecheck,
  readCommandConfirmation,
  readOrderBenchmarkExtras,
  readOrderDetail,
  readOrderContact,
  readOrderPhotoUrl,
  readRedeliveryPaymentResponse,
} from './_detail';
import { MyPageBackButton } from '../../_back-button';
import { currentMyPageLoginUrl } from '../../_login';

const API_URL = getApiBaseUrl();
// 취소 요청 뒤 결과를 모를 때(연결 끊김·응답 확인 실패) 보이는 문구. 아래 '상태 다시 확인' 안내와 함께 보인다.
const CANCEL_UNCERTAIN_MESSAGE = '취소가 처리됐는지 아직 확인하지 못했어요.';
// 구매 확정 요청 뒤 결과를 모를 때 보이는 문구. 취소와 같이 '상태 다시 확인' 안내와 함께 보인다.
const REVIEW_UNCERTAIN_MESSAGE = '구매 확정이 처리됐는지 아직 확인하지 못했어요.';
// 서버가 거절했을 때 보이는 문구(lib/request-failure). 다시 읽은 주문이 마감·취소 중 같은 까닭을 말한다.
const CANCEL_REJECTED_MESSAGE = '지금은 주문을 취소할 수 없어요. 주문 상태를 확인해 주세요.';
const REVIEW_REJECTED_MESSAGE = '지금은 구매 확정을 할 수 없어요. 주문 상태를 확인해 주세요.';
const REDELIVERY_REJECTED_MESSAGE =
  '지금은 재배송비를 결제할 수 없어요. 주문 상태를 확인해 주세요.';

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

// 안내 상자. role=alert, 제목이 있으면 제목으로 이름을 붙이고(aria-labelledby), 본문은 aria-describedby로 잇는다.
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

// 배송 현황(확정 시안): 세로 선으로 이은 점과 글자. 지난 단계는 초록 점·본문 글자, 지금 단계는 테두리를 두른 초록 점·굵은 초록
// 글자(aria-current="step"), 남은 단계는 옅은 점·보조 글자다. lastNote는 마지막 단계에 닿기 전에 그 아래에 붙이는 설명이다.
function DeliverySteps({
  labels,
  active,
  lastNote,
}: {
  labels: string[];
  active: number;
  lastNote?: string | null;
}) {
  return (
    <ol className="m-0 list-none p-0">
      {labels.map((label, index) => {
        const completed = active > index;
        const progress = active === index;
        const last = index === labels.length - 1;
        return (
          <li
            key={label}
            aria-current={progress ? 'step' : undefined}
            className="relative m-0 pl-[34px] leading-[1.5]"
            style={{
              color: progress
                ? 'var(--color-primary)'
                : completed
                  ? 'var(--color-text)'
                  : 'var(--color-text-secondary)',
              fontWeight: progress ? 'var(--fw-bold)' : 'var(--fw-regular)',
              paddingBottom: last ? 0 : 22,
            }}
          >
            {!last && (
              <span
                aria-hidden
                className="absolute top-[22px] -bottom-1.5 left-[11px] w-0.5"
                style={{ background: completed ? 'var(--color-primary)' : 'var(--ui-gray-2)' }}
              />
            )}
            <span
              aria-hidden
              className="absolute top-[6px] left-[6px] size-3 rounded-full"
              style={{
                background: completed || progress ? 'var(--color-primary)' : 'var(--ui-gray-2)',
                boxShadow: progress
                  ? '0 0 0 5px color-mix(in srgb, var(--color-primary) 20%, transparent)'
                  : undefined,
              }}
            />
            {label}
            {last && lastNote && !completed && !progress && (
              <span className="block text-sm">{lastNote}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** 주문한 첫 상품의 큰 사진. 없거나 불러오지 못하면 난초 선 그림이다. 끝난 주문(취소·종결)은 옅게 보인다. */
function OrderPhoto({ src, dimmed }: { src: string | null; dimmed: boolean }) {
  const pending = <PhotoPending drawingClassName="h-[64%] w-auto" />;
  return (
    <div
      className={`relative overflow-hidden pc:aspect-[712/320] pc:rounded-(--photo-radius) ${src ? 'aspect-[390/300]' : 'aspect-[390/220]'}`}
      style={{ background: 'var(--color-apricot)' }}
    >
      {src ? (
        <ResilientImage
          key={src}
          fill
          src={src}
          fallback={pending}
          // 상품 이름은 아래 주문 상품에 있다.
          alt=""
          sizes="(min-width: 1280px) 712px, (min-width: 1024px) calc(100vw - 568px), 720px"
          preload
          fetchPriority="high"
          style={{ objectFit: 'cover', objectPosition: '50% 30%', opacity: dimmed ? 0.6 : 1 }}
        />
      ) : (
        pending
      )}
    </div>
  );
}

const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;
// 구역 사이 선. 휴대폰은 선으로, PC 오른쪽 단의 첫 구역(금액)은 흰 종이로 나눈다.
const LINE = 'border-0 border-t border-solid border-border';
// 글자가 커져도 잘리지 않게 높이는 최소값만 정한다.
const PRIMARY_ACTION = 'min-h-14 w-full text-[17px] leading-[1.25]';
const SECONDARY_ACTION = 'min-h-[50px] w-full text-base leading-[1.25]';
// PC 왼쪽 넓은 단의 버튼은 단 폭만큼 늘리지 않는다.
const WIDE_COLUMN_ACTION = 'pc:w-[280px]';
// 자리가 모자라면 전화번호 앞에서 줄을 나누고, 번호는 나누지 않는다.
const PHONE_ACTION_LABEL = (
  <span>
    전화로 문의하기 <span className="whitespace-nowrap">{PUBLIC_BUSINESS_INFO.phone}</span>
  </span>
);

/** 불러오는 중·조회 실패·없는 주문. 보여 줄 주문이 없을 때의 틀이다. */
function OrderNotice({
  danger = false,
  message,
  actions,
  onBack,
}: {
  danger?: boolean;
  message: string;
  actions?: ReactNode;
  onBack: () => void;
}) {
  return (
    <PageFrame title="주문 상세" back={<MyPageBackButton onBack={onBack} />} column>
      <div className="flex flex-col items-center gap-5 py-16 pc:py-10">
        <p
          className="m-0 text-center"
          style={{ color: danger ? 'var(--color-danger)' : 'var(--color-text-secondary)' }}
        >
          {message}
        </p>
        {actions && (
          <div className="flex flex-wrap items-center justify-center gap-2.5">{actions}</div>
        )}
      </div>
    </PageFrame>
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
    userId: session?.user?.id,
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
  const screenGone = useScreenGone();
  const { items: cartItems } = useCart();
  const buyAgain = buyAgainPlaceOfOrder(cartItems, order);
  // 결제창을 연 결제(이어서 결제·재배송비). 휴대폰은 같은 탭으로 결제사에 가므로, 뒤로 와 이 화면이 메모리에서 그대로
  // 복원되면 결제 전 상태로 되돌리고 그사이 결제됐는지 바로 다시 읽는다(결제 화면의 usePayment와 같은 규칙).
  const paymentPhase = useRef<PaymentPagePhase>('idle');
  // 되돌릴 때마다 올라간다. 끝나지 않은 앞 결제창의 결과가 늦게 와도 화면과 안내를 바꾸지 않는다.
  const paymentGeneration = useRef(0);
  useEffect(
    () =>
      attachPaymentPageGuard(window, {
        getPhase: () => paymentPhase.current,
        onRestore: () => {
          paymentGeneration.current += 1;
          paymentPhase.current = 'idle';
          setResumeBusy(false);
          setResumeMessage(null);
          setRedeliveryOutcome((current) =>
            current.kind === 'executing' ? IDLE_COMMAND_OUTCOME : current,
          );
          void refetch().catch(() => undefined);
        },
      }),
    [refetch],
  );
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const readDetail = orderId ? readOrderDetail(order, orderId) : null;
  // 서버가 직접 취소할 수 있는지 알려 주지 않을 때만 공개 회차의 주문 마감 시각으로 판정한다.
  const closeCheckRounds = useSaleRounds(
    readDetail?.cancelNeedsRoundClose ? readDetail.storeId : null,
  );
  const closeCheckRound = readDetail?.cancelNeedsRoundClose
    ? closeCheckRounds.rounds.find((round) => round.id === readDetail.roundId)
    : undefined;
  const detail =
    readDetail && closeCheckRound && Date.parse(closeCheckRound.schedule.orderCloseAt) <= Date.now()
      ? { ...readDetail, canRequestCancellation: false, cancelClosed: true }
      : readDetail;
  // 도착 시각은 그 회차의 것이다(주문 완료 화면과 같다). 회차를 읽지 못하면 날짜만 보인다.
  const { round: arrivalRound } = usePublicSaleRound(
    readDetail?.isRoundOrder && needsRoundArrivalTime(order as OrderArrivalSource)
      ? readDetail.storeId
      : null,
    readDetail?.roundId ?? null,
  );
  useRedrawAt(arrivalRound?.schedule.deliveryEndAt);
  const isStaleRead = detail !== null && isStaleOrderRead(status);
  const isAuthoritativelyCancelled = hasAuthoritativeOrderStatus(detail, 'CANCELLED');
  const isAuthoritativelyReviewed = hasAuthoritativeOrderStatus(detail, 'REVIEWED');
  const cancelBusy = cancelOutcome.kind === 'executing' || cancelOutcome.kind === 'reconciling';
  const reviewBusy = reviewOutcome.kind === 'executing' || reviewOutcome.kind === 'reconciling';
  const redeliveryBusy =
    redeliveryOutcome.kind === 'executing' || redeliveryOutcome.kind === 'reconciling';
  const [redeliveryRedirect, setRedeliveryRedirect] = useState<PaymentRedirectResult | null>(null);
  const redeliveryPaid = detail && !isStaleRead ? detail.redeliveryPayment.paid : undefined;

  // 결과를 받지 못한 결제가 확인되면, 이 주문의 것만 장바구니에서 정리한다(결과 화면과 같은 규칙).
  useEffect(() => {
    settleConfirmedOrder(order);
  }, [order]);

  // 로그인이 갱신되면 다시 눌러도 되므로 "다시 확인하고 있어요" 안내를 지운다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: accessToken이 바뀌는 때에만 돈다
  useEffect(() => {
    setActionError((current) => (current === SESSION_RECHECK_MESSAGE ? null : current));
  }, [accessToken]);

  // 다시 누르지 않아도 다시 읽은 주문에서 끝난 것이 확인되면 "확인하지 못했어요"나 거절 안내를 지운다.
  const unsettled = (outcome: CommandOutcome) =>
    outcome.kind === 'uncertain' ||
    outcome.kind === 'reconcile-failed' ||
    outcome.kind === 'rejected';
  const settledCommand =
    !detail || isStaleRead
      ? null
      : unsettled(cancelOutcome) && isCommandSettled('cancel', detail)
        ? 'cancel'
        : unsettled(reviewOutcome) && isCommandSettled('review', detail)
          ? 'review'
          : unsettled(redeliveryOutcome) && isCommandSettled('redelivery', detail)
            ? 'redelivery'
            : null;
  useEffect(() => {
    if (!settledCommand) return;
    const done: CommandOutcome = { kind: 'done' };
    if (settledCommand === 'cancel') setCancelOutcome(done);
    if (settledCommand === 'review') setReviewOutcome(done);
    if (settledCommand === 'redelivery') setRedeliveryOutcome(done);
    setActionError(null);
  }, [settledCommand]);

  async function handleRetry() {
    setRetrying(true);
    try {
      const latest = await refetch();
      const latestDetail = latest && orderId ? readOrderDetail(latest, orderId) : null;
      if (latestDetail) applyRecheck(latestDetail, isCancellingBeforeArrival(latest ?? {}));
    } finally {
      setRetrying(false);
    }
  }

  // 새로 읽은 주문으로, 결과를 모르던 요청의 안내를 지우거나 "아직"으로 바꾼다. 다시 읽는 사이 손님이 새로 요청했으면
  // 그 요청의 상태와 안내는 건드리지 않는다.
  function applyRecheck(latest: OrderDetailView, latestCancelling: boolean) {
    const shownError = actionError;
    let nextError = shownError === ORDER_DETAIL_STALE_MESSAGE ? null : shownError;
    for (const [command, outcome, setOutcome] of [
      ['cancel', cancelOutcome, setCancelOutcome],
      ['review', reviewOutcome, setReviewOutcome],
      ['redelivery', redeliveryOutcome, setRedeliveryOutcome],
    ] as const) {
      const next = outcomeAfterRecheck(command, outcome, latest, { cancelling: latestCancelling });
      if (!next) continue;
      setOutcome((current) => (current === outcome ? next : current));
      nextError = 'message' in next ? next.message : null;
    }
    setActionError((current) => (current === shownError ? nextError : current));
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
        if (failure === 'rejected') {
          throw {
            kind: 'rejected',
            message: settleRequestFailure({
              httpStatus: response.status,
              message: CANCEL_REJECTED_MESSAGE,
              reread: refetch,
            }),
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
    // 이 주문이 산 것. 다른 옵션·더 담은 수량·새로 시작한 결제는 남긴다. 주문을 만든 결제 시도 ID는 여기서 알 수 없다.
    const purchase: CheckoutPurchase = {
      orderId: detail.id,
      attemptId: null,
      lines: purchaseLinesOfOrder(order),
    };
    const browser = readBrowserPaymentContext();
    const generation = paymentGeneration.current;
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
        const alreadyPaid = readCheckoutAttemptPaidRejection(response.status, body) !== null;
        setResumeMessage(
          alreadyPaid
            ? CHECKOUT_ALREADY_PAID_MESSAGE
            : isCheckoutAttemptEndedRejection(response.status, body)
              ? resumePaymentEndedMessage(buyAgain.how)
              : RESUME_PAYMENT_NOT_STARTED_MESSAGE,
        );
        // 끝난 주문이면 최신 상태(자동 취소 등)를 다시 읽어 안내를 바꾼다. 이미 결제한 주문이면 새로 읽은 주문이 결제를
        // 확인했을 때만 위의 effect가 정리한다(취소·환불 중이면 그대로 둔다).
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
      // 응답을 기다리는 사이 손님이 떠났으면 결제창을 열지 않는다. 주문은 결제 대기로 남아 돌아와 이어서 결제할 수 있다.
      if (screenGone.current) return;
      // 모바일은 결제사로 이동했다가 결제 완료 화면(/order/success)으로 돌아온다. 그 화면이 결제를 확인하고
      // 이 회차 상품을 장바구니에서 뺀다. PC는 아래에서 직접 처리한다.
      const redirectUrl = browser
        ? buildPaymentRedirectUrl(browser.origin, ORDER_PAYMENT_REDIRECT_PATH)
        : null;
      const pending = createPendingOrderPayment({
        paymentId: payment.paymentId,
        lines: purchase.lines,
        retryPath: browser?.currentPath ?? null,
        now: Date.now(),
      });
      const recorded = savePendingOrderPayment(browser?.storage ?? null, pending);
      paymentPhase.current = 'paying';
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
      // 응답이 없거나 결제창이 오류로 끝나면, 주문이 결제된 것을 확인했을 때 정리하도록 기록을 남긴다.
      if (isPaymentWindowFailure(result)) {
        clearOwnPendingOrderPayment(browser?.storage ?? null, pending);
        if (generation !== paymentGeneration.current) return;
        // PG 원문 코드·메시지는 쓰지 않고 고객 문구로 바꾼다. 주문은 결제 대기로 남아 다시 이어서 결제할 수 있다.
        setResumeMessage(paymentFailureMessage(result));
        return;
      }
      // 결제창이 성공이라고 한 때만 이 회차 상품을 장바구니에서 뺀다. 응답이 없으면 결과 화면이 주문을 다시 확인한다.
      if (isPaymentWindowSuccess(result)) settlePaidPurchase(purchase, recorded);
      // 결제창이 열린 사이 다른 화면으로 떠났으면 그 화면에서 갑자기 옮기지 않는다.
      if (!screenGone.current && generation === paymentGeneration.current) {
        router.replace(`/order/success?orderId=${encodeURIComponent(detail.id)}`);
      }
    } catch {
      if (generation !== paymentGeneration.current) return;
      // 결제창이 열린 뒤의 예상하지 못한 오류는 결제됐을 수 있으므로 주문 상태를 다시 읽는다.
      setResumeMessage(RESUME_PAYMENT_NOT_STARTED_MESSAGE);
      void refetch().catch(() => undefined);
    } finally {
      if (generation === paymentGeneration.current) {
        paymentPhase.current = 'idle';
        setResumeBusy(false);
      }
    }
  }

  async function handleRedeliveryPayment() {
    const fee = detail?.deliveryHold?.redeliveryFee;
    if (
      !session?.user?.accessToken ||
      !detail ||
      !isRedeliveryFeePayable(detail.redeliveryPayment) ||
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
    const generation = paymentGeneration.current;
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
        if (failure === 'rejected') {
          throw {
            kind: 'rejected',
            message: settleRequestFailure({
              httpStatus: response.status,
              message: REDELIVERY_REJECTED_MESSAGE,
              reread: refetch,
            }),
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
      });
      if (payment.status === 'FAILED' || payment.status === 'REFUNDED') {
        throw {
          kind: 'rejected',
          message: REDELIVERY_PAYMENT_NEEDS_SUPPORT_MESSAGE,
        } satisfies Extract<CommandOutcome, { kind: 'rejected' }>;
      }
      // 화면을 열어 둔 사이 판매자가 금액을 고쳤다. 손님이 본 금액이 아니므로 결제창을 열지 않는다.
      if (payment.status === 'PENDING' && payment.amount !== fee) {
        throw {
          kind: 'rejected',
          message: settleRequestFailure({
            message: redeliveryFeeChangedMessage(payment.amount),
            reread: refetch,
          }),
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
        // 응답을 기다리는 사이 손님이 떠났으면 결제창을 열지 않는다. 고정 요청 ID라 돌아와 같은 결제를 이어 간다.
        if (screenGone.current) return;
        // 여기부터는 결제창이 열려 손님이 결제했을 수 있다.
        stage = 'paying';
        paymentPhase.current = 'paying';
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
        if (generation !== paymentGeneration.current) return;
        paymentPhase.current = 'idle';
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
      if (generation !== paymentGeneration.current) return;
      paymentPhase.current = 'idle';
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
        if (failure === 'rejected') {
          throw {
            kind: 'rejected',
            message: settleRequestFailure({
              httpStatus: response.status,
              message: REVIEW_REJECTED_MESSAGE,
              reread: refetch,
            }),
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

  const backToList = () => router.push('/mypage');
  const backToListButton = (
    <Button
      variant="secondary"
      size="md"
      onClick={backToList}
    >
      주문 목록으로 돌아가기
    </Button>
  );

  if (sessionStatus === 'loading' || (loading && !detail && status === 'loading')) {
    return <OrderNotice message="로딩 중..." onBack={backToList} />;
  }

  if (sessionStatus === 'unauthenticated' || status === 'auth') {
    // 로그인하지 않은 손님만 로그인으로 보낸다. 로그인한 채 거절(401/403, 남의 주문 등)되면 로그인 화면이
    // 활성 세션을 복귀 주소(이 주문)로 곧바로 돌려보내 버튼이 아무 일도 하지 않는 것처럼 보이므로 목록만 둔다.
    const needsLogin = sessionStatus === 'unauthenticated';
    return (
      <OrderNotice
        danger
        message={
          needsLogin
            ? '로그인이 필요해요. 로그인하면 이 주문으로 돌아와요.'
            : '이 주문을 볼 수 없어요. 내 주문 목록에서 다시 골라 주세요.'
        }
        onBack={backToList}
        actions={
          <>
            {needsLogin && (
              <LoadingButton
                onClick={() => router.push(currentMyPageLoginUrl())}
                size="md"
                loading={retrying}
              >
                로그인
              </LoadingButton>
            )}
            {backToListButton}
          </>
        }
      />
    );
  }

  if (!orderId || status === 'not-found') {
    return (
      <OrderNotice
        message="찾을 수 없는 주문이에요. 주문 번호를 확인하거나 주문 목록으로 돌아가 주세요."
        onBack={backToList}
        actions={backToListButton}
      />
    );
  }

  const retryActions = (
    <>
      <LoadingButton size="md" onClick={handleRetry} loading={retrying} disabled={retrying}>
        다시 시도
      </LoadingButton>
      {backToListButton}
    </>
  );

  if (!detail && (status === 'network' || status === 'server')) {
    return (
      <OrderNotice
        danger
        message={orderDetailReadFailureMessage(status)}
        onBack={backToList}
        actions={retryActions}
      />
    );
  }

  if (!detail) {
    if (loading) return <OrderNotice message="로딩 중..." onBack={backToList} />;
    return (
      <OrderNotice
        danger
        message="주문 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요."
        onBack={backToList}
        actions={retryActions}
      />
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
    place: buyAgain,
  });
  const cancelReasonText = isCancelled ? formatCancelReason(detail.cancelReason) : null;
  const refundNotice = isCancelled || cancelling ? orderRefundNotice(order) : null;
  // 제목 아래 굵은 도착일 줄. MY 주문 카드와 같은 규칙을 쓴다:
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
  const arrivalBy = orderArrivalBy(headlineSource, arrivalRound?.schedule.deliveryEndAt);
  const deliveryDateText =
    arrivalBy ??
    (scheduledDate ? (formatOrderDeliveryDate(scheduledDate) ?? scheduledDate.slice(0, 10)) : null);
  const cardHeadline = orderCardHeadline(headlineSource);
  // 배송 보류 중에는 그리지 않는다. 그날 배송하지 못해 멈춘 주문에 지난 날짜로 "도착 예정"을 굵게 쓰면 틀린 약속이 된다
  // (재배송 일정은 아래 보류 안내가 말한다).
  const arrivalHeadline =
    cardHeadline &&
    cardHeadline !== orderCardMethodLine(headlineSource) &&
    detail.status !== 'DELIVERY_HELD'
      ? arrivalBy
        ? `${arrivalBy} 도착 예정`
        : cardHeadline
      : null;
  const { deliveryPhone, requestNote } = readOrderContact(order);
  const showCancelReconcileWarning =
    !isAuthoritativelyCancelled && cancelOutcome.kind === 'reconcile-failed';
  const showCancelCommand =
    detail.canRequestCancellation && !isAuthoritativelyCancelled && cancelOutcome.kind !== 'done';
  // 결제를 마치지 않은 주문은 위 안내가 곧 저절로 취소된다고 알리므로 전화 문의로 보내지 않는다.
  const showCancelClosed =
    detail.cancelClosed &&
    !isPaymentPendingOrder(detail.status) &&
    !isCancelled &&
    !showCancelReconcileWarning;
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
  // 재배송비 칸. 취소 중이면 배송이 다시 시작되지 않으므로 고객센터 확인 안내가 필요한 주문에만 보인다.
  const showRedeliveryFee =
    detail.redeliveryPayment.required && (!cancelling || detail.redeliveryPayment.requiresRecovery);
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
    redeliveryPaid: paymentIsDone,
    // 고객 사유 종결 기능이 꺼져 있으면(API customerFaultClosureEnabled가 true가 아님) 알리지 않는다.
    closureEnabled: detail.customerFaultClosureEnabled,
  });
  const isClosedUndelivered = detail.status === 'CLOSED_UNDELIVERED';

  const holdActive = isDeliveryHoldActive(detail);
  const redeliveryFeePayable = isRedeliveryFeePayable(detail.redeliveryPayment);
  // 결제·취소를 처리하는 동안에는 뒤로 버튼·PC 위쪽 메뉴로 화면을 벗어나지 않게 막는다. 결제사에서 돌아와 결제 확인만 기다리는
  // 동안(redeliveryRedirect)은 서버가 확정하므로 막지 않는다.
  const backDisabled = resumeBusy || cancelBusy || (redeliveryBusy && redeliveryRedirect === null);
  // 회차 직배송은 문 앞 사진이 있어야 배송 완료가 된다(API round-order-lifecycle.service).
  const deliveredStepNote = detail.isRoundOrder ? '도착하면 문 앞 사진을 볼 수 있어요' : null;

  // 요청이 실패했거나 결과를 모를 때의 안내. 재배송비는 배송 보류 안내 바로 아래, 취소·구매 확정은 그 버튼 바로 위에 보인다.
  const redeliveryFailed =
    redeliveryOutcome.kind === 'rejected' || redeliveryOutcome.kind === 'uncertain';
  const actionErrorNotice = actionError && (
    <DetailAlert variant="destructive" className="mt-5">
      <div className="flex flex-col gap-1.5">
        <p className="m-0 text-sm">{actionError}</p>
        {needsStatusRecheck && (
          <p className="m-0 text-sm">다시 요청하기 전에 아래 ‘상태 다시 확인’을 눌러 주세요.</p>
        )}
        {needsStatusRecheck && (
          <LoadingButton
            className="mt-2.5"
            variant="plain"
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
  );

  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block" inert={backDisabled}>
        <SiteHeader />
      </div>
      <div className="relative mx-auto max-w-[720px] pb-10 pc:max-w-[1280px] pc:px-14 pc:pb-14">
        <div className="absolute top-4 left-4 z-10 pc:static pc:pt-1 pc:pb-2">
          <MyPageBackButton overPhoto onBack={backToList} disabled={backDisabled} />
        </div>
        <div className={TWO_COLUMNS}>
          <div className="min-w-0">
            <OrderPhoto
              src={readOrderPhotoUrl(order)}
              dimmed={isCancelled || isClosedUndelivered}
            />
            <div className="px-5 pb-7 pc:px-0">
              {/* 화면 이름("주문 상세")은 읽기 도구에만 들린다. 보이는 제목은 지금 상태다. */}
              <h1
                className="m-0 pt-6 text-[34px] leading-[1.26] pc:text-[42px]"
                style={TITLE_STYLE}
              >
                <span className="sr-only">주문 상세 </span>
                <span>
                  {orderStatusTitle(isCancelled ? 'CANCELLED' : displayStatus, {
                    holdActive,
                    redeliveryFeePayable,
                  })}
                </span>
              </h1>
              {/* 접근성 트리의 문단(p)을 유지한다. 글자는 상태 이름 하나다(회차 E2E 계약). */}
              <p className="m-0 mt-2.5 leading-[1.55]">
                <StatusDot tone={orderStatusTone(displayStatus)} className="font-bold">
                  {orderStatusLabel(displayStatus)}
                </StatusDot>
              </p>
              {arrivalHeadline && (
                <p className="m-0 mt-1 text-[18px] leading-[1.5] tabular-nums" style={BOLD}>
                  {arrivalHeadline}
                </p>
              )}

              {(status === 'network' || status === 'server') && (
                <DetailAlert
                  variant="warning"
                  className="mt-5"
                  title="최신 정보를 불러오지 못했어요"
                >
                  <div className="flex flex-col gap-1.5">
                    <p className="m-0 text-sm">{orderDetailReadFailureMessage(status)}</p>
                    <p className="m-0 text-sm">보이는 정보가 최신이 아닐 수 있어요.</p>
                    <p className="m-0 text-sm">
                      최신 상태를 확인하기 전까지 취소·구매 확정·재배송비 결제를 시작할 수 없어요.
                    </p>
                    <LoadingButton
                      className="mt-2.5"
                      variant="plain"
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

              {(cancelReasonText || refundNotice) && (
                // 취소는 문제 상태가 아니라 끝난 상태라 빨강 대신 중립 면이다. 취소됐다는 말은 위 제목이 한다.
                <DetailAlert variant="secondary" className="mt-5">
                  {cancelReasonText && <p className="m-0">사유: {cancelReasonText}</p>}
                  {refundNotice && (
                    <p className={`m-0 ${cancelReasonText ? 'mt-1' : ''}`}>{refundNotice}</p>
                  )}
                </DetailAlert>
              )}

              {isClosedUndelivered && (
                <DetailAlert variant="warning" className="mt-5" title={CLOSED_UNDELIVERED_TITLE}>
                  <p className="m-0 text-sm" data-testid="order-closed-undelivered">
                    {CLOSED_UNDELIVERED_MESSAGE}
                  </p>
                </DetailAlert>
              )}

              {pendingPaymentGuide && (
                <div className="mt-5 rounded-lg bg-card p-4" data-testid="order-pending-payment">
                  <p className="m-0" style={BOLD}>
                    {pendingPaymentGuide.autoCancelNotice}
                  </p>
                  <p className="m-0 mt-1 text-sm" style={SECONDARY}>
                    {detail.isRoundOrder ? RESUME_PAYMENT_HINT : pendingPaymentGuide.retryHint}
                  </p>
                  {detail.isRoundOrder && (
                    <div data-testid="order-resume-payment">
                      {PAYMENT_METHOD_OPTIONS.length > 1 && (
                        <PaymentMethodPicker
                          className="mt-3"
                          name="order-resume-method"
                          aria-label="이어서 결제할 결제 수단"
                          value={resumeMethod}
                          onChange={setResumeMethod}
                          disabled={resumeBusy || isStaleRead}
                        />
                      )}
                      <LoadingButton
                        className={`mt-3 ${PRIMARY_ACTION} ${WIDE_COLUMN_ACTION}`}
                        buttonHeight={56}
                        loading={resumeBusy}
                        disabled={resumeBusy || isStaleRead}
                        onClick={handleResumePayment}
                      >
                        {RESUME_PAYMENT_LABEL}
                      </LoadingButton>
                      {resumeMessage && (
                        <p role="alert" className="m-0 mt-2 text-sm" style={BOLD}>
                          {resumeMessage}
                        </p>
                      )}
                    </div>
                  )}
                  <ButtonLink
                    className={`mt-2 ${SECONDARY_ACTION} ${WIDE_COLUMN_ACTION}`}
                    variant="secondary"
                    render={<Link href={buyAgain.href} />}
                  >
                    {buyAgain.label}
                  </ButtonLink>
                </div>
              )}

              {detail.deliveryHold && isDeliveryHoldActive(detail) && (
                <DetailAlert variant="destructive" className="mt-5" title={deliveryHoldCopy?.title}>
                  <div className="flex flex-col gap-1.5">
                    {deliveryHoldCopy?.lines.map((line) => (
                      <p key={line} className="m-0 text-sm">
                        {line}
                      </p>
                    ))}
                    <p className="m-0 text-sm" style={SECONDARY}>
                      담당자 메모: {detail.deliveryHold.reasonMessage}
                    </p>
                    {!cancelling && detail.deliveryHold.nextContactAt && (
                      <p className="m-0 text-sm">
                        다음 연락: {formatRoundTime(detail.deliveryHold.nextContactAt)}
                      </p>
                    )}
                    {nextDeliveryLine && detail.deliveryHold.nextDeliveryAt && (
                      <p className="m-0 text-sm">
                        {nextDeliveryLine}: {formatRoundTime(detail.deliveryHold.nextDeliveryAt)}
                      </p>
                    )}
                    {closureWarning && (
                      <p className="m-0 text-sm" style={BOLD}>
                        {closureWarning}
                      </p>
                    )}
                    {showRedeliveryFee && (
                      <div className="mt-2 flex flex-col gap-2">
                        {paymentIsDone && (
                          <p className="m-0 text-sm" style={BOLD}>
                            재배송비 결제가 완료됐어요. 배송이 다시 시작되기를 기다리고 있어요.
                          </p>
                        )}
                        {!paymentIsDone && detail.redeliveryPayment.requiresRecovery && (
                          <p className="m-0 text-sm" style={{ color: 'var(--color-danger)' }}>
                            {REDELIVERY_PAYMENT_NEEDS_SUPPORT_MESSAGE}
                          </p>
                        )}
                        {redeliveryFeePayable && (
                          <>
                            {PAYMENT_METHOD_OPTIONS.length > 1 && (
                              <PaymentMethodPicker
                                name="order-redelivery-method"
                                aria-label="재배송비 결제 수단"
                                value={redeliveryMethod}
                                onChange={setRedeliveryMethod}
                                disabled={redeliveryBusy || isStaleRead}
                              />
                            )}
                            {/* 결제는 행동이라 기본 초록(--primary)이다. 빨강은 둘레의 보류 안내에만 쓴다. */}
                            <LoadingButton
                              className={`${PRIMARY_ACTION} ${WIDE_COLUMN_ACTION}`}
                              buttonHeight={56}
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
                            <p className="m-0 text-sm" style={SECONDARY}>
                              {REDELIVERY_UNPAID_NOTICE}
                            </p>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </DetailAlert>
              )}
              {redeliveryFailed && actionErrorNotice}

              {detail.deliveryPhotoUrl && (
                <section aria-labelledby="order-delivery-photo-title" className="pt-7">
                  <h2
                    id="order-delivery-photo-title"
                    className={`${SECTION_TITLE} mb-3`}
                    style={TITLE_STYLE}
                  >
                    배송 완료 사진
                  </h2>
                  {/* biome-ignore lint/performance/noImgElement: 만료되는 서명 주소라 next/image로 최적화하지 않는다 */}
                  <img
                    src={detail.deliveryPhotoUrl}
                    alt="배송 완료 사진"
                    className="block max-h-[420px] w-full rounded-(--photo-radius) object-cover pc:max-h-[440px] pc:w-auto pc:max-w-full"
                  />
                </section>
              )}

              {showPickupCode && (
                <div className="mt-6 rounded-lg bg-card p-5 text-center">
                  <p className="m-0" style={BOLD}>
                    픽업 코드
                  </p>
                  <p
                    className="m-0 pl-2 text-[36px] leading-[1.55] tabular-nums"
                    style={{ ...BOLD, letterSpacing: 8 }}
                  >
                    {detail.pickupCode}
                  </p>
                  <p className="m-0 text-sm" style={SECONDARY}>
                    코드를 제시하고 수령하세요
                  </p>
                </div>
              )}

              {/* 취소 중이면 단계와 자동 확인 안내만 숨긴다. 1분마다 다시 읽는 동작(useOrderStatus)은 그대로라 취소가 끝나면 바뀐다. */}
              {!cancelling && !isCancelled && detail.status !== 'DELIVERY_HELD' && !isClosedUndelivered && (
                <section aria-labelledby="order-steps-title" className="pt-7">
                  <h2
                    id="order-steps-title"
                    className={`${SECTION_TITLE} mb-4`}
                    style={TITLE_STYLE}
                  >
                    배송 현황
                  </h2>
                  {pendingPaymentGuide ? (
                    <p className="m-0" style={SECONDARY} data-testid="order-pending-timeline">
                      {pendingPaymentGuide.timelineNotice}
                    </p>
                  ) : (
                    <>
                      <DeliverySteps
                        active={currentStep}
                        labels={steps.map(orderTimelineStepLabel)}
                        lastNote={deliveredStepNote}
                      />
                      {deliveryWatchNote && (
                        <p
                          className="m-0 mt-4 text-sm"
                          style={SECONDARY}
                          data-testid="order-delivery-watch"
                          aria-live="polite"
                        >
                          {deliveryWatchNote}
                        </p>
                      )}
                    </>
                  )}
                </section>
              )}
            </div>
          </div>

          <div className="min-w-0 px-5 pc:px-0">
            <section
              aria-labelledby="order-items-title"
              className={`${LINE} py-6 pc:rounded-lg pc:border-0 pc:bg-card pc:p-6`}
            >
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4">
                <h2 id="order-items-title" className={SECTION_TITLE} style={TITLE_STYLE}>
                  주문 상품
                </h2>
                {detail.items.length > 0 && (
                  <p className="m-0 text-sm" style={SECONDARY}>
                    총 {detail.items.length}개 상품 ·{' '}
                    {detail.items.reduce((sum, item) => sum + item.quantity, 0)}개
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2 tabular-nums">
                {detail.items.map((item) => (
                  <div key={item.id} className="flex items-baseline justify-between gap-4">
                    <p className="m-0 min-w-0 [overflow-wrap:anywhere]">
                      {item.productName} × {item.quantity}
                    </p>
                    <p className="m-0 shrink-0 whitespace-nowrap" style={BOLD}>
                      {item.subtotalAmount.toLocaleString('ko-KR')}원
                    </p>
                  </div>
                ))}
                {detail.deliveryFee > 0 && (
                  <div className="flex items-baseline justify-between gap-4">
                    <p className="m-0" style={SECONDARY}>
                      배송비
                    </p>
                    <p className="m-0 shrink-0 whitespace-nowrap">
                      {detail.deliveryFee.toLocaleString('ko-KR')}원
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 pt-2">
                  <p className="m-0 text-[18px]" style={TITLE_STYLE}>
                    결제 금액
                  </p>
                  <p
                    className="m-0 max-w-full min-w-0 text-end text-[24px] leading-[1.4] [overflow-wrap:anywhere]"
                    style={BOLD}
                  >
                    {detail.totalAmount.toLocaleString('ko-KR')}원
                  </p>
                </div>
              </div>
              {canViewOrderReceipt(detail.status) && (
                <>
                  <Button
                    variant="secondary"
                    className={`mt-4 ${SECONDARY_ACTION}`}
                    onClick={() => void handleViewReceipt()}
                    disabled={receiptBusy}
                    aria-busy={receiptBusy || undefined}
                    data-testid="order-receipt"
                  >
                    {receiptBusy ? '영수증 여는 중...' : ORDER_RECEIPT_LABEL}
                  </Button>
                  {receiptMessage && (
                    <p role="status" className="m-0 mt-2 text-sm" style={SECONDARY}>
                      {receiptMessage}
                    </p>
                  )}
                </>
              )}
            </section>

            {/* 벤치마킹 비교 기능(옵션·선물 표시, 후기, 관리 안내, 다시 주문) */}
            <OrderDetailExtras
              orderId={detail.id}
              storeId={detail.storeId}
              status={detail.status}
              isRoundOrder={detail.isRoundOrder}
              items={detail.items}
              extras={readOrderBenchmarkExtras(order)}
            />

            <div className={`${LINE} flex flex-col gap-2 py-6 pc:border-0`}>
              <div className="flex items-baseline justify-between gap-6">
                <p className="m-0 shrink-0" style={SECONDARY}>
                  주문번호
                </p>
                <p className="m-0 min-w-0 text-right tabular-nums [overflow-wrap:anywhere]">
                  {detail.orderNumber}
                </p>
              </div>
              <div className="flex items-baseline justify-between gap-6">
                <p className="m-0 shrink-0" style={SECONDARY}>
                  배송 방식
                </p>
                <p className="m-0 text-right">
                  {detail.deliveryMethod === 'hub'
                    ? '거점 픽업'
                    : detail.deliveryMethod === 'parcel'
                      ? '택배'
                      : '직배송'}
                  {detail.saleType === 'group' && ' (공동구매)'}
                </p>
              </div>
              {detail.deliveryAddress && (
                <div className="flex items-baseline justify-between gap-6">
                  <p className="m-0 shrink-0" style={SECONDARY}>
                    배송지
                  </p>
                  <p className="m-0 min-w-0 text-right [overflow-wrap:anywhere]">
                    {detail.deliveryAddress.address} {detail.deliveryAddress.addressDetail}
                  </p>
                </div>
              )}
              {deliveryPhone && (
                <div className="flex items-baseline justify-between gap-6">
                  <p className="m-0 shrink-0" style={SECONDARY}>
                    배송 연락처
                  </p>
                  <p className="m-0 text-right tabular-nums">{deliveryPhone}</p>
                </div>
              )}
              {/* 길게 적을 수 있는 글이라 이름표 아래에 왼쪽부터 쓴다. 끝난 지 90일이 지나면 서버가 지워 줄이 사라진다. */}
              {requestNote && (
                <div>
                  <p className="m-0" style={SECONDARY}>
                    요청사항
                  </p>
                  <p className="m-0 mt-1 whitespace-pre-line [overflow-wrap:anywhere]">
                    {requestNote}
                  </p>
                </div>
              )}
              {/* 취소된 주문은 오지 않으므로 배송 예정일을 보이지 않는다(MY 주문 카드가 도착일 줄을 숨기는 것과 같다).
                  배송 보류 주문도 원래 날짜가 지난 약속이 되므로 숨긴다(2026-11-22 결정 #881과 같게, 재배송 일정은 보류 안내가 말한다). */}
              {deliveryDateText && !isCancelled && detail.status !== 'DELIVERY_HELD' && (
                <div className="flex items-baseline justify-between gap-6">
                  <p className="m-0 shrink-0" style={SECONDARY}>
                    배송 예정일
                  </p>
                  <p className="m-0 text-right">{deliveryDateText}</p>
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

            {(actionErrorNotice ||
              showReviewSection ||
              showCancelCommand ||
              showCancelClosed ||
              showCancelReconcileWarning) && (
              <div className="flex flex-col pb-7 [&>*:first-child]:mt-0">
                {!redeliveryFailed && actionErrorNotice}

                {showCancelReconcileWarning && (
                  <DetailAlert
                    variant="warning"
                    className="mt-5"
                    title="취소 확인됨 · 상태 재확인 필요"
                  >
                    <div className="flex flex-col gap-1.5">
                      <p className="m-0 text-sm">
                        취소는 접수됐지만 최신 주문 화면을 다시 불러오지 못했어요. 취소 실패가
                        아니니 바로 다시 취소하지 말고 아래 ‘다시 시도’를 눌러 상태를 확인해 주세요.
                      </p>
                      <LoadingButton
                        className="mt-2.5"
                        variant="plain"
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

                {showReviewReconcileWarning && (
                  <DetailAlert
                    variant="warning"
                    className="mt-5"
                    title="구매 확정 확인됨 · 상태 재확인 필요"
                  >
                    <div className="flex flex-col gap-1.5">
                      <p className="m-0 text-sm">
                        구매 확정은 접수됐지만 최신 주문 화면을 다시 불러오지 못했어요. 확정 실패가
                        아니니 바로 다시 확정하지 말고 아래 ‘다시 시도’를 눌러 상태를 확인해 주세요.
                      </p>
                      <LoadingButton
                        className="mt-2.5"
                        variant="plain"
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

                {showReviewSection && (
                  <div className="mt-5 flex flex-col gap-2">
                    <LoadingButton
                      className={PRIMARY_ACTION}
                      buttonHeight={56}
                      disabled={
                        reviewBusy ||
                        showReviewConfirmed ||
                        showReviewReconcileWarning ||
                        isStaleRead
                      }
                      loading={reviewBusy}
                      variant={showReviewConfirmed ? 'secondary' : 'default'}
                      onClick={handleConfirm}
                    >
                      {reviewLabel}
                    </LoadingButton>
                    {isStaleRead && isReviewable && (
                      <p className="m-0 text-center text-sm" style={SECONDARY}>
                        {ORDER_DETAIL_STALE_MESSAGE}
                      </p>
                    )}
                    {reviewOutcome.kind === 'reconciling' && (
                      <p className="m-0 text-center text-sm" style={SECONDARY}>
                        구매 확정이 접수됐어요. 최신 주문 상태를 확인하고 있어요.
                      </p>
                    )}
                  </div>
                )}

                {showCancelClosed && (
                  <section
                    aria-labelledby="order-cancel-closed-title"
                    className="mt-5"
                    data-testid="order-cancel-closed"
                  >
                    <h2
                      id="order-cancel-closed-title"
                      className="m-0 text-base leading-[1.5]"
                      style={BOLD}
                    >
                      {ORDER_CANCEL_CLOSED_TITLE}
                    </h2>
                    <p className="m-0 mt-1 mb-3 text-sm" style={SECONDARY}>
                      {ORDER_CANCEL_CLOSED_MESSAGE}
                    </p>
                    <ButtonLink
                      className={SECONDARY_ACTION}
                      variant="secondary"
                      href={PUBLIC_BUSINESS_INFO.phoneHref}
                    >
                      {PHONE_ACTION_LABEL}
                    </ButtonLink>
                  </section>
                )}

                {showCancelCommand && (
                  <section
                    aria-labelledby={cancelling ? undefined : 'order-cancel-title'}
                    aria-label={cancelling ? ORDER_CANCEL_AGAIN_LABEL : undefined}
                    className="mt-5"
                  >
                    {/* 취소 중이면 처음 취소할 때의 제목과 안내는 사실과 어긋나 숨기고, 다시 요청하는 버튼만 둔다. */}
                    {!cancelling && (
                      <>
                        <h2
                          id="order-cancel-title"
                          className="m-0 text-base leading-[1.5]"
                          style={BOLD}
                        >
                          {detail.isRoundOrder ? '주문 마감 전 취소' : '공동구매 모집 중'}
                        </h2>
                        <p className="m-0 mt-1 mb-3 text-sm" style={SECONDARY}>
                          {!detail.isRoundOrder
                            ? '모집 중인 공동구매 참여를 취소할 수 있어요.'
                            : isPaymentPendingOrder(detail.status)
                              ? // 결제를 마치지 않은 시도는 환불할 결제가 없으므로 환불 약속을 하지 않는다(UX 감사 C-06).
                                '결제를 마치지 않은 주문이에요. 필요 없으면 지금 취소할 수 있어요.'
                              : '주문 마감 전까지 취소할 수 있어요. 결제한 수단으로 환불돼요.'}
                        </p>
                      </>
                    )}
                    {isStaleRead && (
                      <p className="m-0 mb-3 text-sm">{ORDER_DETAIL_STALE_MESSAGE}</p>
                    )}
                    {cancelOutcome.kind === 'reconciling' && (
                      <p role="status" className="m-0 mb-3 text-sm">
                        취소가 접수됐어요. 최신 주문 상태를 확인하고 있어요.
                      </p>
                    )}
                    {/* 여는 버튼은 보조 면이다. 되돌릴 수 없음은 확인창이 알린다. */}
                    <LoadingButton
                      className={SECONDARY_ACTION}
                      buttonHeight={50}
                      variant="secondary"
                      loading={cancelBusy}
                      disabled={
                        cancelBusy || isStaleRead || cancelOutcome.kind === 'reconcile-failed'
                      }
                      onClick={openCancelDialog}
                    >
                      {cancelling
                        ? ORDER_CANCEL_AGAIN_LABEL
                        : detail.isRoundOrder
                          ? '주문 취소'
                          : '공동구매 참여 취소'}
                    </LoadingButton>
                  </section>
                )}
              </div>
            )}

            {/* 문의하기: 공개 사업자 정보의 카카오톡 채널 상담·고객센터 전화. 주문번호를 보이고 복사할 수 있게 한다. */}
            <section
              aria-labelledby="order-support-title"
              className={`${LINE} pt-6`}
              data-testid="order-support"
            >
              <h2 id="order-support-title" className={SECTION_TITLE} style={TITLE_STYLE}>
                문의하기
              </h2>
              {/* 배송 완료 주문은 하자 반품을 카카오톡 사진 접수로 안내한다(빠진 기능 3순위, 2026-12-05 결정). */}
              {POST_DELIVERY_REFUNDABLE_STATUSES.includes(detail.status) && (
                <div className="mt-3 rounded-lg bg-card p-4" data-testid="order-defect-notice">
                  <p className="m-0" style={BOLD}>
                    {ORDER_DEFECT_NOTICE_TITLE}
                  </p>
                  <p className="m-0 mt-1 text-sm break-keep" style={SECONDARY}>
                    {ORDER_DEFECT_NOTICE_BODY}
                  </p>
                </div>
              )}
              <p className="m-0 mt-2 text-sm" style={SECONDARY}>
                문의하실 때 아래 주문번호를 알려 주세요.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-x-3">
                <p className="m-0 tabular-nums" style={BOLD}>
                  주문번호 {detail.orderNumber}
                </p>
                <Button
                  variant="ghost"
                  size="compact-sm"
                  className="-mr-2 text-muted-foreground"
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
                </Button>
              </div>
              {supportCopyMessage && (
                <p role="status" className="m-0 mb-1 text-sm" style={SECONDARY}>
                  {supportCopyMessage}
                </p>
              )}
              <p className="m-0 text-sm" style={SECONDARY}>
                상담 시간 {PUBLIC_BUSINESS_INFO.supportHours}
              </p>
              <a
                className="mt-4 flex min-h-[50px] w-full items-center justify-center rounded-lg px-4 py-2 text-center leading-[1.25] break-keep no-underline"
                href={kakaoChannelChatUrl(PUBLIC_BUSINESS_INFO.kakaoChannel.url)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`카카오톡 채널 ${PUBLIC_BUSINESS_INFO.kakaoChannel.name} 상담 새 창에서 열기`}
                style={{
                  // 카카오 노랑은 채널 버튼에만 쓴다(KakaoChannelCta와 같은 색).
                  background: '#FEE500',
                  color: '#191600',
                  ...BOLD,
                }}
              >
                카카오톡으로 문의하기
              </a>
              <ButtonLink
                className={`mt-2 ${SECONDARY_ACTION}`}
                variant="secondary"
                href={PUBLIC_BUSINESS_INFO.phoneHref}
              >
                {PHONE_ACTION_LABEL}
              </ButtonLink>
            </section>
          </div>
        </div>
      </div>

      <ConfirmDialog
        state={cancelDialog}
        content={orderCancelConfirmContent({
          orderNumber: detail.orderNumber,
          isRoundOrder: detail.isRoundOrder,
          paymentPending: isPaymentPendingOrder(detail.status),
          cancelling,
          totalAmount: detail.totalAmount,
          productNames: detail.items.map((item) => item.productName),
        })}
        onConfirm={handleCancel}
        onClose={() => setCancelDialog('closed')}
      />
    </div>
  );
}
