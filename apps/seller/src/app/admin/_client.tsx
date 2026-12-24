'use client';

import { useSession } from 'next-auth/react';
import { AdminPageHeader } from './_components/adminList';
import { useAdminWork } from './_components/adminWorkContext';
import { formatAdminTodoCount } from './_components/navItems';
import { RefreshButton } from './_components/RefreshButton';
import { useIssueResolve } from './_components/useIssueResolve';
import { WorkQueueView } from './_components/WorkQueueView';
import { describeReadAt, WORK_QUEUE_INTERVAL_MS } from './_components/workQueue';

// 어드민 첫 화면 "처리할 일"(work-app-convenience-plan.md §4 Q60, ui-redesign-plan.md §5.6).
// 조회는 어드민 틀(AdminShell)이 하고, 여기서는 그 값을 그리기만 한다.
export default function AdminWorkClient() {
  const { data: session } = useSession();
  const { queue, loading, error, reload, counts, openOrderSearch } = useAdminWork();
  const { openResolve, dialog } = useIssueResolve({ reload });
  const total = formatAdminTodoCount(counts.all);
  return (
    <div>
      <AdminPageHeader
        title="처리할 일"
        subline={
          queue ? (
            <>
              {total && <>모두 {total} · </>}
              {describeReadAt(queue.generatedAt)}에 읽음 · 켜 두면 {WORK_QUEUE_INTERVAL_MS / 60_000}
              분마다 새로 읽습니다
            </>
          ) : undefined
        }
        action={<RefreshButton loading={loading} onClick={reload} />}
      />
      <WorkQueueView
        queue={queue}
        loading={loading}
        error={error}
        ownStoreId={session?.user.storeId ?? null}
        onRetry={reload}
        onSearch={openOrderSearch}
        onResolve={openResolve}
      />
      {dialog}
    </div>
  );
}
