'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { PillTabs } from '@/components/PillTabs';
import { useReceivable } from '@/hooks/useReceivable';
import { useSaleRounds } from '@/hooks/useSaleRounds';
import { OrdersTab } from './_components/OrdersTab';
import { PeriodTab } from './_components/PeriodTab';
import { SummaryTab } from './_components/SummaryTab';
import type { SettlementTab } from './_constants';
import { TABS } from './_constants';
import { useSettlements } from './_hooks/useSettlements';

export default function SettlementsPage() {
  const [activeTab, setActiveTab] = useState<SettlementTab>('summary');
  const receivable = useReceivable(useSaleRounds());
  const {
    today,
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
    fetchSettlements,
    loadMoreSettlements,
  } = useSettlements(activeTab);

  return (
    <PageShell>
      <PageHeader title="정산 관리" containerSize="lg" />

      <div className="mx-auto flex max-w-[1140px] flex-col gap-3 px-3.5 pt-1 pb-6">
        <PillTabs<SettlementTab>
          tabs={TABS}
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="정산 보기"
        />

        {activeTab === 'summary' && <SummaryTab receivable={receivable} today={today} />}
        {activeTab === 'period' && (
          <PeriodTab
            from={from}
            setFrom={setFrom}
            to={to}
            setTo={setTo}
            settlements={settlements}
            listQuery={listQuery}
            listLoading={listLoading}
            listError={listError}
            hasMore={hasMore}
            loadingMore={loadingMore}
            loadMoreError={loadMoreError}
            onSearch={(f, t) => fetchSettlements(f, t)}
            onLoadMore={loadMoreSettlements}
          />
        )}
        {activeTab === 'orders' && (
          <OrdersTab
            settlements={settlements}
            listLoading={listLoading}
            listError={listError}
            fetchSettlements={fetchSettlements}
            hasMore={hasMore}
            loadingMore={loadingMore}
            loadMoreError={loadMoreError}
            onLoadMore={loadMoreSettlements}
          />
        )}
      </div>
    </PageShell>
  );
}
