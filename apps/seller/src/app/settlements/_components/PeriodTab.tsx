'use client';

import { useState } from 'react';
import { DATE_INPUT, SUB_BUTTON } from '@/components/form-parts';
import { EmptyState, ErrorState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import { Button } from '../../../components/Button';
import type { Settlement } from '../_constants';
import { downloadCSV } from '../_lib';
import { LoadMoreSettlements } from './LoadMoreSettlements';
import { SettlementListHead, SettlementTable } from './SettlementTable';

interface PeriodTabProps {
  from: string;
  setFrom: (v: string) => void;
  to: string;
  setTo: (v: string) => void;
  settlements: Settlement[];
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
  listLoading,
  listError,
  hasMore,
  loadingMore,
  loadMoreError,
  onSearch,
  onLoadMore,
}: PeriodTabProps) {
  // 조회를 누른 뒤에만 "결과 없음"을 알린다(처음 들어온 화면과 0건 조회를 구분한다).
  const [searched, setSearched] = useState(false);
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
            onClick={() => {
              setSearched(true);
              onSearch(from, to);
            }}
            disabled={listLoading}
            className={`${SUB_BUTTON} w-full text-base lg:w-[160px]`}
          >
            {listLoading ? '조회 중...' : '조회'}
          </Button>
        </div>
      </WorkCard>

      {listError && <ErrorState text={listError} />}

      {searched && !listLoading && !listError && settlements.length === 0 && (
        <EmptyState text="이 기간에 정산 내역이 없습니다" />
      )}

      {settlements.length > 0 && (
        <>
          <SettlementListHead
            text={`${settlements.length}건 조회됨${hasMore ? ' (더 있음)' : ''}`}
            onDownload={() => downloadCSV(settlements, from, to)}
          />
          <SettlementTable settlements={settlements} />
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
