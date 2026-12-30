'use client';

import { type SetStateAction, useCallback, useEffect, useState } from 'react';
import { apiJson } from '@/lib/api';
import { useTokenRef } from '@/lib/use-token-ref';

/** 읽은 값과 그 값이 어느 가게의 것인지. 읽지 못했으면 draft가 null이다. */
type StoreRead<T> = { storeId: string; draft: T | null };

/**
 * 가게에 저장된 값을 읽어 고치는 양식의 처음 값으로 쓴다.
 *
 * - 읽은 값은 그 가게에만 쓴다. 가게가 바뀌면 `draft`가 null로 돌아가고 다시 읽으며, 늦게 온 앞 가게의 응답은 버린다.
 * - 토큰만 갱신되면 다시 읽지 않아 입력 중인 값을 덮지 않는다.
 * - 읽지 못하면 `failed`다. 빈 양식을 저장해 원래 값을 지우지 않게 화면은 안내를 보인다.
 *
 * `toDraft`는 화면 밖에 둔 함수를 넘긴다(그릴 때마다 새로 만들면 다시 읽는다).
 */
export function useStoreDraft<T extends object, Body>(
  storeId: string | null | undefined,
  token: string | null | undefined,
  resource: string,
  toDraft: (body: Body) => T,
) {
  const { tokenRef, hasToken } = useTokenRef(token);
  const [read, setRead] = useState<StoreRead<T> | null>(null);
  const settled = read !== null && read.storeId === storeId ? read : null;
  const isSettled = settled !== null;

  useEffect(() => {
    if (!storeId || !hasToken || isSettled) return;
    let current = true;
    apiJson<Body>(`/stores/${storeId}${resource}`, tokenRef.current)
      .then((body) => toDraft(body))
      .catch(() => null)
      .then((draft) => {
        if (current) setRead({ storeId, draft });
      });
    return () => {
      current = false;
    };
  }, [storeId, hasToken, tokenRef, isSettled, resource, toDraft]);

  // 아래 둘은 부른 때의 가게에만 쓴다. 저장이 끝나기 전에 가게가 바뀌었으면 아무것도 바꾸지 않는다.
  const setDraft = useCallback(
    (next: SetStateAction<T>) =>
      setRead((current) =>
        current?.draft && current.storeId === storeId
          ? { storeId, draft: typeof next === 'function' ? next(current.draft) : next }
          : current,
      ),
    [storeId],
  );
  const reload = useCallback(
    () => setRead((current) => (current?.storeId === storeId ? null : current)),
    [storeId],
  );

  return {
    draft: settled?.draft ?? null,
    failed: settled !== null && settled.draft === null,
    setDraft,
    reload,
  };
}
