'use client';

import { readRouteParam } from '@greenhub/shared';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmModal } from '@/components/ConfirmModal';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, LoadingState } from '@/components/StateViews';
import { describeOrderCommandFailure } from '@/hooks/useOrderStatusUpdate.outcome';
import { isCancellationStopped } from '@/lib/order-cancellation';
import { Button } from '../../../components/Button';
import { CancelOrderModal } from './_components/CancelOrderModal';
import { CustomerFaultClosureSection } from './_components/CustomerFaultClosureSection';
import { DeliveryHoldModal } from './_components/DeliveryHoldModal';
import { OrderInfoSection } from './_components/OrderInfoSection';
import { OrderOperationsSection } from './_components/OrderOperationsSection';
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
import { holdReleaseMessage, resolveOrderDetailActions } from './order-actions';

// ① 외형 유지(UI 교체 P4): Mantine Container size sm(최대 720px, 좌우 16px)·Stack·Text(p, 여백 0, 줄 높이 1.55)·
// UnstyledButton과 같은 값.
const TEXT = 'm-0 p-0 text-base font-normal';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';
const CONTAINER = 'mx-auto max-w-[720px] px-4';

function DetailStatusBox({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: 'var(--frame)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div className={`${CONTAINER} py-4`}>
        <div className="flex flex-col items-center gap-3">{children}</div>
      </div>
    </div>
  );
}

export default function OrderDetailPage() {
  const params = useParams();
  const router = useRouter();
  // 경로 파라미터는 형식을 검사한 원래 ID로 읽는다. 맞지 않으면 주문 요청을 보내지 않는다.
  const orderId = readRouteParam(params.id);

  if (!orderId) {
    return (
      <DetailStatusBox>
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-md)', fontWeight: 'var(--fw-bold)' }}
        >
          주문 주소가 올바르지 않습니다.
        </p>
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          주문 목록에서 다시 선택해 주세요.
        </p>
        <button
          type="button"
          className={UNSTYLED_BUTTON}
          onClick={() => router.back()}
          style={{
            color: 'var(--color-primary-dark)',
            textDecoration: 'underline',
            fontSize: 'var(--font-size-sm)',
          }}
        >
          돌아가기
        </button>
      </DetailStatusBox>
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

  // 실패 안내는 화면 위쪽에 있고 버튼은 아래에 있어, 새 안내가 생기면 보이는 곳으로 옮긴다.
  const failureRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (actionFailure) failureRef.current?.scrollIntoView({ block: 'center' });
  }, [actionFailure]);

  if (view === 'LOADING') {
    return <LoadingState fullPage />;
  }

  if (view === 'AUTH_FAILED') {
    return (
      <DetailStatusBox>
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-md)', fontWeight: 'var(--fw-bold)' }}
        >
          {SELLER_ORDER_DETAIL_AUTH_ERROR}
        </p>
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          로그인 상태 확인 후 다시 시도해 주세요.
        </p>
        <Button onClick={refresh}>다시 시도</Button>
        <button
          type="button"
          className={UNSTYLED_BUTTON}
          onClick={() => router.back()}
          style={{
            color: 'var(--color-primary-dark)',
            textDecoration: 'underline',
            fontSize: 'var(--font-size-sm)',
          }}
        >
          돌아가기
        </button>
      </DetailStatusBox>
    );
  }

  if (view === 'READ_FAILED') {
    return (
      <DetailStatusBox>
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-md)', fontWeight: 'var(--fw-bold)' }}
        >
          주문을 불러오지 못했습니다.
        </p>
        {detailError && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            {detailError}
          </p>
        )}
        <Button onClick={refresh}>다시 시도</Button>
        <button
          type="button"
          className={UNSTYLED_BUTTON}
          onClick={() => router.back()}
          style={{
            color: 'var(--color-primary-dark)',
            textDecoration: 'underline',
            fontSize: 'var(--font-size-sm)',
          }}
        >
          돌아가기
        </button>
      </DetailStatusBox>
    );
  }

  if (view === 'NOT_FOUND' || !order) {
    return (
      <div
        style={{
          minHeight: '100vh',
          backgroundColor: 'var(--frame)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <EmptyState
          icon={
            <svg
              width="48"
              height="48"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
              focusable="false"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
          }
          text="주문을 찾을 수 없습니다"
          action={
            <button
              type="button"
              className={UNSTYLED_BUTTON}
              onClick={() => router.back()}
              style={{
                color: 'var(--color-primary-dark)',
                textDecoration: 'underline',
                fontSize: 'var(--font-size-sm)',
              }}
            >
              돌아가기
            </button>
          }
        />
      </div>
    );
  }

  const isReadonly = READONLY_STATUSES.includes(order.status);
  // 상태별 버튼 — BUG-16 T3: 택배 주문은 PREPARING 단계에서 셀러가 직접 발송 완료 가능.
  const actions = resolveOrderDetailActions(order);
  const canPrepare = actions.prepare;
  const canCancel = actions.cancel;
  const canShipParcel = actions.shipParcel;
  // 상품 파손 보류는 재배송 준비 버튼이 없어도 보류 주문이다(취소 버튼 문구·확인 창 제목에 쓴다).
  const isHeld = order.status === 'DELIVERY_HELD';
  // 폼을 연 사이 취소가 시작됐으면 준비 시작을 더 권하지 않는다.
  const prepareFormOpen = showPrepareForm && canPrepare;
  const cancelLabel = isHeld ? '주문 취소·환불' : '주문 취소';
  // 창 안에는 서버가 거절한 이유만 보인다. 결과를 모르면 창을 닫고 화면에서 알린다.
  const actionError = actionFailure?.kind === 'rejected' ? actionFailure.message : null;
  // 결과도 지금 상태도 모르면 같은 명령을 다시 보내지 않게 막는다. 다시 확인에 성공하면 풀린다.
  const commandLocked = actionLoading || (actionFailure?.kind === 'unknown' && isStale);
  const showFooter =
    !isReadonly &&
    !prepareFormOpen &&
    (canPrepare || canCancel || canShipParcel || actions.hold || actions.releaseHold);
  const deliveryDate =
    order.saleType === 'normal'
      ? order.requestedDeliveryDate
      : (groupConfig?.groupDeliveryDate?.slice(0, 10) ?? null);
  const reconcileOutcome = resolveOrderDetailMutationOutcome(true, isStale && mutationConfirmed);
  const reconcileMessage = getOrderDetailMutationOutcomeMessage(reconcileOutcome);

  return (
    <PageShell paddingBottom={showFooter ? 216 : 96}>
      <PageHeader title="주문 상세" onBack={() => router.back()} />

      {/* 한국어는 낱말 단위로 줄을 바꾼다. 띄어쓰기 없는 긴 글자는 넘치지 않게 끊는다. */}
      <div className={`${CONTAINER} py-4 break-keep [overflow-wrap:anywhere]`}>
        <div className="flex flex-col gap-3">
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            {refreshing ? (
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
              >
                최신 상태 확인 중…
              </p>
            ) : (
              <button
                type="button"
                className={UNSTYLED_BUTTON}
                onClick={refresh}
                style={{
                  color: 'var(--color-primary-dark)',
                  fontSize: 'var(--font-size-sm)',
                }}
              >
                새로고침
              </button>
            )}
          </div>
          {isStale && (
            <div
              style={{
                border: '1px solid var(--color-border)',
                borderRadius: 8,
                padding: '8px 12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <p
                className={TEXT}
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
              >
                {reconcileMessage ?? '최신 주문 정보를 확인하지 못했습니다.'}
              </p>
              <button
                type="button"
                className={UNSTYLED_BUTTON}
                onClick={reconcile}
                style={{
                  color: 'var(--color-primary-dark)',
                  fontSize: 'var(--font-size-sm)',
                  whiteSpace: 'nowrap',
                }}
              >
                다시 확인
              </button>
            </div>
          )}
          {actionFailure && (
            <p
              ref={failureRef}
              role="alert"
              className={`${TEXT} rounded-[8px] p-3`}
              style={{
                fontSize: 'var(--font-size-sm)',
                color: 'var(--color-danger)',
                backgroundColor: 'var(--color-danger-surface)',
              }}
            >
              {describeOrderCommandFailure(actionFailure, isStale)}
            </p>
          )}
          <OrderInfoSection order={order} productName={productName} groupConfig={groupConfig} />
          <OrderOperationsSection
            order={order}
            issues={issues}
            unreadableCount={unreadableCount}
            loading={operationsLoading}
            hasLoaded={operationsLoaded}
            actionIssueId={actionIssueId}
            error={operationsError}
            onReload={reloadOperations}
            onAction={executeAction}
            role={session?.user.role ?? null}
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

          {isReadonly && order.status !== 'CANCELLED' && order.status !== 'CLOSED_UNDELIVERED' && (
            <PostDeliveryRefundSection
              storeId={storeId}
              orderId={orderId}
              status={order.status}
              locked={commandLocked}
              reloadOrder={reloadAll}
              onUnknown={setActionFailure}
              onRefunded={handleSectionDone}
            />
          )}
        </div>
      </div>

      {/* 액션 버튼 — BottomNav 위에 고정 (D4) */}
      {showFooter && (
        <div
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            bottom: 'calc(var(--bottom-nav-height) + env(safe-area-inset-bottom))',
            backgroundColor: 'var(--color-bg)',
            borderTop: '1px solid var(--color-border)',
            zIndex: 20,
          }}
        >
          <div className={`${CONTAINER} py-3`}>
            <div className="flex flex-col gap-2.5">
              {canPrepare && (
                <Button
                  onClick={() => {
                    setActionFailure(null);
                    setShowPrepareForm(true);
                  }}
                  disabled={commandLocked}
                  size="md"
                  className="h-11 w-full"
                  style={{
                    backgroundColor: commandLocked ? undefined : 'var(--primary)',
                    fontWeight: 'var(--fw-bold)',
                  }}
                >
                  준비 시작
                </Button>
              )}
              {canShipParcel && (
                <Button
                  onClick={handleShipParcel}
                  disabled={commandLocked}
                  size="md"
                  className="h-11 w-full"
                  style={{
                    backgroundColor: commandLocked ? undefined : 'var(--primary)',
                    fontWeight: 'var(--fw-bold)',
                  }}
                >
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
                  size="md"
                  className="h-11 w-full"
                  style={{
                    backgroundColor: commandLocked ? undefined : 'var(--primary)',
                    fontWeight: 'var(--fw-bold)',
                  }}
                >
                  재배송 준비로 돌리기
                </Button>
              )}
              {actions.hold && (
                <Button
                  onClick={() => {
                    setActionFailure(null);
                    setShowHoldModal(true);
                  }}
                  disabled={commandLocked}
                  size="md"
                  variant="outline-gray"
                  className="h-11 w-full"
                >
                  배송 보류
                </Button>
              )}
              {/* 취소는 환불을 동반해 되돌릴 수 없으므로 주 행동과 같은 무게로 두지 않고 작은 보조 버튼으로 낮춘다. */}
              {canCancel && (
                <Button
                  onClick={() => {
                    setActionFailure(null);
                    setShowCancelModal(true);
                  }}
                  disabled={commandLocked}
                  size="sm"
                  variant="subtle-destructive"
                  className="h-11 self-center"
                >
                  {isCancellationStopped(order) ? '취소 다시 시도' : cancelLabel}
                </Button>
              )}
            </div>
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
        target={describeCancelTarget(order, summarizeOrderProducts(order) ?? productName)}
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
