import { useEffect, useRef } from 'react';

/** 복귀 한 번에 focus와 visibilitychange가 함께 온다. 이 간격 안에 겹치면 한 번만 다시 읽는다. */
const COALESCE_MS = 1_500;

/** 다른 앱(카카오맵·전화·카메라)이나 다른 창에 다녀오면 부른다. 그 사이 판매자가 바꾼 상태를 놓치지 않게 한다. */
export function useRevalidateOnReturn(revalidate: () => void): void {
  const revalidateRef = useRef(revalidate);
  useEffect(() => {
    revalidateRef.current = revalidate;
  });
  useEffect(() => {
    let lastAt = Number.NEGATIVE_INFINITY;
    const run = () => {
      const now = Date.now();
      if (now - lastAt < COALESCE_MS) return;
      lastAt = now;
      revalidateRef.current();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') run();
    };
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);
}
