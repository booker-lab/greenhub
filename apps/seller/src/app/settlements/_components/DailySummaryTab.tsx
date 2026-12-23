'use client';

import { DATE_INPUT, InfoList } from '@/components/form-parts';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import type { SettlementStatus, Summary } from '../_constants';
import { STATUS_LABEL } from '../_constants';
import { feeText, toKRW } from '../_lib';
import { settlementStatusTone } from './status-badge';

interface DailySummaryTabProps {
  selectedDate: string;
  setSelectedDate: (v: string) => void;
  selectedDateLabel: string;
  today: string;
  summary: Summary | null;
  summaryLoading: boolean;
  summaryError: string;
}

export function DailySummaryTab({
  selectedDate,
  setSelectedDate,
  selectedDateLabel,
  today,
  summary,
  summaryLoading,
  summaryError,
}: DailySummaryTabProps) {
  const statuses = summary
    ? (Object.entries(summary.byStatus) as [SettlementStatus, number][]).filter(([, v]) => v > 0)
    : [];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1">
        <h2 className="m-0 text-[17px] font-bold break-keep">{selectedDateLabel}</h2>
        <input
          type="date"
          aria-label="조회 날짜"
          value={selectedDate}
          max={today}
          onChange={(e) => setSelectedDate(e.target.value)}
          className={`${DATE_INPUT} border border-solid border-input bg-card text-foreground tabular-nums`}
        />
      </div>
      {summaryLoading ? (
        <LoadingState />
      ) : summaryError ? (
        <ErrorState text={summaryError} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
          <WorkCard title="정산 예정">
            {/* 받을 금액이 이 화면에서 가장 크다. */}
            <p
              className={`m-0 mt-1 text-[36px] leading-[1.25] font-extrabold tracking-[-0.03em] [overflow-wrap:anywhere] tabular-nums ${summary?.totalNetAmount ? '' : 'text-muted-foreground'}`}
            >
              {toKRW(summary?.totalNetAmount ?? 0)}
            </p>
            {summary && summary.count > 0 && statuses.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {statuses.map(([status, count]) => (
                  <StatusChip key={status} tone={settlementStatusTone(status)}>
                    {STATUS_LABEL[status]} {count}건
                  </StatusChip>
                ))}
              </div>
            )}
          </WorkCard>
          <WorkCard title="계산 내역">
            <InfoList
              className="mt-2"
              rows={[
                { label: '완료 건수', value: `${summary?.count ?? 0}건`, strong: true },
                { label: '총 매출', value: toKRW(summary?.totalAmount ?? 0), strong: true },
                { label: '플랫폼 수수료', value: feeText(summary?.totalPlatformFee ?? 0) },
              ]}
            />
          </WorkCard>
        </div>
      )}
    </>
  );
}
