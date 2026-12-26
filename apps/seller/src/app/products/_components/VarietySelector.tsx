'use client';

import { Select } from '@greenhub/ui/components/select';
import { useEffect, useState } from 'react';
import { FIELD_INPUT, HINT } from '@/components/form-parts';
import { ErrorState } from '@/components/StateViews';
import { apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';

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
  const { tokenRef, hasToken } = useTokenRef(token);
  // 다시 시도를 누를 때마다 늘어 같은 카테고리도 새로 읽는다.
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}:${category}`;
  // varieties가 null이면 읽지 못한 것이다.
  const [read, setRead] = useState<{ key: string; varieties: Variety[] | null } | null>(null);

  useEffect(() => {
    if (!hasToken) return;
    let active = true;
    apiJson<unknown>(`/varieties?category=${encodeURIComponent(category)}`, tokenRef.current)
      .then((data) => {
        if (active) setRead({ key, varieties: Array.isArray(data) ? data : null });
      })
      .catch(() => {
        if (active) setRead({ key, varieties: null });
      });
    return () => {
      active = false;
    };
  }, [key, category, hasToken, tokenRef]);

  // 목록을 보이지 못하는 동안에도 onChange를 부르지 않아 이미 고른 품종은 폼에 그대로 남는다.
  if (read?.key !== key) return <p className={HINT}>불러오는 중</p>;
  const { varieties } = read;
  if (!varieties) {
    return (
      <ErrorState
        text="품종을 불러오지 못했어요"
        onRetry={() => setAttempt((count) => count + 1)}
      />
    );
  }
  if (varieties.length === 0) return <p className={HINT}>등록된 품종이 없습니다</p>;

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
