'use client';

import { useEffect, useRef, useState } from 'react';

const FIRST_DELAY_MS = 5_000;
const DELAY_MS = 12_000;
/** 손님들의 화면이 같은 순간에 몰리지 않게 늘 0~4초를 더한다. */
const JITTER_MS = 4_000;
/** 한 화면에서 저절로 다시 부르는 횟수(10분 남짓). 그 뒤에는 "다시 시도" 버튼만 남는다. */
export const AUTO_RETRY_LIMIT = 45;

/**
 * 조회에 실패한 화면을 켜 두면 저절로 다시 부른다. 서버나 신호가 잠깐 끊겼다 돌아오면 누르지 않아도 화면이 돌아온다.
 * retry는 실패했을 때만 준다(불러오는 중이거나 성공했으면 null). 숨은 탭에서는 부르지 않고, 화면에 돌아오거나 인터넷이
 * 다시 이어지면 바로 부른다. 앞으로 더 부를 것이면 true를 돌려준다.
 */
export function useAutoRetry(retry: (() => void) | null): boolean {
  const retryRef = useRef(retry);
  retryRef.current = retry;
  // 다시 부른 조회가 곧바로 또 실패하면 failed가 바뀌지 않은 채로 남는다. 횟수로도 다음 차례를 건다.
  const [attempts, setAttempts] = useState(0);
  const failed = retry !== null;

  useEffect(() => {
    if (!failed || attempts >= AUTO_RETRY_LIMIT) return;
    const run = () => {
      if (globalThis.document?.visibilityState === 'hidden') return;
      setAttempts((count) => count + 1);
      retryRef.current?.();
    };
    const delay = attempts === 0 ? FIRST_DELAY_MS : DELAY_MS;
    const timer = setTimeout(run, delay + Math.random() * JITTER_MS);
    globalThis.document?.addEventListener('visibilitychange', run);
    globalThis.addEventListener?.('online', run);
    return () => {
      clearTimeout(timer);
      globalThis.document?.removeEventListener('visibilitychange', run);
      globalThis.removeEventListener?.('online', run);
    };
  }, [failed, attempts]);

  return failed && attempts < AUTO_RETRY_LIMIT;
}
