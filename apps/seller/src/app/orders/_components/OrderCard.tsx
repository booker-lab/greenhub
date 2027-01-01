'use client';

import { formatKoreanMonthDayKST, type Order } from '@greenhub/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { memo } from 'react';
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

// 검색·필터로 목록이 다시 계산돼도 같은 주문 객체의 카드는 다시 그리지 않는다.
export const OrderCard = memo(function OrderCard({ order }: { order: Order }) {
  const router = useRouter();
  const detailHref = orderHref(order);
  const action = orderRowAction(order);
  const status = orderStatusChip(order);
  // 주문자 · 배송 수단 · 배송일("9월 29일"). 값이 없는 조각은 빼서 빈 구분자를 남기지 않는다.
  const metaLine = [
    displayBuyerName(order),
    DELIVERY_LABEL[order.deliveryMethod],
    formatKoreanMonthDayKST(order.requestedDeliveryDate),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: 카드 어디를 눌러도 상세로 간다. 키보드는 카드 안 상품 이름 링크로 간다.
    // biome-ignore lint/a11y/noStaticElementInteractions: 위와 같다.
    <div
      data-testid="order-card"
      className="block cursor-pointer rounded-card bg-card p-[18px]"
      onClick={() => router.push(detailHref)}
    >
      <div className="flex items-center justify-between gap-3">
        <StatusChip tone={status.tone}>{status.label}</StatusChip>
        <span className="text-[17px] font-bold whitespace-nowrap tabular-nums">
          {order.totalAmount.toLocaleString()}원
        </span>
      </div>

      {/* 이름은 말줄임 없이 낱말 단위로 줄을 바꾸고, 띄어쓰기 없는 긴 이름은 카드 밖으로 넘치지 않게 끊는다. */}
      <div className="mt-2 flex items-start justify-between gap-3 text-[17px] font-bold">
        {/* 키보드·화면 낭독기로 카드를 여는 링크. 카드 클릭과 겹쳐 두 번 이동하지 않게 전파를 막는다. */}
        <Link
          href={detailHref}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex min-h-11 min-w-0 items-center rounded-[6px] break-keep text-foreground no-underline outline-none [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {summarizeOrderProducts(order) ?? '상품'}
        </Link>
        <span className="shrink-0 whitespace-nowrap tabular-nums">{orderQuantityText(order)}</span>
      </div>

      <div className="mt-0.5 flex items-end justify-between gap-3 text-sm text-muted-foreground">
        {/* 손님 이름은 상세와 같은 표시 규칙. 전화는 카드에 싣지 않고 검색에만 쓴다. */}
        <div className="min-w-0 break-keep [overflow-wrap:anywhere]">
          <span className="block">{metaLine}</span>
          <span className="block tabular-nums">
            {orderNumberText(order)} · {formatRelativeTime(order.createdAt)}
          </span>
        </div>
        <span
          aria-hidden
          className={`inline-flex shrink-0 items-center gap-0.5 font-bold whitespace-nowrap ${
            action.problem ? 'text-(--color-danger)' : 'text-(--color-primary-dark)'
          }`}
        >
          {action.label}
          <ChevronRight className="size-4" />
        </span>
      </div>

      {order.status === 'RECRUITING' && (
        <p className="m-0 mt-3 rounded-[14px] bg-(--color-surface-muted) px-3 py-2.5 text-sm break-keep">
          <strong className="block font-bold">공동구매 모집 중</strong>
          모집 마감 후 인원 충족 시 자동 확정됩니다.
        </p>
      )}

      {order.status === 'HUB_ARRIVED' && order.pickupCode && (
        <p className="m-0 mt-3 rounded-[14px] bg-(--nav-on) px-3 py-2.5 text-center text-sm font-bold text-(--nav-on-text)">
          픽업 코드
          <span className="block text-2xl tracking-[0.2em] tabular-nums">{order.pickupCode}</span>
        </p>
      )}
    </div>
  );
});
