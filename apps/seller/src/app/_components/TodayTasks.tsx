'use client';

import type { Order, Product, SaleRound } from '@greenhub/shared';
import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { LinkCard, WorkCard } from '@/components/WorkCard';
import { buildTodayTasks, isProblemTask } from './today-tasks';

const PROBLEM_HINT: Record<string, string> = {
  operations: '환불·결제·연락·사진 확인이 필요해요',
  held: '고객과 통화한 뒤 다시 배송해요',
  delayed: '배송일이 지났어요',
  'round-delivery': '배송일이 지난 회차 주문이 있어요',
};

/**
 * 지금 할 일 카드 아래의 나머지 일. 문제는 한 건씩 빨간 줄로 먼저, 그 밖의 할 일은 한 카드에 모은다
 * (줄 계산은 today-tasks.ts). 카드에 나온 회차의 준비·배송 줄은 되풀이하지 않는다.
 * 상품 집계는 신뢰 가능할 때만 사용한다. 상품 조회 실패·로딩 중에는
 * 비활성 상품 0건으로 오인하지 않고 경고로 분리한다.
 */
export function TodayTasks({
  orders,
  ordersReady,
  products,
  productsError,
  productsTrustworthy,
  openIssueCount,
  startSetupIncomplete,
  cardRoundId,
  cancellingRounds,
}: {
  orders: Order[];
  /** 주문을 받았는지. 받기 전에는 할 일이 없다고 말하지 않는다. */
  ordersReady: boolean;
  products: Product[];
  productsError: string | null;
  productsTrustworthy: boolean;
  /** 가게 전체 열린 운영 기록 수(환불·결제·연락·사진 확인 필요). */
  openIssueCount: number;
  /** 시작 체크리스트(상품·회차·정산 계좌)를 모두 마쳤다고 확인하지 못했는지. 그동안 완료 문구를 보이지 않는다. */
  startSetupIncomplete: boolean;
  /** 지금 할 일 카드에 나온 회차. */
  cardRoundId: string | null;
  cancellingRounds: readonly SaleRound[];
}) {
  const inactiveCount = productsTrustworthy ? products.filter((p) => !p.isActive).length : 0;
  const tasks = buildTodayTasks({
    orders,
    openIssueCount,
    inactiveCount,
    excludeRoundId: cardRoundId,
  });
  const problems = tasks.filter(isProblemTask);
  const others = tasks.filter((task) => !isProblemTask(task));
  const nothingLeft = tasks.length === 0 && cancellingRounds.length === 0;
  const showCard = others.length > 0 || !productsTrustworthy || (nothingLeft && ordersReady);

  return (
    <>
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
          {!productsTrustworthy && (
            <p
              role={productsError ? 'alert' : 'status'}
              className="m-0 mt-1 text-sm break-keep text-muted-foreground"
            >
              {productsError
                ? '상품 정보를 불러오지 못했습니다. 비활성 상품 점검을 건너뜁니다.'
                : '상품 상태 확인 중… 비활성 상품 점검을 잠시 건너뜁니다.'}
            </p>
          )}
          {nothingLeft && ordersReady && (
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
              <span className="break-keep tabular-nums">{task.label}</span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ))}
        </WorkCard>
      )}
    </>
  );
}
