'use client';

import { Progress } from '@greenhub/ui/components/progress';
import Link from 'next/link';
import { getGroupBuyStatus, type Product } from '@greenhub/shared';
import ProductPhoto from '@/components/ProductPhoto';
import { TITLE_STYLE } from '@/components/PageFrame';
import { dogamLabel } from '@/lib/dogam-label';
import type { SearchOffer } from '@/lib/search-offer';

interface ProductCardProps {
  product: Product;
  /** 회차로만 파는 상품의 이번 회차 가격과 상태. 없으면 예전 판매 방식이라 상품 가격을 쓴다. */
  offer?: SearchOffer;
}

const categoryLabels: Record<string, string> = {
  cut_flower: '절화',
  orchid: '난',
  foliage: '관엽',
};

// 검색 결과와 예전 판매 방식 목록의 상품 카드. 회차 상품 타일(RoundTile)과 같은 사진·명조 이름을 쓴다.
const CARD_LINK =
  'relative block text-ui-ink no-underline touch-manipulation [-webkit-tap-highlight-color:transparent]';

export default function ProductCard({ product, offer }: ProductCardProps) {
  return (
    <Link
      href={offer?.kind === 'listed' ? offer.href : `/products/${product.id}`}
      className={CARD_LINK}
      style={{
        display: 'block',
        textDecoration: 'none',
      }}
    >
      <ProductPhoto
        src={product.images?.[0]}
        alt={product.name}
        size="row"
        className="pc:[--photo-ratio:1]"
        sizes="(min-width: 1024px) 280px, 50vw"
      />

      <div className="pt-2">
        <div style={{ display: 'flex', gap: 4, marginBottom: 4, flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: 'var(--font-size-sm)',
              fontWeight: 'var(--fw-bold)',
              color: 'var(--color-text)',
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius-sm)',
              padding: '1px 8px',
            }}
          >
            {categoryLabels[product.category] ?? product.category}
          </span>
          {product.saleType === 'group' && (
            <span
              style={{
                fontSize: 'var(--font-size-sm)',
                fontWeight: 'var(--fw-bold)',
                color: 'var(--color-primary-dark)',
                background: 'var(--color-primary-surface)',
                borderRadius: 'var(--radius-sm)',
                padding: '1px 8px',
              }}
            >
              공동구매
            </span>
          )}
        </div>
        <p
          style={{
            ...TITLE_STYLE,
            fontSize: 18,
            lineHeight: 1.4,
            margin: 0,
            overflow: 'hidden',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
          }}
        >
          {product.name}
        </p>
        {offer?.kind === 'absent' ? (
          <p className="m-0 mt-1" style={{ color: 'var(--color-text-secondary)' }}>
            이번 회차에 없어요
          </p>
        ) : (
          <p
            style={{
              // 가격은 회차 타일과 같은 값이다(16px 굵게, 숫자 자리 맞춤).
              fontSize: 'var(--font-size-md)',
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 'var(--fw-extrabold)',
              color: 'var(--color-text)',
              marginTop: 4,
              marginBottom: 0,
            }}
          >
            {(offer?.price ?? product.price).toLocaleString()}원
            {offer?.label && (
              <span style={{ color: 'var(--color-text-secondary)' }}>
                {'\u00a0· '}
                {offer.label}
              </span>
            )}
          </p>
        )}
        {(() => {
          const label = dogamLabel(product);
          // 도감 라벨은 두 줄까지 낱말 단위로 보인다(회차 타일과 같다, 2026-11-26 사용자 결정).
          // 화면을 200% 확대해 아주 좁아지면 두 줄에 거의 담기지 않으므로 끝까지 보인다.
          return label ? (
            <p
              className="line-clamp-2 [word-break:keep-all] max-[300px]:line-clamp-none"
              style={{
                fontSize: 'var(--font-size-xs)',
                fontWeight: 'var(--fw-bold)',
                lineHeight: 1.4,
                color: 'var(--color-text-secondary)',
                marginTop: 4,
                marginBottom: 0,
              }}
            >
              {label}
            </p>
          ) : null;
        })()}
        {(() => {
          const colors = product.selection?.colors ?? product.colors ?? [];
          return colors.length > 0 ? (
            <p
              style={{
                fontSize: 'var(--font-size-sm)',
                color: 'var(--color-text-secondary)',
                marginTop: 4,
                marginBottom: 0,
                overflowWrap: 'anywhere',
              }}
            >
              {colors.slice(0, 3).join(' · ')}
              {colors.length > 3 && ` +${colors.length - 3}`}
            </p>
          ) : null;
        })()}
        {product.saleType === 'group' &&
          product.groupSummary &&
          (() => {
            const { currentQuantity, targetQuantity } = product.groupSummary;
            const pct = Math.min((currentQuantity / targetQuantity) * 100, 100);
            const status = getGroupBuyStatus(product.groupSummary);
            const done = status !== 'open';
            const statusLabel =
              status === 'full'
                ? '모집 완료'
                : status === 'expired'
                  ? '모집 마감'
                  : status === 'unavailable'
                    ? '판매 준비 중'
                    : `${currentQuantity}/${targetQuantity}개 모집 중`;
            return (
              <>
                <Progress value={pct} className="mt-1.5 h-[5px] rounded-sm" />
                <p
                  style={{
                    fontSize: 'var(--font-size-sm)',
                    color: done ? 'var(--color-text-secondary)' : 'var(--color-primary-dark)',
                    marginTop: 2,
                    marginBottom: 0,
                    fontWeight: 'var(--fw-bold)',
                  }}
                >
                  {statusLabel}
                </p>
              </>
            );
          })()}
      </div>
    </Link>
  );
}
