'use client';

import type { Product, SaleRoundItem } from '@greenhub/shared';
import { useProductReviews } from '@/hooks/useBenchmark';
import { previousRoundDropLabel, priceDropFromPreviousRound } from '@/lib/benchmark-format';
import { isFeatureOn } from '@/lib/features';

// 상세 회차 가격 아래 지난 회차 대비 가격(card-discount)과 별점 요약(reviews).
export default function PanelExtras({ product, item }: { product: Product; item: SaleRoundItem }) {
  const { reviews } = useProductReviews(product.id, isFeatureOn('reviews'));
  const drop = isFeatureOn('card-discount')
    ? priceDropFromPreviousRound(item.previousRoundPrice, item.roundPrice)
    : null;
  const summary = reviews?.summary;
  if (!drop && !(summary && summary.count > 0)) return null;
  return (
    <div className="flex flex-wrap items-center justify-start gap-2.5 pt-3">
      {drop && (
        <p
          className="m-0 p-0 text-sm"
          style={{ fontWeight: 800, color: 'var(--color-primary-dark)' }}
        >
          {previousRoundDropLabel(drop)}
        </p>
      )}
      {summary && summary.count > 0 && (
        <a
          href="#reviews-title"
          className="inline-flex min-h-11 items-center gap-1"
          style={{ color: 'var(--color-text)', fontSize: 'var(--font-size-sm)', fontWeight: 700 }}
        >
          <span aria-hidden style={{ color: 'var(--color-primary)' }}>
            ★
          </span>{' '}
          {summary.average.toFixed(1)} · 후기 {summary.count}
        </a>
      )}
    </div>
  );
}
