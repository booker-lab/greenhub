'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { type DataColumn, DataTable } from '@/components/DataTable';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import { useIsWide } from '@/hooks/useIsWide';
import type { PayoutAccountStatus } from '@/hooks/usePayoutAccountStatus.state';
import { payoutText } from '@/lib/receivable';
import type { Settlement } from '../_constants';
import { STATUS_LABEL } from '../_constants';
import { feeText, toDateStr, toKRW } from '../_lib';
import { settlementStatusTone } from './status-badge';

const orderHref = (s: Settlement) => `/orders/${encodeURIComponent(s.orderId)}`;
/** 번호가 없는 옛 정산(2026-10 이전)은 "주문 보기"다. */
const orderText = (s: Settlement) => (s.orderNumber ? `주문 ${s.orderNumber}` : '주문 보기');

function StatusCell({ settlement: s }: { settlement: Settlement }) {
  return <StatusChip tone={settlementStatusTone(s.status)}>{STATUS_LABEL[s.status]}</StatusChip>;
}

const columns = (account: PayoutAccountStatus): ReadonlyArray<DataColumn<Settlement>> => [
  { key: 'status', label: '상태', cell: (s) => <StatusCell settlement={s} /> },
  {
    key: 'order',
    label: '주문',
    cell: (s) => (
      <Link
        href={orderHref(s)}
        className="inline-flex min-h-11 items-center gap-0.5 rounded-[6px] text-base font-bold text-foreground tabular-nums no-underline outline-none hover:underline focus-visible:outline-2 focus-visible:outline-primary"
      >
        {orderText(s)}
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    ),
  },
  {
    key: 'payout',
    label: '입금',
    className: 'whitespace-nowrap tabular-nums',
    cell: (s) => payoutText(s, account) ?? '–',
  },
  {
    key: 'settledAt',
    label: '정산일시',
    align: 'right',
    className: 'whitespace-nowrap',
    cell: (s) => toDateStr(s.settledAt),
  },
  {
    key: 'total',
    label: '주문 금액',
    align: 'right',
    className: 'whitespace-nowrap',
    cell: (s) => toKRW(s.totalAmount),
  },
  {
    key: 'fee',
    label: '수수료',
    align: 'right',
    className: 'whitespace-nowrap text-muted-foreground',
    cell: (s) => feeText(s.platformFee),
  },
  {
    key: 'net',
    label: '정산액',
    align: 'right',
    className: 'text-base font-bold whitespace-nowrap',
    cell: (s) => toKRW(s.netAmount),
  },
];

/** 카드 전체가 그 주문 상세로 가는 링크다. */
function SettlementCard({
  settlement: s,
  account,
}: {
  settlement: Settlement;
  account: PayoutAccountStatus;
}) {
  return (
    <Link
      href={orderHref(s)}
      className="block rounded-card bg-card p-[18px] text-foreground no-underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex flex-wrap items-center gap-x-2">
          <StatusCell settlement={s} />
          <span className="text-sm whitespace-nowrap tabular-nums">{payoutText(s, account)}</span>
        </span>
        <span className="ml-auto text-xl font-extrabold tracking-[-0.02em] [overflow-wrap:anywhere] tabular-nums">
          {toKRW(s.netAmount)}
        </span>
      </span>
      <span className="mt-2 flex items-center gap-0.5 font-bold tabular-nums">
        <span className="min-w-0 [overflow-wrap:anywhere]">{orderText(s)}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </span>
      {/* 이름과 금액이 줄 사이에서 갈라지지 않게 묶음째 다음 줄로 내린다. */}
      <span className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground tabular-nums">
        <span className="whitespace-nowrap">{toDateStr(s.settledAt)}</span>
        <span className="whitespace-nowrap">주문 {toKRW(s.totalAmount)}</span>
        <span className="whitespace-nowrap">수수료 {toKRW(s.platformFee)}</span>
      </span>
    </Link>
  );
}

/** 정산 목록. PC는 표, 좁은 화면은 카드다. */
export function SettlementTable({
  settlements,
  account,
}: {
  settlements: readonly Settlement[];
  account: PayoutAccountStatus;
}) {
  const wide = useIsWide();
  const table = (
    <DataTable
      caption="정산 내역"
      rows={settlements}
      rowKey={(s) => s.id}
      columns={columns(account)}
      renderCard={(s) => <SettlementCard settlement={s} account={account} />}
      dense
    />
  );
  return wide ? <WorkCard>{table}</WorkCard> : table;
}

/** 목록 위 줄: 불러온 건수와 CSV 내려받기. */
export function SettlementListHead({ text, onDownload }: { text: string; onDownload: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 px-1">
      <p className="m-0 text-sm text-muted-foreground tabular-nums">{text}</p>
      <button
        type="button"
        onClick={onDownload}
        className="inline-flex min-h-11 cursor-pointer appearance-none items-center rounded-[6px] border-0 bg-transparent p-0 text-sm font-bold whitespace-nowrap text-(--color-primary-dark) outline-none focus-visible:outline-2 focus-visible:outline-primary"
      >
        CSV 다운로드
      </button>
    </div>
  );
}
