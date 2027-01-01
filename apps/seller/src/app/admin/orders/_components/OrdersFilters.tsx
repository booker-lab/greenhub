'use client';

import { SearchableSelect } from '@greenhub/ui/components/searchable-select';

interface OrdersFiltersProps {
  storeFilter: string;
  /** 가게 선택 옵션('전체 가게' 포함). 판매자 목록을 읽는 중이면 '전체 가게'만 있다. */
  storeOptions: { value: string; label: string }[];
  onStoreChange: (v: string) => void;
}

// 상태는 표 위 탭이 맡고, 제목 오른쪽에는 가게 선택만 둔다.
export function OrdersFilters({ storeFilter, storeOptions, onStoreChange }: OrdersFiltersProps) {
  return (
    <div className="min-w-0 flex-1 sm:w-[260px] sm:flex-none">
      <SearchableSelect
        aria-label="가게 선택"
        value={storeFilter}
        onValueChange={(v) => onStoreChange(v ?? '')}
        data={storeOptions}
        nothingFoundMessage="맞는 가게가 없습니다"
      />
    </div>
  );
}
