'use client';

import type { Order } from '@greenhub/shared';
import { useMemo } from 'react';
import { OrdersTable } from '@/app/orders/_components/OrdersTable';
import { buildOrdersViewModel, splitProblemOrders } from '@/app/orders/orders-view-model';
import { CardLink, WorkCard } from '@/components/WorkCard';

const MAX_ROWS = 8;

/** PC 오늘 화면 오른쪽의 할 일 주문. 주문 화면을 처음 열었을 때(할 일 탭)와 같은 주문·같은 순서로 앞의 몇 건만 보인다. */
export function TodayOrdersTable({ orders }: { orders: Order[] }) {
  const todo = useMemo(() => {
    const { groupedOrders } = buildOrdersViewModel({
      orders,
      saleType: 'normal',
      activeTab: 'TODO',
      subFilter: 'ALL',
      heldOnly: false,
      datePreset: 'all',
      customFrom: '',
      customTo: '',
    });
    const { problems, groups } = splitProblemOrders(groupedOrders);
    return [...problems, ...groups.flatMap((group) => group.orders)];
  }, [orders]);
  if (todo.length === 0) return null;

  const rest = todo.length - MAX_ROWS;
  return (
    <WorkCard
      title={`할 일 ${todo.length.toLocaleString()}건`}
      aside={<CardLink href="/orders">주문 보기</CardLink>}
    >
      <div className="mt-2">
        <OrdersTable
          compact
          caption="할 일 주문"
          groups={[{ key: 'todo', rows: todo.slice(0, MAX_ROWS) }]}
        />
      </div>
      {rest > 0 && (
        <p className="m-0 mt-2 text-sm text-muted-foreground tabular-nums">
          {rest.toLocaleString()}건은 주문 화면에서 볼 수 있어요
        </p>
      )}
    </WorkCard>
  );
}
