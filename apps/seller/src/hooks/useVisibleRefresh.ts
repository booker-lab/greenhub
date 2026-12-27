'use client';

import { useEffect, useRef } from 'react';
import { SELLER_ORDERS_POLL_INTERVAL_MS, shouldPollSellerOrders } from './useOrders.freshness';

/**
 * 켜 둔 화면이 옛 값에 머물지 않게 다시 읽는다. 화면이 보이는 동안 주문과 같은 간격(1분)으로,
 * 화면에 돌아오면 바로 부른다. 숨은 탭이거나 앞선 읽기가 끝나지 않았으면 건너뛴다.
 * refresh는 실패를 스스로 처리하고, 이전 값을 지우지 않아야 한다.
 */
export function useVisibleRefresh(refresh: () => Promise<void>) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    let inFlight = false;
    const run = () => {
      const hidden = document.visibilityState === 'hidden';
      if (!shouldPollSellerOrders({ hidden, inFlight })) return;
      inFlight = true;
      void refreshRef.current().finally(() => {
        inFlight = false;
      });
    };
    const timer = setInterval(run, SELLER_ORDERS_POLL_INTERVAL_MS);
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', run);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', run);
    };
  }, []);
}
