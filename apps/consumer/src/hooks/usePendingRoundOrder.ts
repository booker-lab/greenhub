'use client';

import { useEffect, useState } from 'react';
import type { RoundCartItem } from '@/hooks/useCart';
import { purchaseLines } from '@/lib/checkout-purchase';
import { findPendingRoundOrder, type PendingRoundOrder } from '@/lib/pending-round-order';

interface PendingRoundOrderLookup {
  /** 확인하는 중. 이 동안 화면은 마감이라고 단정하지 않는다. */
  checking: boolean;
  order: PendingRoundOrder | null;
}

/**
 * 마감으로 보이는 회차 상품을 내 결제 대기 주문이 잡고 있는지 확인한다(lib/pending-round-order).
 * enabled가 켜질 때마다 새로 확인하고, 꺼져 있으면 아무것도 부르지 않는다.
 */
export function usePendingRoundOrder(input: {
  enabled: boolean;
  items: readonly RoundCartItem[];
  user: { id?: string; accessToken?: string } | undefined;
  /** 로그인 확인이 끝나지 않았는지. 끝날 때까지 확인하는 중으로 본다. */
  sessionLoading: boolean;
}): PendingRoundOrderLookup {
  const { enabled, items, user, sessionLoading } = input;
  const roundId = items[0]?.roundId ?? '';
  const userId = user?.id ?? '';
  const accessToken = user?.accessToken ?? '';
  // 수량은 겹치는지 볼 때 쓰지 않으므로 바뀌어도 다시 묻지 않는다.
  const linesKey = JSON.stringify(
    purchaseLines(items).map(({ roundItemId, optionChoiceIds }) => ({
      roundItemId,
      optionChoiceIds,
    })),
  );
  const canAsk = enabled && roundId !== '' && userId !== '' && accessToken !== '';
  const key = canAsk ? `${userId}/${roundId}/${linesKey}` : null;
  const [found, setFound] = useState<{ key: string; order: PendingRoundOrder | null } | null>(null);

  useEffect(() => {
    if (!key) {
      setFound(null);
      return;
    }
    let active = true;
    void findPendingRoundOrder({
      userId,
      accessToken,
      roundId,
      lines: JSON.parse(linesKey),
    }).then((order) => {
      if (active) setFound({ key, order });
    });
    return () => {
      active = false;
    };
  }, [key, userId, accessToken, roundId, linesKey]);

  if (!key) return { checking: enabled && sessionLoading, order: null };
  return found?.key === key
    ? { checking: false, order: found.order }
    : { checking: true, order: null };
}
