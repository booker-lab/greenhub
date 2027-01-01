'use client';

import type { Order, SaleRound } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { CalendarDays, Printer } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TodayRoundCard } from '@/app/_components/TodayRoundCard';
import { CloseTime } from '@/components/CloseTime';
import { type ConfirmColor, ConfirmModal } from '@/components/ConfirmModal';
import { FOOTER_SPACE, HINT, SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { RoundDeadlineStrip } from '@/components/RoundDeadlineStrip';
import { RoundPackageLabelsButton } from '@/components/RoundPackageLabelsButton';
import { RoundPurchaseListCard } from '@/components/RoundPurchaseListCard';
import { RoundTagTextsButton } from '@/components/RoundTagTextsButton';
import { EmptyState, ErrorState, LoadingState, ProblemBox } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { TodoButton, TodoCard } from '@/components/TodoCard';
import { WorkCard } from '@/components/WorkCard';
import { SELLER_ORDERS_POLL_INTERVAL_MS, useOrders } from '@/hooks/useOrders';
import {
  type CreateSaleRoundInput,
  type SellerSaleRound,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { useVisibleRefresh } from '@/hooks/useVisibleRefresh';
import { filterRoundOrders, showsRoundOrders } from '@/lib/round-orders';
import { isPurchaseListRound } from '@/lib/round-purchase-list';
import { countTodayOrders, isRoundCancelling, resolveTodayStage } from '@/lib/today-stage';
import { Button, ButtonLink } from '../../../components/Button';
import { RoundSalesModeNotice } from '../RoundSalesModeNotice';
import { CLOSE_REASON_LABEL, ROUND_STATUS } from '../round-status';
import {
  applyQuietRefresh,
  buildRoundPageData,
  findPastSchedule,
  getRoundAction,
  hasUnsavedRoundEdits,
  isRoundEditable,
  opensOnSchedule,
  readSafeRoundId,
  resolveCompleteBelow,
  resolveRoundCancelAction,
  resolveRoundCancellationProgress,
  ROUND_COMPLETE_CONFIRM,
  type RoundAction,
  type RoundPageData,
  scheduledMessage,
} from './page.logic';
import { RoundCancelModal } from './RoundCancelModal';
import { RoundForm } from './RoundForm';
import { readStoredDraft, removeStoredDraft, roundDraftStorageKey } from './RoundForm.draft';
import { RoundOrdersSection } from './RoundOrdersSection';
import { SaveFirstNotice } from './SaveFirstNotice';

const ACTION_META: Record<
  RoundAction,
  {
    buttonLabel: string;
    title: string;
    message: string;
    confirmLabel: string;
    color: ConfirmColor;
  }
> = {
  schedule: {
    buttonLabel: '판매 예정으로 예약',
    title: '판매 예정 예약',
    message: '저장한 일정과 상품으로 이 회차를 판매 예정 상태로 예약합니다.',
    confirmLabel: '예약 확인',
    color: 'brand',
  },
  close: {
    buttonLabel: '주문 마감',
    title: '회차 주문 마감',
    message: '판매 중인 회차의 주문을 수동 마감합니다. 이 동작은 자동으로 되돌릴 수 없습니다.',
    confirmLabel: '마감 확인',
    // 판매자 확인창의 확정 버튼은 초록 하나다(design-standard, 2026-11-21 결정).
    color: 'brand',
  },
  complete: {
    buttonLabel: '회차 완료',
    ...ROUND_COMPLETE_CONFIRM,
    color: 'brand',
  },
};

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function mergeRoundSummary(round: SellerSaleRound, summary: SaleRound): SellerSaleRound {
  return { ...round, ...summary, items: round.items };
}

// 라벨과 값은 같은 부모 아래 형제로 둔다(회차 E2E가 라벨의 부모에서 값을 찾는다).
function SummaryStat({
  label,
  value,
  problem = false,
}: {
  label: string;
  value: string;
  problem?: boolean;
}) {
  return (
    <div className="grow basis-[28%]">
      <p className="m-0 text-xs text-muted-foreground">{label}</p>
      <p
        className={`m-0 text-[22px] leading-[1.4] font-extrabold tracking-[-0.03em] whitespace-nowrap tabular-nums ${problem ? 'text-(--color-danger)' : ''}`}
      >
        {value}
      </p>
    </div>
  );
}

function RoundSummary({
  round,
  action,
}: {
  round: SellerSaleRound;
  /** 초록 카드에 넣지 않은 상태 변경 버튼(주문 마감). */
  action?: ReactNode;
}) {
  const status = ROUND_STATUS[round.status];
  const attentionCount =
    round.counters.heldOrderCount + (round.cancellation?.status === 'LOCAL_FAILED' ? 1 : 0);

  return (
    <WorkCard>
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusChip tone={status.tone}>{status.label}</StatusChip>
        {round.closeReason && (
          <StatusChip tone="done">{CLOSE_REASON_LABEL[round.closeReason]}</StatusChip>
        )}
      </div>
      <h2 className="m-0 mt-2 text-xl leading-[1.35] font-extrabold break-keep [overflow-wrap:anywhere]">
        {round.name}
      </h2>
      {/* 라벨은 따로 감싸지 않는다: 회차 E2E가 상태 글자 '주문 마감'을 정확히 일치로 하나만 찾는다(seller-sale-rounds.spec.ts). */}
      <p className="m-0 mt-1 text-sm break-keep text-muted-foreground">
        주문 마감{' '}
        <span className="font-bold text-foreground tabular-nums">
          <CloseTime value={round.schedule.orderCloseAt} />
        </span>
      </p>
      {/* 수가 커지면 겹치지 않고 다음 줄로 내려간다. */}
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-3">
        <SummaryStat
          label="주문 배송지"
          value={`${round.counters.orderedDeliveryAddresses.toLocaleString()} / ${round.limits.maxDeliveryAddresses.toLocaleString()}`}
        />
        <SummaryStat
          label="판매 수량"
          value={`${round.counters.orderedItemQuantity.toLocaleString()} / ${round.limits.maxItemQuantity.toLocaleString()}`}
        />
        <SummaryStat
          label="배송 보류"
          value={`${round.counters.heldOrderCount.toLocaleString()}건`}
          problem={round.counters.heldOrderCount > 0}
        />
      </div>
      {attentionCount > 0 && (
        <ButtonLink
          render={<Link href="/orders?tab=ACTION_REQUIRED" />}
          variant="light-destructive"
          className={`${SUB_BUTTON} mt-3 w-full`}
        >
          확인 필요 {attentionCount.toLocaleString()}건
        </ButtonLink>
      )}
      {action && <div className="mt-3">{action}</div>}
    </WorkCard>
  );
}

function ErrorText({ title, message }: { title: string; message: string }) {
  return (
    <>
      <strong className="block font-bold">{title}</strong>
      {message}
    </>
  );
}

function RoundEditor({
  round,
  disabled,
  onSave,
  onRetry,
  onUnsavedChange,
  saveRequest,
}: {
  round: SellerSaleRound;
  disabled: boolean;
  onSave: (input: CreateSaleRoundInput) => Promise<void>;
  onRetry: () => void;
  onUnsavedChange: (unsaved: boolean | null) => void;
  saveRequest: number;
}) {
  const { products, loading, error, retry: retryProducts } = useStoreProducts(round.storeId);

  if (loading) return <LoadingState />;
  if (error) {
    return (
      <ErrorState
        text={<ErrorText title="가게 상품을 불러오지 못했습니다" message={error} />}
        retryLabel="다시 조회"
        onRetry={() => {
          retryProducts();
          onRetry();
        }}
      />
    );
  }

  let pageData: RoundPageData;
  try {
    pageData = buildRoundPageData(round, products);
  } catch (dataError) {
    return (
      <ErrorState
        text={
          <ErrorText
            title="회차 편집 데이터를 확인할 수 없습니다"
            message={errorMessage(dataError, '회차 편집 응답이 올바르지 않습니다.')}
          />
        }
        retryLabel="다시 조회"
        onRetry={onRetry}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {pageData.products.length === 0 && (
        <Alert variant="warning" role="alert">
          <AlertTitle>현재 가게 상품이 없습니다</AlertTitle>
          <AlertDescription>
            기존 회차 상품은 확인할 수 있지만 새 상품을 추가할 수 없습니다.
          </AlertDescription>
        </Alert>
      )}
      <RoundForm
        round={round}
        products={pageData.products}
        carrotLinks={pageData.carrotLinks}
        onSave={onSave}
        disabled={disabled}
        readOnly={!isRoundEditable(round)}
        onUnsavedChange={onUnsavedChange}
        saveRequest={saveRequest}
        onReload={onRetry}
      />
    </div>
  );
}

/** 주문이 들어온 회차의 지금 할 일과 주문 현황. 할 일 카드는 오늘 화면과 같은 부품·같은 요청이다. */
function RoundProgress({
  round,
  readAt,
  storeId,
  completing,
  operationLoading,
  onComplete,
  statusButton,
  messages,
}: {
  round: SellerSaleRound;
  /** 회차 수량을 서버에서 읽은 시각(ms). */
  readAt: number;
  storeId: string | null;
  completing: boolean;
  operationLoading: boolean;
  onComplete: () => Promise<void>;
  statusButton: ReactNode;
  messages: ReactNode;
}) {
  // 이 회차의 주문만 받는다(가게 전체 주문 이력을 받지 않는다).
  const { orders, loading, error, refresh } = useOrders(
    storeId,
    { roundId: round.id },
    // 회차 상세와 같은 간격이다. 주문 건수와 살 개수가 서로 다른 때의 값이 되지 않게 한다.
    { pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS },
  );
  const roundOrders: Order[] = useMemo(
    () => filterRoundOrders(orders, round.id),
    [orders, round.id],
  );
  // 주문을 모르면 단계도 모른다. 받을 때까지 할 일을 정하지 않는다.
  const waiting = loading && orders.length === 0;
  const unknown = waiting || (error !== null && orders.length === 0);
  const { counts, cancelling } = countTodayOrders(roundOrders);
  const stage =
    unknown || isRoundCancelling(round)
      ? null
      : resolveTodayStage(round, counts, Date.now(), cancelling);
  // 회차 완료는 남은 주문이 없을 때 할 일 카드에 크게 나온다. 그 전에는 맨 아래에 작게 둔다(서버가 다시 확인한다).
  // 버튼이 옮겨 다니지 않게 주문을 받는 동안에는 그리지 않는다. 취소가 끝나지 않은 회차는 완료할 수 없다.
  const closed = round.status === 'CLOSED';
  const completeBelow = resolveCompleteBelow(round, { waiting, unknown, stage });

  return (
    <>
      <RoundSummary round={round} action={closed ? null : statusButton} />
      {!stage && !waiting && <RoundDeadlineStrip round={round} rounded />}
      {messages}
      {stage && (
        <TodayRoundCard
          round={round}
          // 주문받는 동안의 품목은 아래 구매 목록에 있다. 마감하면 카드에서 산 꽃을 적는다.
          detail={round.status === 'CLOSED' ? round : null}
          readAt={readAt}
          orders={roundOrders}
          completing={completing}
          completeDisabled={operationLoading}
          onComplete={onComplete}
        />
      )}
      <RoundOrdersSection
        round={round}
        roundOrders={roundOrders}
        waiting={waiting}
        error={error}
        onRefresh={refresh}
      />
      {completeBelow.button && (
        <div className="flex flex-col items-center">
          {completeBelow.hint && (
            <p className={HINT}>남은 주문이 모두 끝나면 회차를 완료할 수 있어요.</p>
          )}
          {statusButton}
        </div>
      )}
    </>
  );
}

function SaleRoundDetail({ roundId, onRetry }: { roundId: string; onRetry: () => void }) {
  const {
    pendingOperation,
    operationLoading,
    getRound,
    refreshRound,
    saveRound,
    changeStatus,
    completeRound,
    clearOperationError,
  } = useSaleRounds();
  const { data: session } = useSession();
  const role = session?.user.role ?? null;
  const storeId = session?.user.storeId ?? null;
  const [round, setRound] = useState<SellerSaleRound | null>(null);
  // 화면의 회차를 서버에서 읽은 시각. 구매 목록에 "몇 시 기준"으로 보인다.
  const [readAt, setReadAt] = useState(() => Date.now());
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [action, setAction] = useState<RoundAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  // 폼이 알린 저장하지 않은 입력 여부. 폼이 아직 없으면(상품을 불러오는 중·실패) null이다.
  const [formUnsaved, setFormUnsaved] = useState<boolean | null>(null);
  // 저장하지 않은 입력 때문에 상태 변경을 막은 횟수. 늘 때마다 폼이 저장 버튼으로 데려간다.
  const [saveRequest, setSaveRequest] = useState(0);
  const lastFormUnsaved = useRef<boolean | null>(null);
  const handleUnsavedChange = useCallback((unsaved: boolean | null) => {
    // 저장·버리기로 입력이 정리되면 안내도 끝낸다. 폼이 막 열렸을 때(null → false)는 초안을 복원하기 전이라 그대로 둔다.
    if (unsaved === false && lastFormUnsaved.current === true) setSaveRequest(0);
    lastFormUnsaved.current = unsaved;
    setFormUnsaved(unsaved);
  }, []);
  const requestId = useRef(0);

  useEffect(() => {
    const currentRequestId = ++requestId.current;
    setDetailLoading(true);
    setDetailError(null);
    void getRound(roundId)
      .then((loadedRound) => {
        if (requestId.current !== currentRequestId) return;
        setRound(loadedRound);
        setReadAt(Date.now());
      })
      .catch((loadError) => {
        if (requestId.current === currentRequestId) {
          setRound(null);
          setDetailError(errorMessage(loadError, '회차 상세를 불러오지 못했습니다.'));
        }
      })
      .finally(() => {
        if (requestId.current === currentRequestId) setDetailLoading(false);
      });
    return () => {
      requestId.current += 1;
    };
  }, [getRound, roundId]);

  // 켜 둔 화면을 조용히 다시 읽는다. 고치는 중인 입력이나 열린 확인창이 있으면 화면을 바꾸지 않는다.
  const canRefreshRef = useRef<() => boolean>(() => false);
  useVisibleRefresh(async () => {
    if (!canRefreshRef.current()) return;
    try {
      const latest = await refreshRound(roundId);
      if (!latest || !canRefreshRef.current()) return;
      setRound((current) => applyQuietRefresh(current, latest));
      setReadAt(Date.now());
    } catch {
      // 읽지 못하면 이전 값과 읽은 시각을 그대로 둔다.
    }
  });

  const handleSave = async (input: CreateSaleRoundInput) => {
    clearOperationError();
    setActionError(null);
    setActionSuccess(null);
    // 이미 예약한 회차에 지난 시각을 저장하면 서버가 바로 주문을 열거나 마감한다.
    const past = round?.status === 'SCHEDULED' && findPastSchedule(input.schedule, Date.now());
    if (past) throw new Error(past);
    const savedRound = await saveRound(roundId, { ...input, expectedUpdatedAt: round?.updatedAt });
    setRound(savedRound);
    setReadAt(Date.now());
  };

  const hasUnsavedEdits = () =>
    round !== null &&
    hasUnsavedRoundEdits({
      round,
      formUnsaved,
      readStored: readStoredDraft,
      now: new Date(),
    });

  canRefreshRef.current = () =>
    round !== null && action === null && !cancelOpen && !hasUnsavedEdits();

  // 저장하지 않은 입력이 있으면 상태를 바꾸지 않고 저장부터 하게 한다. 막았으면 true.
  const blockUnsavedEdits = () => {
    if (!hasUnsavedEdits()) return false;
    setAction(null);
    setCancelOpen(false);
    setSaveRequest((current) => current + 1);
    return true;
  };

  // 저장된 일정에 지난 시각이 있으면 예약하지 않고 무엇이 지났는지 알린다. 막았으면 true.
  const blockPastSchedule = () => {
    const past = round?.status === 'DRAFT' && findPastSchedule(round.schedule, Date.now());
    if (!past) return false;
    setAction(null);
    setActionError(past);
    return true;
  };

  // 방금 예약한 회차를 다시 읽어 화면에 반영하고 그 상태를 돌려준다. 읽지 못하면 null.
  const readScheduledStatus = async () => {
    try {
      const latest = await refreshRound(roundId);
      if (!latest) return null;
      setRound(latest);
      setReadAt(Date.now());
      return latest.status;
    } catch {
      return null;
    }
  };

  const handleAction = async () => {
    if (!round || !action || getRoundAction(round.status) !== action) return;
    clearOperationError();
    setActionError(null);
    setActionSuccess(null);
    if (blockUnsavedEdits()) return;
    if (blockPastSchedule()) return;

    try {
      const updated =
        action === 'complete'
          ? await completeRound(roundId)
          : await changeStatus(roundId, action === 'schedule' ? 'SCHEDULED' : 'CLOSED');
      setRound((current) => (current ? mergeRoundSummary(current, updated) : current));
      setAction(null);
      if (action === 'schedule') {
        // 응답은 저장된 상태(판매 예정)라, 보내는 사이 주문 시작이 지났으면 실제로 열렸는지 다시 읽고 말한다.
        const status = opensOnSchedule(updated, Date.now())
          ? await readScheduledStatus()
          : updated.status;
        setActionSuccess(scheduledMessage(status));
        return;
      }
      setActionSuccess(
        action === 'close' ? '회차 주문을 수동 마감했습니다.' : '회차 배송을 완료했습니다.',
      );
    } catch (requestError) {
      setActionError(errorMessage(requestError, '회차 상태를 변경하지 못했습니다.'));
      setAction(null);
    }
  };

  // 할 일 카드의 회차 완료. 실패하면 카드가 사유를 보이므로 그대로 던진다.
  const handleTodoComplete = async () => {
    clearOperationError();
    setActionError(null);
    setActionSuccess(null);
    const updated = await completeRound(roundId);
    setRound((current) => (current ? mergeRoundSummary(current, updated) : current));
    setActionSuccess('회차 배송을 완료했습니다.');
  };

  // 회차 취소(관리자 전용) — 기존 상태 변경 PATCH {status:'CANCELLED'}. 멈춘 취소도 같은 요청으로 잇는다.
  const handleCancelRound = async () => {
    if (!round) return;
    clearOperationError();
    setActionError(null);
    setActionSuccess(null);
    if (blockUnsavedEdits()) return;
    try {
      const updated = await changeStatus(roundId, 'CANCELLED');
      setRound((current) => (current ? mergeRoundSummary(current, updated) : current));
      setActionSuccess('회차를 취소했어요. 결제된 주문은 모두 환불했어요.');
    } catch (requestError) {
      setActionError(errorMessage(requestError, '회차를 취소하지 못했어요.'));
      // 실패해도 서버의 취소 진행 상태가 바뀌었을 수 있어 다시 읽는다(멈춤이면 "다시 진행"이 보인다).
      try {
        setRound(await getRound(roundId));
        setReadAt(Date.now());
      } catch {
        // 다시 읽기 실패는 위 오류 안내로 충분하다.
      }
    } finally {
      setCancelOpen(false);
    }
  };

  if (detailLoading) return <LoadingState />;
  if (detailError || !round) {
    return (
      <ErrorState
        text={
          <ErrorText
            title="회차 상세를 불러오지 못했습니다"
            message={detailError ?? '회차 상세 응답이 비어 있습니다.'}
          />
        }
        retryLabel="다시 조회"
        onRetry={onRetry}
      />
    );
  }

  const availableAction = getRoundAction(round.status);
  const now = Date.now();
  const cancelProgress = resolveRoundCancellationProgress(round, now);
  const cancelAction = resolveRoundCancelAction(round, role, now);
  const openAction = () => {
    clearOperationError();
    setActionError(null);
    if (blockUnsavedEdits()) return;
    if (blockPastSchedule()) return;
    setAction(availableAction);
  };
  const openCancel = () => {
    clearOperationError();
    setActionError(null);
    if (blockUnsavedEdits()) return;
    setCancelOpen(true);
  };
  const statusButton = availableAction && availableAction !== 'schedule' && (
    <Button
      variant={availableAction === 'close' ? 'outline-dark' : 'ghost'}
      className={availableAction === 'close' ? `${SUB_BUTTON} w-full` : 'h-11 text-sm'}
      onClick={openAction}
      disabled={operationLoading}
    >
      {ACTION_META[availableAction].buttonLabel}
    </Button>
  );
  const messages = (
    <>
      {actionSuccess && (
        <Alert role="status">
          <AlertTitle>상태 변경 완료</AlertTitle>
          <AlertDescription>{actionSuccess}</AlertDescription>
        </Alert>
      )}
      {actionError && (
        <Alert variant="destructive" role="alert">
          <AlertTitle>상태 변경 실패</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}
    </>
  );

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-5">
        <div className="flex min-w-0 flex-col gap-3">
          <RoundSalesModeNotice />
          {cancelProgress === 'STUCK' && (
            <ProblemBox
              action={
                cancelAction === 'resume' && (
                  <Button
                    variant="light-destructive"
                    className={SUB_BUTTON}
                    onClick={openCancel}
                    disabled={operationLoading}
                  >
                    회차 취소 다시 진행
                  </Button>
                )
              }
            >
              {cancelAction
                ? '회차 취소가 끝나지 않았어요.'
                : '회차 취소가 끝나지 않았어요. 관리자 계정에서 ‘회차 취소 다시 진행’을 눌러야 해요.'}
            </ProblemBox>
          )}
          {cancelProgress === 'RUNNING' && (
            <p className={`${HINT} px-1`}>
              회차 취소를 처리하고 있어요. 몇 분 뒤 새로고침해서 확인해 주세요.
            </p>
          )}
          {showsRoundOrders(round.status) ? (
            <RoundProgress
              round={round}
              readAt={readAt}
              storeId={storeId}
              completing={pendingOperation === 'complete'}
              operationLoading={operationLoading}
              onComplete={handleTodoComplete}
              statusButton={statusButton}
              messages={messages}
            />
          ) : (
            <>
              <RoundSummary round={round} />
              <RoundDeadlineStrip round={round} rounded />
              {messages}
              {availableAction === 'schedule' && (
                <TodoCard
                  title="확인이 끝나면 예약해요"
                  action={
                    <TodoButton onClick={openAction} disabled={operationLoading}>
                      {ACTION_META.schedule.buttonLabel}
                    </TodoButton>
                  }
                  hint="고친 내용은 먼저 ‘회차 저장’을 눌러 주세요."
                >
                  저장한 일정과 상품으로 주문을 받을 준비를 해요.
                </TodoCard>
              )}
            </>
          )}
          {isPurchaseListRound(round) && <RoundPurchaseListCard round={round} readAt={readAt} />}
          {isPurchaseListRound(round) && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <ButtonLink
                render={<Link href={`/sale-rounds/${round.id}/labels`} />}
                variant="outline-gray"
                className={`${SUB_BUTTON} sm:col-span-2`}
              >
                <Printer className="size-4" data-icon="inline-start" />
                라벨 인쇄
              </ButtonLink>
              <RoundPackageLabelsButton round={round} />
              <RoundTagTextsButton round={round} />
            </div>
          )}
        </div>

        <div
          className={`flex min-w-0 flex-col gap-3 ${isRoundEditable(round) ? FOOTER_SPACE : ''}`}
        >
          {/* 폼이 없을 때만 여기에 보인다. 폼이 있으면 아래 고정된 저장 버튼 바로 위에 보인다. */}
          {saveRequest > 0 && formUnsaved === null && hasUnsavedEdits() && (
            <SaveFirstNotice
              onDiscard={() => {
                removeStoredDraft(roundDraftStorageKey(round.storeId, round.id));
                setSaveRequest(0);
              }}
            />
          )}
          <RoundEditor
            key={round.storeId}
            round={round}
            disabled={operationLoading}
            onSave={handleSave}
            onRetry={onRetry}
            onUnsavedChange={handleUnsavedChange}
            saveRequest={saveRequest}
          />
          {/* 취소는 환불을 동반해 되돌릴 수 없으므로 다른 버튼과 떨어뜨린다. */}
          {cancelAction === 'cancel' && (
            <Button
              variant="subtle-destructive"
              className="mt-6 h-11 self-center"
              onClick={openCancel}
              disabled={operationLoading}
            >
              회차 취소
            </Button>
          )}
        </div>
      </div>

      {action && (
        <ConfirmModal
          opened
          title={ACTION_META[action].title}
          message={ACTION_META[action].message}
          confirmLabel={ACTION_META[action].confirmLabel}
          confirmColor={ACTION_META[action].color}
          loading={pendingOperation === (action === 'complete' ? 'complete' : 'status')}
          onConfirm={handleAction}
          onClose={() => {
            if (!operationLoading) setAction(null);
          }}
        />
      )}

      <RoundCancelModal
        opened={cancelOpen}
        roundName={round.name}
        resume={cancelAction === 'resume'}
        loading={pendingOperation === 'status'}
        onConfirm={handleCancelRound}
        onClose={() => setCancelOpen(false)}
      />
    </>
  );
}

export default function SaleRoundDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const roundId = readSafeRoundId(resolvedParams.id);
  const router = useRouter();
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <PageShell>
      <PageHeader
        title="판매 회차 상세"
        onBack={() => router.push('/sale-rounds')}
        containerSize="lg"
      />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        {!roundId ? (
          <EmptyState
            icon={<CalendarDays size={48} strokeWidth={1.5} />}
            text="올바른 회차를 찾을 수 없습니다"
            action={
              <ButtonLink
                render={<Link href="/sale-rounds" />}
                variant="light"
                className={SUB_BUTTON}
              >
                회차 목록으로
              </ButtonLink>
            }
          />
        ) : (
          <SaleRoundDetail
            key={`${roundId}:${reloadKey}`}
            roundId={roundId}
            onRetry={() => setReloadKey((current) => current + 1)}
          />
        )}
      </div>
    </PageShell>
  );
}
