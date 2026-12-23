'use client';

import type { ReactNode } from 'react';
import { useIsWide } from '@/hooks/useIsWide';
import { type DataColumn, DataTable } from '../../../components/DataTable';

export type AdminColumn<T> = DataColumn<T>;

/** 표를 담는 흰 카드. 칸 안쪽 여백(8px)과 합쳐 글자가 카드 끝에서 18px 떨어진다. */
export const ADMIN_TABLE_CARD = 'rounded-card bg-card px-2.5 py-2';

/**
 * 어드민 목록. 1024px 이상은 흰 카드 안의 촘촘한 표(DataTable), 그보다 좁으면 카드 목록이다.
 * 좁은 화면을 DataTable에 맡기지 않는 이유: 어드민 E2E와 화면 낭독기가 행을 목록 항목(ul/li)으로 찾는다.
 */
export function AdminTable<T>({
  rows,
  rowKey,
  columns,
  renderCard,
  label,
  bare = false,
}: {
  rows: readonly T[];
  rowKey: (row: T) => string;
  columns: ReadonlyArray<AdminColumn<T>>;
  /** 좁은 화면의 한 건(AdminCard). */
  renderCard: (row: T) => ReactNode;
  /** 표와 목록의 이름. */
  label: string;
  /** 이미 카드 안이면 true — 면을 그리지 않고 행을 선으로 나눈다. */
  bare?: boolean;
}) {
  const wide = useIsWide();
  if (!wide) {
    return (
      <ul aria-label={label} className={`m-0 list-none p-0 ${bare ? '' : 'flex flex-col gap-3'}`}>
        {rows.map((row) => (
          <li
            key={rowKey(row)}
            className={
              bare
                ? 'border-0 border-t border-solid border-(--color-border) py-3 last:pb-0'
                : 'rounded-card bg-card p-[18px]'
            }
          >
            {renderCard(row)}
          </li>
        ))}
      </ul>
    );
  }
  const table = (
    <DataTable
      dense
      rows={rows}
      rowKey={rowKey}
      columns={columns}
      renderCard={renderCard}
      caption={label}
    />
  );
  return bare ? table : <div className={ADMIN_TABLE_CARD}>{table}</div>;
}

/** 좁은 화면 카드 한 건 — 상태 칩과 ⋮가 위 줄, 그 아래 이름과 값, 보조 줄 순서다. */
export function AdminCard({
  status,
  menu,
  title,
  value,
  children,
}: {
  status: ReactNode;
  /** 오른쪽 위 ⋮ 자리. */
  menu?: ReactNode;
  title: ReactNode;
  /** 이름 줄 오른쪽 값(금액 등). */
  value?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">{status}</div>
        {menu && <div className="-my-2 -mr-2.5 shrink-0">{menu}</div>}
      </div>
      <div className="mt-1.5 flex items-baseline justify-between gap-3">
        <div className="min-w-0 text-[17px] leading-[1.4] font-bold break-keep [overflow-wrap:anywhere]">
          {title}
        </div>
        {value && (
          <div className="shrink-0 text-[17px] leading-[1.4] font-bold whitespace-nowrap tabular-nums">
            {value}
          </div>
        )}
      </div>
      {children && (
        <div className="mt-1 flex flex-col gap-0.5 text-sm break-keep text-muted-foreground">
          {children}
        </div>
      )}
    </>
  );
}
