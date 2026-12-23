'use client';

import type {
  Category,
  ColorOption,
  Product,
  SaleRoundItem,
  SaleType,
  SalesMode,
} from '@greenhub/shared';
import { normalizeSalesMode } from '@greenhub/shared';
import { Sprout } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import BlockSkeleton from '@/components/BlockSkeleton';
import { Button } from '@/components/Button';
import DeadlineStrip from '@/components/DeadlineStrip';
import EmptyStateIcon from '@/components/EmptyStateIcon';
import ProductCard from '@/components/ProductCard';
import QuickAddToast, { type QuickAddToastState } from '@/components/QuickAddToast';
import RoundTileGrid from '@/components/RoundTile';
import SiteHeader from '@/components/SiteHeader';
import { useCart } from '@/hooks/useCart';
import { useProducts } from '@/hooks/useProducts';
import {
  type PublicSaleRound,
  saleRoundsErrorMessage,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import {
  type StoreProfileFailure,
  classifyStoreProfileFailure,
  fetchPublicStoreProfile,
  storeProfileFailureMessage,
} from '@/lib/public-store-profile';
import { BenchmarkCardProvider } from '@/components/benchmark/CardExtras';
import ProductRequestBox from '@/components/benchmark/ProductRequestBox';
import { useHomeCardContext } from '@/components/HomeProductList';
import { TileGridSkeleton } from '@/components/HomeSkeleton';
import { isFeatureOn } from '@/lib/features';
import { cartAddFailureMessage, roundItemCartInput, roundProductHref } from '@/lib/round-quick-add';
import { fetchNeedsOptionChoice } from '@/lib/round-quick-add-options';
import { roundDeadline } from '@/lib/round-deadline';
import { formatRoundDeliveryPromise } from '@/lib/round-schedule-label';

const TABS: { label: string; value: Category | undefined; saleType?: SaleType }[] = [
  { label: '전체', value: undefined },
  { label: '공동구매', value: undefined, saleType: 'group' },
  { label: '절화', value: 'cut_flower' },
  { label: '난', value: 'orchid' },
  { label: '관엽', value: 'foliage' },
];

// 꽃 색상 데이터 — hex 유지 필수 (브랜드 컬러 예외)
const COLOR_CHIPS: { label: string; value: ColorOption; hex: string }[] = [
  { label: '레드', value: '레드', hex: '#E53E3E' },
  { label: '핑크', value: '핑크', hex: '#ED64A6' },
  { label: '화이트', value: '화이트', hex: '#EDF2F7' },
  { label: '옐로우', value: '옐로우', hex: '#ECC94B' },
  { label: '오렌지', value: '오렌지', hex: '#ED8936' },
  { label: '퍼플', value: '퍼플', hex: '#805AD5' },
  { label: '블루', value: '블루', hex: '#4299E1' },
  { label: '그린', value: '그린', hex: '#48BB78' },
  { label: '무늬', value: '무늬', hex: '#B794F4' },
  { label: '브라운', value: '브라운', hex: '#975A16' },
  { label: '베이지', value: '베이지', hex: '#FEFCBF' },
  { label: '블랙', value: '블랙', hex: '#1A202C' },
  { label: '그레이', value: '그레이', hex: '#A0AEC0' },
];
const SKELETON_KEYS = ['first', 'second', 'third', 'fourth'];

// ① 외형 유지(UI 교체 P5): Mantine Container size sm(720px·좌우 md 16·아래 96)·Box·Stack(gap md 16·sm 12·xl 32)·
// Group(gap 0·12, 한 줄)·SimpleGrid cols 2(gap sm 12)·Skeleton(radius md 8)·Divider(gray-3 1px, hr = separator 역할)·
// Title order 3·4(22px·1.4, 18px·1.45)·Text(p, size sm 15px·1.45·xl 20px·1.65)·
// UnstyledButton·Button light(sm·xs)와 같은 값. text-sm·xl은 tokens.css에서 Mantine과 같은 크기·줄 높이다.
// Mantine Button은 vertical-align: middle이라 블록 안에 놓인 버튼에는 align-middle을 준다.
const TEXT_SM = 'm-0 p-0 text-sm';
const GRID = 'grid grid-cols-2 gap-3';
const ALERT_STACK = 'flex flex-col items-center justify-start gap-3 py-12';
const EMPTY_STACK = 'flex flex-col items-center justify-start gap-4 py-16';
// 회차 상품 탭은 홈과 같은 여백·제목이다(ui-redesign-plan.md §3).
const ROUND_TITLE_STYLE = {
  color: 'var(--color-text)',
  fontFamily: 'var(--font-title)',
  fontWeight: 'var(--fw-bold)',
  letterSpacing: '-0.03em',
} as const;
const ROUND_SECTION_TITLE = 'm-0 text-[21px] leading-[1.35] pc:text-[26px]';
const DIVIDER = 'm-0 h-0 border-0 border-t border-solid border-ui-gray-3';
// Mantine UnstyledButton(+ 초점 링 mantine-focus-auto)과 같은 초기화. 모양은 각 버튼의 style이 준다.
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-[16px] text-inherit no-underline touch-manipulation [-webkit-tap-highlight-color:transparent] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary focus-visible:outline-solid';

type StoreModeStatus = 'loading' | 'ready' | StoreProfileFailure;

interface StoreModeState {
  storeId: string | null;
  salesMode: SalesMode;
  status: StoreModeStatus;
}

function findSingleStoreId(products: Product[]) {
  const storeIds = new Set(
    products.map((product) => product.storeId).filter((storeId) => storeId.length > 0),
  );
  return storeIds.size === 1 ? [...storeIds][0] : null;
}

function useStoreMode(storeId: string | null, discoveryPending: boolean): StoreModeState {
  const [state, setState] = useState<StoreModeState>({
    storeId: null,
    salesMode: 'legacy',
    status: 'loading',
  });

  useEffect(() => {
    if (discoveryPending) {
      setState({ storeId, salesMode: 'legacy', status: 'loading' });
      return;
    }
    if (!storeId) {
      setState({ storeId: null, salesMode: 'legacy', status: 'ready' });
      return;
    }

    let active = true;
    setState({ storeId, salesMode: 'legacy', status: 'loading' });

    void fetchPublicStoreProfile(storeId)
      .then((profile) => {
        if (!active) return;
        const value = profile.salesMode;
        if (value !== 'legacy' && value !== 'round_direct') {
          throw new Error('판매 방식 정보가 올바르지 않습니다.');
        }
        setState({ storeId, salesMode: normalizeSalesMode(value), status: 'ready' });
      })
      .catch((error: unknown) => {
        if (active) {
          setState({ storeId, salesMode: 'legacy', status: classifyStoreProfileFailure(error) });
        }
      });

    return () => {
      active = false;
    };
  }, [discoveryPending, storeId]);

  return state;
}

function visibleOrchidItems(round: PublicSaleRound, productById: Map<string, Product>) {
  return [...round.items]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .filter((item) => {
      const product = productById.get(item.productId);
      return (
        item.status !== 'HIDDEN' &&
        product?.category === 'orchid' &&
        product.isActive &&
        product.storeId === round.storeId
      );
    });
}

/** 타일 링크의 접근 이름 앞말. 상품 탭 회차 라벨(category-round-label)이 켜지면 판매 예정 회차를 따로 부른다. */
function roundCardLabel(round: PublicSaleRound, isPast: boolean): string {
  if (isPast) return '지난 회차';
  if (isFeatureOn('category-round-label') && round.status === 'SCHEDULED') return '판매 예정';
  return '이번 주 회차';
}

/** 불러오는 동안의 자리. 구역 제목·마감 띠·아치 타일이 뜰 자리와 크기가 같다. */
function RoundCategorySkeleton({ label }: { label: string }) {
  const block = { background: 'var(--color-apricot)', borderRadius: 'var(--radius)' } as const;
  return (
    <div role="status" aria-label={label}>
      <div className="mb-5 flex flex-col gap-4 pc:mb-8 pc:flex-row pc:justify-between">
        <div className="h-[79px] w-3/5 pc:w-[320px]" style={block} />
        <div className="h-[52px] pc:w-[360px]" style={block} />
      </div>
      <TileGridSkeleton />
    </div>
  );
}

function RoundDirectCategory({
  products,
  currentRound,
  pastRounds,
  loading,
  error,
  isRefreshing,
  isStale,
  status,
  refetch,
}: ReturnType<typeof useSaleRounds> & { products: Product[] }) {
  const card = useHomeCardContext(currentRound?.storeId ?? null, products, currentRound?.id ?? null);
  // 타일의 + 담기(design-standard §5 "상품 탭 회차 목록도 같은 타일", 2026-11-21 사용자 결정 Q2-A).
  // 처리는 홈(HomeProductList의 RoundDirectHome)과 같다: 같은 헬퍼로 담고 같은 안내(QuickAddToast)를 보인다.
  const { addItem } = useCart();
  const router = useRouter();
  const [toast, setToast] = useState<QuickAddToastState | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const handleQuickAdd = useCallback(
    (item: SaleRoundItem) => {
      void (async () => {
        // 옵션(화분 등)을 골라야 하는 상품은 담지 않고 상품 화면의 옵션 시트로 보낸다.
        if (await fetchNeedsOptionChoice(item.productId)) {
          router.push(roundProductHref(item));
          return;
        }
        const result = addItem(roundItemCartInput(item));
        setToast({
          id: Date.now(),
          tone: result.ok ? 'success' : 'error',
          message: result.ok ? '장바구니에 담았어요' : cartAddFailureMessage(result.reason),
        });
      })();
    },
    [addItem, router],
  );
  if (loading) {
    return <RoundCategorySkeleton label="판매 회차 불러오는 중" />;
  }

  if (status === 'error') {
    return (
      <div className={ALERT_STACK} role="alert">
        {/* error는 useSaleRounds가 만든 고객 문구다(연결 안내 또는 "판매 회차를 불러오지 못했어요"). */}
        <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
          {error ?? saleRoundsErrorMessage(null)}
        </p>
        <Button type="button" variant="light" onClick={refetch}>
          다시 시도
        </Button>
      </div>
    );
  }

  const productById = new Map(products.map((product) => [product.id, product]));
  const currentItems = currentRound ? visibleOrchidItems(currentRound, productById) : [];
  const pastRoundItems = pastRounds
    .map((round) => ({ round, items: visibleOrchidItems(round, productById) }))
    .filter(({ items }) => items.length > 0);

  if (currentItems.length === 0 && pastRoundItems.length === 0) {
    return (
      <div className={EMPTY_STACK}>
        <EmptyStateIcon icon={Sprout} />
        <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
          지금이나 지난 판매 회차에 판매 중인 상품이 없어요.
        </p>
      </div>
    );
  }

  return (
    <BenchmarkCardProvider value={card}>
    <div className="flex flex-col items-stretch justify-start gap-9 pc:gap-14">
      {isRefreshing && (
        <p
          className={`${TEXT_SM} text-center`}
          style={{ color: 'var(--color-text-secondary)' }}
          aria-live="polite"
        >
          최신 회차 정보를 확인하는 중...
        </p>
      )}
      {isStale && (
        <div
          className="bg-card p-4"
          role="alert"
        >
          <p
            className={TEXT_SM}
            style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
          >
            {error ?? saleRoundsErrorMessage(null)}
          </p>
          <p className={`${TEXT_SM} mt-1`} style={{ color: 'var(--color-text-secondary)' }}>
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
      <section aria-labelledby="current-category-round">
        {/* 언제까지 주문하면 언제 오는지: 홈과 같은 배송 줄과 마감 띠를 회차 일정에서 만든다(2026-11-21 사용자 결정 Q1-A). */}
        <div className="mb-5 flex flex-col gap-4 pc:mb-8 pc:flex-row pc:items-center pc:justify-between">
          <div>
            <h2
              id="current-category-round"
              className={ROUND_SECTION_TITLE}
              style={ROUND_TITLE_STYLE}
            >
              {currentRound?.status === 'SCHEDULED' ? '판매 예정 회차' : '이번 주 회차'}
            </h2>
            {currentRound && currentItems.length > 0 && (
              <div className="mt-1" style={{ color: 'var(--color-text-secondary)' }}>
                <p className={TEXT_SM}>
                  {currentRound.name}
                  {currentRound.status === 'CLOSED' ? ' · 주문 마감' : ''}
                </p>
                <p className={TEXT_SM}>
                  {formatRoundDeliveryPromise(currentRound.schedule.deliveryEndAt)}
                </p>
              </div>
            )}
          </div>
          {currentRound && currentItems.length > 0 && (
            <div className="pc:w-[360px] pc:shrink-0">
              <DeadlineStrip
                deadline={roundDeadline(currentRound, Date.now(), {
                  fullDate: isFeatureOn('countdown-date'),
                })}
              />
            </div>
          )}
        </div>
        {currentRound && currentItems.length > 0 ? (
            <RoundTileGrid
              items={currentItems}
              round={currentRound}
              tileLabel={(item) => `${roundCardLabel(currentRound, false)} ${item.productNameSnapshot}`}
              onQuickAdd={handleQuickAdd}
            />
        ) : (
          <p className={`${TEXT_SM} py-4`} style={{ color: 'var(--color-text-secondary)' }}>
            지금 회차에 판매 중인 상품이 없어요.
          </p>
        )}
      </section>

      <section
        aria-labelledby="past-category-round"
        className="pt-8"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <h2
          id="past-category-round"
          className={`${ROUND_SECTION_TITLE} mb-4`}
          style={ROUND_TITLE_STYLE}
        >
          지난 회차
        </h2>
        {pastRoundItems.length > 0 ? (
          <div className="flex flex-col items-stretch justify-start gap-8">
            {pastRoundItems.map(({ round, items }) => (
              <div key={round.id}>
                <p
                  className={`${TEXT_SM} mb-3`}
                  style={{ fontWeight: 700, color: 'var(--color-text-secondary)' }}
                >
                  {round.name}
                </p>
                <RoundTileGrid
                  items={items}
                  round={round}
                  isPast
                  tileLabel={(item) => `${roundCardLabel(round, true)} ${item.productNameSnapshot}`}
                />
              </div>
            ))}
          </div>
        ) : (
          <p className={`${TEXT_SM} py-4`} style={{ color: 'var(--color-text-secondary)' }}>
            지난 회차에 공개된 상품이 없어요.
          </p>
        )}
      </section>
      {isFeatureOn('product-request') && <ProductRequestBox storeId={currentRound?.storeId ?? null} />}
      <QuickAddToast toast={toast} onClose={closeToast} />
    </div>
    </BenchmarkCardProvider>
  );
}

function LegacyCategory({
  selectedTab,
  setSelectedTab,
  selectedColors,
  toggleColor,
  products,
  loading,
  error,
  refetch,
}: {
  selectedTab: number;
  setSelectedTab: (index: number) => void;
  selectedColors: ColorOption[];
  toggleColor: (color: ColorOption) => void;
  products: Product[];
  loading: boolean;
  error: string | null;
  refetch: () => void;
}) {
  return (
    <>
      <div className="pb-3" style={{ overflowX: 'auto', scrollbarWidth: 'none' }}>
        <div className="flex flex-row flex-nowrap items-center justify-start gap-0">
          {TABS.map((tab, index) => {
            const isActive = selectedTab === index;
            return (
              <button
                type="button"
                key={tab.label}
                onClick={() => setSelectedTab(index)}
                className={UNSTYLED_BUTTON}
                style={{
                  flexShrink: 0,
                  padding: '8px 16px',
                  fontSize: 'var(--font-size-sm)',
                  fontWeight: isActive ? 'var(--fw-bold)' : 'normal',
                  color: isActive ? 'var(--color-text)' : 'var(--color-text-secondary)',
                  borderBottom: isActive ? '2px solid var(--color-text)' : '2px solid transparent',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <hr className={DIVIDER} />
      </div>

      <div className="mb-3 py-3" style={{ overflowX: 'auto', scrollbarWidth: 'none' }}>
        <div className="flex flex-row flex-nowrap items-center justify-start gap-3">
          {COLOR_CHIPS.map((chip) => {
            const isActive = selectedColors.includes(chip.value);
            return (
              <button
                type="button"
                key={chip.value}
                onClick={() => toggleColor(chip.value)}
                className={UNSTYLED_BUTTON}
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <div
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: '50%',
                    backgroundColor: chip.hex,
                    border: isActive
                      ? '2px solid var(--color-text)'
                      : '2px solid var(--color-border)',
                    outline: isActive ? '2px solid var(--color-text)' : '2px solid transparent',
                    outlineOffset: 2,
                  }}
                />
                <p
                  className={TEXT_SM}
                  style={{
                    color: isActive ? 'var(--color-text)' : 'var(--color-text-secondary)',
                    fontWeight: isActive ? 700 : 500,
                  }}
                >
                  {chip.label}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      <hr className={`${DIVIDER} mb-4`} />

      {loading && (
        <div className={GRID}>
          {SKELETON_KEYS.map((key) => (
            <BlockSkeleton key={key} height={260} />
          ))}
        </div>
      )}
      {!loading && error && (
        <div className={ALERT_STACK} role="alert">
          <p className={`${TEXT_SM} text-center`} style={{ color: 'var(--color-text-secondary)' }}>
            {error}
          </p>
          <Button type="button" variant="light" onClick={refetch} data-testid="products-retry">
            다시 시도
          </Button>
        </div>
      )}
      {!loading && !error && products.length === 0 && (
        <div className={EMPTY_STACK}>
          <EmptyStateIcon icon={Sprout} />
          <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
            이 카테고리에는 상품이 없어요.
          </p>
        </div>
      )}
      {!loading && products.length > 0 && (
        <>
          <p
            className={`${TEXT_SM} mb-3`}
            style={{ color: 'var(--color-text-secondary)', fontWeight: 'var(--fw-regular)' }}
          >
            {products.length}개 상품
          </p>
          <div className={GRID}>
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

export default function CategoryPage() {
  const [selectedTab, setSelectedTab] = useState(0);
  const [selectedColors, setSelectedColors] = useState<ColorOption[]>([]);
  const [discoveredStoreId, setDiscoveredStoreId] = useState<string | null | undefined>(undefined);

  const activeTab = TABS[selectedTab];
  const { products, loading, error, refetch } = useProducts(
    activeTab.value,
    selectedColors,
    activeTab.saleType,
  );
  const isDiscoveryQuery = selectedTab === 0 && selectedColors.length === 0;

  useEffect(() => {
    if (discoveredStoreId === undefined && isDiscoveryQuery && !loading) {
      setDiscoveredStoreId(findSingleStoreId(products));
    }
  }, [discoveredStoreId, isDiscoveryQuery, loading, products]);

  const storeMode = useStoreMode(discoveredStoreId ?? null, discoveredStoreId === undefined);
  const saleRounds = useSaleRounds(
    storeMode.salesMode === 'round_direct' ? storeMode.storeId : null,
  );

  function toggleColor(color: ColorOption) {
    setSelectedColors((previous) =>
      previous.includes(color) ? previous.filter((item) => item !== color) : [...previous, color],
    );
  }

  let content = (
    <LegacyCategory
      selectedTab={selectedTab}
      setSelectedTab={setSelectedTab}
      selectedColors={selectedColors}
      toggleColor={toggleColor}
      products={products}
      loading={loading}
      error={error}
      refetch={refetch}
    />
  );
  if (storeMode.status === 'loading') {
    content = <RoundCategorySkeleton label="판매 정보 불러오는 중" />;
  } else if (storeMode.status !== 'ready') {
    content = (
      <div className="flex flex-col items-center justify-start gap-4 py-12" role="alert">
        <p className={TEXT_SM} style={{ color: 'var(--color-text-secondary)' }}>
          {storeProfileFailureMessage(storeMode.status)}
        </p>
      </div>
    );
  } else if (storeMode.salesMode === 'round_direct') {
    content = <RoundDirectCategory products={products} {...saleRounds} />;
  }

  // 예전 판매 방식의 카테고리 화면은 배치를 그대로 둔다. 판매 방식을 알기 전에는 운영 방식인 회차 화면으로 본다(홈과 같다).
  if (storeMode.status === 'ready' && storeMode.salesMode !== 'round_direct') {
    return (
      <div className="mx-auto max-w-[720px] px-4 pb-24">
        <div className="pt-5 pb-4">
          {/* 화면 제목은 h1, 구역 제목은 h2다(모양은 그대로). */}
          <h1
            className="m-0 text-[22px] leading-[1.4]"
            style={{ fontWeight: 'var(--fw-bold)', color: 'var(--color-text)' }}
          >
            상품
          </h1>
        </div>
        <div>{content}</div>
      </div>
    );
  }

  return (
    <div data-pc-layout="wide">
      <div className="hidden pc:block">
        <SiteHeader current="/category" />
      </div>
      <div className="mx-auto max-w-[1280px] px-5 pb-24 pc:px-14 pc:pb-14">
        <h1
          className="m-0 pt-6 pb-5 text-[34px] leading-[1.26] pc:pt-5 pc:pb-7 pc:text-[42px]"
          style={ROUND_TITLE_STYLE}
        >
          상품
        </h1>
        {content}
      </div>
    </div>
  );
}
