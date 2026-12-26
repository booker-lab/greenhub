'use client';

import { readRouteParam } from '@greenhub/shared';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmModal } from '@/components/ConfirmModal';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState, ProblemBox } from '@/components/StateViews';
import { describeOrderCommandFailure } from '@/hooks/useOrderStatusUpdate.outcome';
import { isCancellationStopped } from '@/lib/order-cancellation';
import { Button } from '../../../components/Button';
import { ArrivalPhotoCard } from './_components/ArrivalPhotoCard';
import { CancelOrderModal } from './_components/CancelOrderModal';
import { CustomerFaultClosureSection } from './_components/CustomerFaultClosureSection';
import { CustomerInfoSection } from './_components/CustomerInfoSection';
import { DeliveryHoldModal } from './_components/DeliveryHoldModal';
import { OrderBenchmarkSection } from './_components/OrderBenchmarkSection';
import {
  OrderDeliveryCard,
  OrderGroupBuyCard,
  OrderItemsCard,
  OrderSummaryCard,
} from './_components/OrderInfoSection';
import { OrderHoldSection, OrderIssuesSection } from './_components/OrderOperationsSection';
import { PostDeliveryRefundSection } from './_components/PostDeliveryRefundSection';
import { PrepareForm } from './_components/PrepareForm';
import { useOrderDetail } from './_hooks/useOrderDetail';
import {
  getOrderDetailMutationOutcomeMessage,
  resolveOrderDetailMutationOutcome,
  SELLER_ORDER_DETAIL_AUTH_ERROR,
} from './_hooks/useOrderDetail.recovery';
import { useOrderDetailActions } from './_hooks/useOrderDetailActions';
import { useOrderOperations } from './_hooks/useOrderOperations';
import {
  describeCancelTarget,
  describeSellerCancelRefund,
  READONLY_STATUSES,
  summarizeOrderProducts,
} from './_lib';
import { wantsCancel } from './cancel-link';
import { holdReleaseMessage, resolveOrderDetailActions } from './order-actions';

const CONTAINER = 'mx-auto max-w-[1140px] px-3.5';
const FOOTER_BUTTON =
  'h-[54px] w-full rounded-[16px] text-[17px] font-extrabold lg:w-[360px] lg:self-end';

/** 주문을 보여 줄 수 없을 때(주소 오류·로그인·조회 실패). */
function DetailStatus({
  title,
  description,
  onRetry,
}: {
  title: string;
  description?: string | null;
  onRetry?: () => void;
}) {
  const router = useRouter();
  return (
    <main className="flex min-h-dvh items-center justify-center bg-frame px-3.5 py-4">
      <div className="flex flex-col items-center gap-3 text-center break-keep">
        <p className="m-0 text-lg font-bold">{title}</p>
        {description && <p className="m-0 text-sm text-muted-foreground">{description}</p>}
        {onRetry && (
          <Button className="h-11" onClick={onRetry}>
            다시 시도
          </Button>
        )}
        <Button variant="outline-gray" className="h-11" onClick={() => router.back()}>
          돌아가기
        </Button>
      </div>
    </main>
  );
}

export default function OrderDetailPage() {
  const params = useParams();
  // 경로 파라미터는 형식을 검사한 원래 ID로 읽는다. 맞지 않으면 주문 요청을 보내지 않는다.
  const orderId = readRouteParam(params.id);

  if (!orderId) {
    return (
      <DetailStatus
        title="주문 주소가 올바르지 않습니다."
        description="주문 목록에서 다시 선택해 주세요."
      />
    );
  }

  return <OrderDetailContent orderId={orderId} />;
}

function OrderDetailContent({ orderId }: { orderId: string }) {
  const router = useRouter();
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;

  const {
    order,
    productName,
    groupConfig,
    refreshing,
    error: detailError,
    isStale,
    view,
    refresh,
    reconcile,
    reload,
  } = useOrderDetail(orderId);
  // 직전 mutation command 성공 여부를 기억한다.
  // PATCH 성공 + 재조회 실패를 command 실패로 잘못 표현하지 않기 위한 최소 구분이다.
  const [mutationConfirmed, setMutationConfirmed] = useState(false);
  const handleReconciled = useCallback(() => {
    setMutationConfirmed(true);
    reconcile();
  }, [reconcile]);
  const {
    issues,
    unreadableCount,
    loading: operationsLoading,
    hasLoaded: operationsLoaded,
    actionIssueId,
    error: operationsError,
    reload: reloadOperations,
    refreshQuietly: refreshOperations,
    executeAction,
  } = useOrderOperations(storeId, orderId, refresh);
  // 종결·배송 후 환불 영역은 스스로 요청을 보낸다. 끝나면 주문과 운영 기록을 함께 다시 읽는다.
  const reloadAll = () => {
    void refreshOperations();
    return reload();
  };
  const handleSectionDone = () => {
    handleReconciled();
    void refreshOperations();
  };
  const {
    actionLoading,
    actionFailure,
    setActionFailure,
    showPrepareForm,
    setShowPrepareForm,
    preparedAt,
    setPreparedAt,
    showCancelModal,
    setShowCancelModal,
    cancelReason,
    setCancelReason,
    showHoldModal,
    setShowHoldModal,
    showReleaseConfirm,
    setShowReleaseConfirm,
    handlePrepare,
    handleCancel,
    handleShipParcel,
    handleHold,
    handleReleaseHold,
    handleRedeliveryFee,
  } = useOrderDetailActions(storeId, orderId, reload, handleReconciled, refreshOperations);

  useEffect(() => {
    if (!isStale && !refreshing) setMutationConfirmed(false);
  }, [isStale, refreshing]);

  // 모자란 꽃 화면의 "주문 취소"로 들어오면 취소 창을 한 번 연다. 취소할 수 없는 상태면 열지 않는다.
  const cancelLinkRead = useRef(false);
  useEffect(() => {
    if (!order || cancelLinkRead.current) return;
    cancelLinkRead.current = true;
    if (!wantsCancel(window.location.search)) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (resolveOrderDetailActions(order).cancel) setShowCancelModal(true);
  }, [order, setShowCancelModal]);

  // 실패 안내는 화면 위쪽에 있고 버튼은 아래에 있어, 새 안내가 생기면 보이는 곳으로 옮긴다.
  const failureRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (actionFailure) failureRef.current?.scrollIntoView({ block: 'center' });
  }, [actionFailure]);

  if (view === 'LOADING') {
    return <LoadingState fullPage />;
  }

  if (view === 'AUTH_FAILED') {
    return (
      <DetailStatus
        title={SELLER_ORDER_DETAIL_AUTH_ERROR}
        description="로그인 상태 확인 후 다시 시도해 주세요."
        onRetry={refresh}
      />
    );
  }

  if (view === 'READ_FAILED') {
    return (
      <DetailStatus
        title="주문을 불러오지 못했습니다."
        description={detailError}
        onRetry={refresh}
      />
    );
  }

  if (view === 'NOT_FOUND' || !order) {
    return <DetailStatus title="주문을 찾을 수 없습니다" />;
  }

  const isReadonly = READONLY_STATUSES.includes(order.status);
  // 상태별 버튼 — BUG-16 T3: 택배 주문은 PREPARING 단계에서 셀러가 직접 발송 완료 가능.
  const actions = resolveOrderDetailActions(order);
  const canPrepare = actions.prepare;
  const canCancel = actions.cancel;
  const canShipParcel = actions.shipParcel;
  // 상품 파손 보류는 재배송 준비 버튼이 없어도 보류 주문이다(취소 버튼 문구·확인 창 제목에 쓴다).
  const isHeld = order.status === 'DELIVERY_HELD';
  // 바로 할 일은 아래 고정 바에, 보류와 되돌릴 수 없는 취소는 본문 맨 아래에 따로 둔다.
  // 폼을 연 사이 취소가 시작됐으면 준비 시작을 더 권하지 않는다.
  const prepareFormOpen = showPrepareForm && canPrepare;
  const canAct = !isReadonly && !prepareFormOpen;
  const showFooter = canAct && (canPrepare || canShipParcel || actions.releaseHold);
  // 멈춘 취소는 맨 위 안내 상자에서 다시 시도한다. 그 밖의 취소는 본문 맨 아래에 둔다.
  const cancelStopped = canCancel && isCancellationStopped(order);
  const showCancelBelow = canCancel && !cancelStopped;
  const showSideActions = canAct && (actions.hold || showCancelBelow);
  const openCancel = () => {
    setActionFailure(null);
    setShowCancelModal(true);
  };
  const cancelLabel = isHeld ? '주문 취소·환불' : '주문 취소';
  // 창 안에는 서버가 거절한 이유만 보인다. 결과를 모르면 창을 닫고 화면에서 알린다.
  const actionError = actionFailure?.kind === 'rejected' ? actionFailure.message : null;
  // 결과도 지금 상태도 모르면 같은 명령을 다시 보내지 않게 막는다. 다시 확인에 성공하면 풀린다.
  const commandLocked = actionLoading || (actionFailure?.kind === 'unknown' && isStale);
  const deliveryDate =
    order.saleType === 'normal'
      ? order.requestedDeliveryDate
      : (groupConfig?.groupDeliveryDate?.slice(0, 10) ?? null);
  // 취소·환불 창 맨 위에 어느 주문인지 적는다.
  const orderTarget = describeCancelTarget(order, summarizeOrderProducts(order) ?? productName);
  const reconcileOutcome = resolveOrderDetailMutationOutcome(true, isStale && mutationConfirmed);
  const reconcileMessage = getOrderDetailMutationOutcomeMessage(reconcileOutcome);

  return (
    <PageShell paddingBottom={showFooter ? 110 : 24}>
      <PageHeader
        title="주문 상세"
        onBack={() => router.back()}
        containerSize="lg"
        right={
          <Button
            variant="ghost"
            className="h-11 shrink-0 px-2.5"
            onClick={refresh}
            disabled={refreshing}
          >
            {refreshing ? '최신 상태 확인 중…' : '새로고침'}
          </Button>
        }
      />

      {/* 한국어는 낱말 단위로 줄을 바꾼다. 띄어쓰기 없는 긴 글자는 넘치지 않게 끊는다. */}
      <div className={`${CONTAINER} pt-1 pb-6 break-keep [overflow-wrap:anywhere]`}>
        <div className="grid items-start gap-3 lg:grid-cols-2 lg:gap-5">
          <div className="flex min-w-0 flex-col gap-3">
            {isStale && (
              <ErrorState
                text={reconcileMessage ?? '최신 주문 정보를 확인하지 못했습니다.'}
                onRetry={reconcile}
                retryLabel="다시 확인"
              />
            )}
            {actionFailure && (
              <div ref={failureRef} role="alert">
                <ProblemBox>{describeOrderCommandFailure(actionFailure, isStale)}</ProblemBox>
              </div>
            )}
            <OrderSummaryCard
              order={order}
              groupConfig={groupConfig}
              cancelRetry={
                cancelStopped && canAct
                  ? { onClick: openCancel, disabled: commandLocked }
                  : undefined
              }
            />
            <OrderHoldSection
              order={order}
              feeControls={{
                busy: actionLoading,
                locked: commandLocked || refreshing,
                onCommand: (command) =>
                  handleRedeliveryFee(order.deliveryHold?.heldAt ?? '', command),
              }}
            />

            {prepareFormOpen && (
              <PrepareForm
                order={order}
                deliveryDate={deliveryDate}
                preparedAt={preparedAt}
                setPreparedAt={setPreparedAt}
                actionLoading={actionLoading}
                onConfirm={handlePrepare}
                onCancel={() => {
                  setShowPrepareForm(false);
                  setPreparedAt(null);
                }}
              />
            )}

            {/* 전화를 받은 채로 보는 것(누구, 어디, 도착 사진)을 상품과 금액보다 먼저 둔다. */}
            <CustomerInfoSection order={order} />
            <ArrivalPhotoCard key={order.id} order={order} onReload={reload} />
            <OrderDeliveryCard order={order} />
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <OrderItemsCard order={order} productName={productName} />
            <OrderBenchmarkSection order={order} />
            <OrderGroupBuyCard order={order} groupConfig={groupConfig} />
            <OrderIssuesSection
              issues={issues}
              unreadableCount={unreadableCount}
              loading={operationsLoading}
              hasLoaded={operationsLoaded}
              actionIssueId={actionIssueId}
              error={operationsError}
              onReload={reloadOperations}
              onAction={executeAction}
              role={session?.user.role ?? null}
            />

            {showSideActions && (
              <section aria-label="보류·취소" className="mt-6 flex flex-col gap-6">
                {actions.hold && (
                  <Button
                    onClick={() => {
                      setActionFailure(null);
                      setShowHoldModal(true);
                    }}
                    disabled={commandLocked}
                    size="md"
                    variant="outline-gray"
                    className="h-12 w-full rounded-[14px]"
                  >
                    배송 보류
                  </Button>
                )}
                {/* 취소는 환불을 동반해 되돌릴 수 없으므로 다른 버튼과 떨어뜨리고 작은 보조 버튼으로 낮춘다. */}
                {showCancelBelow && (
                  <Button
                    onClick={openCancel}
                    disabled={commandLocked}
                    size="sm"
                    variant="subtle-destructive"
                    className="h-11 self-center"
                  >
                    {cancelLabel}
                  </Button>
                )}
              </section>
            )}

            {/* 고객 책임 보류의 환불 없는 종결(수령 거부·재배송비 미결제) 또는 종결 기록 */}
            <CustomerFaultClosureSection
              storeId={storeId}
              orderId={orderId}
              order={order}
              locked={commandLocked}
              reloadOrder={reloadAll}
              onUnknown={setActionFailure}
              onClosed={handleSectionDone}
            />

            {isReadonly &&
              order.status !== 'CANCELLED' &&
              order.status !== 'CLOSED_UNDELIVERED' && (
                <PostDeliveryRefundSection
                  storeId={storeId}
                  orderId={orderId}
                  status={order.status}
                  target={orderTarget}
                  locked={commandLocked}
                  reloadOrder={reloadAll}
                  onUnknown={setActionFailure}
                  onRefunded={handleSectionDone}
                />
              )}
          </div>
        </div>
      </div>

      {/* 바로 할 일 — 하단 메뉴 위(PC는 화면 아래)에 고정한다. */}
      {showFooter && (
        <div className="fixed right-0 bottom-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom))] left-0 z-20 bg-card lg:left-(--side-nav-width)">
          <div className={`${CONTAINER} flex flex-col gap-2.5 py-3`}>
            {canPrepare && (
              <Button
                onClick={() => {
                  setActionFailure(null);
                  setShowPrepareForm(true);
                }}
                disabled={commandLocked}
                className={FOOTER_BUTTON}
              >
                준비 시작
              </Button>
            )}
            {canShipParcel && (
              <Button onClick={handleShipParcel} disabled={commandLocked} className={FOOTER_BUTTON}>
                택배 발송 완료
              </Button>
            )}
            {actions.releaseHold && (
              <Button
                onClick={() => {
                  setActionFailure(null);
                  setShowReleaseConfirm(true);
                }}
                disabled={commandLocked}
                className={FOOTER_BUTTON}
              >
                재배송 준비로 돌리기
              </Button>
            )}
          </div>
        </div>
      )}

      <CancelOrderModal
        opened={showCancelModal}
        cancelReason={cancelReason}
        setCancelReason={setCancelReason}
        actionLoading={actionLoading}
        actionError={actionError}
        title={isHeld ? '주문 취소·환불' : undefined}
        target={orderTarget}
        note={describeSellerCancelRefund(order)}
        onClose={() => {
          setShowCancelModal(false);
          setCancelReason('');
        }}
        onConfirm={handleCancel}
      />

      <DeliveryHoldModal
        opened={showHoldModal}
        actionLoading={actionLoading}
        actionError={actionError}
        feeAlreadyPaid={order.redeliveryPayment?.paid === true}
        onClose={() => {
          setShowHoldModal(false);
        }}
        onSubmit={handleHold}
      />

      <ConfirmModal
        opened={showReleaseConfirm}
        title="재배송 준비로 돌리기"
        message={holdReleaseMessage(order)}
        confirmLabel="재배송 준비"
        confirmColor="brand"
        loading={actionLoading}
        onConfirm={handleReleaseHold}
        onClose={() => setShowReleaseConfirm(false)}
      />
    </PageShell>
  );
}
