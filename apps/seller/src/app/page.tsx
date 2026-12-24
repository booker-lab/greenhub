'use client';

import type { Order } from '@greenhub/shared';
import { Alert, AlertTitle } from '@greenhub/ui/components/alert';
import { CalendarDays } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect, useMemo, useState } from 'react';
import { PrepLines } from '@/app/_components/PrepLines';
import { StartChecklistCard } from '@/app/_components/StartChecklistCard';
import {
  OrderStatusCard,
  ProductStatusCard,
  RoundStatRow,
  SettlementCard,
} from '@/app/_components/StatusCards';
import { TodayOrdersTable } from '@/app/_components/TodayOrdersTable';
import { TodayRoundCard } from '@/app/_components/TodayRoundCard';
import { TodayRoundProgress } from '@/app/_components/TodayRoundProgress';
import { TodayTasks } from '@/app/_components/TodayTasks';
import { useFirebaseReady } from '@/app/providers';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { TodoButtonLink, TodoCard } from '@/components/TodoCard';
import { LinkCard } from '@/components/WorkCard';
import { useDashboardSummary } from '@/hooks/useDashboardSummary';
import {
  resolveDashboardSummaryAmountText,
  resolveDashboardSummaryView,
} from '@/hooks/useDashboardSummary.recovery';
import { useIsWide } from '@/hooks/useIsWide';
import { useOrderSummary } from '@/hooks/useOrderSummary';
import { ACTIVE_SELLER_ORDERS_QUERY, useOrders } from '@/hooks/useOrders';
import { useRoundDetails } from '@/hooks/useRoundDetails';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { useStartChecklist } from '@/hooks/useStartChecklist';
import { useStoreOperationIssues } from '@/hooks/useStoreOperationIssues';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { areStoreProductCountsTrustworthy } from '@/hooks/useStoreProducts.recovery';
import { useStoreSalesMode } from '@/hooks/useStoreSalesMode';
import { aggregatePrep } from '@/lib/prep';
import { filterRoundOrders } from '@/lib/round-orders';
import { pruneRoundWork } from '@/lib/round-work';
import { formatDayTime, isRoundCancelling, orderTodayRounds } from '@/lib/today-stage';

const ROUND_NOTE: Record<string, string> = {
  CLOSED: '마감한 회차',
  OPEN: '주문받는 중',
  SCHEDULED: '주문 시작 전',
};

/** 오늘 — 홈·준비·진행 중 회차의 일을 한 화면에 모은다(ui-redesign-plan.md §5.4). */
export default function TodayPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const storeId = session?.user.storeId ?? null;
  const accessToken = session?.user.accessToken ?? null;
  const firebaseReady = useFirebaseReady();
  const wide = useIsWide();
  // 진행 중 주문만 받고, 완료·취소는 건수만 받는다(끝난 주문 목록을 내려받지 않는다).
  const {
    orders: latestOrders,
    loading,
    refreshing,
    error,
    groupCounts,
    refresh: refreshOrders,
  } = useOrders(storeId, ACTIVE_SELLER_ORDERS_QUERY);
  const archivedCounts = useOrderSummary(storeId);
  const statusCounts = {
    ...groupCounts,
    DONE: archivedCounts?.DONE ?? null,
    CANCELLED: archivedCounts?.CANCELLED ?? null,
  };
  const {
    products,
    loading: productsLoading,
    error: productsError,
    retry: retryProducts,
    hasLoaded: productsHasLoaded,
  } = useStoreProducts(storeId);
  const {
    summary,
    loading: summaryLoading,
    error: summaryError,
    hasLoaded: summaryHasLoaded,
    retry: retrySummary,
  } = useDashboardSummary();
  const { openIssues } = useStoreOperationIssues();
  const saleRounds = useSaleRounds();
  const startChecklist = useStartChecklist(storeId, session?.user.accessToken, saleRounds);
  const salesMode = useStoreSalesMode(storeId, session?.user.accessToken);
  const productsTrustworthy = areStoreProductCountsTrustworthy({
    hasLoaded: productsHasLoaded,
    loading: productsLoading,
    error: productsError,
  });
  const [completedName, setCompletedName] = useState<string | null>(null);

  // 로그인 토큰이 갱신되면 목록을 처음부터 다시 받는다. 그 사이 카드가 사라지면 한꺼번에 준비 시작이 중간에 멈추므로
  // 새 목록을 받을 때까지 같은 가게의 마지막 목록을 그대로 쓴다.
  const [snapshot, setSnapshot] = useState<{ storeId: string | null; orders: Order[] } | null>(
    null,
  );
  if (!loading && !error && snapshot?.orders !== latestOrders) {
    setSnapshot({ storeId, orders: latestOrders });
  }
  const known = snapshot?.storeId === storeId ? snapshot : null;
  const orders = (loading || error) && known ? known.orders : latestOrders;
  const ordersReady = known !== null || (!loading && !error);
  const [round, ...otherRounds] = useMemo(
    () => orderTodayRounds(saleRounds.rounds, orders),
    [saleRounds.rounds, orders],
  );
  const roundOrders = useMemo(
    () => (round ? filterRoundOrders(orders, round.id) : []),
    [orders, round],
  );
  // 주문이 바뀌면 상품별 수량도 바뀌므로 회차 집계 값이 달라질 때 다시 읽는다.
  const roundDetails = useRoundDetails(
    storeId,
    accessToken,
    round ? [round.id] : [],
    round?.updatedAt,
  );
  const prep = useMemo(() => aggregatePrep(orders, products), [orders, products]);

  // 끝난 회차의 산 개수·포장 체크는 이 기기에서 지운다.
  const userId = session?.user.id;
  useEffect(() => {
    if (userId && !saleRounds.loading && !saleRounds.error)
      pruneRoundWork(userId, saleRounds.rounds);
  }, [userId, saleRounds.loading, saleRounds.error, saleRounds.rounds]);

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login');
  }, [status, router]);

  if (status === 'loading' || !session) {
    return <LoadingState fullPage />;
  }

  const roundsPending = saleRounds.loading && saleRounds.rounds.length === 0;
  const roundsFailed = saleRounds.error !== null && saleRounds.rounds.length === 0;
  const draft = saleRounds.rounds.find((item) => item.status === 'DRAFT');
  const firstSetup = startChecklist.items.find((item) => item.status === 'todo');

  // PC는 정산을 숫자 줄에 넣는다. 받지 못했거나 이전 값이면 사유와 다시 조회가 있는 카드로 보인다.
  const summaryView = resolveDashboardSummaryView({
    hasLoaded: summaryHasLoaded,
    loading: summaryLoading,
    error: summaryError,
  });
  const settlementStat =
    wide && round && summaryView === 'READY'
      ? resolveDashboardSummaryAmountText({ summary, view: summaryView })
      : null;

  function renderTodo() {
    if (roundsPending || (loading && !ordersReady)) return <LoadingState />;
    if (roundsFailed) {
      return (
        <ErrorState
          text="판매 회차를 불러오지 못해 지금 할 일을 정하지 못했어요."
          onRetry={() => void saleRounds.refetch()}
          retrying={saleRounds.loading}
        />
      );
    }
    if (round) {
      // 주문을 모르면 단계도 모른다. 다 끝났다고 말하지 않고 다시 불러오게 한다.
      if (!ordersReady) {
        return (
          <ErrorState
            text="주문을 불러오지 못해 지금 할 일을 정하지 못했어요."
            onRetry={refreshOrders}
            retrying={refreshing || loading}
          />
        );
      }
      return (
        <TodayRoundCard
          key={round.id}
          round={round}
          detail={roundDetails.details.find((item) => item.id === round.id) ?? null}
          detailFailed={roundDetails.failed}
          onRetryDetail={roundDetails.retry}
          orders={roundOrders}
          storeId={storeId}
          accessToken={accessToken}
          completing={saleRounds.pendingOperation === 'complete'}
          completeDisabled={saleRounds.operationLoading}
          onComplete={async () => {
            await saleRounds.completeRound(round.id);
            setCompletedName(round.name);
          }}
          onOrdersChanged={() => {
            refreshOrders();
            void saleRounds.refetch();
          }}
        />
      );
    }
    if (startChecklist.visible && firstSetup) {
      return (
        <TodoCard
          title="판매를 시작할 준비를 해요"
          action={
            <TodoButtonLink render={<Link href={firstSetup.href} />}>
              {firstSetup.label}
            </TodoButtonLink>
          }
        >
          아직 안 한 일이 {startChecklist.items.filter((item) => item.status === 'todo').length}개
          있어요
        </TodoCard>
      );
    }
    if (draft) {
      return (
        <TodoCard
          title="만들던 회차를 마저 준비해요"
          action={
            <TodoButtonLink render={<Link href={`/sale-rounds/${encodeURIComponent(draft.id)}`} />}>
              이어서 만들기
            </TodoButtonLink>
          }
        >
          {draft.name}
        </TodoCard>
      );
    }
    // 예전 방식(회차 없이 파는) 가게에는 회차를 만들라고 하지 않는다.
    if (salesMode === 'round_direct') {
      return (
        <TodoCard
          title="다음 판매 회차를 만들어요"
          action={
            <TodoButtonLink render={<Link href="/sale-rounds/new" />}>
              새 회차 만들기
            </TodoButtonLink>
          }
        >
          지금 진행 중인 회차가 없어요
        </TodoCard>
      );
    }
    return null;
  }

  return (
    <PageShell>
      <PageHeader
        title={round?.name ?? '오늘'}
        containerSize="lg"
        right={
          <ConnectionStatus
            loading={loading}
            error={error}
            firebaseReady={firebaseReady}
            source="api"
          />
        }
      />

      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] xl:gap-5">
          <div className="flex min-w-0 flex-col gap-3">
            {completedName && (
              <Alert role="status">
                <AlertTitle>{completedName} 배송을 완료했습니다.</AlertTitle>
              </Alert>
            )}
            {error && ordersReady && (
              <ErrorState
                text="최신 주문을 불러오지 못해 이전 내용을 보여 줘요."
                onRetry={refreshOrders}
                retrying={refreshing || loading}
              />
            )}
            {renderTodo()}
            <TodayTasks
              orders={orders}
              ordersReady={ordersReady}
              products={products}
              productsError={productsError}
              productsTrustworthy={productsTrustworthy}
              openIssueCount={openIssues.length}
              startSetupIncomplete={!startChecklist.allDone}
              cardRoundId={ordersReady ? (round?.id ?? null) : null}
              cancellingRounds={saleRounds.rounds.filter(isRoundCancelling)}
            />
            <PrepLines {...prep} />
            <StartChecklistCard checklist={startChecklist} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            {wide && round && (
              <RoundStatRow
                round={round}
                heldCount={
                  ordersReady
                    ? roundOrders.filter((order) => order.status === 'DELIVERY_HELD').length
                    : null
                }
                settlement={settlementStat}
              />
            )}
            {wide && ordersReady && <TodayOrdersTable orders={orders} />}
            {settlementStat === null && (
              <SettlementCard
                summary={summary}
                loading={summaryLoading}
                error={summaryError}
                hasLoaded={summaryHasLoaded}
                onRetry={retrySummary}
              />
            )}
            {round && <TodayRoundProgress round={round} storeId={storeId} />}
            {otherRounds.map((item) => (
              <LinkCard
                key={item.id}
                href={`/sale-rounds/${encodeURIComponent(item.id)}`}
                icon={<CalendarDays className="size-6" aria-hidden />}
                title={item.name}
                description={`${ROUND_NOTE[item.status]} · ${formatDayTime(item.schedule.deliveryStartAt)} 배송`}
              />
            ))}
            <OrderStatusCard groupCounts={statusCounts} />
            <ProductStatusCard
              products={products}
              loading={productsLoading}
              error={productsError}
              hasLoaded={productsHasLoaded}
              onRetry={retryProducts}
            />
          </div>
        </div>
      </div>
    </PageShell>
  );
}
