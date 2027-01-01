'use client';

import { apiPathSegment, type Variety } from '@greenhub/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';
import { useOwnerProduct } from '../useOwnerProduct';

/**
 * 상세페이지 화면이 읽는 자료: 저장된 상품과 가게 이름. 가게 이름은 읽지 못해도 채우기와 저장은 된다(null).
 */
export function useDetailPageProduct(storeId: string, productId: string | null, token: string) {
  const { state, retry } = useOwnerProduct(storeId, productId, token);
  const [storeName, setStoreName] = useState<string | null>(null);
  const { tokenRef, hasToken } = useTokenRef(token);

  useEffect(() => {
    if (!storeId || !hasToken) return;
    let active = true;
    Promise.resolve()
      .then(() =>
        apiJson<{ name?: string }>(`/stores/${apiPathSegment(storeId)}`, tokenRef.current),
      )
      .then((store) => {
        if (active) setStoreName(store.name?.trim() || null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storeId, hasToken, tokenRef]);

  return { ...state, storeName, retry };
}

/** 고른 품종의 도감. 파일 불러오기가 품종을 채우면 저장하기 전에도 그 도감을 보인다. */
export function useVariety(varietyId: string, token: string) {
  const [variety, setVariety] = useState<Variety | null | undefined>(undefined);
  const [varietyFailed, setVarietyFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { tokenRef } = useTokenRef(token);

  useEffect(() => {
    void attempt;
    setVariety(undefined);
    setVarietyFailed(false);
    if (!varietyId) return;
    let active = true;
    Promise.resolve()
      .then(() => apiJson<Variety>(`/varieties/${apiPathSegment(varietyId)}`, tokenRef.current))
      .then(
        (next) => {
          if (active) setVariety(next);
        },
        (error: unknown) => {
          if (!active) return;
          if (error instanceof ApiError && error.status === 404) setVariety(null);
          else setVarietyFailed(true);
        },
      );
    return () => {
      active = false;
    };
  }, [varietyId, attempt, tokenRef]);

  return {
    variety,
    varietyFailed,
    retryVariety: useCallback(() => setAttempt((value) => value + 1), []),
  };
}
