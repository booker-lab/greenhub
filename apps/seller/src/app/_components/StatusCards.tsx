'use client';

import type { Product, SaleRound } from '@greenhub/shared';
import { RefreshCcw } from 'lucide-react';
import Link from 'next/link';
import type { OrderGroup } from '@/app/orders/_constants';
import { buildOrdersHref } from '@/app/orders/orders-deep-link';
import type { Summary } from '@/app/settlements/_constants';
import { CardLink, StatCard, WorkCard } from '@/components/WorkCard';
import type { DashboardSummaryData } from '@/hooks/useDashboardSummary.recovery';
import {
  resolveDashboardSummaryAmountText,
  resolveDashboardSummaryView,
} from '@/hooks/useDashboardSummary.recovery';
import { Button } from '../../components/Button';

const NOTE = 'm-0 mt-2 text-sm break-keep text-muted-foreground';

function RetryButton({ onRetry }: { onRetry?: () => void }) {
  if (!onRetry) return null;
  return (
    <Button variant="outline-gray" onClick={onRetry} className="mt-2.5 h-11">
      <RefreshCcw className="size-4" data-icon="inline-start" />
      다시 조회
    </Button>
  );
}

// ─── 주문 처리 현황 카드 ──────────────────────────────────────────

const PIPELINE: ReadonlyArray<{ group: OrderGroup; label: string }> = [
  { group: 'ACTION_REQUIRED', label: '확인 필요' },
  { group: 'WAITING', label: '준비 중' },
  { group: 'IN_DELIVERY', label: '배송 중' },
  { group: 'DONE', label: '완료' },
  { group: 'CANCELLED', label: '취소' },
];

/** 가게 전체 주문 건수. null이면 아직 받지 못했거나 받지 못한 것이다 — 0건으로 속이지 않고 '—'로 보인다. */
export function OrderStatusCard({
  groupCounts,
}: {
  groupCounts: Record<OrderGroup, number | null>;
}) {
  return (
    <WorkCard title="전체 주문" aside={<CardLink href="/orders">모두 보기</CardLink>}>
      <div className="mt-2 grid grid-cols-5 gap-1">
        {PIPELINE.map(({ group, label }) => (
          <Link
            key={group}
            href={buildOrdersHref({ tab: group })}
            className="flex min-h-11 flex-col items-start justify-center rounded-[14px] px-1 py-2 text-foreground no-underline hover:bg-(--color-surface-muted)"
          >
            <span className="text-xs whitespace-nowrap text-muted-foreground">{label}</span>
            <span
              className={`text-lg leading-tight font-extrabold tabular-nums ${groupCounts[group] ? '' : 'text-muted-foreground'}`}
            >
              {groupCounts[group] ?? '—'}
            </span>
          </Link>
        ))}
      </div>
    </WorkCard>
  );
}

// ─── 정산 카드 ───────────────────────────────────────────────────
// 정산 조회 실패를 정상 0원으로 표시하지 않는다.
// 첫 실패는 "—" + 오류 + retry, stale은 이전 금액 + 갱신 실패 표시.

export function SettlementCard({
  summary,
  loading,
  error,
  hasLoaded,
  onRetry,
}: {
  summary: Summary | null;
  loading: boolean;
  error: string | null;
  hasLoaded?: boolean;
  onRetry?: () => void;
}) {
  const view = resolveDashboardSummaryView({
    hasLoaded: hasLoaded ?? summary !== null,
    loading,
    error,
  });
  const amountText = resolveDashboardSummaryAmountText({
    summary: summary as unknown as DashboardSummaryData | null,
    view,
  });

  return (
    <WorkCard title="오늘 정산 예정" aside={<CardLink href="/settlements">정산 보기</CardLink>}>
      <p
        className={`m-0 mt-1 tabular-nums ${
          view === 'LOADING'
            ? 'text-sm text-muted-foreground'
            : 'text-[28px] leading-[1.3] font-extrabold tracking-[-0.03em]'
        }`}
      >
        {amountText}
      </p>
      {(view === 'READ_FAILED' || view === 'STALE') && (
        <>
          <p role="alert" className={NOTE}>
            {view === 'STALE'
              ? '최신 정보를 확인하지 못했습니다. 이전 정보입니다.'
              : (error ?? '정산 정보를 불러오지 못했습니다.')}
          </p>
          <RetryButton onRetry={onRetry} />
        </>
      )}
    </WorkCard>
  );
}

// ─── PC 숫자 줄 ──────────────────────────────────────────────────

/** 회차의 배송지·꽃·보류와 오늘 정산 예정(PC 전용 한 줄). */
export function RoundStatRow({
  round,
  heldCount,
  settlement,
}: {
  round: SaleRound;
  /** 이 회차의 배송 보류. 주문을 받지 못했으면 null이고 숫자 대신 '—'로 보인다. */
  heldCount: number | null;
  /** 정산 금액 글자. 실패·이전 값은 정산 카드가 사유와 함께 보이므로 여기 넣지 않는다(null). */
  settlement: string | null;
}) {
  const { counters, limits } = round;
  return (
    <div
      className={`grid gap-3 ${settlement === null ? 'grid-cols-3' : 'grid-cols-[1fr_1fr_1fr_1.35fr]'}`}
    >
      <StatCard
        label="배송지"
        value={`${counters.orderedDeliveryAddresses.toLocaleString()} / ${limits.maxDeliveryAddresses.toLocaleString()}`}
      />
      <StatCard
        label="꽃"
        value={`${counters.orderedItemQuantity.toLocaleString()} / ${limits.maxItemQuantity.toLocaleString()}`}
      />
      <StatCard
        label="보류"
        value={heldCount === null ? '—' : `${heldCount.toLocaleString()}건`}
        problem={!!heldCount}
        href={buildOrdersHref({ tab: 'ACTION_REQUIRED', heldOnly: true, roundId: round.id })}
      />
      {settlement !== null && (
        <StatCard label="오늘 정산 예정" value={settlement} href="/settlements" />
      )}
    </div>
  );
}

// ─── 상품 카드 ───────────────────────────────────────────────────
// 상품 조회 실패·로딩 중을 정상 0건으로 표시하지 않는다.
// 첫 실패는 counts 대신 오류 + retry, stale은 이전 수치 + 갱신 실패 표시.

export function ProductStatusCard({
  products,
  loading,
  error,
  hasLoaded,
  onRetry,
}: {
  products: Product[];
  loading: boolean;
  error: string | null;
  hasLoaded: boolean;
  onRetry?: () => void;
}) {
  const activeCount = products.filter((p) => p.isActive).length;
  const inactiveCount = products.length - activeCount;

  return (
    <WorkCard title="상품" aside={<CardLink href="/products">상품 보기</CardLink>}>
      {hasLoaded ? (
        <p className="m-0 mt-1 tabular-nums">
          판매 중 <strong className="font-bold">{activeCount}</strong>
          <span className="text-muted-foreground"> · </span>
          비활성 <strong className="font-bold">{inactiveCount}</strong>
        </p>
      ) : (
        !error && loading && <p className={NOTE}>불러오는 중…</p>
      )}
      {error && (
        <>
          <p role="alert" className={NOTE}>
            {hasLoaded
              ? '최신 정보를 확인하지 못했습니다. 이전 수치입니다.'
              : '상품 정보를 불러오지 못했습니다.'}
          </p>
          <RetryButton onRetry={onRetry} />
        </>
      )}
    </WorkCard>
  );
}
