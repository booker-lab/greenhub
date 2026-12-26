'use client';

import { apiPathSegment, type Variety } from '@greenhub/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';
import { useOwnerProduct } from '../useOwnerProduct';

/**
 * 상세페이지 화면이 읽는 자료: 저장된 상품, 고른 품종의 도감, 가게 이름.
 * 도감과 가게 이름은 읽지 못해도 채우기와 저장은 된다(variety undefined, storeName null).
 */
export function useDetailPageProduct(storeId: string, productId: string | null, token: string) {
  const { state, retry } = useOwnerProduct(storeId, productId, token);
  const [variety, setVariety] = useState<Variety | null | undefined>(undefined);
  const [varietyFailed, setVarietyFailed] = useState(false);
  const [storeName, setStoreName] = useState<string | null>(null);
  const [varietyAttempt, setVarietyAttempt] = useState(0);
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

  const varietyId = state.status === 'ready' ? state.product.varietyId : undefined;
  useEffect(() => {
    void varietyAttempt;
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
  }, [varietyId, varietyAttempt, tokenRef]);

  return {
    ...state,
    variety,
    varietyFailed,
    storeName,
    retry,
    retryVariety: useCallback(() => setVarietyAttempt((value) => value + 1), []),
  };
}
