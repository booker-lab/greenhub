'use client';

import Link from 'next/link';
import type { AdminOrder } from '@/hooks/useAdmin';
import { StatusChip } from '../../../../components/StatusChip';
import { AdminCard, type AdminColumn, AdminTable } from '../../_components/AdminTable';
import {
  ADMIN_ACTION_PENDING,
  ADMIN_SUB,
  ADMIN_TEXT_ACTION,
  AdminListError,
  AdminListNotice,
  AdminMissing,
  AdminRowMenu,
  formatWon,
  maskPersonName,
} from '../../_components/adminList';
import {
  cancellationState,
  formatOrderedAt,
  getAdminOrdersReadState,
  type OrderRowAction,
  orderRowActions,
  STATUS_CHIP_TONE,
  STATUS_LABEL,
  storeLabel,
} from '../_lib';

interface OrdersTableProps {
  orders: AdminOrder[];
  loading: boolean;
  /** useAdminOrders 조회 실패 메시지. null이면 마지막 조회가 실패하지 않았음. */
  error: string | null;
  /** 강제환불 처리 중인 주문 id 묶음 — 여러 건을 이어서 처리해도 각자 잠긴다. */
  processingIds: ReadonlySet<string>;
  /** 확인창을 띄울 대상 주문을 넘긴다(주문번호·금액 표시용). */
  onRefund: (order: AdminOrder) => void;
  /** 배송 완료 회차 주문의 배송 후 환불 확인창을 띄운다. 없으면 메뉴에 넣지 않는다. */
  onPostDeliveryRefund?: (order: AdminOrder) => void;
  /** 조회 실패 시 재시도 — hook의 reload()에 연결된다. */
  onRetry: () => void;
  /** 주문 상세 주소. 이 계정이 열 수 없는 주문은 null이고, 주문번호를 링크로 만들지 않는다. */
  detailHref?: (order: AdminOrder) => string | null;
}

/** 주문번호 — 없는 옛 주문은 잘린 id 대신 "주문번호 없음"(전체 id는 확인창에서 보인다). */
function orderNumberLabel(order: AdminOrder): string {
  return order.orderNumber ?? '주문번호 없음';
}

/** 보통 번호(20자 이하)는 하이픈에서도 꺾지 않고, 그보다 긴 옛 번호만 칸을 넘칠 때 줄을 바꾼다. */
const LONG_ORDER_NUMBER = 20;

function OrderNumber({ order, href }: { order: AdminOrder; href?: string | null }) {
  const label = orderNumberLabel(order);
  const number = (
    <span
      className={`tabular-nums ${label.length > LONG_ORDER_NUMBER ? '[overflow-wrap:anywhere]' : 'whitespace-nowrap'}`}
    >
      {label}
    </span>
  );
  if (!href) return number;
  // 줄 높이는 그대로 두고 누르는 영역만 위아래로 넓힌다(ADMIN_PHONE과 같은 방식).
  return (
    <Link
      href={href}
      className="relative font-bold text-(--color-primary-dark) underline underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-3 after:content-['']"
    >
      {number}
      <span className="whitespace-nowrap"> 상세</span>
    </Link>
  );
}

// 요청사항은 표 폭을 넓히지 않도록 상품 아래 13px 회색으로 최대 2줄만 보여준다.
export function RequestNote({ note }: { note?: string | null }) {
  const text = note?.trim();
  if (!text) return null;
  return (
    <p
      className={`${ADMIN_SUB} line-clamp-2 max-w-[320px] break-words whitespace-pre-wrap`}
      title={text}
    >
      요청: {text}
    </p>
  );
}

/** 상태 칩. 환불이 진행 중이거나 실패했으면 그 칩을 하나 더 붙인다. */
export function OrderStatus({ order }: { order: AdminOrder }) {
  const cancel = cancellationState(order.cancellationStatus);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusChip tone={STATUS_CHIP_TONE[order.status] ?? 'done'}>
        {STATUS_LABEL[order.status] ?? order.status}
      </StatusChip>
      {cancel && (
        <StatusChip tone={cancel.tone === 'problem' ? 'problem' : 'prep'}>
          {cancel.label}
        </StatusChip>
      )}
    </span>
  );
}

const productLabel = (order: AdminOrder) => order.productSummary?.trim() || '상품 정보 없음';

export function OrdersTable({
  orders,
  loading,
  error,
  processingIds,
  onRefund,
  onPostDeliveryRefund,
  onRetry,
  detailHref,
}: OrdersTableProps) {
  const readState = getAdminOrdersReadState({ loading, error, orders });

  if (readState === 'LOADING') return <AdminListNotice>불러오는 중...</AdminListNotice>;
  // 조회 실패는 성공-empty와 구조적으로 구분 — "주문이 없습니다."로 collapse 금지.
  if (readState === 'FETCH_ERROR') {
    return (
      <AdminListError title="주문 목록을 불러오지 못했습니다." error={error} onRetry={onRetry} />
    );
  }
  if (readState === 'EMPTY') return <AdminListNotice>주문이 없습니다.</AdminListNotice>;

  const onAction = (action: OrderRowAction, order: AdminOrder) => {
    if (action === 'refund') onRefund(order);
    else onPostDeliveryRefund?.(order);
  };
  const menuOf = (order: AdminOrder) => (
    <AdminRowMenu
      label={`주문 ${orderNumberLabel(order)}`}
      items={orderRowActions(order)
        .menu.filter((item) => onPostDeliveryRefund || item.action !== 'post-delivery-refund')
        .map((item) => ({
          key: item.action,
          label: item.label,
          onSelect: () => onAction(item.action, order),
        }))}
    />
  );
  const pending = <span className={ADMIN_ACTION_PENDING}>처리 중…</span>;
  // 배송 보류 행에만 보이는 환불. 돈이 움직이는 동작이라 빨간 글자로 쓰고 다른 버튼과 붙여 두지 않는다.
  const refundOf = (order: AdminOrder) => {
    const { primary } = orderRowActions(order);
    return primary ? (
      <button
        type="button"
        className={`${ADMIN_TEXT_ACTION} text-(--color-danger)`}
        aria-label={`주문 ${orderNumberLabel(order)} 환불`}
        onClick={() => onAction(primary, order)}
      >
        환불
      </button>
    ) : null;
  };

  const columns: AdminColumn<AdminOrder>[] = [
    { key: 'status', label: '상태', cell: (order) => <OrderStatus order={order} /> },
    {
      key: 'product',
      label: '상품 · 주문번호',
      className: 'break-keep',
      cell: (order) => (
        <>
          <p className="m-0 font-bold">{productLabel(order)}</p>
          <p className={ADMIN_SUB}>
            <OrderNumber order={order} href={detailHref?.(order)} />
          </p>
          <RequestNote note={order.requestNote} />
        </>
      ),
    },
    {
      key: 'buyer',
      label: '주문자',
      className: 'whitespace-nowrap',
      cell: (order) => maskPersonName(order.buyerName) ?? <AdminMissing />,
    },
    { key: 'store', label: '가게', className: 'break-keep', cell: storeLabel },
    {
      key: 'orderedAt',
      label: '주문 시각',
      align: 'right',
      className: 'text-muted-foreground xl:whitespace-nowrap',
      cell: (order) => formatOrderedAt(order.createdAt),
    },
    {
      key: 'amount',
      label: '금액',
      align: 'right',
      className: 'font-bold whitespace-nowrap',
      cell: (order) => formatWon(order.totalAmount),
    },
    {
      key: 'actions',
      label: '처리',
      srOnly: true,
      align: 'right',
      className: 'w-[68px]',
      cell: (order) => (
        <span className="flex justify-end">
          {processingIds.has(order.id) ? pending : (refundOf(order) ?? menuOf(order))}
        </span>
      ),
    },
  ];

  return (
    <AdminTable
      rows={orders}
      rowKey={(order) => order.id}
      columns={columns}
      label="주문 목록"
      renderCard={(order) => {
        const buyer = maskPersonName(order.buyerName);
        const refund = refundOf(order);
        const processing = processingIds.has(order.id);
        return (
          <>
            <AdminCard
              status={<OrderStatus order={order} />}
              menu={processing ? pending : refund ? undefined : menuOf(order)}
              title={productLabel(order)}
              value={formatWon(order.totalAmount)}
            >
              <p className="m-0">
                <OrderNumber order={order} href={detailHref?.(order)} />
                {buyer && <span className="whitespace-nowrap"> · {buyer}</span>}
              </p>
              <p className="m-0">
                {storeLabel(order)} ·{' '}
                <span className="whitespace-nowrap tabular-nums">
                  {formatOrderedAt(order.createdAt)}
                </span>
              </p>
              <RequestNote note={order.requestNote} />
            </AdminCard>
            {refund && !processing && (
              <div className="mt-3 -mb-2 flex justify-end border-0 border-t border-solid border-(--color-border) pt-1">
                {refund}
              </div>
            )}
          </>
        );
      }}
    />
  );
}
