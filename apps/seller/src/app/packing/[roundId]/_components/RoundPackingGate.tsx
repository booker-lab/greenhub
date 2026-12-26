'use client';

import { CalendarDays } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { readSafeRoundId } from '@/app/sale-rounds/[id]/page.logic';
import { ButtonLink } from '@/components/Button';
import { SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, ErrorState, LoadingState, ProblemBox } from '@/components/StateViews';
import { type RoundPacking, useRoundPacking } from '@/hooks/useRoundPacking';
import { isRoundCancelling } from '@/lib/today-stage';

export interface RoundPackingView extends RoundPacking {
  storeId: string | null;
  accessToken: string | null;
  refresh: () => void;
}

const HomeLink = () => (
  <ButtonLink render={<Link href="/" />} variant="light" className={SUB_BUTTON}>
    오늘로 돌아가기
  </ButtonLink>
);

function NoRound({ text }: { text: string }) {
  return (
    <EmptyState
      icon={<CalendarDays size={48} strokeWidth={1.5} />}
      text={text}
      action={<HomeLink />}
    />
  );
}

function RoundPackingContent({
  roundId,
  title,
  backHref,
  right,
  children,
}: {
  roundId: string;
  title: string;
  backHref: string;
  right?: (view: RoundPackingView) => ReactNode;
  children: (view: RoundPackingView) => ReactNode;
}) {
  const packing = useRoundPacking(roundId);
  const { data, error, notFound, refreshing, storeId, accessToken } = packing;
  const refresh = () => void packing.refresh();
  const cancelled = data?.round.status === 'CANCELLED';
  // 이전 목록이 비어 있는데 다시 읽지 못했으면 주문이 없는 것이 아니라 모르는 것이다.
  const unread = Boolean(error) && data?.rows.length === 0;
  const view = data && !cancelled && !unread ? { ...data, storeId, accessToken, refresh } : null;

  return (
    <PageShell>
      <PageHeader
        title={title}
        backHref={backHref}
        containerSize="lg"
        right={view && right?.(view)}
      />
      <div className="mx-auto flex max-w-[1140px] flex-col gap-3 px-3.5 pt-1 pb-6">
        {notFound ? (
          <NoRound text="이 회차를 찾을 수 없어요." />
        ) : cancelled ? (
          <NoRound text="취소된 회차예요. 포장할 주문이 없어요." />
        ) : (
          <>
            {error && (
              <ErrorState
                text={
                  view
                    ? '최신 주문을 확인하지 못해 이전 목록을 보여 줘요. 그 사이 취소된 주문이 있을 수 있어요.'
                    : `주문을 불러오지 못했어요. ${error}`
                }
                onRetry={refresh}
                retrying={refreshing}
              />
            )}
            {!view && !error && <LoadingState />}
            {view && isRoundCancelling(view.round) && (
              <div role="alert">
                <ProblemBox>
                  <strong className="block font-bold">이 회차는 취소 처리 중이에요</strong>
                  포장하거나 준비 시작하지 말고 회차 화면에서 진행 상황을 확인해 주세요.
                </ProblemBox>
              </div>
            )}
            {view && children(view)}
          </>
        )}
      </div>
    </PageShell>
  );
}

/** 회차 하나의 포장 목록을 읽는 화면 틀. 불러오는 중·실패·회차 없음·취소된 회차를 함께 맡는다. */
export function RoundPackingGate({
  roundId,
  ...props
}: Omit<Parameters<typeof RoundPackingContent>[0], 'roundId'> & { roundId: string }) {
  const safeId = readSafeRoundId(roundId);
  if (safeId) return <RoundPackingContent key={safeId} roundId={safeId} {...props} />;
  return (
    <PageShell>
      <PageHeader title={props.title} backHref="/" containerSize="lg" />
      <NoRound text="회차 주소가 올바르지 않아요." />
    </PageShell>
  );
}
