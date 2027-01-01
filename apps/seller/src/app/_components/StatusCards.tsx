'use client';

import type { Product, SaleRound } from '@greenhub/shared';
import { RefreshCcw } from 'lucide-react';
import Link from 'next/link';
import type { OrderGroup } from '@/app/orders/_constants';
import { buildOrdersHref } from '@/app/orders/orders-deep-link';
import { PayoutLines } from '@/app/settlements/_components/PayoutLines';
import { toKRW } from '@/app/settlements/_lib';
import { CardLink, StatCard, WorkCard } from '@/components/WorkCard';
import type { PayoutAccountStatus } from '@/hooks/usePayoutAccountStatus.state';
import type { UseReceivableResult } from '@/hooks/useReceivable';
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

// ─── 받을 돈 카드 ─────────────────────────────────────────────────

/** 정산 화면과 같은 말·같은 기준의 받을 돈. 받지 못한 금액을 0원으로 보이지 않는다. */
export function ReceivableSummaryCard({
  receivable,
  account,
  loading,
  error,
  retry,
}: UseReceivableResult & { account: PayoutAccountStatus }) {
  const round = receivable?.round ?? null;
  const main = receivable && (round ? receivable.current : receivable.earlier);
  return (
    <WorkCard
      title={round || !receivable ? '이번 회차 받을 돈' : '받을 돈'}
      aside={<CardLink href="/settlements">정산 보기</CardLink>}
    >
      {round && <p className="m-0 text-sm break-keep text-muted-foreground">{round.name}</p>}
      {main ? (
        <p className="m-0 mt-1 text-[28px] leading-[1.3] font-extrabold tracking-[-0.03em] tabular-nums">
          {toKRW(main.receivable.net)}
        </p>
      ) : (
        <p className="m-0 mt-1 text-sm text-muted-foreground">
          {error && !loading ? '받을 돈을 불러오지 못했어요.' : '불러오는 중…'}
        </p>
      )}
      {main && <PayoutLines totals={main} account={account} className="mt-0.5 text-sm font-bold" />}
      {!!main?.held.count && (
        <p className={NOTE}>
          지급 보류 {main.held.count.toLocaleString()}건 {toKRW(main.held.net)}은 뺐어요.
        </p>
      )}
      {error && !loading && (
        <>
          {main && (
            <p role="alert" className={NOTE}>
              최신 정산을 확인하지 못했어요. 이전 금액이에요.
            </p>
          )}
          <RetryButton onRetry={retry} />
        </>
      )}
    </WorkCard>
  );
}

// ─── PC 숫자 줄 ──────────────────────────────────────────────────

/** 회차의 배송지·꽃·보류와 받을 돈(PC 전용 한 줄). */
export function RoundStatRow({
  round,
  heldCount,
  receivable,
}: {
  round: SaleRound;
  /** 이 회차의 배송 보류. 주문을 받지 못했으면 null이고 숫자 대신 '—'로 보인다. */
  heldCount: number | null;
  /** 이 회차의 받을 돈 글자. 다른 회차의 돈이거나 받지 못했으면 받을 돈 카드가 보이므로 넣지 않는다(null). */
  receivable: string | null;
}) {
  const { counters, limits } = round;
  return (
    <div
      className={`grid gap-3 ${receivable === null ? 'grid-cols-3' : 'grid-cols-[1fr_1fr_1fr_1.35fr]'}`}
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
      {receivable !== null && (
        <StatCard label="이번 회차 받을 돈" value={receivable} href="/settlements" />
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
