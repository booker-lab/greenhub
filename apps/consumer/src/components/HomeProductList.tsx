'use client';

import type { Product, SaleRoundItem, SalesMode } from '@greenhub/shared';
import { getGroupBuyStatus, normalizeSalesMode } from '@greenhub/shared';
import { Sprout } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  type CSSProperties,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import BlockSkeleton from '@/components/BlockSkeleton';
import { Button } from '@/components/Button';
import DeadlineSection from '@/components/DeadlineSection';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import HomeRoundHero from '@/components/HomeRoundHero';
import HomeSkeleton from '@/components/HomeSkeleton';
import { AUTO_RETRY_NOTE, LoadFailure } from '@/components/LoadState';
import ProductCard from '@/components/ProductCard';
import QuickAddToast from '@/components/QuickAddToast';
import ResilientImage, { PRODUCT_IMAGE_FALLBACK } from '@/components/ResilientImage';
import { useAutoRetry } from '@/hooks/useAutoRetry';
import { useProducts } from '@/hooks/useProducts';
import { useQuickAdd } from '@/hooks/useQuickAdd';
import {
  type PublicSaleRound,
  saleRoundsErrorMessage,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import { captureAcquisition } from '@/lib/acquisition';
import {
  type StoreProfileFailure,
  classifyStoreProfileFailure,
  fetchPublicStoreProfile,
  storeProfileFailureMessage,
} from '@/lib/public-store-profile';
import { visibleRoundItems } from '@/lib/round-items';
import { roundNameSuffix, roundPhase, roundSectionTitle } from '@/lib/round-schedule-label';
import { findNextRoundAfterClose, formatNextRoundNotice } from '@/lib/round-next-notice';
import { homePrefetchStoreId, useHomeStorePrefetch } from './home-store-prefetch';
import { resolveHomeStoreId } from './home-store-selection';
import { BenchmarkCardProvider, type CardContextValue } from './benchmark/CardExtras';
import RoundTileGrid from './RoundTile';
import KakaoChannelCta from './benchmark/KakaoChannelCta';
import { useReviewStats, useRoundWishlist, useStoreProfile } from '@/hooks/useBenchmark';
import { isFeatureOn } from '@/lib/features';

type StoreModeStatus = 'loading' | 'ready' | StoreProfileFailure;

interface StoreModeState {
  storeId: string | null;
  salesMode: SalesMode;
  /** 같은 매장 정보에 들어 있는 가게 이름(홈 손글씨 카드). */
  storeName: string | null;
  status: StoreModeStatus;
  refetch: () => void;
}

interface LegacyHomeProductListProps {
  products: Product[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
  groupProducts: Product[];
  groupLoading: boolean;
  autoRetry: boolean;
}

function useStoreMode(storeId: string | null, productsLoading: boolean): StoreModeState {
  const [state, setState] = useState<Omit<StoreModeState, 'refetch'>>({
    storeId: null,
    salesMode: 'legacy',
    storeName: null,
    status: 'loading',
  });
  const [attempt, setAttempt] = useState(0);
  const refetch = useCallback(() => setAttempt((count) => count + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt는 다시 읽기 신호다.
  useEffect(() => {
    if (productsLoading) {
      setState({ storeId, salesMode: 'legacy', storeName: null, status: 'loading' });
      return;
    }
    if (!storeId) {
      setState({ storeId: null, salesMode: 'legacy', storeName: null, status: 'ready' });
      return;
    }

    let active = true;
    setState({ storeId, salesMode: 'legacy', storeName: null, status: 'loading' });

    void fetchPublicStoreProfile(storeId)
      .then((profile) => {
        if (!active) return;
        const value = profile.salesMode;
        if (value !== 'legacy' && value !== 'round_direct') {
          throw new Error('판매 방식 정보가 올바르지 않습니다.');
        }
        setState({
          storeId,
          salesMode: normalizeSalesMode(value),
          storeName: profile.name ?? null,
          status: 'ready',
        });
      })
      .catch((error: unknown) => {
        if (active) {
          setState({ storeId, salesMode: 'legacy', storeName: null, status: classifyStoreProfileFailure(error) });
        }
      });

    return () => {
      active = false;
    };
  }, [productsLoading, storeId, attempt]);

  return { ...state, refetch };
}

// 블록 안에 놓인 버튼에는 align-middle을 준다(기본값 baseline이면 아래에 빈 줄이 생긴다).
const TEXT_SM = 'm-0 p-0 text-sm';
const LINE_CLAMP_2 = 'line-clamp-2 text-ellipsis';
const GRID = 'grid grid-cols-2 gap-3';
// 회차 홈의 좌우 여백. PC는 본문 최대 1280px에 좌우 56px이다(ui-redesign-plan.md §3.4).
const GUTTER = 'mx-auto w-full max-w-[1280px] px-5 pc:px-14';
const ALERT_STACK = 'flex flex-col items-center justify-start gap-3 py-12';
const CENTER_STACK = 'flex flex-col items-center justify-start gap-4';
const DIVIDER = 'm-0 h-0 border-0 border-t border-solid border-ui-gray-3';
const SECONDARY_COLOR = { color: 'var(--color-text-secondary)' } as const;
const DISABLED_COLOR = { color: 'var(--color-text-secondary)' } as const;

function RoundItems({
  round,
  isPast = false,
  onQuickAdd,
  quickAddPendingIds,
  after,
}: {
  round: PublicSaleRound;
  isPast?: boolean;
  onQuickAdd?: (item: SaleRoundItem) => void;
  quickAddPendingIds?: ReadonlySet<string>;
  after?: ReactNode;
}) {
  const items = visibleRoundItems(round);
  if (items.length === 0) {
    return (
      <>
        <div className={`${CENTER_STACK} py-8`}>
          <p className={TEXT_SM} style={DISABLED_COLOR}>
            공개된 회차 상품이 없어요.
          </p>
        </div>
        {after}
      </>
    );
  }

  return (
    <RoundTileGrid
      items={items}
      round={round}
      isPast={isPast}
      tileLabel={isPast ? (item) => `지난 회차 ${round.name} ${item.productNameSnapshot}` : undefined}
      onQuickAdd={onQuickAdd}
      quickAddPendingIds={quickAddPendingIds}
      after={after}
    />
  );
}

const sectionTitleStyle = {
  color: 'var(--color-text)',
  fontFamily: 'var(--font-title)',
  fontSize: 21,
  fontWeight: 'var(--fw-bold)',
  letterSpacing: '-0.03em',
} as const;

// 회차 홈의 운영 배너 자리: 현재 회차 타일 아래, 흰 종이 면(HeroBanner의 --home-banner-surface를 이 자리에서만 바꾼다).
// PC에서 타일이 적으면 RoundTileGrid가 오른쪽 빈 칸에 놓는다.
// 배너가 꺼져 있으면(HeroBanner가 null) 빈 자리가 간격을 차지하지 않게 숨긴다.
const ROUND_BANNER_STYLE = {
  '--home-banner-surface': 'var(--color-surface-muted)',
} as CSSProperties;

function RoundBannerSlot({ banner, className = '' }: { banner?: ReactNode; className?: string }) {
  return (
    <div className={`empty:hidden pc:@container [&>*]:mb-0 ${className}`} style={ROUND_BANNER_STYLE}>
      {banner}
    </div>
  );
}

function RoundDirectHome({
  rounds,
  currentRound,
  pastRounds,
  loading,
  error,
  isEmpty,
  isRefreshing,
  isStale,
  status,
  refetch,
  storeName,
  banner,
  heroPhoto,
  autoRetry,
}: ReturnType<typeof useSaleRounds> & {
  autoRetry: boolean;
  storeName: string | null;
  banner?: ReactNode;
  heroPhoto: string | null;
}) {
  const { quickAdd, pendingIds, toast, closeToast } = useQuickAdd();

  if (loading) return <HomeSkeleton label="판매 회차 불러오는 중" photo={heroPhoto} />;

  if (status === 'error') {
    return (
      <div className={GUTTER}>
        {/* error는 useSaleRounds가 만든 고객 문구다(연결 안내 또는 "판매 회차를 불러오지 못했어요"). */}
        <LoadFailure
          message={error ?? saleRoundsErrorMessage(null)}
          onRetry={refetch}
          autoRetry={autoRetry}
        />
        <RoundBannerSlot banner={banner} />
      </div>
    );
  }

  // 보이는 회차의 주문이 끝났으면 이미 받아 둔 회차 목록에서 주문 시작 전 다음 회차를 찾는다(없으면 안내하지 않는다).
  const nextRound = findNextRoundAfterClose(rounds, currentRound, Date.now());
  const nextRoundNotice = nextRound ? formatNextRoundNotice(nextRound) : null;
  // 지금 주문할 수 없으면(시작 전, 자리가 참, 마감, 회차 없음) 다음 소식을 볼 곳을 둔다. 주문을 받는 중에는 두지 않는다.
  const canOrderNow = currentRound !== null && roundPhase(currentRound, Date.now()) === 'open';

  const bannerSlot = <RoundBannerSlot banner={banner} className="mt-9 pc:mt-14" />;

  return (
    <div>
      {(isRefreshing || isStale) && (
        <div className={`${GUTTER} flex flex-col gap-3 pb-4`}>
          {isRefreshing && (
            <p className={`${TEXT_SM} text-center`} style={SECONDARY_COLOR} aria-live="polite">
              최신 회차 정보를 확인하는 중...
            </p>
          )}
          {isStale && (
            <div
              className="p-4"
              role="alert"
              style={{ background: 'var(--color-surface)', borderRadius: 'var(--radius)' }}
            >
              <p
                className={TEXT_SM}
                style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-text)' }}
              >
                {error ?? saleRoundsErrorMessage(null)}
              </p>
              <p className={`${TEXT_SM} mt-1`} style={SECONDARY_COLOR}>
                지금은 이전에 불러온 회차 정보를 보여 드려요.
              </p>
              <Button
                type="button"
                variant="light"
                size="sm"
                className="mt-2.5 align-middle"
                onClick={refetch}
              >
                다시 시도
              </Button>
            </div>
          )}
        </div>
      )}
      <HomeRoundHero
        round={currentRound}
        nextRoundNotice={nextRoundNotice}
        storeName={storeName}
      />
      <div className={`${GUTTER} mt-7 flex flex-col items-stretch justify-start gap-9 pc:mt-9 pc:gap-14`}>
        <section aria-labelledby="current-round-title">
          <div className="mb-4 flex flex-row flex-wrap items-baseline justify-between gap-x-2.5">
            <h2 id="current-round-title" className="m-0 leading-[1.35]" style={sectionTitleStyle}>
              {currentRound ? roundSectionTitle(currentRound.status) : '이번 주 판매'}
            </h2>
            {currentRound && (
              <p className={TEXT_SM} style={SECONDARY_COLOR}>
                {currentRound.name}
                {roundNameSuffix(roundPhase(currentRound, Date.now()))}
              </p>
            )}
          </div>
          {isFeatureOn('open-alert') && !canOrderNow && (
            <div className="mb-4">
              <KakaoChannelCta />
            </div>
          )}

          {currentRound ? (
            <RoundItems
              round={currentRound}
              onQuickAdd={quickAdd}
              quickAddPendingIds={pendingIds}
              after={bannerSlot}
            />
          ) : (
            <>
              <div className={`${CENTER_STACK} py-10`}>
                <p className={TEXT_SM} style={SECONDARY_COLOR}>
                  {isEmpty
                    ? '준비된 판매 회차가 없어요.'
                    : '지금 판매 중이거나 예정된 회차가 없어요.'}
                </p>
              </div>
              {bannerSlot}
            </>
          )}
        </section>

        {!(isFeatureOn('hide-empty-past') && pastRounds.length === 0) && (
          <section
            aria-labelledby="past-round-title"
            className="pt-8"
            style={{ borderTop: '1px solid var(--color-border)' }}
          >
            <h2 id="past-round-title" className="m-0 mb-4 leading-[1.35]" style={sectionTitleStyle}>
              지난 회차
            </h2>
            {pastRounds.length === 0 ? (
              <div className={`${CENTER_STACK} py-8`}>
                <p className={TEXT_SM} style={SECONDARY_COLOR}>
                  아직 지난 회차가 없어요.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-stretch justify-start gap-8">
                {pastRounds.map((round) => (
                  <div key={round.id}>
                    <p className={`${TEXT_SM} mb-2.5`} style={{ ...SECONDARY_COLOR, fontWeight: 700 }}>
                      {round.name}
                    </p>
                    <RoundItems round={round} isPast />
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      <QuickAddToast toast={toast} onClose={closeToast} />
    </div>
  );
}

function LegacyHomeProductList({
  products,
  loading,
  error,
  refetch,
  groupProducts,
  groupLoading,
  autoRetry,
}: LegacyHomeProductListProps) {
  const activeGroupProducts = groupProducts.filter(
    (product) => getGroupBuyStatus(product.groupSummary) === 'open',
  );
  return (
    <>
      {(groupLoading || activeGroupProducts.length > 0) && (
        <div className="mb-8">
          <div className="mb-3 flex flex-row flex-wrap items-center justify-between gap-4">
            <div className="flex flex-row flex-wrap items-center justify-start gap-2">
              <p className={TEXT_SM} style={{ fontWeight: 700, color: 'var(--color-text)' }}>
                진행 중 공동구매
              </p>
              {!groupLoading && (
                <p
                  className={`${TEXT_SM} px-2`}
                  style={{
                    fontWeight: 500,
                    color: 'var(--color-primary-dark)',
                    background: 'var(--color-primary-surface)',
                  }}
                >
                  {activeGroupProducts.length}
                </p>
              )}
            </div>
            <Link
              href="/groupbuy"
              style={{
                color: 'var(--color-primary-dark)',
                textDecoration: 'none',
                fontSize: 'var(--font-size-sm)',
                fontWeight: 'var(--fw-bold)',
              }}
            >
              전체 보기 →
            </Link>
          </div>
          {groupLoading ? (
            <div style={{ display: 'flex', gap: 8 }}>
              {[...Array(3)].map((_, index) => (
                <BlockSkeleton key={index} height={200} style={{ flex: 1 }} />
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 8 }}>
              {activeGroupProducts.slice(0, 3).map((product) => (
                <Link
                  key={product.id}
                  href={`/products/${product.id}`}
                  style={{ minWidth: 0, flex: 1, textDecoration: 'none' }}
                >
                  <div
                    style={{
                      aspectRatio: '4/5',
                      overflow: 'hidden',
                      background: 'var(--color-border)',
                      borderRadius: 'var(--photo-radius)',
                      marginBottom: 6,
                      position: 'relative',
                    }}
                  >
                    <ResilientImage
                      fill
                      src={product.images?.[0] ?? PRODUCT_IMAGE_FALLBACK}
                      fallbackSrc={PRODUCT_IMAGE_FALLBACK}
                      alt={product.name}
                      sizes="(max-width: 600px) 33vw, 200px"
                      style={{ objectFit: 'cover' }}
                    />
                  </div>
                  <p
                    className={`${TEXT_SM} ${LINE_CLAMP_2} mb-0.5`}
                    style={{ fontWeight: 700, color: 'var(--color-text)' }}
                  >
                    {product.name}
                  </p>
                  <p
                    className={TEXT_SM}
                    style={{ fontWeight: 500, color: 'var(--color-primary-dark)' }}
                  >
                    {product.groupSummary
                      ? `${product.groupSummary.currentQuantity}/${product.groupSummary.targetQuantity}개`
                      : '모집 중'}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
      {!groupLoading && <DeadlineSection products={groupProducts} />}
      <div>
        <div className="mb-4 flex flex-col items-stretch justify-start gap-1">
          <h4
            className="m-0 text-[18px] leading-[1.45]"
            style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
          >
            전체 상품
          </h4>
          <hr className={DIVIDER} />
        </div>
        {loading && (
          <div className={GRID}>
            {[...Array(4)].map((_, index) => (
              <BlockSkeleton key={index} height={260} />
            ))}
          </div>
        )}
        {!loading && error && (
          <div className={ALERT_STACK} role="alert">
            <p className={`${TEXT_SM} text-center`} style={DISABLED_COLOR}>
              {error}
              {autoRetry && (
                <>
                  <br />
                  {AUTO_RETRY_NOTE}
                </>
              )}
            </p>
            <Button type="button" variant="light" onClick={refetch} data-testid="products-retry">
              다시 시도
            </Button>
          </div>
        )}
        {!loading && !error && products.length === 0 && (
          <div className={`${CENTER_STACK} py-12`}>
            <EmptyStateIcon icon={Sprout} />
            <p className={TEXT_SM} style={DISABLED_COLOR}>
              등록된 상품이 없어요.
            </p>
          </div>
        )}
        {!loading && products.length > 0 && (
          <div className={GRID}>
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * 회차 카드의 벤치마킹 비교 기능(별점·할인율·판매자·찜 등)이 쓰는 상품 원본·통계.
 * wishRoundId: 이번 회차 찜을 붙일 회차(보통 지금 판매 중이거나 예정된 회차). 다른 회차 카드에는 찜이 없다.
 */
export function useHomeCardContext(
  storeId: string | null,
  products: Product[],
  wishRoundId: string | null = null,
): CardContextValue {
  const productsById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const reviewStats = useReviewStats(storeId, isFeatureOn('reviews'));
  const storeProfile = useStoreProfile(
    storeId,
    isFeatureOn('seller-store') || isFeatureOn('quality-guarantee'),
  );
  const wishlist = useRoundWishlist(wishRoundId, isFeatureOn('wishlist'));
  return useMemo(
    () => ({
      productsById,
      reviewStats,
      storeProfile,
      wishlist:
        isFeatureOn('wishlist') && wishRoundId
          ? { roundId: wishRoundId, ids: wishlist.ids, toggle: wishlist.toggle }
          : undefined,
    }),
    [productsById, reviewStats, storeProfile, wishRoundId, wishlist.ids, wishlist.toggle],
  );
}

// 홈은 정적으로 만들어 CDN에 두므로 빌드 때는 주소 쿼리를 알 수 없다. 정적 HTML에는 storeId 없이 그린
// 첫 화면(불러오는 중 표시)을 두고, 브라우저에서는 주소의 storeId로 다시 그린다.
// heroPhoto는 storeId 없이 연 홈의 큰 사진이라, 다른 매장을 고른 주소에서는 쓰지 않는다.
interface HomeProductListProps {
  banner?: ReactNode;
  heroPhoto: string | null;
}

export default function HomeProductList(props: HomeProductListProps) {
  return (
    <Suspense fallback={<HomeProductListBody {...props} requestedStoreId={null} />}>
      <HomeProductListWithQuery {...props} />
    </Suspense>
  );
}

function HomeProductListWithQuery({ banner, heroPhoto }: HomeProductListProps) {
  const requestedStoreId = useSearchParams().get('storeId');
  return (
    <HomeProductListBody
      banner={banner}
      heroPhoto={requestedStoreId ? null : heroPhoto}
      requestedStoreId={requestedStoreId}
    />
  );
}

function HomeProductListBody({
  banner,
  heroPhoto,
  requestedStoreId,
}: HomeProductListProps & { requestedStoreId: string | null }) {
  const { products, loading, error, refetch } = useProducts();
  const { products: groupProducts, loading: groupLoading } = useProducts(
    undefined,
    undefined,
    'group',
  );

  useEffect(() => {
    captureAcquisition();
  }, []);

  const storeId = useMemo(
    () => resolveHomeStoreId([...products, ...groupProducts], requestedStoreId),
    [groupProducts, products, requestedStoreId],
  );
  // 판매 방식 확인 → 회차 조회를 차례로 기다리지 않도록 매장을 알게 되는 즉시 둘을 함께 시작한다.
  // 아래 조회들은 같은 공유 요청을 받으므로 화면 판정 순서는 그대로다.
  useHomeStorePrefetch(homePrefetchStoreId(storeId, requestedStoreId));
  const storeMode = useStoreMode(storeId, loading || groupLoading);
  const saleRounds = useSaleRounds(
    storeMode.salesMode === 'round_direct' ? storeMode.storeId : null,
  );
  const isRoundDirect = storeMode.status === 'ready' && storeMode.salesMode === 'round_direct';
  // 서버나 신호가 잠깐 끊긴 사이에 연 홈이 저절로 돌아오게, 실패한 조회 하나를 다시 부른다.
  let failedRead: (() => void) | null = null;
  if (error && !loading) failedRead = refetch;
  else if (storeMode.status === 'error') failedRead = storeMode.refetch;
  else if (saleRounds.status === 'error') failedRead = saleRounds.refetch;
  const autoRetry = useAutoRetry(failedRead);
  const card = useHomeCardContext(
    isRoundDirect ? storeMode.storeId : null,
    products,
    saleRounds.currentRound?.id ?? null,
  );

  let content: ReactNode;
  if (storeMode.status === 'loading') {
    content = <HomeSkeleton label="판매 정보 불러오는 중" photo={heroPhoto} />;
  } else if (storeMode.status !== 'ready') {
    content = (
      <LoadFailure
        message={storeProfileFailureMessage(storeMode.status)}
        onRetry={storeMode.status === 'error' ? storeMode.refetch : undefined}
        autoRetry={autoRetry}
      />
    );
  } else if (storeMode.salesMode === 'round_direct') {
    content = (
      <BenchmarkCardProvider value={card}>
        <RoundDirectHome
          {...saleRounds}
          storeName={storeMode.storeName}
          banner={banner}
          heroPhoto={heroPhoto}
          autoRetry={autoRetry}
        />
      </BenchmarkCardProvider>
    );
  } else {
    content = (
      <LegacyHomeProductList
        products={products}
        loading={loading}
        error={error}
        refetch={refetch}
        groupProducts={groupProducts}
        groupLoading={groupLoading}
        autoRetry={autoRetry}
      />
    );
  }

  // 회차 홈은 배너를 현재 회차 타일 아래에 둔다(RoundDirectHome). 판매 방식을 알기 전에는 자리를 정할 수 없어
  // 그리지 않는다(위에 먼저 그리면 회차 홈의 첫 화면이 배너만큼 밀렸다가 올라온다).
  const bannerOnTop = storeMode.status !== 'loading' && !isRoundDirect;

  // 예전 판매 홈은 PC에서도 휴대폰 폭과 하단 메뉴를 그대로 쓴다. 판매 방식을 알기 전에는 운영 방식인 회차 홈으로 본다
  // (BottomNav의 resolveNavSalesMode와 같은 규칙). PC 배치는 globals.css의 pc가 이 값으로 켠다.
  const legacy = storeMode.status === 'ready' && !isRoundDirect;

  // 회차 홈은 큰 사진이 화면 끝까지 닿으므로 여백을 안쪽 구역이 정한다. 매장 확인 실패 안내에는 구역이 없어 여기서 준다.
  let padding: string | undefined;
  if (legacy) padding = 'px-4 pt-4';
  else if (bannerOnTop) padding = `${GUTTER} pt-4`;

  return (
    <div data-pc-layout={legacy ? 'narrow' : 'wide'} className={padding}>
      {bannerOnTop && banner}
      {content}
    </div>
  );
}
