import { shouldPollSellerOrders } from '../hooks/useOrders.freshness';

/**
 * 화면이 보이는 동안 일정 간격으로, 그리고 화면에 돌아왔을 때 다시 읽는다. 멈추는 함수를 돌려준다.
 * 숨은 탭이거나 이미 읽는 중이면 건너뛴다(주문 목록 재조회와 같은 판정).
 */
export function startVisiblePolling(
  reload: () => void,
  isInFlight: () => boolean,
  intervalMs: number,
): () => void {
  const poll = () => {
    const hidden = document.visibilityState === 'hidden';
    if (shouldPollSellerOrders({ hidden, inFlight: isInFlight() })) reload();
  };
  const timer = setInterval(poll, intervalMs);
  window.addEventListener('focus', poll);
  document.addEventListener('visibilitychange', poll);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', poll);
    document.removeEventListener('visibilitychange', poll);
  };
}
