'use client';

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  clearDeliveryOrder,
  parseDeliveryOrder,
  pruneDeliveryOrder,
  readDeliveryOrderSnapshot,
  saveDeliveryOrder,
  subscribeDeliveryOrder,
} from '@/lib/delivery-order';

/**
 * 이 기사가 정한 배송 순서(주문 ID). 정한 적이 없으면 null이고 화면은 주소순으로 보인다.
 *
 * freshDeliveringIds는 방금 확인한 배송 중 주문이다. 그 목록에 없는(완료·보류로 빠진) 주문은 저장한 순서에서 지운다.
 * 목록이 최신이 아니면(읽는 중·이전 목록 표시 중) null을 준다. 그때는 아무것도 지우지 않는다.
 */
export function useDeliveryOrder(
  userId: string | undefined,
  freshDeliveringIds: readonly string[] | null,
): string[] | null {
  const raw = useSyncExternalStore(subscribeDeliveryOrder, readDeliveryOrderSnapshot, () => null);
  const savedIds = useMemo(() => (userId ? parseDeliveryOrder(raw, userId) : null), [raw, userId]);
  const freshKey = freshDeliveringIds && JSON.stringify(freshDeliveringIds);

  useEffect(() => {
    if (!userId || raw === null) return;
    // 다른 계정의 순서나 읽을 수 없는 값이다.
    if (savedIds === null) {
      clearDeliveryOrder();
      return;
    }
    if (freshKey === null) return;
    const kept = pruneDeliveryOrder(savedIds, JSON.parse(freshKey) as string[]);
    if (kept.length === 0) clearDeliveryOrder();
    else if (kept.length < savedIds.length) saveDeliveryOrder(userId, kept);
  }, [userId, raw, savedIds, freshKey]);

  return savedIds;
}
