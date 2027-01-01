'use client';

import type { SaleRound, SaleRoundStatus } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { StatusDot, type StatusDotTone } from '@greenhub/ui/components/status-dot';
import { AlertTriangle, CalendarDays, RefreshCcw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { use, useCallback, useEffect, useRef, useState } from 'react';
import { type ConfirmColor, ConfirmModal } from '@/components/ConfirmModal';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { RoundDeadlineStrip } from '@/components/RoundDeadlineStrip';
import { RoundPackageLabelsButton } from '@/components/RoundPackageLabelsButton';
import { RoundPurchaseListCard } from '@/components/RoundPurchaseListCard';
import { RoundTagTextsButton } from '@/components/RoundTagTextsButton';
import { EmptyState, LoadingState } from '@/components/StateViews';
import {
  type CreateSaleRoundInput,
  type SellerSaleRound,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { useVisibleRefresh } from '@/hooks/useVisibleRefresh';
import { showsRoundOrders } from '@/lib/round-orders';
import { isPurchaseListRound } from '@/lib/round-purchase-list';
import { Button, ButtonLink } from '../../../components/Button';
import { RoundSalesModeNotice } from '../RoundSalesModeNotice';
import {
  applyQuietRefresh,
  buildRoundPageData,
  getRoundAction,
  hasUnsavedRoundEdits,
  isRoundEditable,
  opensOnSchedule,
  type RoundAction,
  type RoundPageData,
  readSafeRoundId,
  resolveRoundCancelAction,
  resolveRoundCancellationProgress,
  scheduledMessage,
} from './page.logic';
import { RoundCancelModal } from './RoundCancelModal';
import { RoundForm } from './RoundForm';
import { readStoredDraft, removeStoredDraft, roundDraftStorageKey } from './RoundForm.draft';
import { RoundOrdersSection } from './RoundOrdersSection';
import { SaveFirstNotice } from './SaveFirstNotice';

// ② 상태는 배지 면 대신 점 + 글자(StatusDot, 2026-11-01 결정): 끝났거나 멈춘 상태(작성 중·배송 완료·취소)=회색,
// 나머지 검정. 이전 Badge의 회색(secondary)·빨강(취소) 면을 주문 상태와 같은 규칙으로 옮겼다.
const STATUS_META: Record<
  SaleRoundStatus,
  {
    label: string;
    tone: StatusDotTone;
  }
> = {
  DRAFT: { label: '작성 중', tone: 'done' },
  SCHEDULED: { label: '판매 예정', tone: 'default' },
  OPEN: { label: '판매 중', tone: 'default' },
  CLOSED: { label: '주문 마감', tone: 'default' },
  COMPLETED: { label: '배송 완료', tone: 'done' },
  CANCELLED: { label: '취소', tone: 'done' },
};

// ① 외형 유지(UI 교체 P4): Mantine Paper·Text·Group·Stack·SimpleGrid·Container·Alert·Badge·Button과 같은 값을
// Tailwind와 @greenhub/ui로 그린다. Text = p(16px·줄 높이 1.55·여백 0), Paper = 흰 바탕·모서리 16(그림자는 ② D2로 걷음).
const TEXT = 'm-0 p-0 text-base font-normal';
const PAPER = 'block rounded-[16px] bg-card';
const COLUMN = 'flex flex-col items-stretch justify-start';

// 상태 변경 버튼: 예약은 Mantine filled brand, 마감은 outline dark, 완료는 outline brand와 같은 변형이다.
const ACTION_BUTTON_VARIANT: Record<RoundAction, 'default' | 'outline-dark' | 'outline'> = {
  schedule: 'default',
  close: 'outline-dark',
  complete: 'outline',
};

const CLOSE_REASON_LABEL = {
  SCHEDULE_ENDED: '일정 마감',
  CAPACITY: '한도 마감',
  MANUAL: '수동 마감',
} as const;

// 요약 카드의 주문 마감 한 줄. 회차 목록 카드와 같은 형식("9월 28일 (월) 00:00", 한국 시간)이다.
const ORDER_CLOSE_FORMAT = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'short',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 주문 마감 시각 글자. 날짜를 읽지 못하면 null(줄을 그리지 않는다). */
function formatOrderCloseAt(value: string): string | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : ORDER_CLOSE_FORMAT.format(date);
}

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
    title: '회차 배송 완료',
    message: '미완료 또는 배송 보류 주문이 없는지 서버에서 다시 확인한 뒤 회차를 완료합니다.',
    confirmLabel: '완료 확인',
    color: 'brand',
  },
};

// 주문 시작 시각이 지난 회차를 예약할 때 예약 확인 뒤에 한 번 더 묻는 창.
const OPEN_NOW_META = {
  title: '주문 시작 시각이 지났어요',
  message: '예약하면 바로 주문이 열리고 더는 고칠 수 없어요.',
  confirmLabel: '예약하고 바로 열기',
};
const DOUBLE_TAP_MS = 600;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function mergeRoundSummary(round: SellerSaleRound, summary: SaleRound): SellerSaleRound {
  return { ...round, ...summary, items: round.items };
}

function ErrorState({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert" className={`${PAPER} p-8`}>
      <div className="flex flex-col items-center justify-start gap-3">
        <AlertTriangle size={36} color="var(--color-danger)" />
        <p className={TEXT} style={{ fontWeight: 'var(--fw-bold)' }}>
          {title}
        </p>
        <p
          className={`${TEXT} text-center`}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          {message}
        </p>
        <Button variant="light-destructive" onClick={onRetry}>
          <RefreshCcw className="size-4" data-icon="inline-start" />
          다시 조회
        </Button>
      </div>
    </div>
  );
}

// 디자인 기준 §5: 판매자 요약 숫자는 연두 상자. 배송 보류가 있으면 문제 상태라 빨강 연한 면.
// 라벨과 값은 같은 부모 아래 형제로 둔다(회차 E2E가 라벨의 부모에서 값을 찾는다).
function SummaryStat({
  label,
  value,
  alert = false,
  muted = false,
}: {
  label: string;
  value: string;
  alert?: boolean;
  /** 값이 0일 때: 회색으로 물러난다(design-direction §3.5). 문제 표시(alert)가 우선이다. */
  muted?: boolean;
}) {
  return (
    <div
      className="p-3"
      style={{
        background: alert ? 'var(--color-danger-surface)' : 'var(--color-primary-surface)',
        borderRadius: 'var(--radius-tag)',
      }}
    >
      <p
        className={TEXT}
        style={{
          fontSize: 'var(--font-size-xs)',
          fontWeight: 'var(--fw-bold)',
          color: alert ? 'var(--color-danger)' : 'var(--color-text-secondary)',
        }}
      >
        {label}
      </p>
      <p
        className={TEXT}
        style={{
          marginTop: 2,
          fontSize: 'var(--font-size-lg)',
          fontWeight: 'var(--fw-extrabold)',
          fontVariantNumeric: 'tabular-nums',
          color: alert
            ? 'var(--color-danger)'
            : muted
              ? 'var(--color-text-secondary)'
              : 'var(--color-text)',
        }}
      >
        {value}
      </p>
    </div>
  );
}

function RoundSummary({ round }: { round: SellerSaleRound }) {
  const status = STATUS_META[round.status];
  const attentionCount =
    round.counters.heldOrderCount + (round.cancellation?.status === 'LOCAL_FAILED' ? 1 : 0);
  const orderCloseAt = formatOrderCloseAt(round.schedule.orderCloseAt);

  return (
    <div className={`${PAPER} p-4`}>
      <div className={`${COLUMN} gap-4`}>
        <div className="flex flex-row flex-wrap items-start justify-between gap-4">
          {/* 이름·주문 마감 쪽이 줄어들고(min-w-0) 확인 필요 버튼은 오른쪽 자리를 지킨다. */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-row flex-wrap items-center justify-start gap-2.5">
              <StatusDot tone={status.tone}>{status.label}</StatusDot>
              {round.closeReason && (
                <StatusDot tone="done">{CLOSE_REASON_LABEL[round.closeReason]}</StatusDot>
              )}
            </div>
            <p className={TEXT} style={{ marginTop: 6, fontWeight: 'var(--fw-bold)' }}>
              {round.name}
            </p>
            {/* 이 화면에서 먼저 읽혀야 하는 주문 마감 일시(design-standard §5). 잠긴 회차는 아래 폼이 읽기 전용이라 여기서 읽는다. */}
            {/* 라벨은 따로 감싸지 않는다: 회차 E2E가 상태 글자 '주문 마감'을 정확히 일치로 하나만 찾는다(seller-sale-rounds.spec.ts). */}
            {orderCloseAt && (
              <p
                className={`${TEXT} break-keep`}
                style={{
                  marginTop: 4,
                  fontSize: 'var(--font-size-sm)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                주문 마감{' '}
                <span className="font-bold whitespace-nowrap text-foreground tabular-nums">
                  {orderCloseAt}
                </span>
              </p>
            )}
          </div>
          {attentionCount > 0 && (
            <ButtonLink
              render={<Link href="/orders?tab=ACTION_REQUIRED" />}
              size="xs"
              variant="light-destructive"
              className="h-11 shrink-0"
            >
              확인 필요 {attentionCount.toLocaleString()}건
            </ButtonLink>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2.5">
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
            alert={round.counters.heldOrderCount > 0}
            muted={round.counters.heldOrderCount === 0}
          />
        </div>
      </div>
    </div>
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
        title="가게 상품을 불러오지 못했습니다"
        message={error}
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
        title="회차 편집 데이터를 확인할 수 없습니다"
        message={errorMessage(dataError, '회차 편집 응답이 올바르지 않습니다.')}
        onRetry={onRetry}
      />
    );
  }

  return (
    <div className={`${COLUMN} gap-4`}>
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
  const [round, setRound] = useState<SellerSaleRound | null>(null);
  // 화면의 회차를 서버에서 읽은 시각. 구매 목록에 "몇 시 기준"으로 보인다.
  const [readAt, setReadAt] = useState(() => Date.now());
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [action, setAction] = useState<RoundAction | null>(null);
  // 주문 시작이 지난 회차라 예약을 한 번 더 물은 시각.
  const [openNowAskedAt, setOpenNowAskedAt] = useState<number | null>(null);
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
    if (action === 'schedule' && opensOnSchedule(round, Date.now())) {
      if (openNowAskedAt === null) {
        setOpenNowAskedAt(Date.now());
        return;
      }
      // 같은 자리의 버튼을 빠르게 두 번 누른 것은 다시 물은 것에 대한 답으로 보지 않는다.
      if (Date.now() - openNowAskedAt < DOUBLE_TAP_MS) return;
    }

    try {
      const updated =
        action === 'complete'
          ? await completeRound(roundId)
          : await changeStatus(roundId, action === 'schedule' ? 'SCHEDULED' : 'CLOSED');
      setRound((current) => (current ? mergeRoundSummary(current, updated) : current));
      setAction(null);
      if (action === 'schedule') {
        // 응답은 저장된 상태(판매 예정)라, 주문 시작이 지났으면 실제로 열렸는지 다시 읽고 말한다.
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
        title="회차 상세를 불러오지 못했습니다"
        message={detailError ?? '회차 상세 응답이 비어 있습니다.'}
        onRetry={onRetry}
      />
    );
  }

  const availableAction = getRoundAction(round.status);
  const confirmMeta =
    action === 'schedule' && openNowAskedAt !== null
      ? OPEN_NOW_META
      : ACTION_META[action ?? 'schedule'];
  const now = Date.now();
  const cancelProgress = resolveRoundCancellationProgress(round, now);
  const cancelAction = resolveRoundCancelAction(round, role, now);

  return (
    <>
      <div className={`${COLUMN} gap-4`}>
        <RoundSalesModeNotice />
        <RoundDeadlineStrip round={round} rounded />
        <RoundSummary round={round} />
        {showsRoundOrders(round.status) && <RoundOrdersSection round={round} />}
        {isPurchaseListRound(round) && <RoundPurchaseListCard round={round} readAt={readAt} />}
        {isPurchaseListRound(round) && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ButtonLink
              render={<Link href={`/sale-rounds/${round.id}/labels`} />}
              variant="outline-gray"
              className="h-11 sm:col-span-2"
            >
              라벨 인쇄
            </ButtonLink>
            <RoundPackageLabelsButton round={round} />
            <RoundTagTextsButton round={round} />
          </div>
        )}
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
        {availableAction && (
          <Button
            variant={ACTION_BUTTON_VARIANT[availableAction]}
            className="h-11"
            onClick={() => {
              clearOperationError();
              setActionError(null);
              setOpenNowAskedAt(null);
              if (blockUnsavedEdits()) return;
              setAction(availableAction);
            }}
            disabled={operationLoading}
          >
            {ACTION_META[availableAction].buttonLabel}
          </Button>
        )}
        {cancelProgress === 'RUNNING' && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            회차 취소를 처리하고 있어요. 몇 분 뒤 새로고침해서 확인해 주세요.
          </p>
        )}
        {cancelProgress === 'STUCK' && !cancelAction && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
          >
            회차 취소가 끝나지 않았어요. 관리자 계정에서 &lsquo;회차 취소 다시 진행&rsquo;을 눌러야
            해요.
          </p>
        )}
        {cancelAction && (
          <Button
            variant="subtle-destructive"
            className="h-11"
            onClick={() => {
              clearOperationError();
              setActionError(null);
              if (blockUnsavedEdits()) return;
              setCancelOpen(true);
            }}
            disabled={operationLoading}
          >
            {cancelAction === 'resume' ? '회차 취소 다시 진행' : '회차 취소'}
          </Button>
        )}
        {/* 폼이 없을 때만 여기에 보인다. 폼이 있으면 저장 버튼 바로 위에 보인다. */}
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
      </div>

      {action && (
        <ConfirmModal
          opened
          title={confirmMeta.title}
          message={confirmMeta.message}
          confirmLabel={confirmMeta.confirmLabel}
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
      <PageHeader title="판매 회차 상세" onBack={() => router.push('/sale-rounds')} />
      <div className="mx-auto max-w-[720px] px-4 py-4">
        {!roundId ? (
          <EmptyState
            icon={<CalendarDays size={48} strokeWidth={1.5} />}
            text="올바른 회차를 찾을 수 없습니다"
            action={
              <ButtonLink render={<Link href="/sale-rounds" />} variant="light">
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
