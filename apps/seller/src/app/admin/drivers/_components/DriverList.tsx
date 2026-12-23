'use client';

import type { AdminDriver } from '@/hooks/useAdmin';
import { StatusChip } from '../../../../components/StatusChip';
import { AdminCard, AdminTable } from '../../_components/AdminTable';
import {
  ADMIN_ACTION_PENDING,
  ADMIN_PHONE,
  ADMIN_SUB,
  AdminListError,
  AdminListNotice,
  AdminMissing,
  AdminRowMenu,
  formatAdminDate,
} from '../../_components/adminList';
import { type AdminDriversReadState, type DriverAction, getAdminDriversReadState } from '../_lib';

interface DriverListProps {
  drivers: AdminDriver[];
  loading: boolean;
  /** useAdminDrivers 조회 실패 메시지. null이면 마지막 조회가 실패하지 않았음. */
  error: string | null;
  processingId: string | null;
  onAction: (userId: string, action: DriverAction) => void;
  /** 조회 실패 시 재시도 — hook의 reload()에 연결된다. 현재 탭을 유지한다. */
  onRetry: () => void;
}

// 열: 이름(아래 이메일) → 연락처 → 상태(정지는 빨강) → 가입일 → ⋮(정지… / 정지 풀기…).
// 배송 지역·회차 배송지 수·정지 날짜와 사유는 데이터가 없어 쓰지 않는다(2026-11-01 "데이터가 없는 칸은 뺀다").

export function driverName(driver: Pick<AdminDriver, 'name'>): string {
  // 타입은 string이지만 옛 문서에 필드가 없을 수 있어 ?.로 방어한다.
  return driver.name?.trim() || '이름 없음';
}

/** 연락처 — 전화 걸기 링크. 없으면 "연락처 미등록". */
export function DriverPhone({ phone }: { phone?: string | null }) {
  const value = phone?.trim();
  if (!value) return <span className="text-muted-foreground">연락처 미등록</span>;
  return (
    <a href={`tel:${value}`} className={ADMIN_PHONE}>
      {value}
    </a>
  );
}

function DriverStatus({ driver }: { driver: AdminDriver }) {
  return driver.suspended ? (
    <StatusChip tone="problem">정지</StatusChip>
  ) : (
    <StatusChip tone="go">활동 중</StatusChip>
  );
}

function DriverJoined({ driver }: { driver: AdminDriver }) {
  const date = formatAdminDate(driver.createdAt);
  return date ? <span className="whitespace-nowrap tabular-nums">{date}</span> : <AdminMissing />;
}

export function DriverList({
  drivers,
  loading,
  error,
  processingId,
  onAction,
  onRetry,
}: DriverListProps) {
  const readState: AdminDriversReadState = getAdminDriversReadState({ loading, error, drivers });

  if (readState === 'LOADING') return <AdminListNotice>불러오는 중...</AdminListNotice>;
  // 조회 실패는 성공-empty와 구조적으로 구분 — "기사가 없습니다."로 collapse 금지.
  if (readState === 'FETCH_ERROR') {
    return (
      <AdminListError title="기사 목록을 불러오지 못했습니다." error={error} onRetry={onRetry} />
    );
  }
  if (readState === 'EMPTY') return <AdminListNotice>기사가 없습니다.</AdminListNotice>;

  const actionsOf = (driver: AdminDriver) =>
    processingId === driver.id ? (
      <span className={ADMIN_ACTION_PENDING}>처리 중…</span>
    ) : (
      <AdminRowMenu
        label={`기사 ${driverName(driver)}`}
        items={[
          driver.suspended
            ? {
                key: 'unsuspend',
                label: '정지 풀기…',
                onSelect: () => onAction(driver.id, 'unsuspend'),
              }
            : { key: 'suspend', label: '정지…', onSelect: () => onAction(driver.id, 'suspend') },
        ]}
      />
    );

  return (
    <AdminTable
      rows={drivers}
      rowKey={(driver) => driver.id}
      label="기사 목록"
      columns={[
        {
          key: 'name',
          label: '이름',
          className: 'break-keep',
          cell: (driver) => (
            <>
              <p className="m-0 font-bold">{driverName(driver)}</p>
              <p className={`${ADMIN_SUB} break-all`}>{driver.email ?? '이메일 없음'}</p>
            </>
          ),
        },
        { key: 'phone', label: '연락처', cell: (driver) => <DriverPhone phone={driver.phone} /> },
        { key: 'status', label: '상태', cell: (driver) => <DriverStatus driver={driver} /> },
        {
          key: 'joined',
          label: '가입일',
          align: 'right',
          className: 'text-muted-foreground',
          cell: (driver) => <DriverJoined driver={driver} />,
        },
        {
          key: 'actions',
          label: '동작',
          srOnly: true,
          className: 'w-[76px]',
          cell: (driver) => <span className="flex justify-end">{actionsOf(driver)}</span>,
        },
      ]}
      renderCard={(driver) => (
        <AdminCard
          status={<DriverStatus driver={driver} />}
          menu={actionsOf(driver)}
          title={driverName(driver)}
        >
          <p className="m-0">
            <DriverPhone phone={driver.phone} />
          </p>
          <p className="m-0 break-all">{driver.email ?? '이메일 없음'}</p>
          <p className="m-0">
            가입 <DriverJoined driver={driver} />
          </p>
        </AdminCard>
      )}
    />
  );
}
