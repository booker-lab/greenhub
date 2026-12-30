'use client';

import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect } from 'react';
import { tidyDeliverySheet } from '@/lib/delivery-sheet/client';

/**
 * 어느 화면에 있든 배송표를 지울 때가 됐는지 본다(providers.tsx). 앱을 열 때·돌아올 때·연결이 돌아올 때와 화면의 로그인이
 * 바뀌거나 로그인 화면으로 갈 때다. 배송표가 있으면 서버에 로그인을 묻고, 로그인이 없거나 다른 계정이면 모두 지운다.
 * 신호가 약해 확인하지 못한 것은 로그인이 끝난 것으로 보지 않는다.
 */
export function DeliverySheetKeeper() {
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const onLogin = usePathname() === '/login';

  // biome-ignore lint/correctness/useExhaustiveDependencies: 로그인이 바뀌거나 로그인 화면으로 가면 서버에 다시 묻는다
  useEffect(() => {
    const run = () => {
      if (document.visibilityState !== 'hidden') void tidyDeliverySheet(userId ?? null);
    };
    run();
    document.addEventListener('visibilitychange', run);
    window.addEventListener('online', run);
    return () => {
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('online', run);
    };
  }, [userId, status, onLogin]);

  return null;
}
