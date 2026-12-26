'use client';

import { formatKoreanMonthDayKST, type Order } from '@greenhub/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type DataColumn, type DataGroup, DataTable } from '@/components/DataTable';
import { StatusChip } from '@/components/StatusChip';
import { DELIVERY_LABEL, formatRelativeTime } from '../_constants';
import { displayBuyerName, summarizeOrderProducts } from '../[id]/_lib';
import {
  orderHref,
  orderNumberText,
  orderQuantityText,
  orderRowAction,
  orderStatusChip,
} from '../order-row';
import { OrderCard } from './OrderCard';

const COLUMNS: ReadonlyArray<DataColumn<Order> & { compact?: boolean }> = [
  {
    key: 'status',
    label: '상태',
    compact: true,
    cell: (order) => {
      const status = orderStatusChip(order);
      return <StatusChip tone={status.tone}>{status.label}</StatusChip>;
    },
  },
  {
    key: 'product',
    label: '상품',
    compact: true,
    className: 'min-w-[120px] break-keep [overflow-wrap:anywhere]',
    cell: (order) => (
      <>
        <Link
          href={orderHref(order)}
          onClick={(event) => event.stopPropagation()}
          className="inline-flex min-h-11 items-center rounded-[6px] text-base font-bold text-foreground no-underline outline-none hover:underline focus-visible:outline-2 focus-visible:outline-primary"
        >
          {summarizeOrderProducts(order) ?? '상품'}
        </Link>
        {order.status === 'HUB_ARRIVED' && order.pickupCode && (
          <span className="block pb-1">
            픽업 코드 <strong className="font-bold tracking-[0.1em]">{order.pickupCode}</strong>
          </span>
        )}
        {order.status === 'RECRUITING' && (
          <span className="block pb-1 text-muted-foreground">
            모집 마감 후 인원 충족 시 자동 확정됩니다.
          </span>
        )}
      </>
    ),
  },
  {
    key: 'quantity',
    label: '수량',
    align: 'right',
    compact: true,
    className: 'whitespace-nowrap',
    cell: orderQuantityText,
  },
  {
    key: 'buyer',
    label: '주문자',
    compact: true,
    className: 'min-w-[84px] break-keep [overflow-wrap:anywhere]',
    cell: displayBuyerName,
  },
  {
    key: 'delivery',
    label: '배송',
    className: 'whitespace-nowrap',
    cell: (order) =>
      [DELIVERY_LABEL[order.deliveryMethod], formatKoreanMonthDayKST(order.requestedDeliveryDate)]
        .filter(Boolean)
        .join(' · '),
  },
  {
    key: 'amount',
    label: '금액',
    align: 'right',
    compact: true,
    className: 'text-base font-bold whitespace-nowrap',
    cell: (order) => `${order.totalAmount.toLocaleString()}원`,
  },
  {
    key: 'action',
    label: '할 일',
    srOnly: true,
    align: 'right',
    compact: true,
    cell: (order) => {
      const action = orderRowAction(order);
      return (
        <Link
          href={orderHref(order)}
          onClick={(event) => event.stopPropagation()}
          aria-label={`${summarizeOrderProducts(order) ?? '상품'} ${displayBuyerName(order)} ${action.label}`}
          className={`inline-flex min-h-11 items-center gap-0.5 rounded-[6px] font-bold whitespace-nowrap no-underline outline-none focus-visible:outline-2 focus-visible:outline-primary ${
            action.problem ? 'text-(--color-danger)' : 'text-(--color-primary-dark)'
          }`}
        >
          {action.label}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      );
    },
  },
];

/** 좁은 칸의 표는 상품 칸을 더 줄여, 긴 상태 이름("취소가 멈췄어요")이 있어도 카드 밖으로 나가지 않게 한다. */
const COMPACT_COLUMNS = COLUMNS.filter((column) => column.compact).map((column) =>
  column.key === 'product'
    ? { ...column, className: 'min-w-[88px] break-keep [overflow-wrap:anywhere]' }
    : column,
);

/** 넓은 표는 상품 이름 아래에 주문번호와 주문한 때를 함께 적는다. */
const FULL_COLUMNS = COLUMNS.map((column) =>
  column.key === 'product'
    ? {
        ...column,
        cell: (order: Order) => (
          <>
            {column.cell(order)}
            <span className="-mt-2 block pb-1.5 text-xs text-muted-foreground tabular-nums">
              {orderNumberText(order)} · {formatRelativeTime(order.createdAt)}
            </span>
          </>
        ),
      }
    : column,
);

const ROW = {
  'data-testid': 'order-card',
  className: 'h-14 cursor-pointer hover:bg-(--color-surface-muted)',
};

/** 주문 목록. PC는 표, 좁은 화면은 카드다. compact는 오늘 화면처럼 좁은 칸에 넣을 때 쓴다. */
export function OrdersTable({
  groups,
  caption,
  compact = false,
}: {
  groups: ReadonlyArray<DataGroup<Order>>;
  caption: string;
  compact?: boolean;
}) {
  const router = useRouter();
  return (
    <DataTable
      groups={groups}
      rowKey={(order) => order.id}
      columns={compact ? COMPACT_COLUMNS : FULL_COLUMNS}
      caption={caption}
      dense
      rowProps={(order) => ({
        ...ROW,
        onClick: () => router.push(orderHref(order)),
      })}
      renderCard={(order) => <OrderCard order={order} />}
    />
  );
}
