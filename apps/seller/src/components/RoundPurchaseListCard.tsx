'use client';

import type { SaleRound, SaleRoundItem } from '@greenhub/shared';
import { useSession } from 'next-auth/react';
import type { ReactNode } from 'react';
import { useMarketSummaries } from '@/hooks/useMarketPrices';
import { estimatePurchase, formatWon, MARKET_PRICE_SOURCE } from '@/lib/market-price';
import { buildRoundPurchaseList, formatPurchaseReadAt } from '@/lib/round-purchase-list';
import { HINT } from './form-parts';
import { WorkCard } from './WorkCard';

// 회차 구매 목록(경매에서 살 상품별 수량). 수량은 서버 회차 상품 집계를 그대로 쓴다.
// 경매 시세를 연결한 상품은 예상 매입액(상품 1개 예상 매입가 × 수량)을 함께 보여 준다.
export function RoundPurchaseListCard({
  round,
  title = '구매 목록',
  aside,
  readAt,
}: {
  round: Pick<SaleRound, 'name' | 'counters' | 'storeId'> & { items: SaleRoundItem[] };
  title?: string;
  /** 제목 줄 오른쪽(회차 보기 링크 등). */
  aside?: ReactNode;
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
    <WorkCard title={title} aside={aside}>
      <p className={`${HINT} mt-0.5`}>
        <span className="block font-bold text-foreground tabular-nums">
          {formatPurchaseReadAt(readAt)}
        </span>
        결제가 끝난 주문 기준이에요. 취소·환불되면 바로 빠져요.
      </p>
      <div className="mt-1.5">
        {list.lines.map((line, index) => (
          <div
            key={line.roundItemId}
            className="flex items-center justify-between gap-4 border-0 border-solid border-(--color-border) py-2.5 [&+div]:border-t"
          >
            <div className="min-w-0">
              <p className="m-0 font-bold break-keep [overflow-wrap:anywhere]">
                {line.productName}
              </p>
              {hasEstimate &&
                estimate.lines[index].unitCost !== null &&
                estimate.lines[index].cost !== null && (
                  <p className="m-0 text-sm text-muted-foreground tabular-nums">
                    개당 약 {formatWon(estimate.lines[index].unitCost)} · 예상{' '}
                    {formatWon(estimate.lines[index].cost)}
                  </p>
                )}
            </div>
            <p
              className={`m-0 shrink-0 text-lg font-bold tabular-nums ${line.orderedQuantity === 0 ? 'text-muted-foreground' : ''}`}
            >
              {line.orderedQuantity.toLocaleString()}개
            </p>
          </div>
        ))}
      </div>
      <p className="m-0 border-0 border-t border-solid border-(--color-border) pt-2.5 text-right text-sm font-bold text-muted-foreground tabular-nums">
        배송지 {list.orderedDeliveryAddresses.toLocaleString()}곳 · 총{' '}
        {list.orderedTotal.toLocaleString()}개
      </p>
      {hasEstimate && (
        <p className={`${HINT} mt-1.5 text-right tabular-nums`}>
          경매 시세 기준 예상 매입액 약 {formatWon(estimate.total)}
          {estimate.unknownCount > 0 ? ` (시세 모르는 상품 ${estimate.unknownCount}개 제외)` : ''}
          {` · ${MARKET_PRICE_SOURCE}`}
        </p>
      )}
      {list.pendingTotal > 0 && (
        <p className={`${HINT} mt-1.5 tabular-nums`}>
          지금 결제 중인 {list.pendingTotal.toLocaleString()}개는 결제가 끝나면 더해져요.
        </p>
      )}
    </WorkCard>
  );
}
