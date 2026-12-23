'use client';

import type { SaleRound } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import { RefreshCcw } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useMemo } from 'react';
import { PrepLines } from '@/app/_components/PrepLines';
import { useFirebaseReady } from '@/app/providers';
import { ConnectionStatus } from '@/components/ConnectionStatus';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { RoundPurchaseListCard } from '@/components/RoundPurchaseListCard';
import { EmptyState, LoadingState } from '@/components/StateViews';
import { CardLink } from '@/components/WorkCard';
import { ACTIVE_SELLER_ORDERS_QUERY, useOrders } from '@/hooks/useOrders';
import { useRoundDetails } from '@/hooks/useRoundDetails';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { useStoreProducts } from '@/hooks/useStoreProducts';
import { resolveStoreProductsView } from '@/hooks/useStoreProducts.recovery';
import { aggregatePrep } from '@/lib/prep';
import { isPurchaseListRound } from '@/lib/round-purchase-list';
import { Button } from '../../components/Button';

/** 판매 중·주문 마감 회차의 구매 목록(예상 매입액·결제 중 수량 포함). */
function RoundPurchaseSection({ rounds, loading }: { rounds: SaleRound[]; loading: boolean }) {
  const { data: session } = useSession();
  const activeIds = useMemo(
    () => rounds.filter(isPurchaseListRound).map((round) => round.id),
    [rounds],
  );
  const { details, failed } = useRoundDetails(
    session?.user.storeId ?? null,
    session?.user.accessToken ?? null,
    activeIds,
  );

  if (loading || (activeIds.length === 0 && !failed)) return null;

  return (
    <>
      {failed && (
        <Alert variant="warning" role="alert">
          <AlertTitle>회차 구매 목록 일부를 불러오지 못했습니다</AlertTitle>
          <AlertDescription>회차 화면에서 다시 확인해 주세요.</AlertDescription>
        </Alert>
      )}
      {details.map((round) => (
        <div key={round.id}>
          <RoundPurchaseListCard round={round} title={`${round.name} 구매 목록`} />
          <div className="flex justify-end pt-2.5 pr-1">
            <CardLink href={`/sale-rounds/${round.id}`}>회차 보기</CardLink>
          </div>
        </div>
      ))}
    </>
  );
}

export default function PrepPage() {
  const { data: session } = useSession();
  const storeId = session?.user.storeId ?? null;
  const firebaseReady = useFirebaseReady();
  // 준비 물량은 미발송(진행 중) 주문만 본다.
  const { orders, loading, error } = useOrders(storeId, ACTIVE_SELLER_ORDERS_QUERY);
  const {
    products,
    loading: productsLoading,
    error: productsError,
    retry: retryProducts,
    hasLoaded: productsHasLoaded,
  } = useStoreProducts(storeId);
  const { rounds, loading: roundsLoading } = useSaleRounds();
  // 회차 구매 목록이 보이면 아래 빈 안내가 회차 물량까지 없다는 뜻으로 읽히지 않게 고쳐 쓴다.
  const showsRoundPurchaseList = rounds.some(isPurchaseListRound);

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

  return (
    <PageShell>
      <PageHeader
        title="준비 물량"
        right={
          <ConnectionStatus
            loading={loading}
            error={error}
            firebaseReady={firebaseReady}
            source="api"
          />
        }
      />

      <div className="mx-auto flex max-w-[720px] flex-col gap-3 px-3.5 pt-1 pb-6">
        {!!storeId && productsView === 'READ_FAILED' && !isConnecting && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>상품 정보를 불러오지 못했습니다</AlertTitle>
            <AlertDescription>
              <div className="flex flex-col gap-2.5">
                <p className="m-0 text-sm">
                  준비 수량의 상품 이름이 &lsquo;상품 정보 없음&rsquo;으로 표시될 수 있습니다. 수량
                  자체는 주문 기준으로 집계됩니다.
                </p>
                <Button
                  className="h-11 self-start"
                  variant="light-destructive"
                  onClick={retryProducts}
                >
                  <RefreshCcw className="size-3.5" data-icon="inline-start" />
                  상품 다시 조회
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {!!storeId && productsView === 'STALE' && !isConnecting && (
          <Alert variant="warning" role="alert">
            <AlertTitle>최신 상품 정보를 확인하지 못했습니다</AlertTitle>
            <AlertDescription>
              <div className="flex flex-col gap-2.5">
                <p className="m-0 text-sm">
                  이전 상품 이름으로 표시합니다. 준비 수량 자체는 주문 기준으로 집계됩니다.
                </p>
                {/* ② "이전 정보" 재조회는 노란 면 대신 중립 외곽선(2026-11-01 결정: 노랑은 마감에만). */}
                <Button className="h-11 self-start" variant="outline-gray" onClick={retryProducts}>
                  <RefreshCcw className="size-3.5" data-icon="inline-start" />
                  상품 다시 조회
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        <RoundPurchaseSection rounds={rounds} loading={roundsLoading} />

        {isConnecting && <LoadingState />}

        {!isConnecting &&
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
