'use client';

import { CalendarDays } from 'lucide-react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { use } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { EmptyState, LoadingState, ReadFailedState } from '@/components/StateViews';
import { useRoundPackingList } from '@/hooks/useRoundPackingList';
import { ButtonLink } from '../../../../components/Button';
import { readSafeRoundId } from '../page.logic';
import { RoundLabelPrinter } from './RoundLabelPrinter';

function RoundLabels({ roundId }: { roundId: string }) {
  const { data: session } = useSession();
  const { rows, failed, retry } = useRoundPackingList(
    session?.user.storeId,
    session?.user.accessToken,
    roundId,
  );
  if (failed) return <ReadFailedState text="라벨 자료를 불러오지 못했어요." onRetry={retry} />;
  if (!rows) return <LoadingState />;
  return <RoundLabelPrinter rows={rows} />;
}

export default function RoundLabelsPage({ params }: { params: Promise<{ id: string }> }) {
  const roundId = readSafeRoundId(use(params).id);
  return (
    <PageShell>
      <PageHeader
        title="라벨 인쇄"
        backHref={roundId ? `/sale-rounds/${roundId}` : '/sale-rounds'}
      />
      {roundId ? (
        <RoundLabels roundId={roundId} />
      ) : (
        <EmptyState
          icon={<CalendarDays size={48} strokeWidth={1.5} />}
          text="올바른 회차를 찾을 수 없습니다"
          action={
            <ButtonLink render={<Link href="/sale-rounds" />} variant="light">
              회차 목록으로
            </ButtonLink>
          }
        />
      )}
    </PageShell>
  );
}
