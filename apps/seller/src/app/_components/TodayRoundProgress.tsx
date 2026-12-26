'use client';

import type { SaleRound } from '@greenhub/shared';
import Link from 'next/link';
import { useMemo } from 'react';
import { ErrorState } from '@/components/StateViews';
import { CardLink, WorkCard } from '@/components/WorkCard';
import { SELLER_ORDERS_POLL_INTERVAL_MS, useOrders } from '@/hooks/useOrders';
import {
  buildRoundOrderStats,
  countRoundOrders,
  filterRoundOrders,
  type RoundOrderBucket,
} from '@/lib/round-orders';
import { isPurchaseListRound } from '@/lib/round-purchase-list';

// 막대에 쌓는 순서. 결제 대기·취소는 진행이 아니라 막대에 넣지 않고 숫자로만 보인다.
const METER: ReadonlyArray<{ key: RoundOrderBucket; className: string }> = [
  { key: 'DONE', className: 'bg-brand' },
  { key: 'DELIVERING', className: 'bg-(--todo-accent)' },
  { key: 'HELD', className: 'bg-(--meter-problem)' },
  { key: 'PREPARING', className: 'bg-(--meter-rest)' },
  { key: 'PAID', className: 'bg-(--meter-rest)' },
];

/** 이 회차 주문 현황: 배송지·꽃 수와 상태별 건수(누르면 그 주문 목록). */
export function TodayRoundProgress({
  round,
  storeId,
}: {
  round: SaleRound;
  storeId: string | null;
}) {
  // 할 일 카드와 같은 간격으로 다시 받는다. 받지 않으면 단계만 바뀌고 이 숫자는 옛값에 멈춘다.
  const { orders, loading, error, refresh, refreshing } = useOrders(
    storeId,
    { roundId: round.id },
    { pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS },
  );
  const counts = useMemo(
    () => countRoundOrders(filterRoundOrders(orders, round.id)),
    [orders, round.id],
  );
  const stats = buildRoundOrderStats(counts, round.id);
  const meterTotal = METER.reduce((sum, { key }) => sum + counts.byBucket[key], 0);
  const { counters, limits } = round;

  return (
    <WorkCard
      title="이 회차 주문"
      aside={<CardLink href={`/sale-rounds/${encodeURIComponent(round.id)}`}>회차 자세히</CardLink>}
    >
      <p className="m-0 mt-1 text-sm text-muted-foreground tabular-nums">
        배송지 {counters.orderedDeliveryAddresses.toLocaleString()} /{' '}
        {limits.maxDeliveryAddresses.toLocaleString()}곳 · 꽃{' '}
        {counters.orderedItemQuantity.toLocaleString()} / {limits.maxItemQuantity.toLocaleString()}
        개
      </p>
      {loading && orders.length === 0 ? (
        <p className="m-0 mt-3 text-sm text-muted-foreground">주문을 불러오는 중…</p>
      ) : error && orders.length === 0 ? (
        <div className="mt-3">
          <ErrorState
            text="이 회차 주문을 불러오지 못했어요."
            onRetry={refresh}
            retrying={refreshing}
          />
        </div>
      ) : (
        <>
          {meterTotal > 0 && (
            <div aria-hidden className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-[4px]">
              {METER.filter(({ key }) => counts.byBucket[key] > 0).map(({ key, className }) => (
                <span
                  key={key}
                  className={className}
                  style={{ flexGrow: counts.byBucket[key], flexBasis: 0 }}
                />
              ))}
            </div>
          )}
          <div className={`mt-2 grid gap-1 ${stats.length === 5 ? 'grid-cols-5' : 'grid-cols-4'}`}>
            {stats.map((stat) => (
              <Link
                key={stat.key}
                href={stat.href}
                aria-label={`${stat.label} ${stat.count.toLocaleString()}건 주문 보기`}
                className="flex min-h-11 flex-col items-start justify-center rounded-[14px] px-1 py-2 text-foreground no-underline hover:bg-(--color-surface-muted)"
              >
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  {stat.label}
                </span>
                <span
                  className={`text-lg leading-tight font-extrabold tabular-nums ${
                    stat.count === 0
                      ? 'text-muted-foreground'
                      : stat.key === 'HELD'
                        ? 'text-(--color-danger)'
                        : ''
                  }`}
                >
                  {stat.count.toLocaleString()}건
                </span>
              </Link>
            ))}
          </div>
          {isPurchaseListRound(round) && (
            <div className="mt-2 border-0 border-t border-solid border-(--color-border) pt-3">
              <CardLink href="/prep">구매 목록·예상 매입액 보기</CardLink>
            </div>
          )}
          {error && (
            <p role="alert" className="m-0 mt-2 text-sm text-(--color-danger)">
              최신 주문을 불러오지 못해 이전 건수를 보여 줘요.
            </p>
          )}
        </>
      )}
    </WorkCard>
  );
}
