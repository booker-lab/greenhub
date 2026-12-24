'use client';

import type { AdminWorkQueue } from '@greenhub/shared';
import { useEffect, useRef } from 'react';
import { useAdminList } from '@/hooks/useAdmin';
import { ADMIN_WORK_QUEUE_PATH, readAdminWorkQueue, shouldReadWorkQueue } from './workQueue';

/** 읽을 때가 됐는지 보는 간격. 실제 요청 간격은 shouldReadWorkQueue가 정한다. */
const TICK_MS = 30_000;

/**
 * "처리할 일" 조회 하나를 어드민 틀이 읽고, 첫 화면과 메뉴 옆 수가 함께 쓴다(같은 수를 두 번 읽지 않는다).
 * 읽는 때: 화면을 옮길 때(pathname, 처리하고 돌아오면 다시 읽는다), 가려졌던 탭이 다시 보일 때, 켜 둔 채 5분마다.
 * 실패하면 마지막으로 읽은 값을 두고 error로 알린다.
 */
export function useAdminWorkQueue(pathname: string | null) {
  const { items, loading, error, reload } = useAdminList<AdminWorkQueue>(
    () => ADMIN_WORK_QUEUE_PATH,
    (body) => [readAdminWorkQueue(body)],
    '처리할 일',
    [pathname],
  );
  const lastReadAt = useRef(0);

  useEffect(() => {
    if (loading) lastReadAt.current = Date.now();
  }, [loading]);

  useEffect(() => {
    const readIfDue = (reason: 'return' | 'interval') => {
      const visible = document.visibilityState === 'visible';
      if (
        !shouldReadWorkQueue(reason, { visible, sinceLastReadMs: Date.now() - lastReadAt.current })
      )
        return;
      lastReadAt.current = Date.now();
      void reload();
    };
    const onVisible = () => readIfDue('return');
    const timer = setInterval(() => readIfDue('interval'), TICK_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  return { queue: items[0] ?? null, loading, error, reload };
}
