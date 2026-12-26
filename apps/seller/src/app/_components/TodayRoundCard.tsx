'use client';

import type { Order, SaleRound } from '@greenhub/shared';
import { Alert, AlertDescription, AlertTitle } from '@greenhub/ui/components/alert';
import Link from 'next/link';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { STATUS_GROUP_MAP } from '@/app/orders/_constants';
import { buildOrdersHref } from '@/app/orders/orders-deep-link';
import { ROUND_COMPLETE_CONFIRM } from '@/app/sale-rounds/[id]/page.logic';
import { CloseTime } from '@/components/CloseTime';
import { ConfirmModal } from '@/components/ConfirmModal';
import {
  TodoButton,
  TodoButtonLink,
  TodoCard,
  type TodoCardItem,
  TodoSubButtonLink,
} from '@/components/TodoCard';
import { useRoundWork } from '@/hooks/useRoundWork';
import type { SellerSaleRound } from '@/hooks/useSaleRounds';
import { DRIVER_APP_URL } from '@/lib/driver-app';
import { buildPurchaseProgress, countCancellingQuantities } from '@/lib/purchase-progress';
import { deadlineTarget, formatCountdown } from '@/lib/round-deadline';
import { packingHref, shortageHref } from '@/lib/round-packing';
import { buildRoundPurchaseList } from '@/lib/round-purchase-list';
import {
  blocksRoundEnd,
  countTodayOrders,
  formatDayTime,
  resolveTodayStage,
  TODAY_STAGE_STEP,
  TODAY_STEPS,
} from '@/lib/today-stage';
import { PurchaseCard } from './PurchaseCard';

const n = (value: number) => value.toLocaleString();

/** 마감·주문 시작까지 남은 시간. 서버 렌더와 어긋나지 않게 마운트 뒤에만 센다. */
function Countdown({ round }: { round: SaleRound }) {
  const target = deadlineTarget(round);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!target || now === null) return null;
  return (
    <span className="tabular-nums" data-testid="round-deadline-strip">
      {target.label} {formatCountdown(Date.parse(target.at) - now)}
    </span>
  );
}

/** 지금 단계가 바뀌는 시각(경매 시각)을 화면을 켜 둔 채 넘겨도 다시 판정한다. */
function useMinuteNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * 오늘 화면의 지금 할 일. 회차 상태·일정과 그 회차의 진행 중 주문만 보고 카드를 바꾼다(판정은 today-stage.ts).
 * 상태를 바꾸는 버튼은 회차 상세와 같은 확인창·같은 요청을 쓴다.
 */
export function TodayRoundCard({
  round,
  detail,
  readAt = null,
  detailFailed = false,
  onRetryDetail = () => {},
  orders,
  completing,
  completeDisabled,
  onComplete,
}: {
  round: SaleRound;
  /** 상품별 수량. 아직 받지 못했으면 null이고 품목 줄만 비운다. */
  detail: SellerSaleRound | null;
  /** 상품별 수량을 서버에서 읽은 시각(ms). */
  readAt?: number | null;
  /** 상품별 수량을 받지 못했다. */
  detailFailed?: boolean;
  onRetryDetail?: () => void;
  /** 이 회차의 진행 중 주문. */
  orders: readonly Order[];
  completing: boolean;
  completeDisabled: boolean;
  onComplete: () => Promise<void>;
}) {
  const now = useMinuteNow();
  const { counts, cancelling } = useMemo(() => countTodayOrders(orders), [orders]);
  const work = useRoundWork(round.id);
  const [confirmingComplete, setConfirmingComplete] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);

  const stage = resolveTodayStage(round, counts, now, cancelling);
  if (!stage) return null;

  const { byBucket } = counts;
  // 취소가 끝나지 않은 주문은 원래 상태의 탭에 있다.
  const cancellingTab = STATUS_GROUP_MAP[orders.find(blocksRoundEnd)?.status ?? 'ACCEPTED'];
  const purchase = detail ? buildRoundPurchaseList(detail) : null;
  // 마감 뒤에는 포장 목록처럼 취소가 끝나지 않은 주문의 꽃을 빼고 센다.
  const cancellingQuantities = countCancellingQuantities(round.status === 'CLOSED' ? orders : []);
  const items: TodoCardItem[] =
    purchase && detail
      ? purchase.lines
          .map((line) => ({
            ...line,
            orderedQuantity: Math.max(
              0,
              line.orderedQuantity - (cancellingQuantities.get(line.productName) ?? 0),
            ),
          }))
          .filter((line) => line.orderedQuantity > 0)
          .map((line) => ({
            id: line.roundItemId,
            name: line.productName,
            value: `${n(line.orderedQuantity)}개`,
            imageUrl:
              detail.items.find((item) => item.id === line.roundItemId)?.productImageUrlSnapshot ??
              null,
          }))
      : [];
  // 상품별 수량과 합계가 어긋나 보이지 않게, 상세를 받았으면 그 합계를 쓴다.
  const flowers = n(purchase?.orderedTotal ?? round.counters.orderedItemQuantity);
  const roundHref = `/sale-rounds/${encodeURIComponent(round.id)}`;
  const link = (href: string, label: string) => (
    <TodoButtonLink render={<Link href={href} />}>{label}</TodoButtonLink>
  );

  const packingLink = (
    <TodoSubButtonLink render={<Link href={packingHref(round.id)} />}>
      포장 목록 보기
    </TodoSubButtonLink>
  );

  // 마감 뒤 준비 시작 전에는 꽃을 사고 포장한다. 이미 준비 시작했어도 적어 둔 꽃이 모자라면 배송 전까지 이어 적는다.
  const progress =
    purchase && buildPurchaseProgress(purchase.lines, work.bought, cancellingQuantities);
  if (
    stage === 'AUCTION' ||
    stage === 'PREPARE' ||
    (stage === 'READY' && progress?.recorded && !progress.done)
  ) {
    return (
      <PurchaseCard
        auctionAt={round.schedule.auctionAt}
        deliveryStartAt={round.schedule.deliveryStartAt}
        beforeAuction={stage === 'AUCTION'}
        progress={progress}
        readAt={readAt}
        images={Object.fromEntries(
          (detail?.items ?? []).map((item) => [item.productId, item.productImageUrlSnapshot]),
        )}
        unsaved={work.unsaved}
        failed={detailFailed}
        onRetry={onRetryDetail}
        onBought={work.setBought}
        packAction={link(packingHref(round.id), '포장하기')}
        otherAction={packingLink}
        shortageHref={(productId) => shortageHref(round.id, productId)}
      />
    );
  }

  const describe = (): {
    title: string;
    body?: ReactNode;
    items?: TodoCardItem[];
    action: ReactNode;
    hint?: string;
  } => {
    switch (stage) {
      case 'SCHEDULED':
        return {
          title: '곧 주문이 열려요',
          body: (
            <>
              <span className="block">{formatDayTime(round.schedule.orderOpenAt)}에 시작해요</span>
              <Countdown round={round} />
            </>
          ),
          action: link(roundHref, '회차 확인하기'),
          hint: '열리기 전까지 상품과 일정을 고칠 수 있어요.',
        };
      case 'OPEN':
        return {
          title: `지금까지 꽃 ${flowers}개 주문`,
          body: (
            <>
              <span className="block">
                <CloseTime value={round.schedule.orderCloseAt} />에 마감해요
              </span>
              <Countdown round={round} />
            </>
          ),
          items,
          action: link(buildOrdersHref({ tab: 'ACTION_REQUIRED', roundId: round.id }), '주문 보기'),
        };
      case 'READY':
        return {
          title: `기사가 가져갈 주문 ${n(byBucket.PREPARING)}건`,
          body: `${formatDayTime(round.schedule.deliveryStartAt)}부터 배송해요`,
          items,
          action: (
            <div className="flex flex-col gap-2">
              {link(buildOrdersHref({ tab: 'WAITING', roundId: round.id }), '주문 목록 보기')}
              {packingLink}
              <a
                href={DRIVER_APP_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center justify-center text-sm font-bold text-(--todo-sub) underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white"
              >
                기사 앱 열기
              </a>
            </div>
          ),
        };
      case 'DELIVERING':
        return {
          title: `배송 중인 주문 ${n(byBucket.DELIVERING)}건`,
          body:
            byBucket.PREPARING > 0
              ? `출발 전 ${n(byBucket.PREPARING)}건이 남아 있어요`
              : `${formatDayTime(round.schedule.deliveryEndAt)}까지 배송해요`,
          action: (
            <div className="flex flex-col gap-2">
              {link(buildOrdersHref({ tab: 'IN_DELIVERY', roundId: round.id }), '배송 상황 보기')}
              {byBucket.PREPARING > 0 && packingLink}
            </div>
          ),
        };
      case 'HELD':
        return {
          title: `배송 보류 ${n(byBucket.HELD)}건만 남았어요`,
          body: '보류를 해결해야 회차를 끝낼 수 있어요.',
          action: link(
            buildOrdersHref({ tab: 'ACTION_REQUIRED', heldOnly: true, roundId: round.id }),
            '보류 해결하기',
          ),
        };
      case 'PAYMENT':
        return {
          title: `결제를 기다리는 주문 ${n(byBucket.PAYMENT_PENDING)}건`,
          body: '결제가 끝나거나 취소되면 회차를 끝낼 수 있어요.',
          action: link(buildOrdersHref({ tab: 'ACTION_REQUIRED', roundId: round.id }), '주문 보기'),
        };
      case 'CANCELLING':
        return {
          title: `취소가 끝나지 않은 주문 ${n(cancelling)}건만 남았어요`,
          body: '취소가 끝나야 회차를 끝낼 수 있어요.',
          action: link(buildOrdersHref({ tab: cancellingTab, roundId: round.id }), '주문 보기'),
        };
      case 'FINISHED':
        return {
          title: '남은 주문이 없어요',
          body: '회차를 완료하면 이 회차 일이 끝나요.',
          action: (
            <TodoButton
              onClick={() => {
                setCompleteError(null);
                setConfirmingComplete(true);
              }}
              disabled={completeDisabled}
            >
              회차 완료
            </TodoButton>
          ),
        };
    }
  };
  const view = describe();

  return (
    <>
      <TodoCard
        steps={TODAY_STEPS}
        step={TODAY_STAGE_STEP[stage]}
        title={view.title}
        items={view.items}
        hint={view.hint}
        action={view.action}
      >
        {view.body}
      </TodoCard>
      {completeError && (
        <Alert variant="destructive" role="alert">
          <AlertTitle>회차를 완료하지 못했어요</AlertTitle>
          <AlertDescription>{completeError}</AlertDescription>
        </Alert>
      )}
      <ConfirmModal
        opened={confirmingComplete}
        {...ROUND_COMPLETE_CONFIRM}
        confirmColor="brand"
        loading={completing}
        onConfirm={async () => {
          try {
            await onComplete();
          } catch (error) {
            setCompleteError(
              error instanceof Error ? error.message : '회차 상태를 변경하지 못했습니다.',
            );
          }
          setConfirmingComplete(false);
        }}
        onClose={() => {
          if (!completing) setConfirmingComplete(false);
        }}
      />
    </>
  );
}
