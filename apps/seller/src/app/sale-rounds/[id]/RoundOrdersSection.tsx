'use client';

import type { Order, SaleRound } from '@greenhub/shared';
import Link from 'next/link';
import { useMemo } from 'react';
import { HINT, SUB_BUTTON } from '@/components/form-parts';
import { ErrorState, isUnread, ProblemBox } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import {
  buildRoundOrderStats,
  canBulkPrepare,
  countRoundOrders,
  hasOrdersHiddenFromDriver,
  listBulkPrepareTargets,
} from '@/lib/round-orders';
import { packingHref } from '@/lib/round-packing';
import { ButtonLink } from '../../../components/Button';

// 회차 상세 "이 회차 주문": 상태별 건수(누르면 그 주문 목록), 포장 목록으로 가는 길,
// 마감 뒤에도 준비 시작 전 주문이 남으면 기사 화면에 안 보인다는 경고.
// "모두 준비 시작"은 포장 목록 끝에 있다. 마감 회차는 할 일 카드(TodayRoundCard)가 포장 목록으로 잇고,
// 여기에는 그 카드가 없는 회차(주문받는 중·취소 처리 중)의 길만 둔다.
// 문구에 회차 상태 이름("판매 중"·"주문 마감"·"배송 완료")이나 "배송 보류"를 쓰지 않는다
// (회차 상세 E2E가 그 글자를 한 곳에서만 찾는다).
export function RoundOrdersSection({
  round,
  roundOrders,
  waiting,
  error,
  onRefresh,
}: {
  round: Pick<SaleRound, 'id' | 'status' | 'cancellation'>;
  /** 이 회차의 주문. */
  roundOrders: readonly Order[];
  /** 아직 한 번도 받지 못했다. */
  waiting: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  const counts = useMemo(() => countRoundOrders(roundOrders), [roundOrders]);
  const stats = useMemo(() => buildRoundOrderStats(counts, round.id), [counts, round.id]);
  const targetCount = listBulkPrepareTargets(roundOrders).length;
  const showPackingLink =
    canBulkPrepare(round.status, targetCount) &&
    (round.status === 'OPEN' || round.cancellation !== null);

  return (
    <WorkCard
      title="이 회차 주문"
      aside={
        !waiting &&
        !isUnread(error, roundOrders.length > 0) && (
          <span className="text-sm text-muted-foreground tabular-nums">
            총 {counts.total.toLocaleString()}건
          </span>
        )
      }
    >
      <div className="mt-2 flex flex-col gap-3">
        {waiting ? (
          <p className={HINT}>주문을 불러오는 중…</p>
        ) : error && roundOrders.length === 0 ? (
          <ErrorState
            text="주문을 불러오지 못했어요."
            onRetry={onRefresh}
            retryLabel="다시 불러오기"
          />
        ) : (
          <>
            {error && (
              <p role="alert" className="m-0 text-sm text-(--color-danger)">
                최신 주문을 불러오지 못해 이전 건수를 보여 줘요.
              </p>
            )}
            {counts.total === 0 ? (
              <p className={HINT}>아직 이 회차 주문이 없어요.</p>
            ) : (
              <div className="grid grid-cols-4 gap-1">
                {stats.map((stat) => (
                  <Link
                    key={stat.key}
                    href={stat.href}
                    aria-label={`${stat.label} ${stat.count.toLocaleString()}건 주문 보기`}
                    className="flex min-h-11 flex-col items-start justify-center rounded-[14px] px-1 py-2 text-foreground no-underline hover:bg-(--color-surface-muted)"
                  >
                    <span className="text-xs whitespace-nowrap text-muted-foreground">
                      {stat.label}
                    </span>
                    <span
                      className={`text-lg leading-tight font-extrabold tabular-nums ${
                        stat.count === 0
                          ? 'text-muted-foreground'
                          : stat.key === 'HELD'
                            ? 'text-(--color-danger)'
                            : ''
                      }`}
                    >
                      {stat.count.toLocaleString()}건
                    </span>
                  </Link>
                ))}
              </div>
            )}

            {hasOrdersHiddenFromDriver(round.status, targetCount) && (
              <div role="alert">
                <ProblemBox>
                  <strong className="block font-bold">기사 화면에 아직 안 보여요</strong>
                  결제 완료 {targetCount.toLocaleString()}건이 아직 준비 시작 전이에요. 준비 시작을
                  해야 기사 화면에 나와요.
                </ProblemBox>
              </div>
            )}

            {showPackingLink && (
              <ButtonLink
                render={<Link href={packingHref(round.id)} />}
                variant="light"
                className={`${SUB_BUTTON} w-full`}
              >
                포장 목록 보기
              </ButtonLink>
            )}
          </>
        )}
      </div>
    </WorkCard>
  );
}
