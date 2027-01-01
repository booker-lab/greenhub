'use client';

import { useSession } from 'next-auth/react';
import { useCallback, useEffect, useState } from 'react';
import { apiJson } from '@/lib/api';
import { ErrorState } from '../../../components/StateViews';
import { AdminTable } from '../_components/AdminTable';
import { ADMIN_SUB, AdminListNotice, AdminPageHeader } from '../_components/adminList';
import { RefreshButton } from '../_components/RefreshButton';
import {
  type AdminAuditLog,
  actionLabel,
  actorLabel,
  describeChanges,
  formatLoggedAt,
  targetIdLabel,
  targetTypeLabel,
} from './_lib';

// 어드민이 수수료·정지·환불·지급·배너를 바꾼 기록. 최근 100건만 읽기 전용으로 보여 준다.
// 열: 시각 → 기록(굵게) → 대상(종류 + 이름, 없으면 전체 식별 값) → 바뀐 내용(한국어 칸 이름·값, 사유) → 처리한 사람.

function Changes({ log }: { log: AdminAuditLog }) {
  const lines = describeChanges(log);
  return (
    <>
      {lines.map((line) => (
        <p key={line} className="m-0 break-keep">
          {line}
        </p>
      ))}
      {log.reason && <p className={`${ADMIN_SUB} break-words`}>사유: {log.reason}</p>}
    </>
  );
}

function Target({ log }: { log: AdminAuditLog }) {
  const id = targetIdLabel(log);
  return (
    <>
      <span className="whitespace-nowrap">{targetTypeLabel(log.targetType)}</span>
      {/* 이름이 있으면 이름을 보이고, 원래 ID는 마우스를 올리면 보인다(이름은 바뀔 수 있다). */}
      {id && (
        <span className={`${ADMIN_SUB} block break-all`} title={log.targetId}>
          {id}
        </span>
      )}
    </>
  );
}

export default function AdminAuditPage() {
  const { data: session } = useSession();
  const token = session?.user.accessToken;
  const myId = session?.user.id;
  const [logs, setLogs] = useState<AdminAuditLog[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLogs(null);
    setFailed(false);
    try {
      setLogs(await apiJson<AdminAuditLog[]>('/admin/audit-logs', token));
    } catch {
      setLogs([]);
      setFailed(true);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <AdminPageHeader
        title="감사 기록"
        subline="관리자가 바꾼 내용을 최근 100건까지 보여 줘요. 기록은 고칠 수 없어요."
        action={<RefreshButton loading={logs === null} onClick={load} />}
      />
      {logs === null ? (
        <AdminListNotice>불러오는 중...</AdminListNotice>
      ) : failed ? (
        <ErrorState text="기록을 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요." onRetry={load} />
      ) : logs.length === 0 ? (
        <AdminListNotice>아직 기록이 없어요</AdminListNotice>
      ) : (
        <AdminTable
          rows={logs}
          rowKey={(log) => log.id}
          label="감사 기록"
          columns={[
            {
              key: 'at',
              label: '시각',
              className:
                'w-[104px] align-top text-muted-foreground tabular-nums xl:w-auto xl:whitespace-nowrap',
              cell: (log) => formatLoggedAt(log.createdAt),
            },
            {
              key: 'action',
              label: '기록',
              className: 'align-top font-bold break-keep xl:whitespace-nowrap',
              cell: (log) => actionLabel(log.action),
            },
            {
              key: 'target',
              label: '대상',
              className: 'max-w-[180px] align-top',
              cell: (log) => <Target log={log} />,
            },
            {
              key: 'changes',
              label: '바뀐 내용',
              className: 'align-top',
              cell: (log) => <Changes log={log} />,
            },
            {
              key: 'actor',
              label: '처리',
              className: 'max-w-[140px] align-top text-xs break-all',
              cell: (log) => actorLabel(log, myId),
            },
          ]}
          renderCard={(log) => (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <p className="m-0 min-w-0 text-[17px] leading-[1.4] font-bold break-keep">
                  {actionLabel(log.action)}
                </p>
                <p className={`${ADMIN_SUB} shrink-0 whitespace-nowrap tabular-nums`}>
                  {formatLoggedAt(log.createdAt)}
                </p>
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                <Target log={log} />
              </div>
              <div className="mt-1 text-sm">
                <Changes log={log} />
              </div>
              <p className={`${ADMIN_SUB} mt-1 break-all`}>처리: {actorLabel(log, myId)}</p>
            </>
          )}
        />
      )}
    </div>
  );
}
