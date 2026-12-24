'use client';

import { apiPathSegment, type Product, type Variety } from '@greenhub/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';

type ProductState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; product: Partial<Product> };

export function ownerProductPath(storeId: string, productId: string): string {
  return `/stores/${apiPathSegment(storeId)}/products/${apiPathSegment(productId)}/owner`;
}

/**
 * 상세페이지 화면이 읽는 자료: 저장된 상품, 고른 품종의 도감, 가게 이름.
 * 도감과 가게 이름은 읽지 못해도 채우기와 저장은 된다(variety undefined, storeName null).
 */
export function useDetailPageProduct(storeId: string, productId: string | null, token: string) {
  const [state, setState] = useState<ProductState>({ status: 'loading' });
  const [variety, setVariety] = useState<Variety | null | undefined>(undefined);
  const [varietyFailed, setVarietyFailed] = useState(false);
  const [storeName, setStoreName] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [varietyAttempt, setVarietyAttempt] = useState(0);
  // 토큰 갱신만으로 상품을 다시 읽어 채우던 값을 덮지 않는다.
  const { tokenRef, hasToken } = useTokenRef(token);

  useEffect(() => {
    void attempt;
    if (!storeId || !hasToken || !productId) return;
    let active = true;
    setState({ status: 'loading' });
    Promise.resolve()
      .then(() => apiJson<Partial<Product>>(ownerProductPath(storeId, productId), tokenRef.current))
      .then(
        (product) => {
          if (active) setState({ status: 'ready', product });
        },
        (error: unknown) => {
          if (!active) return;
          if (error instanceof ApiError && error.status === 404) setState({ status: 'not-found' });
          else
            setState({
              status: 'error',
              message:
                error instanceof ApiError
                  ? error.message
                  : '상품을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.',
            });
        },
      );
    return () => {
      active = false;
    };
  }, [storeId, hasToken, productId, tokenRef, attempt]);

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
    retry: useCallback(() => setAttempt((value) => value + 1), []),
    retryVariety: useCallback(() => setVarietyAttempt((value) => value + 1), []),
  };
}
