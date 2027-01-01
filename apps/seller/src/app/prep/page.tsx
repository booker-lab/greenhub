'use client';

import type { SaleRound } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { useSession } from 'next-auth/react';
import { useMemo } from 'react';
import { PrepLines } from '@/app/_components/PrepLines';
import { useFirebaseReady } from '@/app/providers';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { RoundPurchaseListCard } from '@/components/RoundPurchaseListCard';
import { EmptyState, ErrorState, isUnread, LoadingState } from '@/components/StateViews';
import { CardLink } from '@/components/WorkCard';
import {
  ACTIVE_SELLER_ORDERS_QUERY,
  SELLER_ORDERS_POLL_INTERVAL_MS,
  useOrders,
} from '@/hooks/useOrders';
import { useRoundPurchaseDetails } from '@/hooks/useRoundPurchaseDetails';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { resolveStoreProductsView } from '@/hooks/useStoreProducts.recovery';
import { aggregatePrep, describePrepReadFailure } from '@/lib/prep';
import { needsPurchase } from '@/lib/round-purchase-list';

/** 판매 중·주문 마감 회차 중 배송이 끝나지 않은 회차의 구매 목록(예상 매입액·결제 중 수량 포함). 켜 둔 동안 1분마다, 돌아오면 바로 다시 읽는다. */
function RoundPurchaseSection({ rounds, loading }: { rounds: SaleRound[]; loading: boolean }) {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const token = session?.user.accessToken ?? null;
  // 화면을 켜 둔 동안 배송이 끝날 수 있어 그릴 때마다 지금 시각으로 고른다.
  const now = Date.now();
  const activeIds = rounds.filter((round) => needsPurchase(round, now)).map((round) => round.id);
  const { details, failed } = useRoundPurchaseDetails(storeId, token, activeIds);

  if (loading || (activeIds.length === 0 && !failed)) return null;

  return (
    <>
      {failed && (
        <Alert variant="warning" role="alert">
          <AlertTitle>회차 구매 목록 일부를 불러오지 못했습니다</AlertTitle>
          <AlertDescription>회차 화면에서 다시 확인해 주세요.</AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
        {details.map(({ round, readAt }) => (
          <RoundPurchaseListCard
            key={round.id}
            round={round}
            title={`${round.name} 구매 목록`}
            readAt={readAt}
            aside={<CardLink href={`/sale-rounds/${round.id}`}>회차 보기</CardLink>}
          />
        ))}
      </div>
    </>
  );
}

export default function PrepPage() {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const firebaseReady = useFirebaseReady();
  // 준비 물량은 미발송(진행 중) 주문만 본다.
  const {
    orders,
    loading,
    error,
    hasLoaded,
    refresh: refreshOrders,
  } = useOrders(storeId, ACTIVE_SELLER_ORDERS_QUERY, {
    pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS,
  });
  const {
    products,
    loading: productsLoading,
    error: productsError,
    retry: retryProducts,
    hasLoaded: productsHasLoaded,
  } = useStoreProducts(storeId);
  const {
    rounds,
    loading: roundsLoading,
    error: roundsError,
    refetch: refetchRounds,
  } = useSaleRounds({
    pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS,
  });
  // 회차 구매 목록이 보이면 아래 빈 안내가 회차 물량까지 없다는 뜻으로 읽히지 않게 고쳐 쓴다.
  const showsRoundPurchaseList = rounds.some((round) => needsPurchase(round, Date.now()));

  const { today, delayed } = useMemo(() => aggregatePrep(orders, products), [orders, products]);

  const productsView = resolveStoreProductsView({
    storeId,
    loading: productsLoading,
    error: productsError,
    productCount: products.length,
    hasLoaded: productsHasLoaded,
  });
  // 상품 첫 조회가 끝나기 전에는 준비 목록을 확정 0건처럼 표시하지 않는다.
  const isProductsConnecting = !!storeId && productsView === 'LOADING';
  const isConnecting = loading || isProductsConnecting || !firebaseReady;
  const roundsUnread = isUnread(roundsError, rounds.length > 0);
  // 이전에 읽은 물량이 하나도 없으면 다시 읽지 못했을 때도 없는 것이 아니라 모르는 것이다.
  const ordersUnread = isUnread(error, hasLoaded && today.length + delayed.length > 0);
  const readFailure = describePrepReadFailure({ roundsUnread, ordersUnread });

  return (
    <PageShell>
      <PageHeader
        title="준비 물량"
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

      <div className="mx-auto flex max-w-[1140px] flex-col gap-3 px-3.5 pt-1 pb-6">
        {!!storeId && productsView === 'READ_FAILED' && !isConnecting && (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">상품 정보를 불러오지 못했습니다</strong>
                준비 수량의 상품 이름이 &lsquo;상품 정보 없음&rsquo;으로 표시될 수 있습니다. 수량
                자체는 주문 기준으로 집계됩니다.
              </>
            }
            onRetry={retryProducts}
            retryLabel="상품 다시 조회"
          />
        )}

        {!!storeId && productsView === 'STALE' && !isConnecting && (
          <ErrorState
            text={
              <>
                <strong className="block font-bold">최신 상품 정보를 확인하지 못했습니다</strong>
                이전 상품 이름으로 표시합니다. 준비 수량 자체는 주문 기준으로 집계됩니다.
              </>
            }
            onRetry={retryProducts}
            retryLabel="상품 다시 조회"
          />
        )}

        <RoundPurchaseSection rounds={rounds} loading={roundsLoading} />

        {(isConnecting || (roundsLoading && rounds.length === 0)) && <LoadingState />}

        {!isConnecting && readFailure && (
          <ErrorState
            text={readFailure}
            onRetry={() => {
              if (roundsUnread) void refetchRounds();
              if (ordersUnread) refreshOrders();
            }}
          />
        )}

        {!isConnecting &&
          !roundsLoading &&
          !readFailure &&
          today.length === 0 &&
          delayed.length === 0 &&
          (showsRoundPurchaseList ? (
            <p className="m-0 py-4 text-center text-sm text-muted-foreground">
              회차 주문 외에는 오늘 준비할 물량이 없습니다
            </p>
          ) : (
            <EmptyState text="오늘 준비할 물량이 없습니다" />
          ))}

        {!isConnecting && <PrepLines today={today} delayed={delayed} />}
      </div>
    </PageShell>
  );
}
