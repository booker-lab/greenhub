'use client';

import { type ComponentPropsWithoutRef, Fragment, type ReactNode } from 'react';
import { useIsWide } from '@/hooks/useIsWide';

export interface DataColumn<T> {
  key: string;
  /** 표 머리 글자. 버튼만 있는 칸은 화면에 보이지 않는 이름을 srOnly로 준다. */
  label: string;
  srOnly?: boolean;
  /** 금액·개수·시각은 오른쪽 맞춤. */
  align?: 'left' | 'right';
  /** 칸 클래스(줄바꿈·폭 등). */
  className?: string;
  cell: (row: T) => ReactNode;
}

export interface DataGroup<T> {
  key: string;
  label?: ReactNode;
  rows: readonly T[];
}

/**
 * 업무 화면의 표(ui-redesign-plan.md §5.7). 1024px 이상은 표, 그보다 좁으면 카드 목록이다.
 * 같은 내용이 두 번 있지 않게 폭에 맞는 한쪽만 그린다.
 */
export function DataTable<T>({
  rows = [],
  groups,
  rowKey,
  columns,
  renderCard,
  caption,
  dense = false,
  rowProps,
}: {
  rows?: readonly T[];
  /** 제목 붙은 묶음으로 나눌 때 rows 대신 쓴다. */
  groups?: ReadonlyArray<DataGroup<T>>;
  rowKey: (row: T) => string;
  columns: ReadonlyArray<DataColumn<T>>;
  renderCard: (row: T) => ReactNode;
  /** 화면 낭독기가 읽는 표 이름. */
  caption: string;
  /** 어드민처럼 촘촘한 표(행 높이 44px 이상). */
  dense?: boolean;
  /** 줄(tr)에 붙일 속성(누르기 등). */
  rowProps?: (row: T) => ComponentPropsWithoutRef<'tr'>;
}) {
  const wide = useIsWide();
  const sections: ReadonlyArray<DataGroup<T>> = groups ?? [{ key: 'all', rows }];
  const groupLabel = 'text-left text-sm font-bold text-muted-foreground tabular-nums';

  if (!wide) {
    return (
      <div className="flex flex-col gap-3">
        {sections.map((section) => (
          <Fragment key={section.key}>
            {section.label && <h2 className={`m-0 px-1 pt-2 ${groupLabel}`}>{section.label}</h2>}
            {section.rows.map((row) => (
              <div key={rowKey(row)}>{renderCard(row)}</div>
            ))}
          </Fragment>
        ))}
      </div>
    );
  }

  const cellPadding = dense ? 'px-2 py-1' : 'px-2 py-3';
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th
              key={column.key}
              scope="col"
              className={`px-2 py-2 text-xs font-bold whitespace-nowrap text-muted-foreground ${column.align === 'right' ? 'text-right' : 'text-left'}`}
            >
              {column.srOnly ? <span className="sr-only">{column.label}</span> : column.label}
            </th>
          ))}
        </tr>
      </thead>
      {sections.map((section) => (
        <tbody key={section.key}>
          {section.label && (
            <tr>
              <th
                scope="rowgroup"
                colSpan={columns.length}
                className={`px-2 pt-5 pb-1.5 ${groupLabel}`}
              >
                {section.label}
              </th>
            </tr>
          )}
          {section.rows.map((row) => (
            <tr key={rowKey(row)} className="h-11" {...rowProps?.(row)}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={`border-0 border-t border-solid border-(--color-border) ${cellPadding} ${column.align === 'right' ? 'text-right tabular-nums' : 'text-left'} ${column.className ?? ''}`}
                >
                  {column.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
