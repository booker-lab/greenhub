import type { Order, OrderCancellationProgress } from '@greenhub/shared';

// 끝나지 않은 취소·환불을 판매자 화면에 알리는 규칙. 서버가 준 cancellationProgress만 본다
// (예전 서버 응답에는 칸이 없다 — 그때는 주문 상태만 보인다).

type CancellationOrder = Pick<Order, 'cancellationProgress'>;

/** 취소·환불이 끝나지 않은 주문인지. 준비 시작·포장·배송을 권하지 않는다. */
export function isCancellationUnfinished(order: CancellationOrder): boolean {
  return order.cancellationProgress !== undefined && order.cancellationProgress !== null;
}

export function isCancellationStopped(order: CancellationOrder): boolean {
  return order.cancellationProgress === 'stopped';
}

const LABEL: Record<OrderCancellationProgress, string> = {
  in_progress: '취소 처리 중',
  stopped: '취소가 멈췄어요',
};

/** 주문 상태 이름 대신 보일 말. 취소가 없거나 끝났으면 null. */
export function cancellationLabel(order: CancellationOrder): string | null {
  if (!isCancellationUnfinished(order)) return null;
  return isCancellationStopped(order) ? LABEL.stopped : LABEL.in_progress;
}

/** 아직 손님에게 가지 않은 주문. 준비·포장을 멈추라는 말은 이때만 한다. */
const BEFORE_DELIVERY: ReadonlySet<Order['status']> = new Set<Order['status']>([
  'PENDING',
  'RECRUITING',
  'ACCEPTED',
  'CONFIRMED',
  'PREPARING',
  'DELIVERY_HELD',
]);

/** 주문 상세의 안내 문장. 취소가 없거나 끝났으면 null. */
export function cancellationGuide(
  order: CancellationOrder & Pick<Order, 'status'>,
): string | null {
  if (!isCancellationUnfinished(order)) return null;
  const packing = BEFORE_DELIVERY.has(order.status) ? '준비하거나 포장하지 마세요. ' : '';
  return isCancellationStopped(order)
    ? `${packing}환불이 끝나지 않았어요. 환불을 다시 시도해도 끝나지 않으면 관리자에게 알려 주세요.`
    : `${packing}환불을 처리하고 있어요. 잠시 뒤 새로고침해 주세요.`;
}
