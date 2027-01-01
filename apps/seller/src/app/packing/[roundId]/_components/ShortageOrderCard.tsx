import Link from 'next/link';
import type { ReactNode } from 'react';
import { ButtonLink } from '../../../../components/Button';
import { WorkCard } from '../../../../components/WorkCard';
import { packingRowName, type ShortageOrder } from '../../../../lib/round-packing';
import { formatDayTime } from '../../../../lib/today-stage';
import { buildOrderCancelHref } from '../../../orders/[id]/cancel-link';

/** 모자란 꽃이 든 주문 하나. 취소하면 함께 사라지는 다른 상품을 버튼 위에 밝힌다. */
export function ShortageOrderCard({
  order: { row, quantity, others },
  callButton,
}: {
  order: ShortageOrder;
  callButton: ReactNode;
}) {
  const name = packingRowName(row);
  const buyer = row.recipientName && row.buyerName ? ` · 주문한 분 ${row.buyerName}` : '';
  return (
    <WorkCard>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 break-keep [overflow-wrap:anywhere]">
          <h3 className="m-0 text-[17px] leading-normal font-bold">{name}</h3>
          <p className="m-0 text-sm text-muted-foreground">
            {row.createdAt ? `${formatDayTime(row.createdAt)} 주문` : '주문 시각을 몰라요'}
            {buyer}
          </p>
        </div>
        <span className="shrink-0 text-[21px] font-bold tabular-nums">
          {quantity.toLocaleString()}개
        </span>
      </div>
      {others.length > 0 && (
        <p className="m-0 mt-2 text-sm font-bold break-keep text-(--color-danger) [overflow-wrap:anywhere]">
          함께 취소되는 상품:{' '}
          {others
            .map((item) => `${item.productName} ${item.quantity.toLocaleString()}개`)
            .join(', ')}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        {callButton}
        <ButtonLink
          variant="light-destructive"
          className="h-12 min-w-0 flex-1 rounded-[14px] px-3"
          aria-label={`${name} 주문 취소`}
          render={<Link href={buildOrderCancelHref(row.orderId)} />}
        >
          주문 취소
        </ButtonLink>
      </div>
    </WorkCard>
  );
}
