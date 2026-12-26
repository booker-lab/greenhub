'use client';

import { useEffect, useState } from 'react';

/** setTimeout이 받을 수 있는 가장 긴 지연(약 24.8일). 더 먼 시각은 이만큼 기다린 뒤 다시 건다. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * 그 시각이 되면 화면을 다시 그린다. "오전 9시까지"처럼 지나면 바뀌는 글을, 화면을 켜 둔 채 시각이 지나도 고친다.
 * 숨은 탭의 타이머는 늦게 돌 수 있어 화면에 돌아올 때도 다시 그린다. 시각이 없거나 읽을 수 없으면 아무것도 하지 않는다.
 */
export function useRedrawAt(at: string | null | undefined): void {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    // tick은 다시 그린 뒤에도 시각이 남았으면(타이머가 조금 일찍 울린 때) 다시 걸게 하는 의도적인 트리거다.
    void tick;
    const remaining = at ? Date.parse(at) - Date.now() : Number.NaN;
    if (!(remaining > 0)) return;
    const redraw = () => setTick((current) => current + 1);
    const redrawWhenVisible = () => {
      if (globalThis.document.visibilityState !== 'hidden') redraw();
    };
    const timer = setTimeout(redraw, Math.min(remaining, MAX_TIMER_DELAY_MS));
    globalThis.document?.addEventListener('visibilitychange', redrawWhenVisible);
    return () => {
      clearTimeout(timer);
      globalThis.document?.removeEventListener('visibilitychange', redrawWhenVisible);
    };
  }, [at, tick]);
}
