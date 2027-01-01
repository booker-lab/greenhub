'use client';

import { CalendarDays } from 'lucide-react';
import Link from 'next/link';
import { use } from 'react';
import { SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { useRoundPacking } from '@/hooks/useRoundPacking';
import { ButtonLink } from '../../../../components/Button';
import { readSafeRoundId } from '../page.logic';
import { RoundLabelPrinter } from './RoundLabelPrinter';

function RoundLabels({ roundId }: { roundId: string }) {
  // 켜 둔 동안 다시 읽어 그사이 취소된 주문이 라벨에서 빠진다. 다시 읽지 못하면 앞서 읽은 목록을 그대로 쓴다.
  const { data, error, refreshing, refresh } = useRoundPacking(roundId);
  if (data) return <RoundLabelPrinter rows={data.rows} />;
  if (!error) return <LoadingState />;
  return (
    <ErrorState
      text="라벨 자료를 불러오지 못했어요."
      onRetry={() => void refresh()}
      retrying={refreshing}
    />
  );
}

export default function RoundLabelsPage({ params }: { params: Promise<{ id: string }> }) {
  const roundId = readSafeRoundId(use(params).id);
  return (
    <PageShell>
      <PageHeader
        title="라벨 인쇄"
        backHref={roundId ? `/sale-rounds/${roundId}` : '/sale-rounds'}
        containerSize="lg"
      />
      {roundId ? (
        <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
          <RoundLabels key={roundId} roundId={roundId} />
        </div>
      ) : (
        <EmptyState
          icon={<CalendarDays size={48} strokeWidth={1.5} />}
          text="올바른 회차를 찾을 수 없습니다"
          action={
            <ButtonLink
              render={<Link href="/sale-rounds" />}
              variant="light"
              className={SUB_BUTTON}
            >
              회차 목록으로
            </ButtonLink>
          }
        />
      )}
    </PageShell>
  );
}
