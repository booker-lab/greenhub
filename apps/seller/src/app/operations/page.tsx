'use client';

import { ChevronRight, RefreshCcw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  issueDescription,
  issueOrderText,
  issueTitle,
  unreadableIssuesMessage,
} from '@/app/orders/[id]/operation-issues';
import { HINT, INNER_BOX } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { PillTabs } from '@/components/PillTabs';
import { EmptyState, ErrorState, LoadingState, ProblemBox } from '@/components/StateViews';
import { StatusChip } from '@/components/StatusChip';
import { WorkCard } from '@/components/WorkCard';
import { useStoreOperationIssues } from '@/hooks/useStoreOperationIssues';
import { LoadingButton } from '../../components/Button';
import {
  canManuallyResolve,
  manualResolverLabel,
  type StoreOperationIssue,
} from './manual-resolve';
import { ResolveIssueModal } from './ResolveIssueModal';

// 열린 기록은 심각도, 닫힌 기록은 회색 칩이다(ui-redesign-plan.md §5.1).
const SEVERITY_META = {
  critical: { label: '긴급', tone: 'problem' },
  warning: { label: '주의', tone: 'prep' },
  info: { label: '참고', tone: 'done' },
} as const;

const STATUS_LABELS = { OPEN: '확인 필요', RESOLVED: '해결', DISMISSED: '종료' } as const;
/** 카드 아래 글자 버튼·링크. 누르는 높이는 44px이다. */
const ROW_ACTION =
  'inline-flex min-h-11 cursor-pointer appearance-none items-center gap-0.5 rounded-[6px] border-0 bg-transparent p-0 text-sm font-bold whitespace-nowrap text-(--color-primary-dark) no-underline outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Seoul',
  }).format(new Date(value));
}

function IssueRow({
  issue,
  role,
  canResolve,
  onResolve,
}: {
  issue: StoreOperationIssue;
  role: string | null;
  canResolve: boolean;
  onResolve: (issue: StoreOperationIssue) => void;
}) {
  const severity = SEVERITY_META[issue.severity];
  const open = issue.status === 'OPEN';
  const resolution = issue.resolution;
  return (
    <WorkCard className="flex flex-col break-keep [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <StatusChip tone={open ? severity.tone : 'done'}>
          {open ? severity.label : STATUS_LABELS[issue.status]}
        </StatusChip>
        <span className="text-sm text-muted-foreground tabular-nums">
          {formatDateTime(issue.updatedAt)}
        </span>
      </div>
      <p
        className={`m-0 mt-2 text-[17px] leading-[1.4] font-bold ${open && issue.severity === 'critical' ? 'text-(--color-danger)' : ''}`}
      >
        {issueTitle(issue)}
      </p>
      <p className={`${HINT} mt-1`}>{issueDescription(issue, role)}</p>
      {issue.type === 'UNKNOWN' && (
        <p className={`${HINT} mt-1 tabular-nums`}>{issueOrderText(issue)}</p>
      )}
      {resolution && (
        <div className={`${INNER_BOX} mt-3`}>
          <p className={HINT}>
            {manualResolverLabel(resolution)}가 직접 닫았어요 ·{' '}
            {formatDateTime(resolution.resolvedAt)}
          </p>
          <p className="m-0 mt-0.5 text-sm">{resolution.memo}</p>
        </div>
      )}
      <div className="mt-auto -mb-2 flex flex-wrap items-center justify-between gap-x-5 pt-1">
        {issue.orderId && (
          <Link href={`/orders/${encodeURIComponent(issue.orderId)}`} className={ROW_ACTION}>
            주문 보기
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        )}
        {canResolve && (
          <button type="button" className={ROW_ACTION} onClick={() => onResolve(issue)}>
            해결로 닫기
          </button>
        )}
      </div>
    </WorkCard>
  );
}

type IssueTab = 'OPEN' | 'ALL';

export default function OperationsPage() {
  const {
    issues,
    openIssues,
    unreadableCount,
    loading,
    error,
    hasLoaded,
    reload,
    resolveIssue,
    role,
  } = useStoreOperationIssues();
  const [tab, setTab] = useState<IssueTab>('OPEN');
  const [resolving, setResolving] = useState<StoreOperationIssue | null>(null);
  const visible = tab === 'OPEN' ? openIssues : issues;

  return (
    <PageShell>
      <PageHeader
        title="운영 확인"
        backHref="/"
        containerSize="lg"
        right={
          <LoadingButton
            measured
            variant="ghost"
            className="size-11 rounded-[14px] px-0"
            onClick={() => void reload()}
            loading={loading}
            aria-label="운영 기록 다시 조회"
          >
            <RefreshCcw size={20} />
          </LoadingButton>
        }
      />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6">
        <div className="flex flex-col gap-3">
          <PillTabs<IssueTab>
            value={tab}
            onChange={setTab}
            ariaLabel="운영 확인 보기"
            tabs={[
              { key: 'OPEN', label: '확인 필요', count: openIssues.length },
              { key: 'ALL', label: '전체', count: issues.length },
            ]}
          />
          <p className={`${HINT} px-1`}>
            결제·환불·고객 연락·배송 사진에서 자동으로 끝내지 못한 일을 모아 보여 줘요. 조치(환불
            재시도·문자 재발송)는 각 주문 화면에서 하고, 직접 처리를 마친 기록은 메모를 남기고
            &quot;해결로 닫기&quot;로 닫아 주세요.
          </p>
          {error && (
            <ErrorState
              text={
                <>
                  <strong className="block font-bold">운영 기록을 불러오지 못했습니다</strong>
                  {error}
                </>
              }
              onRetry={() => void reload()}
              retrying={loading}
              retryLabel="다시 조회"
            />
          )}
          {loading && !hasLoaded && <LoadingState />}
          {unreadableCount > 0 && (
            <div role="alert">
              <ProblemBox>{unreadableIssuesMessage(unreadableCount)}</ProblemBox>
            </div>
          )}
          {hasLoaded && visible.length === 0 && unreadableCount === 0 && (
            <EmptyState
              icon={<ShieldCheck size={48} strokeWidth={1.5} />}
              text={tab === 'OPEN' ? '확인할 운영 기록이 없어요' : '운영 기록이 없어요'}
            />
          )}
          {visible.length > 0 && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-5">
              {visible.map((issue) => (
                <IssueRow
                  key={issue.id}
                  issue={issue}
                  role={role}
                  canResolve={canManuallyResolve(issue, role)}
                  onResolve={setResolving}
                />
              ))}
            </div>
          )}
        </div>
      </div>
      <ResolveIssueModal
        issue={resolving}
        onClose={() => setResolving(null)}
        onConfirm={resolveIssue}
      />
    </PageShell>
  );
}
