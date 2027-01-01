'use client';

import { useSyncExternalStore } from 'react';

/** PC 배치(왼쪽 메뉴·표)를 쓰는 폭. Tailwind `lg`와 같다. */
const WIDE_QUERY = '(min-width: 1024px)';

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** 1024px 이상인지. 서버와 첫 그리기에서는 좁은 화면으로 본다. */
export function useIsWide() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}
