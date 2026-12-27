'use client';

import {
  PRODUCT_NOTICE_FIELDS,
  type Product,
  resolveProductNotice,
  type SaleRoundItem,
  type StorePublicProfile,
} from '@greenhub/shared';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { LoadFailure } from '@/components/LoadState';
import { useProductReviews } from '@/hooks/useBenchmark';
import { useProducts } from '@/hooks/useProducts';
import type { PublicSaleRound } from '@/hooks/useSaleRounds';
import { isFeatureOn } from '@/lib/features';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';
import { ReviewPhotoStrip } from './ReviewPhotos';

// 상품 상세의 벤치마킹 비교 기능 묶음(품질 보장·후기·비슷한 꽃). 꽃 소개 뒤에 두고,
// 각 칸은 기능 토글이 켜져 있고 보여줄 값이 있을 때만 그린다.
// 상품정보제공고시(ProductNoticeSection)는 법정 표시라 토글과 상관없이 상세가 따로 그린다.

const sectionTitle = {
  color: 'var(--color-text)',
  fontFamily: 'var(--font-title)',
  fontSize: 21,
  fontWeight: 'var(--fw-bold)',
  letterSpacing: '-0.03em',
  lineHeight: 1.4,
  margin: 0,
} as const;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} style={sectionTitle}>
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map(([label, value]) => (
        <div
          key={label}
          style={{
            borderBottom: '1px solid var(--color-border)',
            display: 'flex',
            justifyContent: 'space-between',
            paddingBottom: 6,
          }}
        >
          <p
            className="m-0 p-0 text-sm font-normal"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {label}
          </p>
          <p className="m-0 p-0 text-sm" style={{ fontWeight: 700 }}>
            {value}
          </p>
        </div>
      ))}
    </div>
  );
}

function Stars({ value }: { value: number }) {
  const full = Math.round(value);
  return (
    <span
      role="img"
      aria-label={`별점 ${value.toFixed(1)}점`}
      style={{ color: 'var(--color-primary)', letterSpacing: 1 }}
    >
      {'★'.repeat(full)}
      <span style={{ color: 'var(--color-border)' }}>{'★'.repeat(5 - full)}</span>
    </span>
  );
}

/** 후기. 하나도 없으면 다른 빈 구역처럼 빼고, 읽지 못했으면 읽지 못했다고 쓴다. */
function ReviewsSection({ productId }: { productId: string }) {
  const { reviews, load } = useProductReviews(productId, isFeatureOn('reviews'));
  const [expanded, setExpanded] = useState(false);
  if (load.error) {
    return (
      <Section id="reviews-title" title="후기">
        <LoadFailure message={load.error} onRetry={load.refetch} className="py-4" />
      </Section>
    );
  }
  if (!isFeatureOn('reviews') || !reviews || reviews.summary.count === 0) return null;
  const shown = expanded ? reviews.items : reviews.items.slice(0, 3);
  return (
    <Section id="reviews-title" title={`후기 ${reviews.summary.count}`}>
      <div className="flex flex-col gap-4">
        <p className="m-0 p-0 text-lg" style={{ fontWeight: 800 }}>
          <Stars value={reviews.summary.average} /> {reviews.summary.average.toFixed(1)}
        </p>
        {shown.map((review) => (
          <div
            key={review.id}
            style={{ borderBottom: '1px solid var(--color-border)', paddingBottom: 12 }}
          >
            <p className="m-0 p-0 text-sm" style={{ fontWeight: 700 }}>
              <Stars value={review.rating} /> {review.authorName}
              <span
                className="m-0 p-0 text-sm"
                style={{ fontWeight: 400, color: 'var(--color-text-secondary)' }}
              >
                {' '}
                · {review.createdAt.slice(0, 10).replace(/-/g, '.')}
              </span>
            </p>
            <p className="m-0 mt-1 p-0 text-sm font-normal" style={{ whiteSpace: 'pre-line' }}>
              {review.text}
            </p>
            <ReviewPhotoStrip urls={review.photoUrls} label={`${review.authorName} 후기`} />
          </div>
        ))}
        {reviews.items.length > 3 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            style={{
              background: 'var(--secondary)',
              border: 0,
              borderRadius: 'var(--radius)',
              color: 'var(--secondary-foreground)',
              cursor: 'pointer',
              fontSize: 'var(--font-size-sm)',
              fontWeight: 700,
              minHeight: 'var(--touch-target)',
            }}
          >
            {expanded ? '접기' : `후기 ${reviews.items.length - 3}개 더 보기`}
          </button>
        )}
      </div>
    </Section>
  );
}

/** 상품정보제공고시("기타 재화"). 접힌 채로 그리고, 판매자가 비운 칸은 기본값으로 채운다. 기본값도 없으면 줄을 뺀다. */
export function ProductNoticeSection({
  product,
  storeName,
}: {
  product: Pick<Product, 'name' | 'notice'> & Partial<Pick<Product, 'category'>>;
  storeName: string | null;
}) {
  const notice = resolveProductNotice(product.notice, {
    itemName: product.name,
    category: product.category,
    producer: storeName?.trim() || PUBLIC_BUSINESS_INFO.businessName,
    csPhone: PUBLIC_BUSINESS_INFO.phone,
  });
  return (
    <section
      aria-labelledby="notice-title"
      style={{ borderTop: 'var(--border)', borderBottom: 'var(--border)' }}
    >
      <details>
        <summary className="cursor-pointer py-3.5">
          <h2 id="notice-title" style={{ ...sectionTitle, display: 'inline', fontSize: 18 }}>
            상품 정보 고시
          </h2>
        </summary>
        <div className="pb-4">
          <Rows
            rows={PRODUCT_NOTICE_FIELDS.filter((field) => notice[field.key]).map((field) => [
              field.label,
              notice[field.key],
            ])}
          />
        </div>
      </details>
    </section>
  );
}

function Recommendations({ product, round }: { product: Product; round: PublicSaleRound }) {
  const { products } = useProducts();
  const byId = new Map<string, Product>(products.map((p: Product) => [p.id, p]));
  const sameCare = (other: Product | undefined) =>
    !!other &&
    ((product.light && other.light === product.light) ||
      (product.selection?.careLevel && other.selection?.careLevel === product.selection.careLevel));
  const candidates = round.items
    .filter((item) => item.productId !== product.id && item.status !== 'HIDDEN')
    .sort(
      (a, b) => Number(sameCare(byId.get(b.productId))) - Number(sameCare(byId.get(a.productId))),
    )
    .slice(0, 4);
  if (candidates.length === 0) return null;
  return (
    <Section id="recommend-title" title="이번 회차 비슷한 꽃">
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        {candidates.map((item: SaleRoundItem) => (
          <Link
            key={item.id}
            href={`/products/${encodeURIComponent(item.productId)}?round=${encodeURIComponent(round.id)}`}
            style={{
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius)',
              color: 'inherit',
              padding: 12,
              textDecoration: 'none',
            }}
          >
            <p className="m-0 line-clamp-2 p-0 text-sm text-ellipsis" style={{ fontWeight: 700 }}>
              {item.productNameSnapshot}
            </p>
            <p className="m-0 mt-0.5 p-0 text-sm" style={{ fontWeight: 800 }}>
              {item.roundPrice.toLocaleString()}원
            </p>
            {sameCare(byId.get(item.productId)) && (
              <p
                className="m-0 mt-0.5 p-0 text-sm"
                style={{ fontWeight: 700, color: 'var(--color-primary-dark)' }}
              >
                같은 관리 조건
              </p>
            )}
          </Link>
        ))}
      </div>
    </Section>
  );
}

export default function DetailExtras({
  product,
  round,
  store,
}: {
  product: Product;
  round: PublicSaleRound | null;
  store: StorePublicProfile | null;
}) {
  const guarantee =
    isFeatureOn('quality-guarantee') && product.guaranteed && store?.guarantee?.enabled
      ? store.guarantee
      : null;

  return (
    <div className="flex flex-col gap-[34px] pt-[34px] empty:hidden">
      {guarantee && (
        <section
          aria-labelledby="guarantee-title"
          className="p-4"
          style={{ background: 'var(--color-primary-surface)', borderRadius: 'var(--radius)' }}
        >
          <h2 id="guarantee-title" style={{ ...sectionTitle, color: 'var(--color-primary-dark)' }}>
            {guarantee.title}
          </h2>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {guarantee.terms.map((term) => (
              <li key={term} style={{ fontSize: 'var(--font-size-sm)', lineHeight: 1.6 }}>
                {term}
              </li>
            ))}
          </ul>
          <Link
            href="/guarantee"
            style={{
              color: 'var(--color-primary-dark)',
              fontSize: 'var(--font-size-sm)',
              fontWeight: 700,
            }}
          >
            보장 상품 모아보기 →
          </Link>
        </section>
      )}

      <ReviewsSection productId={product.id} />

      {isFeatureOn('recommendations') && round && (
        <Recommendations product={product} round={round} />
      )}
    </div>
  );
}
