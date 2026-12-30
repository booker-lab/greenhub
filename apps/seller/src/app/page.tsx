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
  ReceivableSummaryCard,
  RoundStatRow,
} from '@/app/_components/StatusCards';
import { needsOnlyPayoutAccount } from '@/app/_components/start-checklist';
import { TodayOrdersTable } from '@/app/_components/TodayOrdersTable';
import { TodayRoundCard } from '@/app/_components/TodayRoundCard';
import { TodayRoundProgress } from '@/app/_components/TodayRoundProgress';
import { TodayTasks } from '@/app/_components/TodayTasks';
import { useFirebaseReady } from '@/app/providers';
import { toKRW } from '@/app/settlements/_lib';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { TodoButtonLink, TodoCard } from '@/components/TodoCard';
import { LinkCard } from '@/components/WorkCard';
import { useIsWide } from '@/hooks/useIsWide';
import { useOrderSummary } from '@/hooks/useOrderSummary';
import {
  ACTIVE_SELLER_ORDERS_QUERY,
  SELLER_ORDERS_POLL_INTERVAL_MS,
  useOrders,
} from '@/hooks/useOrders';
import { useReceivable } from '@/hooks/useReceivable';
import { useRoundPurchaseDetails } from '@/hooks/useRoundPurchaseDetails';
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
    hasLoaded: ordersHasLoaded,
    groupCounts,
    refresh: refreshOrders,
  } = useOrders(storeId, ACTIVE_SELLER_ORDERS_QUERY, {
    // 켜 두면 주문과 회차 단계가 스스로 바뀐다. 주문 화면과 같은 1분 간격이고 숨은 탭에서는 쉰다.
    pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS,
  });
  // 배송이 끝나거나 취소된 주문은 진행 중 목록에서 빠진다. 남은 주문 수가 바뀔 때만 끝난 건수와 받을 돈을 다시 읽는다.
  const [ordersVersion, setOrdersVersion] = useState<string | null>(null);
  if (!loading && ordersVersion !== String(latestOrders.length)) {
    setOrdersVersion(String(latestOrders.length));
  }
  const archivedCounts = useOrderSummary(storeId, ordersVersion);
  const statusCounts = {
    // 주문을 받기 전이거나 받지 못했으면 0건이 아니라 '—'로 보인다.
    ACTION_REQUIRED: ordersHasLoaded ? groupCounts.ACTION_REQUIRED : null,
    WAITING: ordersHasLoaded ? groupCounts.WAITING : null,
    IN_DELIVERY: ordersHasLoaded ? groupCounts.IN_DELIVERY : null,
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
  const operationIssues = useStoreOperationIssues();
  const saleRounds = useSaleRounds({ pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS });
  const startChecklist = useStartChecklist(storeId, session?.user.accessToken, saleRounds);
  const salesMode = useStoreSalesMode(storeId, session?.user.accessToken);
  const productsTrustworthy = areStoreProductCountsTrustworthy({
    hasLoaded: productsHasLoaded,
    loading: productsLoading,
    error: productsError,
  });
  const [completedName, setCompletedName] = useState<string | null>(null);

  // 로그인 토큰이 갱신되면 목록을 처음부터 다시 받는다. 그 사이 카드가 사라지면 적고 있던 산 꽃 칸이 닫히므로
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
    () => orderTodayRounds(saleRounds.rounds, orders, Date.now()),
    [saleRounds.rounds, orders],
  );
  const roundOrders = useMemo(
    () => (round ? filterRoundOrders(orders, round.id) : []),
    [orders, round],
  );
  // 1분마다 다시 읽고, 주문이 바뀌면 상품별 수량도 바뀌므로 회차 집계 값이 달라지면 바로 다시 읽는다.
  const roundDetails = useRoundPurchaseDetails(
    storeId,
    accessToken,
    round ? [round.id] : [],
    round && [round.updatedAt, round.status, round.counters.orderedItemQuantity].join('/'),
  );
  const roundDetail = roundDetails.details.find((item) => item.round.id === round?.id);
  const prep = useMemo(() => aggregatePrep(orders, products), [orders, products]);
  const receivable = useReceivable(saleRounds, ordersVersion);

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
  // 팔고 있는 가게에서는 시작 체크리스트가 주문보다 먼저 자리를 차지하지 않게 맨 아래로 내린다.
  const hasOrders =
    orders.length > 0 || saleRounds.rounds.some((item) => item.counters.orderedItemQuantity > 0);
  const soldBefore = saleRounds.rounds.some((item) => item.status === 'COMPLETED');
  const firstSetup = startChecklist.items.find((item) => item.status === 'todo');

  // PC는 카드에 나온 회차의 받을 돈을 숫자 줄에 넣는다. 다른 회차의 돈이거나 받지 못했으면 카드로 보인다.
  const money = receivable.receivable;
  const receivableStat =
    wide && round && !receivable.error && money?.round?.id === round.id
      ? toKRW(money.current.receivable.net)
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
          detail={roundDetail?.round ?? null}
          readAt={roundDetail?.readAt ?? null}
          detailFailed={roundDetails.failed}
          onRetryDetail={roundDetails.retry}
          orders={roundOrders}
          completing={saleRounds.pendingOperation === 'complete'}
          completeDisabled={saleRounds.operationLoading}
          onComplete={async () => {
            await saleRounds.completeRound(round.id);
            setCompletedName(round.name);
          }}
        />
      );
    }
    if (startChecklist.visible && firstSetup) {
      const payoutOnly = soldBefore && needsOnlyPayoutAccount(startChecklist);
      return (
        <TodoCard
          title={payoutOnly ? '돈을 받을 계좌를 등록해요' : '판매를 시작할 준비를 해요'}
          action={
            <TodoButtonLink render={<Link href={firstSetup.href} />}>
              {firstSetup.label}
            </TodoButtonLink>
          }
        >
          {payoutOnly
            ? '계좌가 있어야 판매한 돈을 보내 드릴 수 있어요'
            : `아직 안 한 일이 ${startChecklist.items.filter((item) => item.status === 'todo').length}개 있어요`}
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
              ordersReady={ordersReady && !error}
              rounds={saleRounds.rounds}
              products={products}
              productsError={productsError}
              productsTrustworthy={productsTrustworthy}
              openIssueCount={operationIssues.openIssues.length}
              unreadableIssueCount={operationIssues.unreadableCount}
              issuesRead={{
                hasLoaded: operationIssues.hasLoaded,
                error: operationIssues.error,
                onRetry: () => void operationIssues.reload(),
              }}
              startSetupIncomplete={!startChecklist.allDone}
              cardRoundId={ordersReady ? (round?.id ?? null) : null}
              cancellingRounds={saleRounds.rounds.filter(isRoundCancelling)}
            />
            <PrepLines {...prep} />
            {!roundsPending && !hasOrders && <StartChecklistCard checklist={startChecklist} />}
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
                receivable={receivableStat}
              />
            )}
            {wide && ordersReady && <TodayOrdersTable orders={orders} />}
            {receivableStat === null && (
              <ReceivableSummaryCard {...receivable} account={startChecklist.payoutAccount} />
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
            {hasOrders && <StartChecklistCard checklist={startChecklist} />}
          </div>
        </div>
      </div>
    </PageShell>
  );
}
