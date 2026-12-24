'use client';

import { useState } from 'react';
import { DATE_INPUT, HINT, InfoList } from '@/components/form-parts';
import { PillTabs } from '@/components/PillTabs';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import type { UseReceivableResult } from '@/hooks/useReceivable';
import { summarizeSettlements } from '@/lib/receivable';
import { usePeriodSettlements } from '../_hooks/usePeriodSettlements';
import { feeText, type PeriodKey, periodRange, toKRW } from '../_lib';
import { ReceivableCard } from './ReceivableCard';

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'thisWeek', label: '이번 주' },
  { key: 'thisMonth', label: '이번 달' },
  { key: 'lastMonth', label: '지난달' },
];

// 브라우저마다 요일 표기가 달라("4일 일" 등) 직접 "12월 4일 (금)" 형태로 만든다.
function dayText(date: string) {
  const day = new Date(`${date}T00:00:00`);
  const weekday = day.toLocaleDateString('ko-KR', { weekday: 'short' });
  return `${day.getMonth() + 1}월 ${day.getDate()}일 (${weekday})`;
}

/** 정산 첫 화면: 이번 회차 받을 돈 → 기간별 합계. */
export function SummaryTab({
  receivable,
  today,
}: {
  receivable: UseReceivableResult;
  today: string;
}) {
  // 빠른 기간 이름 또는 직접 고른 날짜(YYYY-MM-DD).
  const [period, setPeriod] = useState<string>('thisMonth');
  const quick = PERIODS.find((item) => item.key === period);
  const { from, to } = quick ? periodRange(quick.key, today) : { from: period, to: period };
  const { settlements, loading, error, retry } = usePeriodSettlements(from, to);
  const held = receivable.receivable?.heldOrderIds;
  const totals = settlements && held ? summarizeSettlements(settlements, held) : null;

  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
      <div className="flex min-w-0 flex-col gap-3">
        <ReceivableCard
          receivable={receivable.receivable}
          loading={receivable.loading}
          error={receivable.error}
          onRetry={receivable.retry}
        />
      </div>
      <section aria-label="기간별 합계" className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PillTabs<string>
            tabs={PERIODS}
            value={period}
            onChange={setPeriod}
            ariaLabel="합계 기간"
            size="sm"
          />
          <input
            type="date"
            aria-label="하루만 보기"
            value={quick ? '' : period}
            max={today}
            onChange={(event) => setPeriod(event.target.value || 'thisMonth')}
            className={`${DATE_INPUT} border border-solid border-input bg-card text-foreground tabular-nums`}
          />
        </div>
        {error ? (
          <ErrorState text={error} onRetry={retry} />
        ) : loading || (!totals && receivable.loading) ? (
          <LoadingState />
        ) : totals ? (
          <WorkCard title={quick ? `${quick.label} 정산액` : `${dayText(from)} 정산액`}>
            {quick && (
              <p className={`${HINT} tabular-nums`}>
                {dayText(from)} ~ {dayText(to)}
              </p>
            )}
            <p
              className={`m-0 mt-1 text-[28px] leading-[1.3] font-extrabold tracking-[-0.03em] [overflow-wrap:anywhere] tabular-nums ${totals.counted.net === 0 ? 'text-muted-foreground' : ''}`}
            >
              {toKRW(totals.counted.net)}
            </p>
            <InfoList
              className="mt-3"
              rows={[
                {
                  label: '배송 완료',
                  value: `${totals.counted.count.toLocaleString()}건`,
                  strong: true,
                },
                { label: '총 매출', value: toKRW(totals.counted.sales), strong: true },
                { label: '플랫폼 수수료', value: feeText(totals.counted.fee) },
                { label: '이미 받은 돈', value: toKRW(totals.paid.net) },
                { label: '받을 돈', value: toKRW(totals.receivable.net) },
                ...(totals.held.count > 0
                  ? [{ label: '지급 보류(합계에서 뺌)', value: toKRW(totals.held.net) }]
                  : []),
                ...(totals.cancelled.count > 0
                  ? [{ label: '취소·환불(합계에서 뺌)', value: toKRW(totals.cancelled.net) }]
                  : []),
              ]}
            />
          </WorkCard>
        ) : (
          // 보류를 가리지 못하면 합계도 정하지 않는다. 다시 부르는 버튼은 받을 돈 카드에 있다.
          <p className={`${HINT} px-1`}>받을 돈을 불러온 뒤에 합계를 보여 드려요.</p>
        )}
      </section>
    </div>
  );
}
