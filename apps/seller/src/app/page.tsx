'use client';

import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect } from 'react';
import { StartChecklistCard } from '@/app/_components/StartChecklistCard';
import { OrderStatusCard, ProductStatusCard, SettlementCard } from '@/app/_components/StatusCards';
import { TodayTasksCard } from '@/app/_components/TodayTasksCard';
import { useFirebaseReady } from '@/app/providers';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { LoadingState } from '@/components/StateViews';
import { useDashboardSummary } from '@/hooks/useDashboardSummary';
import { useOrderSummary } from '@/hooks/useOrderSummary';
import {
  ACTIVE_SELLER_ORDERS_QUERY,
  SELLER_ORDERS_POLL_INTERVAL_MS,
  useOrders,
} from '@/hooks/useOrders';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { useStartChecklist } from '@/hooks/useStartChecklist';
import { useStoreOperationIssues } from '@/hooks/useStoreOperationIssues';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { areStoreProductCountsTrustworthy } from '@/hooks/useStoreProducts.recovery';

export default function Home() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const storeId = session?.user.storeId ?? null;
  const firebaseReady = useFirebaseReady();
  // 홈은 진행 중 주문만 받고, 완료·취소는 건수만 받는다(끝난 주문 목록을 내려받지 않는다).
  const {
    orders,
    loading,
    error,
    hasLoaded: ordersHasLoaded,
    groupCounts,
    refresh: refreshOrders,
  } = useOrders(storeId, ACTIVE_SELLER_ORDERS_QUERY, {
    pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS,
  });
  const archivedCounts = useOrderSummary(storeId);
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
  const {
    summary,
    loading: summaryLoading,
    error: summaryError,
    hasLoaded: summaryHasLoaded,
    retry: retrySummary,
  } = useDashboardSummary();
  const operationIssues = useStoreOperationIssues();
  // 새 가게 시작 체크리스트(상품·회차·정산 계좌). 주문 관리 화면과 같은 카드를 맨 위에 둔다.
  // 오늘 할 일의 "회차 완료하기"도 이 목록을 쓰므로 주문과 같은 간격으로 다시 읽는다.
  const saleRounds = useSaleRounds({ pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS });
  const startChecklist = useStartChecklist(storeId, session?.user.accessToken, saleRounds);
  const productsTrustworthy = areStoreProductCountsTrustworthy({
    hasLoaded: productsHasLoaded,
    loading: productsLoading,
    error: productsError,
  });

  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'unauthenticated') {
      router.replace('/login');
      return;
    }
  }, [status, router]);

  if (status === 'loading' || !session) {
    return <LoadingState fullPage />;
  }

  return (
    <PageShell>
      <PageHeader
        title="홈"
        right={
          <ConnectionStatus
            loading={loading}
            error={error}
            firebaseReady={firebaseReady}
            source="api"
          />
        }
      />

      {/* ① 외형 유지(UI 교체 P4): Mantine Container size sm(최대 720px, 좌우 16px)·py md, Stack gap md. */}
      <div className="mx-auto max-w-[720px] px-4 py-4">
        <div className="flex flex-col items-stretch justify-start gap-4">
          <StartChecklistCard checklist={startChecklist} />
          <TodayTasksCard
            orders={orders}
            ordersRead={{ hasLoaded: ordersHasLoaded, error, onRetry: refreshOrders }}
            rounds={saleRounds.rounds}
            roundsRead={{
              hasLoaded:
                saleRounds.rounds.length > 0 || (!saleRounds.loading && saleRounds.error === null),
              error: saleRounds.error,
              onRetry: () => void saleRounds.refetch(),
            }}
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
          />
          <OrderStatusCard groupCounts={statusCounts} />
          <SettlementCard
            summary={summary}
            loading={summaryLoading}
            error={summaryError}
            hasLoaded={summaryHasLoaded}
            onRetry={retrySummary}
          />
          <ProductStatusCard
            products={products}
            loading={productsLoading}
            error={productsError}
            hasLoaded={productsHasLoaded}
            onRetry={retryProducts}
          />
        </div>
      </div>
    </PageShell>
  );
}
