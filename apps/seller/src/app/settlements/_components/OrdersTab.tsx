'use client';

import { useState } from 'react';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { ReadFailedState } from '@/components/StateViews';
import type { Settlement, SettlementFilterKey, SettlementStatus } from '../_constants';
import { SETTLEMENT_FILTER_TABS } from '../_constants';
import { downloadCSV } from '../_lib';
import { LoadMoreSettlements } from './LoadMoreSettlements';
import { SettlementListItem } from './SettlementListItem';

interface OrdersTabProps {
  settlements: Settlement[];
  listLoading: boolean;
  listError: string;
  // status 필터 fetch 배선(T3). 'all' → status 미전달(전체 조회, 기존 동작 유지).
  fetchSettlements: (f?: string, t?: string, status?: SettlementStatus) => void;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string;
  onLoadMore: () => void;
}

// ① 외형 유지(UI 교체 P4): Mantine Stack(gap xs)·Text·Box·Group·UnstyledButton과 같은 값.
const TEXT = 'm-0 p-0 text-base';
const UNSTYLED_BUTTON =
  'cursor-pointer appearance-none border-0 bg-transparent p-0 text-start text-base text-inherit no-underline [-webkit-tap-highlight-color:transparent] [touch-action:manipulation]';

export function OrdersTab({
  settlements,
  listLoading,
  listError,
  fetchSettlements,
  hasMore,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: OrdersTabProps) {
  const [activeStatus, setActiveStatus] = useState<SettlementFilterKey>('all');

  const fetchStatus = (key: SettlementFilterKey) =>
    fetchSettlements(undefined, undefined, key === 'all' ? undefined : key);
  const handleChange = (key: SettlementFilterKey) => {
    setActiveStatus(key);
    fetchStatus(key);
  };

  return (
    <div className="flex flex-col items-stretch justify-start gap-2.5">
      <SegmentedTabs<SettlementFilterKey>
        tabs={SETTLEMENT_FILTER_TABS}
        value={activeStatus}
        onChange={handleChange}
        layout="scroll"
        variant="underline"
      />

      {listLoading ? (
        <p
          className={`${TEXT} py-20 text-center`}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          불러오는 중...
        </p>
      ) : listError ? (
        // 앞서 받은 목록은 다른 상태의 것일 수 있어 함께 보이지 않는다.
        <ReadFailedState
          text="정산 내역을 불러오지 못했어요"
          onRetry={() => fetchStatus(activeStatus)}
        />
      ) : settlements.length === 0 ? (
        <div
          className="py-20"
          style={{ textAlign: 'center', color: 'var(--color-text-secondary)' }}
        >
          <p className={TEXT} style={{ fontSize: 'var(--font-size-sm)' }}>
            {activeStatus === 'all' ? '정산 내역이 없습니다' : '이 상태의 정산 내역이 없습니다'}
          </p>
        </div>
      ) : (
        <>
          <div className="-my-2.5 flex flex-row flex-wrap items-center justify-end gap-4 px-1">
            <button
              type="button"
              className={`${UNSTYLED_BUTTON} inline-flex min-h-11 items-center`}
              onClick={() => downloadCSV(settlements, '', '')}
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
            <SettlementListItem key={s.id} settlement={s} showFee />
          ))}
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
    </div>
  );
}
