'use client';

import type { Order, Product, SaleRound } from '@greenhub/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { ErrorState } from '@/components/StateViews';
import { LinkCard, WorkCard } from '@/components/WorkCard';
import { buildTodayTasks, isProblemTask } from './today-tasks';

const PROBLEM_HINT: Record<string, string> = {
  operations: '환불·결제·연락·사진 확인이 필요해요',
  'cancel-stopped': '환불이 끝나지 않았어요',
  held: '고객과 통화한 뒤 다시 배송해요',
  delayed: '배송일이 지났어요',
  'round-delivery': '배송일이 지난 회차 주문이 있어요',
};

/** 홈이 읽는 자료 하나의 상태. hasLoaded=false면 건수를 아직 모른다. */
export interface HomeReadState {
  hasLoaded: boolean;
  error: string | null;
  onRetry: () => void;
}

/**
 * 지금 할 일 카드 아래의 나머지 일. 문제는 한 건씩 빨간 줄로 먼저, 그 밖의 할 일은 한 카드에 모은다
 * (줄 계산은 today-tasks.ts). 카드에 나온 회차의 준비·배송 줄은 되풀이하지 않는다.
 * 상품 집계는 신뢰 가능할 때만 사용한다. 상품 조회 실패·로딩 중에는
 * 비활성 상품 0건으로 오인하지 않고 경고로 분리한다.
 * 주문이나 운영 기록을 읽지 못했거나 읽는 중이면 할 일이 없다고 말하지 않는다.
 */
export function TodayTasks({
  orders,
  ordersReady,
  rounds,
  products,
  productsError,
  productsTrustworthy,
  openIssueCount,
  unreadableIssueCount,
  issuesRead,
  startSetupIncomplete,
  cardRoundId,
  cancellingRounds,
}: {
  orders: Order[];
  /** 지금 주문을 아는지. 받기 전이거나 다시 읽지 못했으면 할 일이 없다고 말하지 않는다(안내는 화면이 맡는다). */
  ordersReady: boolean;
  rounds: readonly SaleRound[];
  products: Product[];
  productsError: string | null;
  productsTrustworthy: boolean;
  /** 가게 전체 열린 운영 기록 수(환불·결제·연락·사진 확인 필요). */
  openIssueCount: number;
  /** 형식이 깨져 읽지 못한 열린 운영 기록 수. */
  unreadableIssueCount: number;
  issuesRead: HomeReadState;
  /** 시작 체크리스트(상품·회차·정산 계좌)를 모두 마쳤다고 확인하지 못했는지. 그동안 완료 문구를 보이지 않는다. */
  startSetupIncomplete: boolean;
  /** 지금 할 일 카드에 나온 회차. */
  cardRoundId: string | null;
  cancellingRounds: readonly SaleRound[];
}) {
  const inactiveCount = productsTrustworthy ? products.filter((p) => !p.isActive).length : 0;
  const tasks = buildTodayTasks({
    orders,
    rounds,
    openIssueCount,
    unreadableIssueCount,
    inactiveCount,
    excludeRoundId: cardRoundId,
  });
  const problems = tasks.filter(isProblemTask);
  const others = tasks.filter((task) => !isProblemTask(task));
  const nothingLeft = tasks.length === 0 && cancellingRounds.length === 0;
  const issuesFailed = issuesRead.error !== null;
  const readsKnown = ordersReady && issuesRead.hasLoaded && !issuesFailed;
  // 상품을 확인하는 중에는 다 끝났다고 말하지 않고 카드를 숨겨 둔다.
  const checkingProducts = !productsTrustworthy && productsError === null;
  const showCard =
    others.length > 0 || productsError !== null || (nothingLeft && readsKnown && !checkingProducts);

  return (
    <>
      {issuesFailed && (
        <ErrorState
          text={
            issuesRead.hasLoaded
              ? '운영 기록을 확인하지 못했어요. 이전에 읽은 내용을 보여 줘요.'
              : '운영 기록을 확인하지 못했어요.'
          }
          onRetry={issuesRead.onRetry}
        />
      )}
      {cancellingRounds.map((round) => (
        <LinkCard
          key={round.id}
          problem
          href={`/sale-rounds/${encodeURIComponent(round.id)}`}
          title={`${round.name} 취소가 끝나지 않았어요`}
          description="회차 화면에서 진행 상황을 확인하세요"
        />
      ))}
      {problems.map((task) => (
        <LinkCard
          key={task.key}
          problem
          href={task.href}
          title={task.label}
          description={PROBLEM_HINT[task.key]}
        />
      ))}
      {showCard && (
        <WorkCard title={cardRoundId ? '다른 할 일' : '오늘 할 일'} className="pb-2.5">
          {productsError && (
            <p role="alert" className="m-0 mt-1 text-sm break-keep text-muted-foreground">
              상품을 불러오지 못해 판매를 멈춘 상품이 있는지 확인하지 못했어요.
            </p>
          )}
          {nothingLeft && readsKnown && (
            <p className="m-0 mt-1 text-sm text-muted-foreground">
              {cardRoundId
                ? '다른 할 일은 없어요'
                : productsTrustworthy && !startSetupIncomplete
                  ? '오늘 할 일을 모두 마쳤어요'
                  : '주문 할 일은 없습니다.'}
            </p>
          )}
          {others.map((task) => (
            <Link
              key={task.key}
              href={task.href}
              className="flex min-h-11 items-center justify-between gap-3 border-0 border-solid border-(--color-border) py-2 text-foreground no-underline [&+a]:border-t"
            >
              <span className="break-keep tabular-nums">
                {task.label}
                {task.detail && (
                  <span className="block text-sm text-muted-foreground">{task.detail}</span>
                )}
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ))}
        </WorkCard>
      )}
    </>
  );
}
