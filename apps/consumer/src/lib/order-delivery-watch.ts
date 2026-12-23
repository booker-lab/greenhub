/**
 * 주문 상세 배송 진행 자동 확인 안내(소비자 감사 빠진 기능 8순위, 2026-12-05).
 *
 * 상품 준비·배송 중 주문은 화면을 열어 둔 동안 1분마다 다시 읽는다(`useOrderStatus`의 `watchDelivery`).
 * 손님이 새로고침하지 않아도 된다는 것과 마지막으로 확인한 시각을 단계 표시 아래에 보인다.
 */

export const ORDER_DELIVERY_WATCH_NOTICE = '화면을 열어 두면 1분마다 배송 상황을 새로 확인해요.';

/** 마지막 확인 시각을 한국 시간 "오후 2:05"로 쓴다. */
export function formatCheckedTime(checkedAt: number): string {
  return new Date(checkedAt).toLocaleTimeString('ko-KR', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Seoul',
  });
}

/**
 * 배송 진행 자동 확인 안내 문구. 자동 확인 대상이 아니거나, 오래된 읽기(최신 확인 실패)거나,
 * 아직 한 번도 읽지 못했으면 null이다.
 */
export function orderDeliveryWatchNote(input: {
  watching: boolean;
  isStaleRead: boolean;
  checkedAt: number | null;
}): string | null {
  if (!input.watching || input.isStaleRead) return null;
  if (input.checkedAt === null || !Number.isFinite(input.checkedAt)) return null;
  return `${ORDER_DELIVERY_WATCH_NOTICE} 마지막 확인 ${formatCheckedTime(input.checkedAt)}`;
}
