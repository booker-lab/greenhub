'use client';

import { Select } from '@greenhub/ui/components/select';
import { useEffect, useState } from 'react';
import { FIELD_INPUT, HINT } from '@/components/form-parts';
import { getApiBaseUrl } from '@/lib/api-base-url';

interface Variety {
  id: string;
  name: string;
  subCategory: string;
  availableStemTypes?: string[];
}

interface Props {
  category: string;
  value: string;
  onChange: (id: string) => void;
  onVarietyChange?: (variety: Variety | null) => void;
  token: string;
}

const SUB_LABEL: Record<string, string> = {
  phalaenopsis: '호접란',
  dendrobium: '덴드로비움',
  cymbidium: '심비디움',
};

export default function VarietySelector({
  category,
  value,
  onChange,
  onVarietyChange,
  token,
}: Props) {
  const [varieties, setVarieties] = useState<Variety[]>([]);

  useEffect(() => {
    fetch(`${getApiBaseUrl()}/varieties?category=${category}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((data) => setVarieties(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [category, token]);

  if (varieties.length === 0) {
    return <p className={HINT}>등록된 품종이 없습니다</p>;
  }

  const groups = varieties.reduce<Record<string, Variety[]>>((acc, v) => {
    // biome-ignore lint/suspicious/noAssignInExpressions: groupBy 누적 패턴 — 의도된 inline 초기화
    (acc[v.subCategory] ??= []).push(v);
    return acc;
  }, {});

  const data = Object.entries(groups).map(([sub, items]) => ({
    group: SUB_LABEL[sub] ?? sub,
    items: items.map((v) => ({ value: v.id, label: v.name })),
  }));

  return (
    // 지우기 버튼(28px)은 보이는 크기를 두고 누르는 영역만 44px 이상으로 넓힌다.
    <div className="[&_[data-slot=select-clear]]:relative [&_[data-slot=select-clear]]:after:absolute [&_[data-slot=select-clear]]:after:-inset-[9px]">
      <Select
        aria-label="품종 선택"
        placeholder="품종 선택 (선택사항)"
        data={data}
        value={value || null}
        onValueChange={(v) => {
          onChange(v ?? '');
          onVarietyChange?.(varieties.find((vr) => vr.id === v) ?? null);
        }}
        clearable
        size="md"
        className={FIELD_INPUT}
        maxDropdownHeight={240}
      />
    </div>
  );
}
