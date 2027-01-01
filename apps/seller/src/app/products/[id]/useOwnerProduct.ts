'use client';

import { apiPathSegment, type Product } from '@greenhub/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';

export type OwnerProductState =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; product: Partial<Product> };

export function ownerProductPath(storeId: string, productId: string): string {
  return `/stores/${apiPathSegment(storeId)}/products/${apiPathSegment(productId)}/owner`;
}

/** 서버가 없다고 답한 것(404)만 "찾을 수 없음"이다. 그 밖의 실패는 읽지 못한 것이라 다시 읽을 수 있다. */
export function ownerProductFailure(error: unknown): OwnerProductState {
  if (error instanceof ApiError && error.status === 404) return { status: 'not-found' };
  return {
    status: 'error',
    message:
      error instanceof ApiError
        ? error.message
        : '상품을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.',
  };
}

/** 고치는 화면이 읽는 저장된 상품. */
export function useOwnerProduct(storeId: string, productId: string | null, token: string) {
  const [state, setState] = useState<OwnerProductState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // 토큰 갱신만으로 상품을 다시 읽어 고치던 값을 덮지 않는다.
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
          if (active) setState(ownerProductFailure(error));
        },
      );
    return () => {
      active = false;
    };
  }, [storeId, hasToken, productId, tokenRef, attempt]);

  return { state, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}
