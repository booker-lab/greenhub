'use client';

import { type RefObject, useEffect, useRef } from 'react';

/**
 * 이 화면이 사라졌는지 알려 주는 값. 주문 응답을 기다리는 사이 손님이 떠나면, 떠난 화면이 결제창을 열지 않도록
 * 결제창을 열기 직전에 확인한다.
 *
 * 화면이 다시 붙으면 false로 되돌린다. React StrictMode는 처음 붙을 때 effect를 붙임→정리→붙임 순서로 두 번 돌리므로,
 * 되돌리지 않으면 정상 결제까지 막힌다.
 */
export function useScreenGone(): Readonly<RefObject<boolean>> {
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  return gone;
}
