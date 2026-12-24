'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { HINT } from '@/components/form-parts';
import { ProblemBox } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import { useRoundWork } from '@/hooks/useRoundWork';
import { buildPurchaseProgress } from '@/lib/purchase-progress';
import { findShortageOrders, packingRowName, type ShortageOrder } from '@/lib/round-packing';
import { buildRoundPurchaseList } from '@/lib/round-purchase-list';
import { CallBuyerButton } from '../_components/CallBuyerButton';
import { RoundPackingGate, type RoundPackingView } from '../_components/RoundPackingGate';
import { ShortageOrderCard } from '../_components/ShortageOrderCard';

function ShortageOrders({ view, productId }: { view: RoundPackingView; productId: string }) {
  const { bought } = useRoundWork(view.round.id);
  const line = buildPurchaseProgress(buildRoundPurchaseList(view.round).lines, bought).lines.find(
    (item) => item.productId === productId,
  );

  if (!line) {
    return (
      <WorkCard title="모자란 꽃이 없어요">
        <p className={`${HINT} mt-1`}>이 꽃은 지금 주문받은 개수가 없어요.</p>
      </WorkCard>
    );
  }

  const shortage = findShortageOrders(view.rows, productId, line.missing);
  const needed = shortage.orders.filter((order) => order.needed);
  const rest = shortage.orders.filter((order) => !order.needed);
  const renderOrders = (orders: ShortageOrder[]) => (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
      {orders.map((order) => (
        <ShortageOrderCard
          key={order.row.orderId}
          order={order}
          callButton={
            <CallBuyerButton
              storeId={view.storeId}
              accessToken={view.accessToken}
              orderId={order.row.orderId}
              name={order.row.buyerName ?? packingRowName(order.row)}
            />
          }
        />
      ))}
    </div>
  );

  return (
    <>
      <WorkCard
        title={
          shortage.missing > 0
            ? `${line.productName} ${shortage.missing.toLocaleString()}개가 모자라요`
            : `${line.productName}, 이제 모자라지 않아요`
        }
      >
        <p className={`${HINT} mt-1 tabular-nums`}>
          주문 {line.needed.toLocaleString()}개, 산 것 {(line.bought ?? 0).toLocaleString()}개
          {shortage.cancellingQuantity > 0 &&
            `, 취소 처리 중 ${shortage.cancellingQuantity.toLocaleString()}개`}
        </p>
        {needed.length > 0 && (
          <p className="m-0 mt-2 break-keep">
            늦게 들어온 주문 <strong>{needed.length.toLocaleString()}건</strong>까지 취소하면
            채워져요. 먼저 전화로 알려 주세요.
          </p>
        )}
      </WorkCard>
      {needed.length > 0 && (
        <>
          <ProblemBox>
            <strong className="block font-bold">주문을 취소하면 그 주문이 모두 취소돼요</strong>이
            꽃만 뺄 수는 없어요. 함께 주문한 다른 상품까지 취소되고 결제 금액이 전액 환불돼요.
            되돌릴 수 없어요.
          </ProblemBox>
          {renderOrders(needed)}
        </>
      )}
      {rest.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center px-1 text-sm font-bold text-muted-foreground">
            이 꽃이 든 더 먼저 들어온 주문 {rest.length.toLocaleString()}건
          </summary>
          <div className="mt-1">{renderOrders(rest)}</div>
        </details>
      )}
    </>
  );
}

/** 모자란 꽃(Q62): 그 꽃이 든 주문을 늦게 들어온 순서로 보이고 전화와 주문 취소로 잇는다. */
export default function ShortagePage() {
  const { roundId } = useParams<{ roundId: string }>();
  const productId = useSearchParams().get('product') ?? '';
  return (
    <RoundPackingGate roundId={roundId} title="모자란 꽃" backHref="/">
      {(view) => <ShortageOrders view={view} productId={productId} />}
    </RoundPackingGate>
  );
}
