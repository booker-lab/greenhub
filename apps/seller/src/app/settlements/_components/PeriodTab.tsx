'use client';

import { Button } from '../../../components/Button';
import type { Settlement, SettlementListQuery } from '../_constants';
import { downloadCSV, isSameSettlementQuery } from '../_lib';
import { LoadMoreSettlements } from './LoadMoreSettlements';
import { SettlementListItem } from './SettlementListItem';

interface PeriodTabProps {
  from: string;
  setFrom: (v: string) => void;
  to: string;
  setTo: (v: string) => void;
  settlements: Settlement[];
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

// ① 외형 유지(UI 교체 P4): Mantine Stack·Paper(radius lg·p lg·shadow xs)·Group·Text·UnstyledButton,
// Button size md(radius xl, 꽉 찬 폭)와 같은 값.
const TEXT = 'm-0 p-0 text-base';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';

export function PeriodTab({
  from,
  setFrom,
  to,
  setTo,
  settlements,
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
    <div className="flex flex-col items-stretch justify-start gap-4">
      <div className="block rounded-[16px] bg-card p-5">
        <p
          className={`${TEXT} mb-4`}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          조회 기간을 선택하세요
        </p>
        {/* 두 날짜 칸이 한 줄에 나란히 오게(좁은 화면에서 줄바꿈되며 "~"만 남던 문제) */}
        <div className="mb-4 flex flex-row flex-nowrap items-center justify-start gap-2.5">
          <input
            type="date"
            aria-label="시작일"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              padding: '8px 10px',
              border: '1px solid var(--color-border)',
              borderRadius: 12,
              fontSize: 'var(--font-size-sm)',
              fontVariantNumeric: 'tabular-nums',
            }}
          />
          <p className={TEXT} style={{ color: 'var(--color-text-secondary)' }}>
            ~
          </p>
          <input
            type="date"
            aria-label="종료일"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              padding: '8px 10px',
              border: '1px solid var(--color-border)',
              borderRadius: 12,
              fontSize: 'var(--font-size-sm)',
              fontVariantNumeric: 'tabular-nums',
            }}
          />
        </div>
        <Button
          onClick={() => onSearch(from, to)}
          disabled={loading}
          size="md"
          className="h-11 w-full"
          style={{ backgroundColor: 'var(--primary)' }}
        >
          {loading ? '조회 중...' : '조회'}
        </Button>
      </div>

      {error && (
        <p
          className={`${TEXT} text-center`}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-danger)' }}
        >
          {error}
        </p>
      )}

      {readable && !loading && settlements.length === 0 && (
        <p
          className={`${TEXT} py-10 text-center`}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          이 기간에 정산 내역이 없습니다
        </p>
      )}

      {readable && settlements.length > 0 && (
        <div className="flex flex-col items-stretch justify-start gap-2.5">
          <div className="-my-2.5 flex flex-row flex-wrap items-center justify-between gap-4 px-1">
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
            >
              {settlements.length}건 조회됨{hasMore ? ' (더 있음)' : ''}
            </p>
            <button
              type="button"
              className={`${UNSTYLED_BUTTON} inline-flex min-h-11 items-center`}
              onClick={() => downloadCSV(settlements, from, to)}
              style={{
                fontSize: 'var(--font-size-sm)',
                color: 'var(--color-primary-dark)',
                fontWeight: 700,
              }}
            >
              CSV 다운로드
            </button>
          </div>
          {settlements.map((s) => (
            <SettlementListItem key={s.id} settlement={s} />
          ))}
          {hasMore && (
            <LoadMoreSettlements
              loadedCount={settlements.length}
              loadingMore={loadingMore}
              error={loadMoreError}
              onLoadMore={onLoadMore}
            />
          )}
        </div>
      )}
    </div>
  );
}
