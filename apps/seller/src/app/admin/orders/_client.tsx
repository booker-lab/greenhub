'use client';

import type { OrderStatus } from '@greenhub/shared';
import { useAdminOrders, useAdminStores } from '@/hooks/useAdmin';
import { Button } from '../../../components/Button';
import { PillTabs } from '../../../components/PillTabs';
import { AdminAttentionLine, AdminPageHeader, ProblemCount } from '../_components/adminList';
import { useAdminTodoCountsValue } from '../_components/adminTodoContext';
import { LoadMoreFooter } from '../_components/LoadMoreFooter';
import { RefreshButton } from '../_components/RefreshButton';
import { useAdminUrlFilters } from '../_components/useAdminUrlFilters';
import { OrdersFilters } from './_components/OrdersFilters';
import { OrdersTable } from './_components/OrdersTable';
import { useOrderRefunds } from './_components/useOrderRefunds';
import {
  buildStoreOptions,
  describeOrderAttention,
  ORDER_STATUS_TABS,
  readOrderFilters,
} from './_lib';

export default function AdminOrdersClient() {
  // 가게·상태는 주소에 남겨 새로고침하거나 돌아와도 그대로다.
  const [{ store: storeFilter, status: statusFilter }, setFilters] =
    useAdminUrlFilters(readOrderFilters);
  const setStoreFilter = (store: string) => setFilters({ store });
  const setStatusFilter = (status: '' | OrderStatus) => setFilters({ status });
  // 가게는 판매자 목록에서 이름으로 고른다(겹친 응답은 훅이 최신만 반영).
  const { stores } = useAdminStores();
  const {
    orders,
    hasMore,
    loading,
    loadingMore,
    error,
    moreError,
    reload,
    loadMore,
    forceRefund,
    postDeliveryRefund,
  } = useAdminOrders({
    storeId: storeFilter || undefined,
    status: statusFilter || undefined,
  });
  const { processingIds, openRefund, openDeliveredRefund, dialogs } = useOrderRefunds({
    forceRefund,
    postDeliveryRefund,
  });

  const storeOptions = buildStoreOptions(stores);
  const storeName = storeOptions.find((option) => option.value === storeFilter)?.label;
  const todo = useAdminTodoCountsValue();
  const attention = describeOrderAttention(todo.orders, !loading && error === null ? orders : []);
  const loadedLabel = `불러온 ${orders.length}건${hasMore ? ' · 더 있음' : ''}`;

  return (
    <div>
      <AdminPageHeader
        title="주문"
        subline={
          <>
            {storeFilter ? storeName : '전체 가게'}
            {!loading && error === null && <> · {loadedLabel}</>}
          </>
        }
        action={
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
            <OrdersFilters
              storeFilter={storeFilter}
              storeOptions={storeOptions}
              onStoreChange={setStoreFilter}
            />
            <RefreshButton loading={loading} onClick={reload} />
          </div>
        }
      />

      {attention && (
        <AdminAttentionLine
          action={
            attention.held !== null &&
            attention.held > 0 &&
            statusFilter !== 'DELIVERY_HELD' && (
              <Button variant="plain" onClick={() => setStatusFilter('DELIVERY_HELD')}>
                배송 보류만 보기
              </Button>
            )
          }
        >
          <p className="m-0 text-base font-bold text-(--color-danger)">
            확인할 주문{' '}
            <ProblemCount>
              {attention.total}
              {attention.heldMore ? '+' : ''}
            </ProblemCount>
            건
          </p>
          <p className="m-0">
            {[
              attention.held !== null &&
                `배송 보류 ${attention.held}${attention.heldMore ? '+' : ''}`,
              attention.refundFailed > 0 &&
                `환불 실패 ${attention.refundFailed} (불러온 ${orders.length}건 기준)`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </AdminAttentionLine>
      )}
      <div className="mb-3">
        <PillTabs<'' | OrderStatus>
          tabs={ORDER_STATUS_TABS}
          value={statusFilter}
          onChange={setStatusFilter}
          ariaLabel="주문 상태"
        />
      </div>

      <OrdersTable
        orders={orders}
        loading={loading}
        error={error}
        processingIds={processingIds}
        onRefund={openRefund}
        onPostDeliveryRefund={openDeliveredRefund}
        onRetry={reload}
      />

      {error === null && !loading && orders.length > 0 && (
        <p className="m-0 mt-3 px-1 text-xs break-keep text-muted-foreground">
          배송 완료 주문은 행 끝 ⋮의 "배송 후 환불…"로 환불합니다.
        </p>
      )}

      {error === null && !loading && (
        <LoadMoreFooter
          hasMore={hasMore}
          loadingMore={loadingMore}
          moreError={moreError}
          onLoadMore={loadMore}
        />
      )}

      {dialogs}
    </div>
  );
}
