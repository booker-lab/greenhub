'use client';

import { useState } from 'react';
import { PillTabs } from '@/components/PillTabs';
import { EmptyState, LoadingState } from '@/components/StateViews';
import type { Settlement, SettlementFilterKey, SettlementStatus } from '../_constants';
import { SETTLEMENT_FILTER_TABS } from '../_constants';
import { downloadCSV } from '../_lib';
import { LoadMoreSettlements } from './LoadMoreSettlements';
import { SettlementListHead, SettlementTable } from './SettlementTable';

interface OrdersTabProps {
  settlements: Settlement[];
  listLoading: boolean;
  // status 필터 fetch 배선(T3). 'all' → status 미전달(전체 조회, 기존 동작 유지).
  fetchSettlements: (f?: string, t?: string, status?: SettlementStatus) => void;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string;
  onLoadMore: () => void;
}

export function OrdersTab({
  settlements,
  listLoading,
  fetchSettlements,
  hasMore,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: OrdersTabProps) {
  const [activeStatus, setActiveStatus] = useState<SettlementFilterKey>('all');

  const handleChange = (key: SettlementFilterKey) => {
    setActiveStatus(key);
    fetchSettlements(undefined, undefined, key === 'all' ? undefined : key);
  };

  return (
    <>
      <PillTabs<SettlementFilterKey>
        tabs={SETTLEMENT_FILTER_TABS}
        value={activeStatus}
        onChange={handleChange}
        ariaLabel="정산 상태"
        size="sm"
      />

      {listLoading ? (
        <LoadingState />
      ) : settlements.length === 0 ? (
        <EmptyState
          text={activeStatus === 'all' ? '정산 내역이 없습니다' : '이 상태의 정산 내역이 없습니다'}
        />
      ) : (
        <>
          <SettlementListHead
            text={`${settlements.length}건${hasMore ? ' (더 있음)' : ''}`}
            onDownload={() => downloadCSV(settlements, '', '')}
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
