'use client';

import { useState } from 'react';
import { PillTabs } from '@/components/PillTabs';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import type { PayoutAccountStatus } from '@/hooks/usePayoutAccountStatus.state';
import type { Settlement, SettlementFilterKey, SettlementStatus } from '../_constants';
import { SETTLEMENT_FILTER_TABS } from '../_constants';
import { downloadCSV } from '../_lib';
import { LoadMoreSettlements } from './LoadMoreSettlements';
import { SettlementListHead, SettlementTable } from './SettlementTable';

interface OrdersTabProps {
  settlements: Settlement[];
  account: PayoutAccountStatus;
  listLoading: boolean;
  listError: string;
  // status 필터 fetch 배선(T3). 'all' → status 미전달(전체 조회, 기존 동작 유지).
  fetchSettlements: (f?: string, t?: string, status?: SettlementStatus) => void;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: string;
  onLoadMore: () => void;
}

export function OrdersTab({
  settlements,
  account,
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
      ) : listError ? (
        // 조회 실패를 "내역 없음"으로 보이지 않는다.
        <ErrorState
          text="정산 내역을 불러오지 못했어요"
          onRetry={() => fetchStatus(activeStatus)}
        />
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
