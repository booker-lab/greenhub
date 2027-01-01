'use client';

import type { InviteToken } from '@/hooks/useAdmin';
import { StatusChip } from '../../../../components/StatusChip';
import { AdminCard, AdminTable } from '../../_components/AdminTable';
import {
  ADMIN_ACTION_PENDING,
  ADMIN_SUB,
  ADMIN_TEXT_ACTION,
  AdminListError,
  AdminListNotice,
  AdminMissing,
  AdminRowMenu,
} from '../../_components/adminList';
import {
  formatKstDateTime,
  getAdminInviteReadState,
  type InviteStatus,
  inviteStatus,
} from '../_lib';

interface InviteHistoryTableProps {
  invites: InviteToken[];
  loading: boolean;
  /** useAdminInvite 조회 실패 메시지. null이면 마지막 조회가 실패하지 않았음. */
  error: string | null;
  /** 조회 실패 시 재시도 — hook의 reload()에 연결된다. */
  onRetry: () => void;
  /** 방금 복사에 성공한 토큰(2초간). 해당 행 버튼만 '복사됨!'으로 바뀐다. */
  copiedToken: string | null;
  /** 행별 초대 링크 복사 — 모든 상태(유효·사용됨·만료·취소됨)에 노출한다(계획서 결정10). */
  onCopy: (token: string) => void;
  /** 취소 처리 중인 토큰. 처리 중에는 모든 행의 취소 버튼을 잠근다. */
  revokingToken: string | null;
  /** 행별 초대 취소 요청 — 유효 상태 행에만 노출하며, 확인 창은 호출자가 띄운다. */
  onRevoke: (token: string) => void;
}

// 열: 초대 코드(링크 복사, 아래 받는 사람) → 상태 → 발급 → 만료 → 사용 → ⋮(초대 취소…).
// 링크 복사는 모든 상태에 두는 일상 동작이라 코드 옆 글자 버튼으로, 되돌릴 수 없는 취소는 ⋮에 넣는다.

/** 행 옆 링크 복사 글자 버튼. */
function CopyTokenButton({
  token,
  copied,
  onCopy,
}: {
  token: string;
  copied: boolean;
  onCopy: (token: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onCopy(token)}
      aria-label={`토큰 ${token} 초대 링크 복사`}
      className={`${ADMIN_TEXT_ACTION} -my-1.5 text-(--color-primary-dark)`}
    >
      {copied ? '복사됨!' : '링크 복사'}
    </button>
  );
}

/** 사용한 초대만 사용 시각(KST)과 가입한 계정 id를 보여 준다. 쓰지 않은 초대는 null. */
function usageText(inv: InviteToken): string | null {
  if (!inv.usedAt) return null;
  const usedAt = formatKstDateTime(inv.usedAt);
  return inv.usedBy ? `${usedAt} · 계정 ${inv.usedBy}` : usedAt;
}

function InviteDate({ value }: { value: Date | string | null | undefined }) {
  return <span className="whitespace-nowrap tabular-nums">{formatKstDateTime(value)}</span>;
}

export function InviteHistoryTable({
  invites,
  loading,
  error,
  onRetry,
  copiedToken,
  onCopy,
  revokingToken,
  onRevoke,
}: InviteHistoryTableProps) {
  const readState = getAdminInviteReadState({ loading, error, invites });

  if (readState === 'LOADING') return <AdminListNotice>불러오는 중...</AdminListNotice>;
  // 조회 실패는 성공-empty와 구조적으로 구분 — "발급된 토큰이 없습니다."로 collapse 금지.
  if (readState === 'FETCH_ERROR') {
    return (
      <AdminListError title="발급 내역을 불러오지 못했습니다." error={error} onRetry={onRetry} />
    );
  }
  if (readState === 'EMPTY') return <AdminListNotice>발급된 초대 링크가 없습니다.</AdminListNotice>;

  const rows = invites.map((inv) => ({ inv, status: inviteStatus(inv) }));
  const statusOf = (status: InviteStatus) => (
    <StatusChip tone={status.revocable ? 'go' : 'done'}>{status.label}</StatusChip>
  );
  const recipientOf = (inv: InviteToken) =>
    inv.recipientEmail ? `받는 사람 ${inv.recipientEmail}` : '받는 사람 지정 안 함';
  const actionsOf = (inv: InviteToken, revocable: boolean) =>
    revokingToken === inv.token ? (
      <span className={ADMIN_ACTION_PENDING}>취소 중…</span>
    ) : (
      <AdminRowMenu
        label={`초대 ${inv.token}`}
        items={
          revocable && revokingToken === null
            ? [{ key: 'revoke', label: '초대 취소…', onSelect: () => onRevoke(inv.token) }]
            : []
        }
      />
    );
  const codeOf = (inv: InviteToken) => (
    <span className="flex flex-wrap items-center gap-x-2">
      <code className="font-mono text-sm font-bold tracking-[0.1em] break-all">{inv.token}</code>
      <CopyTokenButton token={inv.token} copied={copiedToken === inv.token} onCopy={onCopy} />
    </span>
  );

  return (
    <AdminTable
      rows={rows}
      rowKey={({ inv }) => inv.token}
      label="초대 기록"
      columns={[
        {
          key: 'code',
          label: '초대 코드',
          cell: ({ inv }) => (
            <>
              {codeOf(inv)}
              <p className={`${ADMIN_SUB} break-all`}>{recipientOf(inv)}</p>
            </>
          ),
        },
        { key: 'status', label: '상태', cell: ({ status }) => statusOf(status) },
        {
          key: 'issued',
          label: '발급',
          align: 'right',
          className: 'w-[104px] text-muted-foreground xl:w-auto xl:whitespace-nowrap',
          cell: ({ inv }) => formatKstDateTime(inv.createdAt),
        },
        {
          key: 'expires',
          label: '만료',
          align: 'right',
          className: 'w-[104px] text-muted-foreground xl:w-auto xl:whitespace-nowrap',
          cell: ({ status }) => formatKstDateTime(status.expDate),
        },
        {
          key: 'usage',
          label: '사용',
          className: 'max-w-[220px] text-xs break-all',
          cell: ({ inv }) => usageText(inv) ?? <AdminMissing />,
        },
        {
          key: 'actions',
          label: '동작',
          srOnly: true,
          className: 'w-[60px]',
          cell: ({ inv, status }) => (
            <span className="flex justify-end">{actionsOf(inv, status.revocable)}</span>
          ),
        },
      ]}
      renderCard={({ inv, status }) => {
        const usage = usageText(inv);
        return (
          <AdminCard
            status={statusOf(status)}
            menu={actionsOf(inv, status.revocable)}
            title={codeOf(inv)}
          >
            <p className="m-0 break-all">{recipientOf(inv)}</p>
            <p className="m-0">
              발급 <InviteDate value={inv.createdAt} />
            </p>
            <p className="m-0">
              만료 <InviteDate value={status.expDate} />
            </p>
            {usage && <p className="m-0 break-all">사용 {usage}</p>}
          </AdminCard>
        );
      }}
    />
  );
}
