'use client';

import type { GroupProductConfig, Order } from '@greenhub/shared';
import { SUB_BUTTON } from '@/components/form-parts';
import { ProblemBox } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import { Button } from '../../../../components/Button';
import { cancellationGuide } from '../../../../lib/order-cancellation';
import { DELIVERY_LABEL } from '../../_constants';
import { orderNumberText, orderStatusChip } from '../../order-row';
import { formatDeadlineCountdown, resolveOrderItemLines, toDate } from '../_lib';
import { Row } from './OrderRow';

const DATE_TIME = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
} as const;

/** 상태·결제 금액·주문번호. 취소한 주문은 취소 사유를 함께 보인다. */
export function OrderSummaryCard({
  order,
  groupConfig,
  cancelRetry,
}: {
  order: Order;
  groupConfig: GroupProductConfig | null;
  /** 멈춘 취소를 다시 시도하는 버튼. 다시 시도할 수 없는 주문이면 없다. */
  cancelRetry?: { onClick: () => void; disabled: boolean };
}) {
  const recruiting = order.status === 'RECRUITING' && groupConfig;
  const status = orderStatusChip(order);
  const cancelGuide = cancellationGuide(order);
  return (
    <WorkCard>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StatusChip tone={status.tone}>{status.label}</StatusChip>
        <span
          className={`text-sm tabular-nums ${recruiting ? 'font-bold text-(--color-status-warning-text)' : 'text-muted-foreground'}`}
        >
          {recruiting
            ? formatDeadlineCountdown(groupConfig.recruitDeadline)
            : toDate(order.createdAt).toLocaleString('ko-KR', DATE_TIME)}
        </span>
      </div>
      <p className="m-0 mt-2 text-[28px] leading-[1.3] font-extrabold tracking-[-0.03em] tabular-nums">
        {order.totalAmount.toLocaleString()}원
      </p>
      <p className="m-0 mt-0.5 font-bold tabular-nums">주문 {orderNumberText(order)}</p>
      <p className="m-0 text-sm text-muted-foreground">
        {order.saleType === 'group' ? '공동구매' : '일반 판매'}
      </p>
      {cancelGuide && (
        <div className="mt-3">
          <ProblemBox>
            <p className="m-0" role="status">
              {cancelGuide}
            </p>
            {cancelRetry && (
              <Button
                variant="outline-gray"
                className={`${SUB_BUTTON} mt-2.5 w-full`}
                onClick={cancelRetry.onClick}
                disabled={cancelRetry.disabled}
              >
                취소 다시 시도
              </Button>
            )}
          </ProblemBox>
        </div>
      )}
      {order.status === 'CANCELLED' && order.cancelReason && (
        <div className="mt-3">
          <ProblemBox>
            <strong className="block font-bold">취소 사유</strong>
            {order.cancelReason}
          </ProblemBox>
        </div>
      )}
    </WorkCard>
  );
}

export function OrderItemsCard({
  order,
  productName,
}: {
  order: Order;
  productName: string | null;
}) {
  const itemLines = resolveOrderItemLines(order);
  return (
    <WorkCard title="상품 정보">
      <div className="mt-2 flex flex-col gap-1.5">
        {itemLines ? (
          <>
            {/* 포장할 상품 — 상품마다 한 줄씩 "상품명 × 수량" */}
            {itemLines.map((line) => (
              <div key={line.key} className="flex items-start justify-between gap-3">
                <p className="m-0 min-w-0 text-base font-bold break-keep [overflow-wrap:anywhere]">
                  {line.productName} × {line.quantity}
                </p>
                {line.subtotalAmount !== null && (
                  <p className="m-0 shrink-0 text-sm text-muted-foreground tabular-nums">
                    {line.subtotalAmount.toLocaleString()}원
                  </p>
                )}
              </div>
            ))}
            <Row label="총 수량" value={`${order.quantity}개`} />
          </>
        ) : (
          <>
            <Row label="상품명" value={productName ?? order.productId} bold />
            <Row label="수량" value={`${order.quantity}개`} bold />
          </>
        )}
        <Row
          label="상품 금액"
          value={`${(order.totalAmount - order.deliveryFee).toLocaleString()}원`}
        />
        <Row label="배송비" value={`${order.deliveryFee.toLocaleString()}원`} />
        <div className="mt-1 border-0 border-t border-solid border-(--color-border) pt-2">
          <Row label="결제 금액" value={`${order.totalAmount.toLocaleString()}원`} bold />
        </div>
      </div>
    </WorkCard>
  );
}

export function OrderGroupBuyCard({
  order,
  groupConfig,
}: {
  order: Order;
  groupConfig: GroupProductConfig | null;
}) {
  if (order.saleType !== 'group' || !groupConfig) return null;
  return (
    <WorkCard title="공동구매 현황">
      <div className="mt-2 flex flex-col gap-1.5">
        <Row
          label="현재 수량"
          value={`${groupConfig.currentQuantity} / ${groupConfig.targetQuantity}개 (최소 ${groupConfig.minQuantity}개)`}
        />
        <Row
          label="모집 마감일"
          value={new Date(groupConfig.recruitDeadline).toLocaleDateString('ko-KR')}
        />
        <Row
          label="배송 예정일"
          value={new Date(groupConfig.groupDeliveryDate).toLocaleDateString('ko-KR')}
        />
      </div>
    </WorkCard>
  );
}

export function OrderDeliveryCard({ order }: { order: Order }) {
  return (
    <WorkCard title="배송 정보">
      <div className="mt-2 flex flex-col gap-1.5">
        <Row label="배송 수단" value={DELIVERY_LABEL[order.deliveryMethod]} />
        {order.saleType === 'normal' && order.requestedDeliveryDate && (
          <Row
            label="희망 배송일"
            value={new Date(order.requestedDeliveryDate).toLocaleDateString('ko-KR')}
            highlight
          />
        )}
        {order.deliveryMethod !== 'hub' ? (
          <>
            <Row
              label="주소"
              value={`${order.deliveryAddress.address} ${order.deliveryAddress.addressDetail}`}
              highlight
            />
            <Row label="우편번호" value={order.deliveryAddress.zipCode} />
            <Row label="서울·경기" value={order.isMetropolitan ? '해당' : '해당 없음'} />
          </>
        ) : (
          order.pickupCode && (
            <div className="mt-2 rounded-[14px] bg-(--nav-on) p-3 text-center text-(--nav-on-text)">
              <p className="m-0 text-sm font-bold">픽업 코드</p>
              <p className="m-0 text-2xl font-bold tracking-[0.2em] tabular-nums">
                {order.pickupCode}
              </p>
            </div>
          )
        )}
        {order.preparedAt && (
          <Row
            label="수거 예정 시각"
            value={new Date(order.preparedAt).toLocaleString('ko-KR', DATE_TIME)}
            highlight
          />
        )}
      </div>
    </WorkCard>
  );
}
