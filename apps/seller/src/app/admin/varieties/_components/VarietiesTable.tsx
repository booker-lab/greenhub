'use client';

import type { Variety } from '@greenhub/shared';
import { ADMIN_SUB, AdminListError, AdminListNotice } from '../../_components/adminList';
import { formatVarietyDogamStatus, formatVarietyMeta } from '../_lib';

interface VarietiesTableProps {
  varieties: Variety[];
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onSelect: (variety: Variety) => void;
  onRetry: () => void;
}

// 품종 목록 — 불러오는 중·조회 실패·빈 목록·결과를 구분한다(조회 실패를 빈 목록으로 보여 주지 않는다).
// 행을 누르면 그 품종 편집 칸을 연다. 선택한 행은 고른 메뉴와 같은 초록 면으로 표시한다.
export function VarietiesTable({
  varieties,
  loading,
  error,
  selectedId,
  onSelect,
  onRetry,
}: VarietiesTableProps) {
  if (loading) return <AdminListNotice>품종 목록을 불러오는 중...</AdminListNotice>;
  if (error !== null) {
    return (
      <AdminListError title="품종 목록을 불러오지 못했습니다." error={error} onRetry={onRetry} />
    );
  }
  if (varieties.length === 0) {
    return <AdminListNotice>등록된 품종이 없어요.</AdminListNotice>;
  }

  return (
    <ul className="m-0 list-none rounded-card bg-card p-2" aria-label="품종 목록">
      {varieties.map((variety) => {
        const selected = selectedId === variety.id;
        return (
          <li key={variety.id}>
            <button
              type="button"
              onClick={() => onSelect(variety)}
              aria-current={selected ? 'true' : undefined}
              className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] border-0 px-2.5 py-2 text-left text-foreground outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                selected ? 'bg-(--nav-on)' : 'bg-transparent hover:bg-(--color-surface-muted)'
              }`}
            >
              <span className="min-w-0 break-keep">
                <span className="block text-base font-bold">{variety.name}</span>
                <span className={ADMIN_SUB}>{formatVarietyMeta(variety)}</span>
              </span>
              <span className="shrink-0 text-xs font-bold whitespace-nowrap text-muted-foreground">
                {formatVarietyDogamStatus(variety)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
