'use client';

import type { SaleRound, SaleRoundItem } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import { useMarketSummaries } from '@/hooks/useMarketPrices';
import { estimatePurchase, formatWon, MARKET_PRICE_SOURCE } from '@/lib/market-price';
import { buildRoundPurchaseList, formatPurchaseReadAt } from '@/lib/round-purchase-list';

// ② 디자인 방향(D2): 그림자 없이 흰 면만 남긴다. 목록 행 사이 선은 유지한다.
const TEXT = 'm-0 p-0 text-base font-normal';

// 회차 구매 목록(경매에서 살 상품별 수량). 수량은 서버 회차 상품 집계를 그대로 쓴다.
// 경매 시세를 연결한 상품은 예상 매입액(상품 1개 예상 매입가 × 수량)을 함께 보여 준다.
export function RoundPurchaseListCard({
  round,
  title = '구매 목록',
  readAt,
}: {
  round: Pick<SaleRound, 'name' | 'counters' | 'storeId'> & { items: SaleRoundItem[] };
  title?: string;
  /** 수량을 서버에서 읽은 시각(ms). */
  readAt: number;
}) {
  const list = buildRoundPurchaseList(round);
  const { data: session } = useSession();
  const { summaries } = useMarketSummaries(
    round.storeId,
    session?.user.accessToken,
    list.lines.map((line) => line.productId),
  );
  const estimate = estimatePurchase(
    list.lines.map((line) => ({ productId: line.productId, quantity: line.orderedQuantity })),
    summaries,
  );
  const hasEstimate = estimate.lines.some((line) => line.unitCost !== null);

  return (
    <div className="block rounded-[16px] bg-card p-4">
      <p className={TEXT} style={{ fontSize: 'var(--font-size-md)', fontWeight: 'var(--fw-bold)' }}>
        {title}
      </p>
      <p
        className={`${TEXT} break-keep`}
        style={{
          marginTop: 2,
          fontSize: 'var(--font-size-sm)',
          color: 'var(--color-text-secondary)',
        }}
      >
        <span className="font-bold text-foreground tabular-nums">
          {formatPurchaseReadAt(readAt)}
        </span>
        <br />
        결제가 끝난 주문 기준이에요. 취소·환불되면 바로 빠져요.
      </p>
      <div className="mt-3">
        {list.lines.map((line, index) => (
          <div
            key={line.roundItemId}
            className="flex flex-row flex-nowrap items-center justify-between gap-4 py-2.5"
            style={index > 0 ? { borderTop: '1px solid var(--color-border)' } : undefined}
          >
            <div style={{ minWidth: 0 }}>
              <p
                className={TEXT}
                style={{
                  fontSize: 'var(--font-size-sm)',
                  color: 'var(--color-text)',
                  fontWeight: 'var(--fw-bold)',
                }}
              >
                {line.productName}
              </p>
              {hasEstimate &&
                estimate.lines[index].unitCost !== null &&
                estimate.lines[index].cost !== null && (
                  <p
                    className={TEXT}
                    style={{
                      fontSize: 'var(--font-size-sm)',
                      color: 'var(--color-text-secondary)',
                    }}
                  >
                    개당 약 {formatWon(estimate.lines[index].unitCost)} · 예상{' '}
                    {formatWon(estimate.lines[index].cost)}
                  </p>
                )}
            </div>
            <p
              className={TEXT}
              style={{
                fontSize: 'var(--font-size-md)',
                fontWeight: 'var(--fw-bold)',
                fontVariantNumeric: 'tabular-nums',
                flexShrink: 0,
              }}
            >
              {line.orderedQuantity.toLocaleString()}개
            </p>
          </div>
        ))}
      </div>
      <div
        className="flex flex-row flex-wrap items-center justify-end gap-4 pt-2.5"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <p
          className={TEXT}
          style={{
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-text-secondary)',
            fontWeight: 'var(--fw-bold)',
          }}
        >
          배송지 {list.orderedDeliveryAddresses.toLocaleString()}곳 · 총{' '}
          {list.orderedTotal.toLocaleString()}개
        </p>
      </div>
      {hasEstimate && (
        <p
          className={TEXT}
          style={{
            marginTop: 6,
            textAlign: 'right',
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-text-secondary)',
          }}
        >
          경매 시세 기준 예상 매입액 약 {formatWon(estimate.total)}
          {estimate.unknownCount > 0 ? ` (시세 모르는 상품 ${estimate.unknownCount}개 제외)` : ''}
          {` · ${MARKET_PRICE_SOURCE}`}
        </p>
      )}
      {list.pendingTotal > 0 && (
        <p
          className={TEXT}
          style={{
            marginTop: 6,
            fontSize: 'var(--font-size-sm)',
            color: 'var(--color-text-secondary)',
          }}
        >
          지금 결제 중인 {list.pendingTotal.toLocaleString()}개는 결제가 끝나면 더해져요.
        </p>
      )}
    </div>
  );
}
