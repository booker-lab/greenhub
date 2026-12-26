'use client';

import type { SaleRoundItem } from '@greenhub/shared';
import { LoaderCircle, Plus } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import ProductPhoto, { PhotoPending } from '@/components/ProductPhoto';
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
// - 두 칸(PC 넓은 화면은 네 칸)으로 놓는 사진, 그 아래에 이름 → 가격(+ 남은 수량) → 도감 라벨.
// - 품절과 열린 회차 안의 판매 종료 상품은 타일에서 빼 아래 한 줄 목록으로 모은다(lib/round-items).
//   지난 회차는 회차 전체가 끝난 기록이라 그대로 타일에 둔다.
// - PC에서 타일이 3개 이하이면 타일을 키우지 않고, 남는 오른쪽 칸에 그 목록과 화면이 준 내용(홈 안내 상자)을 놓는다.

const TILE_GRID = 'grid grid-cols-2 gap-x-3.5 gap-y-[26px] pc:gap-x-6 pc:gap-y-9';
export const FULL_TILE_GRID = `${TILE_GRID} pc:grid-cols-4`;

/** 타일 사진의 실제 폭. */
const TILE_SIZES =
  '(min-width: 1280px) 274px, (min-width: 1024px) 22vw, (max-width: 430px) 50vw, 192px';

/** PC에서 타일이 적은 줄: 타일은 네 칸 기준 폭을 지키고 나머지 칸을 오른쪽 단이 쓴다. */
const FEW_TILES: Partial<Record<number, { tiles: string; aside: string }>> = {
  1: { tiles: 'pc:col-span-1 pc:grid-cols-1', aside: 'pc:col-span-3' },
  2: { tiles: 'pc:col-span-2 pc:grid-cols-2', aside: 'pc:col-span-2' },
  3: { tiles: 'pc:col-span-3 pc:grid-cols-3', aside: 'pc:col-span-1' },
};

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
      {/* 가운뎃점은 앞 낱말에 붙여 줄이 바뀔 때 다음 줄 맨 앞에 오지 않게 한다. */}
      {label.replaceAll(' · ', '\u00a0· ')}
    </p>
  );
}

function RoundTile({
  item,
  round,
  isPast,
  ariaLabel,
  onQuickAdd,
  quickAddPending = false,
}: {
  item: SaleRoundItem;
  round: PublicSaleRound;
  isPast: boolean;
  ariaLabel?: string;
  onQuickAdd?: (item: SaleRoundItem) => void;
  quickAddPending?: boolean;
}) {
  const quickAdd = onQuickAdd && canQuickAdd(item, round.status, isPast) ? onQuickAdd : null;

  return (
    <div className="relative min-w-0 pc:[--photo-ratio:1]">
      <Link
        href={roundItemHref(item, round)}
        aria-label={ariaLabel}
        className="block min-w-0"
        style={{ color: 'inherit', textDecoration: 'none' }}
      >
        <ProductPhoto
          src={item.productImageUrlSnapshot}
          alt={item.productNameSnapshot}
          sizes={TILE_SIZES}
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
        style={{ aspectRatio: 'var(--photo-ratio, 0.786)' }}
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
            // 처리하는 동안 다시 누른 것은 useQuickAdd가 받지 않는다. 초점을 잃지 않게 disabled는 쓰지 않는다.
            aria-disabled={quickAddPending || undefined}
            onClick={() => quickAdd(item)}
            className="pointer-events-auto absolute right-2 bottom-2 flex size-11 cursor-pointer items-center justify-center border-0 p-0 active:opacity-80 aria-disabled:cursor-default"
            style={{
              background: 'var(--color-primary)',
              borderRadius: 'var(--radius-full)',
              color: 'var(--primary-foreground)',
            }}
          >
            {quickAddPending ? (
              <LoaderCircle
                size={22}
                strokeWidth={1.9}
                aria-hidden
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <Plus size={22} strokeWidth={1.9} aria-hidden />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

/** 그리드 아래 한 줄: 작은 그림 · "품절 · 상품명 · 가격" · 지금 살 수 없는 까닭. 다시 올라온다고 약속하지 않는다. */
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
            borderRadius: 'var(--photo-radius-sm)',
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
            // 큰 글자나 좁은 화면에서 끝의 가격이 잘리지 않게 줄을 나눈다.
            className="[overflow-wrap:anywhere]"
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
            {label === '품절' ? '지금은 품절이에요' : '이번 회차 판매가 끝났어요'}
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
  tileLabel,
  onQuickAdd,
  quickAddPendingIds,
  after,
}: {
  items: SaleRoundItem[];
  round: PublicSaleRound;
  isPast?: boolean;
  /** 타일 링크의 접근 이름. 없으면 링크 안 글자로 읽는다. */
  tileLabel?: (item: SaleRoundItem) => string | undefined;
  onQuickAdd?: (item: SaleRoundItem) => void;
  /** 담는 중인 회차 상품. 그 버튼에 도는 원을 보인다. */
  quickAddPendingIds?: ReadonlySet<string>;
  /** 품절 목록 다음에 놓을 내용(홈 안내 상자). PC에서 타일이 적으면 오른쪽 빈 칸에 들어간다. */
  after?: ReactNode;
}) {
  const { tiles, unavailable } = splitRoundItems(items, round, isPast);
  const few = FEW_TILES[tiles.length];

  const grid = tiles.length > 0 && (
    <div className={few ? `${TILE_GRID} ${few.tiles}` : FULL_TILE_GRID}>
      {tiles.map((item) => (
        <RoundTile
          key={item.id}
          item={item}
          round={round}
          isPast={isPast}
          ariaLabel={tileLabel?.(item)}
          onQuickAdd={onQuickAdd}
          quickAddPending={quickAddPendingIds?.has(item.id)}
        />
      ))}
    </div>
  );
  const rest = (
    <>
      {unavailable.length > 0 && (
        <ul className={`m-0 flex list-none flex-col gap-2 p-0 ${tiles.length > 0 ? 'mt-6' : ''}`}>
          {unavailable.map(({ item, label }) => (
            <UnavailableRow key={item.id} item={item} round={round} label={label} />
          ))}
        </ul>
      )}
      {after}
    </>
  );

  if (!few) {
    return (
      <>
        {grid}
        {rest}
      </>
    );
  }
  return (
    <div className="pc:grid pc:grid-cols-4 pc:gap-x-6">
      {grid}
      <div className={`pc:flex pc:flex-col pc:gap-6 pc:[&>*]:mt-0 ${few.aside}`}>{rest}</div>
    </div>
  );
}
