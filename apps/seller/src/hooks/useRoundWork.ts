'use client';

import { useSession } from 'next-auth/react';
import { useMemo, useSyncExternalStore } from 'react';
import { notify } from '@/components/AppToaster';
import {
  EMPTY_ROUND_WORK,
  isRoundWorkUnsaved,
  parseRoundWork,
  type RoundWork,
  readRoundWorkSnapshot,
  subscribeRoundWork,
  updateRoundWork,
} from '@/lib/round-work';

/** 한 회차의 산 개수와 포장 체크. 이 기기에만 있고 주문 상태를 바꾸지 않는다. */
export function useRoundWork(roundId: string) {
  const { data: session } = useSession();
  const userId = session?.user.id ?? '';
  const raw = useSyncExternalStore(subscribeRoundWork, readRoundWorkSnapshot, () => null);
  const unsaved = useSyncExternalStore(subscribeRoundWork, isRoundWorkUnsaved, () => false);
  const work = parseRoundWork(raw, userId)[roundId] ?? EMPTY_ROUND_WORK;
  const packedKey = work.packed.join('\n');
  const packed = useMemo(() => new Set(packedKey === '' ? [] : packedKey.split('\n')), [packedKey]);

  const change = (next: (current: RoundWork) => RoundWork) => {
    if (updateRoundWork(userId, roundId, next)) {
      notify({ message: '적은 것은 이 기기에만 남아요. 다른 기기에서는 보이지 않아요.' });
    }
  };

  return {
    bought: work.bought,
    packed,
    /** 저장할 수 없는 브라우저라 화면을 닫으면 사라진다. */
    unsaved,
    /** null이면 적지 않은 것으로 돌린다. */
    setBought: (productId: string, count: number | null) =>
      change((current) => {
        const { [productId]: _previous, ...bought } = current.bought;
        return { ...current, bought: count === null ? bought : { ...bought, [productId]: count } };
      }),
    setPacked: (orderId: string, isPacked: boolean) =>
      change((current) => {
        const others = current.packed.filter((id) => id !== orderId);
        return { ...current, packed: isPacked ? [...others, orderId] : others };
      }),
  };
}
