'use client';

import type { Product, SaleRoundItem, SalesMode, Variety } from '@greenhub/shared';
import { normalizeSalesMode } from '@greenhub/shared';
import Link from 'next/link';
import { notFound, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Button, ButtonLink } from '@/components/Button';
import { LoadFailureBody } from '@/components/LoadState';
import ProductTopBar from '@/components/ProductTopBar';
import { useAutoRetry } from '@/hooks/useAutoRetry';
import {
  loadPublicSaleRoundsState,
  type PublicSaleRound,
  saleRoundsErrorMessage,
  usePublicSaleRound,
  useSaleRounds,
} from '@/hooks/useSaleRounds';
import { captureAcquisition } from '@/lib/acquisition';
import { getApiBaseUrl } from '@/lib/api-base-url';
import { findSellingRound, isRoundEnded, productSellingNotice } from '@/lib/ended-round';
import { classifyStoreProfileFailure, fetchPublicStoreProfile } from '@/lib/public-store-profile';
import { type RoundProductState, resolveRoundProductAvailability } from '@/lib/round-product-state';
import { roundProductHref } from '@/lib/round-quick-add';
import ProductActions from './_components/ProductActions';
import ProductImages from './_components/ProductImages';
import ProductInfo from './_components/ProductInfo';
import RoundDetailFrame, {
  RoundDetailLayout,
  RoundDetailNotice,
  RoundDetailSkeleton,
} from './_components/RoundDetailFrame';
import {
  CareGuide,
  FlowerIntro,
  PickCriteria,
  SizeDetail,
  SizeFacts,
} from './_components/RoundDetailSections';
import RoundProductDetail from './_components/RoundProductDetail';
import RoundProductPhotos from './_components/RoundProductPhotos';
import type { SellingNow } from './_components/SellingNowCard';
import { resolveDetailPhotos } from './_lib/detail-photos';
import { resolveProductDetailSections } from './_lib/product-detail-sections';
import type { ProductLoadHint } from './product-server';

const API_URL = getApiBaseUrl();
const MAX_ROUND_ID_LENGTH = 128;
const UNSAFE_ROUND_ID_CHARACTERS = '/?#\\';

type DetailState =
  | { status: 'loading' }
  | { status: 'ready'; product: Product; variety: Variety | null }
  | { status: 'not_found' }
  | { status: 'error' };

type StoreModeState =
  | { status: 'loading'; storeId: string | null; salesMode: 'legacy' }
  | { status: 'ready'; storeId: string; salesMode: SalesMode }
  | { status: 'error' | 'unavailable'; storeId: string | null; salesMode: 'legacy' };

interface RoundProduct {
  round: PublicSaleRound;
  item: SaleRoundItem;
  state: RoundProductState;
  isPurchasable: boolean;
}

interface ProductDetailClientProps {
  id: string;
  hint: ProductLoadHint | null;
}

// 주소의 round 값(searchParams.getAll('round')). 정확히 하나일 때만 받는다.
function readRoundId(values: string[]) {
  if (values.length !== 1) return null;
  const value = values[0];
  const trimmed = value.trim();
  const containsUnsafeCharacter = [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || UNSAFE_ROUND_ID_CHARACTERS.includes(character);
  });
  if (
    trimmed !== value ||
    value.length === 0 ||
    value.length > MAX_ROUND_ID_LENGTH ||
    containsUnsafeCharacter
  ) {
    return null;
  }
  return value;
}

async function fetchProduct(id: string, signal: AbortSignal): Promise<Product | null> {
  const response = await fetch(`${API_URL}/products/${encodeURIComponent(id)}`, { signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`상품 조회 오류: ${response.status}`);

  const product = (await response.json()) as Product;
  return product.id === id ? product : null;
}

async function fetchVariety(varietyId: string, signal: AbortSignal): Promise<Variety | null> {
  try {
    const response = await fetch(`${API_URL}/varieties/${encodeURIComponent(varietyId)}`, {
      signal,
    });
    if (!response.ok) return null;
    return (await response.json()) as Variety;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    return null;
  }
}

function useProductDetail(
  id: string,
  hintVarietyId: string | null,
): { detail: DetailState; refetch: () => void } {
  const [detail, setDetail] = useState<DetailState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const refetch = useCallback(() => setAttempt((count) => count + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt는 다시 읽기 신호다.
  useEffect(() => {
    const controller = new AbortController();
    setDetail({ status: 'loading' });
    // 서버가 알려 준 품종을 상품 조회와 함께 읽는다. 최신 상품의 품종이 다르면 그때 다시 읽는다.
    const hintedVariety = hintVarietyId ? fetchVariety(hintVarietyId, controller.signal) : null;
    hintedVariety?.catch(() => {});

    void fetchProduct(id, controller.signal)
      .then(async (product) => {
        if (!product) {
          setDetail({ status: 'not_found' });
          return;
        }
        const variety = !product.varietyId
          ? null
          : product.varietyId === hintVarietyId && hintedVariety
            ? await hintedVariety
            : await fetchVariety(product.varietyId, controller.signal);
        setDetail({ status: 'ready', product, variety });
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          setDetail({ status: 'error' });
        }
      });

    return () => controller.abort();
  }, [id, hintVarietyId, attempt]);

  return { detail, refetch };
}

function useStoreMode(storeId: string | null): StoreModeState & { refetch: () => void } {
  const [storeMode, setStoreMode] = useState<StoreModeState>({
    status: 'loading',
    storeId: null,
    salesMode: 'legacy',
  });
  const [attempt, setAttempt] = useState(0);
  const refetch = useCallback(() => setAttempt((count) => count + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt는 다시 읽기 신호다.
  useEffect(() => {
    if (!storeId) {
      setStoreMode({ status: 'loading', storeId: null, salesMode: 'legacy' });
      return;
    }

    let active = true;
    setStoreMode({ status: 'loading', storeId, salesMode: 'legacy' });

    void fetchPublicStoreProfile(storeId)
      .then((profile) => {
        if (!active) return;
        const value = profile.salesMode;
        if (value !== 'legacy' && value !== 'round_direct') {
          throw new Error('판매 방식 정보가 올바르지 않아요.');
        }
        setStoreMode({
          status: 'ready',
          storeId,
          salesMode: normalizeSalesMode(value),
        });
      })
      .catch((error: unknown) => {
        const status = classifyStoreProfileFailure(error);
        if (active) setStoreMode({ status, storeId, salesMode: 'legacy' });
      });

    return () => {
      active = false;
    };
  }, [storeId, attempt]);

  return { ...storeMode, refetch };
}

function resolveRoundProduct(
  product: Product,
  roundId: string,
  currentRound: PublicSaleRound | null,
  pastRounds: PublicSaleRound[],
): RoundProduct | null {
  const round =
    currentRound?.id === roundId
      ? currentRound
      : pastRounds.find((candidate) => candidate.id === roundId);
  if (!round || round.storeId !== product.storeId) return null;

  const matchingItems = round.items.filter(
    (item) =>
      item.roundId === round.id &&
      item.storeId === product.storeId &&
      item.productId === product.id &&
      item.status !== 'HIDDEN',
  );
  if (matchingItems.length !== 1) return null;

  const item = matchingItems[0];
  // 판매 중이어도 주문 마감 시각이 지난 회차는 장바구니와 같게 판매 마감으로 보고 구매를 막는다.
  return { round, item, ...resolveRoundProductAvailability(round, item, Date.now()) };
}

/**
 * round 없이 들어온 상품 주소(카카오 채널 소식·홈 대표 판매상품 등)는 공개 현재 회차(판매 중·판매 예정)에
 * 이 상품이 실제로 있을 때만 그 회차로 잇는다. 지난 회차·다른 스토어로는 잇지 않고, round가 잘못 지정된
 * 주소에도 임의 기본값을 만들지 않는다(같은 resolveRoundProduct 검증을 쓴다).
 */
function findCurrentRoundIdForProduct(product: Product, currentRound: PublicSaleRound | null) {
  if (!currentRound) return null;
  return resolveRoundProduct(product, currentRound.id, currentRound, []) ? currentRound.id : null;
}

/** 끝난 회차의 상품이 지금 열렸거나 열리거나 자리가 나면 다시 열릴 회차에도 있으면 그 회차. 회차가 끝나지 않았거나 그런 회차가 없으면 null. */
function findSellingNow(
  product: Product,
  ended: RoundProduct,
  rounds: PublicSaleRound[],
): SellingNow | null {
  const now = Date.now();
  if (!isRoundEnded(ended.round, now)) return null;
  const itemIn = (round: PublicSaleRound) => {
    const found = resolveRoundProduct(product, round.id, round, []);
    return found?.state === 'current' || found?.state === 'full' ? found.item : null;
  };
  const round = findSellingRound(rounds, ended.round.id, now, (other) => itemIn(other) !== null);
  const item = round && itemIn(round);
  if (!round || !item) return null;
  return {
    notice: productSellingNotice(round, now),
    price: item.roundPrice === ended.item.roundPrice ? null : item.roundPrice,
    href: roundProductHref(item),
  };
}

// 회차에 없는 상품(카카오 채널·대표 판매상품 링크 등으로 들어옴)은 막다른 안내 대신 사진·이름·품종 설명을
// 보여 주고, 가격·구매 버튼 자리에 이번 주 상품으로 가는 안내를 둔다(회차 가격과 헷갈리지 않게).
function RoundUnavailableProductDetail({
  product,
  variety,
  label,
  message,
}: {
  product: Product;
  variety: Variety | null;
  label: string;
  message: string;
}) {
  const sections = resolveProductDetailSections({ product, variety, roundItem: null });
  const { slides, byKind } = sections.photos;
  return (
    <RoundDetailFrame data-sales-mode="round_direct" data-round-state="unavailable">
      <RoundDetailLayout
        photos={<RoundProductPhotos photos={slides} name={product.name} />}
        summary={
          <>
            <h1
              className="m-0 mt-5 text-[34px] leading-[1.26] pc:mt-0"
              style={{
                color: 'var(--color-text)',
                fontFamily: 'var(--font-title)',
                fontWeight: 'var(--fw-bold)',
                letterSpacing: '-0.03em',
              }}
            >
              {product.name}
            </h1>
            <SizeFacts facts={sections.size.facts} />
            <div className="mt-4 rounded-lg bg-card p-4" role="status" aria-label={label}>
              <p
                className="m-0"
                style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
              >
                {message}
              </p>
              <p className="m-0 mt-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
                회차마다 경매에서 고른 상품이 바뀌어요. 이번 주 판매 상품을 확인해 주세요.
              </p>
              <ButtonLink render={<Link href="/" />} size="lg" className="mt-4 w-full">
                이번 주 상품 보기
              </ButtonLink>
            </div>
          </>
        }
        criteria={
          sections.pickCriteria.length > 0 && (
            <PickCriteria
              criteria={sections.pickCriteria}
              photo={byKind.closeup}
              name={product.name}
            />
          )
        }
      >
        <SizeDetail drawing={sections.size.drawing} photo={byKind.scale} name={product.name} />
        <FlowerIntro flower={sections.flower} photo={byKind.placed} name={product.name} />
        <CareGuide guide={sections.careGuide} />
      </RoundDetailLayout>
    </RoundDetailFrame>
  );
}

// 회차 판매가 아닌 매장(legacy)의 상품 상세. 새 손님 화면으로 바꾸지 않고 예전 배치를 그대로 둔다.
function LegacyProductDetail({ product, variety }: { product: Product; variety: Variety | null }) {
  return (
    <div className="mx-auto max-w-[720px] p-0">
      <ProductTopBar />
      <div
        data-sales-mode="legacy"
        style={{ paddingTop: 'calc(52px + env(safe-area-inset-top))' }}
      >
        <ProductImages images={product.images ?? []} name={product.name} />
        <ProductInfo product={product} variety={variety} />
        <ProductActions product={product} />
      </div>
    </div>
  );
}

function RoundDirectProductDetail({
  product,
  variety,
  photo,
}: {
  product: Product;
  variety: Variety | null;
  photo: string | null;
}) {
  // 상품 화면은 정적으로 만들어지므로 회차 쿼리는 서버가 아니라 브라우저 주소에서 읽는다.
  // 이 화면은 상품·판매 방식 조회가 끝난 뒤에만 그려져 정적 렌더 중에는 쿼리를 읽지 않는다.
  const searchParams = useSearchParams();
  const roundId = readRoundId(searchParams.getAll('round'));
  const saleRounds = useSaleRounds(product.storeId);
  const router = useRouter();
  const pathname = usePathname();
  const roundsSettled = saleRounds.status !== 'loading' && saleRounds.status !== 'error';
  const linkedRoundId =
    !roundId && roundsSettled
      ? findCurrentRoundIdForProduct(product, saleRounds.currentRound)
      : null;
  // 회차 목록은 최근 지난 회차만 담는다. 주소의 회차가 목록에 없으면(예전에 공유된 링크) 그 회차만 따로 읽는다.
  const unlistedRoundId =
    roundId &&
    roundsSettled &&
    saleRounds.currentRound?.id !== roundId &&
    !saleRounds.pastRounds.some((round) => round.id === roundId)
      ? roundId
      : null;
  const unlistedRound = usePublicSaleRound(product.storeId, unlistedRoundId);
  let failedRead: (() => void) | null = null;
  if (saleRounds.status === 'error') failedRead = saleRounds.refetch;
  else if (unlistedRound.status === 'error') failedRead = unlistedRound.refetch;
  const autoRetry = useAutoRetry(failedRead);

  // 연결한 회차를 주소에도 남겨 공유·새로고침 때 같은 회차가 열리게 한다(당근 유입 값 등 다른 쿼리와 #자리는 보존).
  useEffect(() => {
    if (!linkedRoundId) return;
    const query = new URLSearchParams(window.location.search);
    query.set('round', linkedRoundId);
    router.replace(`${pathname}?${query.toString()}${window.location.hash}`, { scroll: false });
  }, [linkedRoundId, pathname, router]);

  if (saleRounds.status === 'loading' || unlistedRound.status === 'loading') {
    return <RoundDetailSkeleton label="판매 회차 불러오는 중" photo={photo} />;
  }
  if (saleRounds.status === 'error') {
    return (
      <RoundDetailNotice label="판매 회차 조회 실패">
        {/* error는 useSaleRounds가 만든 고객 문구다(연결 안내 또는 "판매 회차를 불러오지 못했어요"). */}
        <LoadFailureBody
          message={saleRounds.error ?? saleRoundsErrorMessage(null)}
          onRetry={saleRounds.refetch}
          autoRetry={autoRetry}
        />
      </RoundDetailNotice>
    );
  }

  if (unlistedRound.status === 'error') {
    return (
      <RoundDetailNotice label="판매 회차 조회 실패">
        <LoadFailureBody
          message={unlistedRound.error}
          onRetry={unlistedRound.refetch}
          autoRetry={autoRetry}
        />
      </RoundDetailNotice>
    );
  }

  const effectiveRoundId = roundId ?? linkedRoundId;
  if (!effectiveRoundId) {
    return (
      <RoundUnavailableProductDetail
        product={product}
        variety={variety}
        label="판매 회차 확인 실패"
        message="이번 회차에서 판매하지 않는 상품이에요."
      />
    );
  }

  const roundProduct = resolveRoundProduct(
    product,
    effectiveRoundId,
    saleRounds.currentRound,
    unlistedRound.round ? [...saleRounds.pastRounds, unlistedRound.round] : saleRounds.pastRounds,
  );
  if (!roundProduct) {
    if (saleRounds.isStale) {
      return (
        <RoundDetailNotice label="판매 회차 확인 실패">
          <p className="m-0">{saleRounds.error ?? saleRoundsErrorMessage(null)}</p>
          <p className="m-0">이 상품을 파는 회차를 찾지 못했어요.</p>
          <Button variant="light" onClick={saleRounds.refetch}>
            다시 시도
          </Button>
        </RoundDetailNotice>
      );
    }
    return (
      <RoundUnavailableProductDetail
        product={product}
        variety={variety}
        label="판매 회차 상품 확인 실패"
        message="판매가 끝났거나 이번 회차에 없는 상품이에요."
      />
    );
  }

  let notice: ReactNode = null;
  if (saleRounds.isStale) {
    notice = (
      <div className="mt-5 rounded-lg bg-card p-4 pc:mt-0 pc:mb-5" role="alert">
        <p className="m-0" style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}>
          {saleRounds.error ?? saleRoundsErrorMessage(null)}
        </p>
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          지금은 이전에 불러온 회차 정보를 보여 드려요.
        </p>
        <Button variant="light" size="sm" className="mt-2.5" onClick={saleRounds.refetch}>
          다시 시도
        </Button>
      </div>
    );
  } else if (saleRounds.isRefreshing) {
    notice = (
      <p
        className="m-0 mt-5 text-sm pc:mt-0 pc:mb-5"
        style={{ color: 'var(--color-text-secondary)' }}
        aria-live="polite"
      >
        최신 회차 정보를 확인하는 중...
      </p>
    );
  }

  return (
    <RoundProductDetail
      product={product}
      variety={variety}
      roundProduct={roundProduct}
      sellingNow={findSellingNow(product, roundProduct, saleRounds.rounds)}
      notice={notice}
    />
  );
}

export default function ProductDetailClient({ id, hint }: ProductDetailClientProps) {
  const validHint = hint?.id === id ? hint : null;
  const { detail, refetch: refetchDetail } = useProductDetail(id, validHint?.varietyId ?? null);
  const readyProduct = detail.status === 'ready' ? detail.product : null;
  // 매장 판매 방식도 서버 단서로 상품 조회와 함께 읽는다. 아래에서 최신 상품의 매장과 같은지 다시 확인한다.
  const storeMode = useStoreMode(readyProduct?.storeId ?? validHint?.storeId ?? null);
  const hintStoreId = validHint?.storeId ?? null;
  // 불러오는 자리의 사진도 최신 상품이 오면 그 상품의 첫 사진으로 맞춘다.
  const photo = readyProduct
    ? (resolveDetailPhotos(readyProduct).slides[0]?.src ?? null)
    : (validHint?.photo ?? null);

  // 서버나 신호가 잠깐 끊긴 사이에 연 상품 화면이 저절로 돌아오게, 실패한 조회 하나를 다시 부른다.
  let failedRead: (() => void) | null = null;
  if (detail.status === 'error') failedRead = refetchDetail;
  else if (storeMode.status === 'error') failedRead = storeMode.refetch;
  const autoRetry = useAutoRetry(failedRead);

  useEffect(() => {
    captureAcquisition();
  }, []);

  // 상품·판매 방식 조회가 끝나기를 기다리지 않고 서버 단서의 매장으로 회차 조회를 함께 시작한다.
  // 같은 매장 회차 조회는 잠깐 공유되므로(lib/shared-request) 회차 화면의 useSaleRounds가 이 요청을 그대로 받는다.
  useEffect(() => {
    if (hintStoreId) void loadPublicSaleRoundsState(hintStoreId);
  }, [hintStoreId]);

  if (detail.status === 'not_found') notFound();
  if (detail.status === 'error') {
    return (
      <RoundDetailNotice label="상품 조회 실패">
        <LoadFailureBody
          message="상품 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
          onRetry={refetchDetail}
          autoRetry={autoRetry}
        />
      </RoundDetailNotice>
    );
  }
  if (detail.status !== 'ready' || detail.product.id !== id) {
    return <RoundDetailSkeleton label="상품 정보 불러오는 중" photo={photo} />;
  }

  const { product, variety } = detail;
  if (!product.storeId) {
    return (
      <RoundDetailNotice label="판매 정보 조회 실패">
        <LoadFailureBody
          message="판매 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
          onRetry={refetchDetail}
        />
      </RoundDetailNotice>
    );
  }
  if (storeMode.status !== 'ready' || storeMode.storeId !== product.storeId) {
    // 관리자가 치운 가게의 상품은 없는 상품과 같게 보여 준다(다시 시도해도 같다).
    if (storeMode.status === 'unavailable' && storeMode.storeId === product.storeId) notFound();
    if (storeMode.status === 'error') {
      return (
        <RoundDetailNotice label="판매 정보 조회 실패">
          <LoadFailureBody
            message="판매 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
            onRetry={storeMode.refetch}
            autoRetry={autoRetry}
          />
        </RoundDetailNotice>
      );
    }
    return <RoundDetailSkeleton label="판매 정보 불러오는 중" photo={photo} />;
  }

  if (storeMode.salesMode !== 'round_direct') {
    return <LegacyProductDetail product={product} variety={variety} />;
  }

  return (
    <RoundDirectProductDetail
      key={storeMode.storeId}
      product={product}
      variety={variety}
      photo={photo}
    />
  );
}
