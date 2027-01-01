'use client';

import type { AdminUser } from '@/hooks/useAdmin';
import { StatusChip } from '../../../../components/StatusChip';
import { AdminCard, AdminTable } from '../../_components/AdminTable';
import {
  ADMIN_ACTION_PENDING,
  ADMIN_SUB,
  AdminListNotice,
  AdminMissing,
  AdminRowMenu,
  formatAdminDate,
} from '../../_components/adminList';
import { maskPhone, suspendActionLabel } from '../_lib';

interface UsersTableProps {
  users: AdminUser[];
  processingId: string | null;
  onToggle: (user: AdminUser) => void;
}

// 열: 이름(아래 이메일) → 연락처(가림) → 상태(정지는 빨강) → 가입일 → ⋮(정지… / 정지 풀기…).
// 잘린 계정 id는 보여 주지 않는다.

function userName(user: AdminUser): string {
  // 타입은 string이지만 옛 문서에 필드가 없을 수 있어 ?.로 방어한다.
  return user.name?.trim() || '이름 없음';
}

function UserPhone({ phone }: { phone?: string }) {
  const value = phone?.trim();
  if (!value) return <span className="text-muted-foreground">연락처 미등록</span>;
  return <span className="whitespace-nowrap tabular-nums">{maskPhone(value)}</span>;
}

function UserStatus({ user }: { user: AdminUser }) {
  return user.suspended ? (
    <StatusChip tone="problem">정지</StatusChip>
  ) : (
    <StatusChip tone="go">정상</StatusChip>
  );
}

function UserJoined({ user }: { user: AdminUser }) {
  const date = formatAdminDate(user.createdAt);
  return date ? <span className="whitespace-nowrap tabular-nums">{date}</span> : <AdminMissing />;
}

export function UsersTable({ users, processingId, onToggle }: UsersTableProps) {
  if (users.length === 0) return <AdminListNotice>등록된 고객이 없습니다.</AdminListNotice>;

  const actionsOf = (user: AdminUser) =>
    processingId === user.id ? (
      <span className={ADMIN_ACTION_PENDING}>처리 중…</span>
    ) : (
      <AdminRowMenu
        label={`고객 ${userName(user)}`}
        items={[
          {
            key: 'suspend',
            label: `${suspendActionLabel(!!user.suspended)}…`,
            onSelect: () => onToggle(user),
          },
        ]}
      />
    );

  return (
    <AdminTable
      rows={users}
      rowKey={(user) => user.id}
      label="고객 목록"
      columns={[
        {
          key: 'name',
          label: '이름',
          className: 'break-keep',
          cell: (user) => (
            <>
              <p className="m-0 font-bold">{userName(user)}</p>
              <p className={`${ADMIN_SUB} break-all`}>{user.email}</p>
            </>
          ),
        },
        { key: 'phone', label: '연락처', cell: (user) => <UserPhone phone={user.phone} /> },
        { key: 'status', label: '상태', cell: (user) => <UserStatus user={user} /> },
        {
          key: 'joined',
          label: '가입일',
          align: 'right',
          className: 'text-muted-foreground',
          cell: (user) => <UserJoined user={user} />,
        },
        {
          key: 'actions',
          label: '동작',
          srOnly: true,
          className: 'w-[76px]',
          cell: (user) => <span className="flex justify-end">{actionsOf(user)}</span>,
        },
      ]}
      renderCard={(user) => (
        <AdminCard
          status={<UserStatus user={user} />}
          menu={actionsOf(user)}
          title={userName(user)}
        >
          <p className="m-0">
            <UserPhone phone={user.phone} />
          </p>
          <p className="m-0 break-all">{user.email}</p>
          <p className="m-0">
            가입 <UserJoined user={user} />
          </p>
        </AdminCard>
      )}
    />
  );
}
