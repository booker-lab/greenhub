'use client';

import { DATE_INPUT, SUB_BUTTON } from '@/components/form-parts';
import { EmptyState, ErrorState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import type { PayoutAccountStatus } from '@/hooks/usePayoutAccountStatus.state';
import { Button } from '../../../components/Button';
import type { Settlement, SettlementListQuery } from '../_constants';
import { downloadCSV, isSameSettlementQuery } from '../_lib';
import { LoadMoreSettlements } from './LoadMoreSettlements';
import { SettlementListHead, SettlementTable } from './SettlementTable';

interface PeriodTabProps {
  from: string;
  setFrom: (v: string) => void;
  to: string;
  setTo: (v: string) => void;
  settlements: Settlement[];
  account: PayoutAccountStatus;
  /** 목록·읽는 중·오류가 가리키는 조회 조건. 주문별 탭과 함께 쓴다. */
  listQuery: SettlementListQuery | null;
  listLoading: boolean;
  listError: string;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string;
  onSearch: (f: string, t: string) => void;
  onLoadMore: () => void;
}

const DATE =
  'min-w-0 flex-1 border border-solid border-input bg-background text-foreground tabular-nums lg:max-w-[190px]';

export function PeriodTab({
  from,
  setFrom,
  to,
  setTo,
  settlements,
  account,
  listQuery,
  listLoading,
  listError,
  hasMore,
  loadingMore,
  loadMoreError,
  onSearch,
  onLoadMore,
}: PeriodTabProps) {
  // 지금 고른 기간을 조회한 것만 보인다. 주문별 탭의 목록이나 날짜를 바꾸기 전의 목록은 이 기간의 결과가 아니다.
  const isThisPeriod = isSameSettlementQuery(listQuery, { from, to });
  const loading = isThisPeriod && listLoading;
  const error = isThisPeriod ? listError : '';
  const readable = isThisPeriod && !listError;
  return (
    <>
      <WorkCard title="조회 기간">
        {/* 휴대폰은 날짜 두 칸 아래에 버튼, PC는 한 줄이다. */}
        <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex min-w-0 items-center gap-2 lg:flex-1">
            <input
              type="date"
              aria-label="시작일"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className={`${DATE_INPUT} px-2.5 ${DATE}`}
            />
            <span className="text-muted-foreground">~</span>
            <input
              type="date"
              aria-label="종료일"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className={`${DATE_INPUT} px-2.5 ${DATE}`}
            />
          </div>
          <Button
            onClick={() => onSearch(from, to)}
            disabled={loading}
            className={`${SUB_BUTTON} w-full text-base lg:w-[160px]`}
          >
            {loading ? '조회 중...' : '조회'}
          </Button>
        </div>
      </WorkCard>

      {error && <ErrorState text={error} />}

      {readable && !loading && settlements.length === 0 && (
        <EmptyState text="이 기간에 정산 내역이 없습니다" />
      )}

      {readable && settlements.length > 0 && (
        <>
          <SettlementListHead
            text={`${settlements.length}건 조회됨${hasMore ? ' (더 있음)' : ''}`}
            onDownload={() => downloadCSV(settlements, from, to)}
          />
          <SettlementTable settlements={settlements} account={account} />
          {hasMore && (
            <LoadMoreSettlements
              loadedCount={settlements.length}
              loadingMore={loadingMore}
              error={loadMoreError}
              onLoadMore={onLoadMore}
            />
          )}
        </>
      )}
    </>
  );
}
