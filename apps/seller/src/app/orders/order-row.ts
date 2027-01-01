import type { Order } from '@greenhub/shared';
import type { ChipTone } from '../../components/StatusChip';
import { cancellationLabel, isCancellationStopped } from '../../lib/order-cancellation';
import { STATUS_CHIP, STATUS_LABEL } from './_constants';

// 주문 한 줄에 쓰는 글자. 카드(좁은 화면)와 표(PC)가 같은 값을 쓴다.

export const orderHref = (order: Pick<Order, 'id'>) => `/orders/${order.id}`;

/** 상태 칩. 취소가 끝나지 않은 주문은 원래 상태 이름 대신 취소 진행을 보인다. */
export function orderStatusChip(order: Pick<Order, 'status' | 'cancellationProgress'>): {
  tone: ChipTone;
  label: string;
} {
  const cancelLabel = cancellationLabel(order);
  if (cancelLabel) return { tone: 'problem', label: cancelLabel };
  return { tone: STATUS_CHIP[order.status], label: STATUS_LABEL[order.status] };
}

export function orderNumberText(order: Pick<Order, 'id' | 'orderNumber'>): string {
  return order.orderNumber ?? `#${order.id.slice(-8).toUpperCase()}`;
}

/** 주문 전체 수량. 상품이 여러 종이면 "총"을 붙인다. 숫자가 아니면 null. */
export function orderQuantityText(order: Pick<Order, 'quantity' | 'orderItems'>): string | null {
  if (typeof order.quantity !== 'number' || !Number.isFinite(order.quantity)) return null;
  const multiple = Array.isArray(order.orderItems) && order.orderItems.length > 1;
  return `${multiple ? '총 ' : ''}${order.quantity.toLocaleString()}개`;
}

/** 줄 끝에 보일 다음 행동. 모두 주문 상세로 가고, 실제 처리와 확인은 상세에서 한다. */
export function orderRowAction(order: Pick<Order, 'status' | 'cancellationProgress'>): {
  label: string;
  problem: boolean;
} {
  // 취소가 끝나지 않은 주문에는 준비 시작을 권하지 않는다. 멈춘 취소는 상세에서 다시 시도한다.
  if (cancellationLabel(order)) {
    const stopped = isCancellationStopped(order);
    return { label: stopped ? '해결하기' : '보기', problem: stopped };
  }
  if (order.status === 'DELIVERY_HELD') return { label: '해결하기', problem: true };
  if (order.status === 'ACCEPTED' || order.status === 'CONFIRMED') {
    return { label: '준비 시작', problem: false };
  }
  return { label: '보기', problem: false };
}
