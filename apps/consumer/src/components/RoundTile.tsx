'use client';

import type { SaleRoundItem } from '@greenhub/shared';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import ArchPhoto, { PhotoPending } from '@/components/ArchPhoto';
import ResilientImage from '@/components/ResilientImage';
import type { PublicSaleRound } from '@/hooks/useSaleRounds';
import { dogamTileLabel } from '@/lib/dogam-label';
import { isFeatureOn } from '@/lib/features';
import { splitRoundItems } from '@/lib/round-items';
import { canQuickAdd } from '@/lib/round-quick-add';
import {
  CardDiscount,
  CardMeta,
  CardSellerLine,
  CardWishButton,
  useBenchmarkCard,
} from './benchmark/CardExtras';

// 회차 상품 타일(ui-redesign-plan.md §3.3). 홈·상품 탭이 함께 쓴다.
// - 두 줄(PC 홈은 네 줄, 타일이 3개 이하이면 세 줄)로 놓는 아치 사진, 그 아래에 이름 → 가격(+ 남은 수량) → 도감 라벨.
// - 품절과 열린 회차 안의 판매 종료 상품은 타일에서 빼 아래 한 줄 목록으로 모은다(lib/round-items).
//   지난 회차는 회차 전체가 끝난 기록이라 그대로 타일에 둔다.

const TILE_GRID = 'grid grid-cols-2 gap-x-3.5 gap-y-[26px] home-wide:gap-x-6 home-wide:gap-y-9';
const FEW_TILES = 3;

/** 타일 수에 맞는 그리드. PC 홈에서 타일이 적을 때 오른쪽이 크게 비지 않게 세 줄로 놓는다. */
export function tileGridClass(count: number) {
  return `${TILE_GRID} ${count <= FEW_TILES ? 'home-wide:grid-cols-3' : 'home-wide:grid-cols-4'}`;
}

const NARROW_SIZES = '(max-width: 430px) 50vw, 192px';

/** 타일 사진의 실제 폭. PC에서 넓게 놓는 곳은 홈뿐이고, 상품 탭은 PC에서도 휴대폰 폭 틀 안이다. */
function tileSizes(count: number, wide: boolean) {
  if (!wide) return NARROW_SIZES;
  return count <= FEW_TILES
    ? `(min-width: 1280px) 374px, (min-width: 1024px) 30vw, ${NARROW_SIZES}`
    : `(min-width: 1280px) 274px, (min-width: 1024px) 22vw, ${NARROW_SIZES}`;
}

function roundItemHref(item: SaleRoundItem, round: PublicSaleRound) {
  return `/products/${encodeURIComponent(item.productId)}?round=${encodeURIComponent(round.id)}`;
}

const smallLabel = {
  fontSize: 'var(--font-size-xs)',
  fontWeight: 'var(--fw-bold)',
  lineHeight: 1.4,
} as const;

/** 가격 줄 오른쪽 "n개 남음"(demand-signals, 1~5개). 본문 색 굵은 글자(문제 상태가 아니므로 빨강을 쓰지 않는다). */
function LowStock({ item, isPast }: { item: SaleRoundItem; isPast: boolean }) {
  const remaining =
    isFeatureOn('demand-signals') && !isPast ? item.demand?.remainingQuantity : undefined;
  if (typeof remaining !== 'number' || remaining <= 0 || remaining > 5) return null;
  return (
    <span
      style={{
        ...smallLabel,
        color: 'var(--color-text)',
        flexShrink: 0,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {remaining}개 남음
    </span>
  );
}

function DogamLabel({ productId }: { productId: string }) {
  const product = useBenchmarkCard()?.productsById.get(productId);
  const label = dogamTileLabel(product);
  if (!label) return null;
  return (
    // 최대 3개뿐이라 줄 수를 막지 않는다. 막으면 좁은 폭에서 높이·관리가 "…"로 잘린다(2026-11-26 사용자 결정).
    <p
      className="m-0 p-0 text-[14px] leading-[1.45] [word-break:keep-all]"
      style={{ color: 'var(--color-text-secondary)' }}
    >
      {label}
    </p>
  );
}

function RoundTile({
  item,
  round,
  isPast,
  sizes,
  ariaLabel,
  onQuickAdd,
}: {
  item: SaleRoundItem;
  round: PublicSaleRound;
  isPast: boolean;
  sizes: string;
  ariaLabel?: string;
  onQuickAdd?: (item: SaleRoundItem) => void;
}) {
  const quickAdd = onQuickAdd && canQuickAdd(item, round.status, isPast) ? onQuickAdd : null;

  return (
    <div className="relative min-w-0 home-wide:[--arch:0.945]">
      <Link
        href={roundItemHref(item, round)}
        aria-label={ariaLabel}
        className="block min-w-0"
        style={{ color: 'inherit', textDecoration: 'none' }}
      >
        <ArchPhoto
          src={item.productImageUrlSnapshot}
          alt={item.productNameSnapshot}
          sizes={sizes}
          dimmed={isPast}
        />
        <CardSellerLine />
        <p
          className={`m-0 line-clamp-2 text-ellipsis p-0 text-[18px] leading-[1.4] ${isFeatureOn('seller-store') ? 'mt-0.5' : 'mt-2.5'}`}
          style={{
            color: 'var(--color-text)',
            fontFamily: 'var(--font-title)',
            fontWeight: 'var(--fw-bold)',
            letterSpacing: '-0.03em',
          }}
        >
          {item.productNameSnapshot}
        </p>
        <div className="flex flex-row flex-wrap items-baseline justify-between gap-x-2">
          <p
            className="m-0 p-0"
            style={{
              color: 'var(--color-text)',
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 'var(--fw-bold)',
            }}
          >
            {item.roundPrice.toLocaleString()}원
          </p>
          <LowStock item={item} isPast={isPast} />
        </div>
        <CardDiscount item={item} />
        <DogamLabel productId={item.productId} />
        <CardMeta item={item} isPast={isPast} showLowStock={false} />
      </Link>
      {/* 사진 위에 찜·담기 버튼을 겹친다(링크 안에 버튼을 넣지 않기 위해 형제로 둔다). */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0"
        style={{ aspectRatio: 'var(--arch, 0.786)' }}
      >
        <CardWishButton
          productId={item.productId}
          roundId={round.id}
          name={item.productNameSnapshot}
        />
        {quickAdd && (
          <button
            type="button"
            aria-label={`${item.productNameSnapshot} 장바구니에 담기`}
            onClick={() => quickAdd(item)}
            className="pointer-events-auto absolute right-2 bottom-2 flex size-11 cursor-pointer items-center justify-center border-0 p-0 active:opacity-80"
            style={{
              background: 'var(--color-primary)',
              borderRadius: 'var(--radius-full)',
              color: 'var(--primary-foreground)',
            }}
          >
            <Plus size={22} strokeWidth={1.9} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/** 그리드 아래 한 줄: 작은 그림 · "품절 · 상품명 · 가격" · "다음 회차에 다시 올라와요". */
function UnavailableRow({
  item,
  round,
  label,
}: {
  item: SaleRoundItem;
  round: PublicSaleRound;
  label: string;
}) {
  const thumbPending = <PhotoPending caption={false} drawingClassName="h-4/5 w-auto" />;
  return (
    <li>
      <Link
        href={roundItemHref(item, round)}
        className="flex min-h-11 flex-row items-center gap-3"
        style={{ color: 'inherit', textDecoration: 'none' }}
      >
        <span
          className="relative shrink-0 overflow-hidden"
          style={{
            width: 44,
            height: 44,
            borderRadius: 'var(--radius-tag)',
            background: 'var(--color-apricot)',
            opacity: 0.6,
          }}
        >
          {item.productImageUrlSnapshot ? (
            <ResilientImage
              fill
              src={item.productImageUrlSnapshot}
              fallback={thumbPending}
              alt=""
              sizes="44px"
              style={{ objectFit: 'cover' }}
            />
          ) : (
            thumbPending
          )}
        </span>
        <span className="flex min-w-0 flex-col">
          <span
            className="truncate"
            style={{
              color: 'var(--color-text-secondary)',
              fontSize: 'var(--font-size-sm)',
              fontVariantNumeric: 'tabular-nums',
              lineHeight: 1.45,
            }}
          >
            <span style={{ color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}>
              {label}
            </span>
            {' · '}
            {item.productNameSnapshot}
            {' · '}
            {item.roundPrice.toLocaleString()}원
          </span>
          <span
            style={{
              color: 'var(--color-text-secondary)',
              fontSize: 'var(--font-size-sm)',
              lineHeight: 1.45,
            }}
          >
            다음 회차에 다시 올라와요
          </span>
        </span>
      </Link>
    </li>
  );
}

export default function RoundTileGrid({
  items,
  round,
  isPast = false,
  wide = false,
  tileLabel,
  onQuickAdd,
}: {
  items: SaleRoundItem[];
  round: PublicSaleRound;
  isPast?: boolean;
  /** PC에서 본문 폭으로 넓게 놓는 화면(회차 홈)인지. 사진 크기 계산에만 쓴다. */
  wide?: boolean;
  /** 타일 링크의 접근 이름. 없으면 링크 안 글자로 읽는다. */
  tileLabel?: (item: SaleRoundItem) => string | undefined;
  onQuickAdd?: (item: SaleRoundItem) => void;
}) {
  const { tiles, unavailable } = splitRoundItems(items, round, isPast);

  return (
    <>
      {tiles.length > 0 && (
        <div className={tileGridClass(tiles.length)}>
          {tiles.map((item) => (
            <RoundTile
              key={item.id}
              item={item}
              round={round}
              isPast={isPast}
              sizes={tileSizes(tiles.length, wide)}
              ariaLabel={tileLabel?.(item)}
              onQuickAdd={onQuickAdd}
            />
          ))}
        </div>
      )}
      {unavailable.length > 0 && (
        <ul className={`m-0 flex list-none flex-col gap-2 p-0 ${tiles.length > 0 ? 'mt-6' : ''}`}>
          {unavailable.map(({ item, label }) => (
            <UnavailableRow key={item.id} item={item} round={round} label={label} />
          ))}
        </ul>
      )}
    </>
  );
}
