'use client';

import type { SaleRoundItem } from '@greenhub/shared';
import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import type { QuickAddToastState } from '@/components/QuickAddToast';
import { useCart } from '@/hooks/useCart';
import { PAST_ROUND_CLEARED_NOTICE } from '@/lib/ended-round';
import { addAfterEndedRound } from '@/lib/ended-round-cart';
import { cartAddFailureMessage, roundItemCartInput, roundProductHref } from '@/lib/round-quick-add';
import { fetchNeedsOptionChoice } from '@/lib/round-quick-add-options';

/** 옵션 확인이 아주 빨리 끝나도 이만큼은 같은 상품을 다시 받지 않는다. 두 번 누른 손가락이 두 개를 담지 않게 한다. */
const MIN_LOCK_MS = 600;

function addedMessage(): string {
  return '장바구니에 담았어요';
}

/**
 * 홈·상품 탭·찜·장바구니 추천의 "바로 담기". 누른 상품의 처리가 끝날 때까지 같은 상품을 다시 받지 않는다.
 * 옵션(화분 등)을 골라야 하는 상품은 담지 않고 상품 화면의 옵션 시트로 보낸다.
 */
export function useQuickAdd(successMessage: (item: SaleRoundItem) => string = addedMessage) {
  const { addItem } = useCart();
  const router = useRouter();
  const [toast, setToast] = useState<QuickAddToastState | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  // 누름은 다시 그리기보다 빨리 이어질 수 있어 잠금은 ref로 판단하고, 화면에는 같은 값을 상태로 보인다.
  const locked = useRef(new Set<string>());
  const closeToast = useCallback(() => setToast(null), []);

  async function quickAdd(item: SaleRoundItem): Promise<void> {
    if (locked.current.has(item.id)) return;
    locked.current.add(item.id);
    setPendingIds(new Set(locked.current));
    const minimum = new Promise((resolve) => setTimeout(resolve, MIN_LOCK_MS));

    try {
      if (await fetchNeedsOptionChoice(item.productId)) {
        router.push(roundProductHref(item));
        return;
      }
      const input = roundItemCartInput(item);
      const first = addItem(input);
      const result = first.ok ? first : await addAfterEndedRound(addItem, input, first);
      let message: string;
      if (!result.ok) message = cartAddFailureMessage(result.reason);
      else if (result.clearedEndedRound) {
        message = `${successMessage(item)}. ${PAST_ROUND_CLEARED_NOTICE}`;
      } else message = successMessage(item);
      setToast({ id: Date.now(), tone: result.ok ? 'success' : 'error', message });
    } finally {
      await minimum;
      locked.current.delete(item.id);
      setPendingIds(new Set(locked.current));
    }
  }

  return { quickAdd, pendingIds, toast, closeToast };
}
