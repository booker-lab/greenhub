'use client';

import type { Variety } from '@greenhub/shared';
import { useEffect, useState } from 'react';
import { apiJson } from '@/lib/api';

/** 품종 도감 전체. 불러오는 중이면 loading, 실패하면 byId가 null이다. */
export interface VarietiesState {
  loading: boolean;
  byId: ReadonlyMap<string, Variety> | null;
}

/** 품종 도감을 한 번 읽는다(공개 조회라 토큰이 필요 없다). 회차 상품의 상세페이지 빈 칸을 세는 데 쓴다. */
export function useVarieties(enabled: boolean): VarietiesState {
  const [state, setState] = useState<VarietiesState>({ loading: true, byId: null });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    apiJson<Variety[]>('/varieties', '').then(
      (items) => {
        if (!active) return;
        setState({
          loading: false,
          byId: Array.isArray(items) ? new Map(items.map((item) => [item.id, item])) : null,
        });
      },
      () => {
        if (active) setState({ loading: false, byId: null });
      },
    );
    return () => {
      active = false;
    };
  }, [enabled]);
  return state;
}
