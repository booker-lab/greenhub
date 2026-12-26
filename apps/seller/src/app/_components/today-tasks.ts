import type { Order } from '@greenhub/shared';
import { isCancellationStopped, isCancellationUnfinished } from '../../lib/order-cancellation';
import { isDelayed, todayKey } from '../../lib/prep';
import { awaitsPrepare } from '../../lib/round-orders';
import { isRoundOrder } from '../../lib/round-purchase-list';
import { STATUS_GROUP_MAP } from '../orders/_constants';
import { buildOrdersHref } from '../orders/orders-deep-link';

export interface TaskRow {
  key: string;
  /** 줄 앞 점 색 — 문제=빨강, 나머지(할 일·점검)=검정. 초록은 행동, 노랑은 마감에만 쓴다(design-direction §2·§3.2). */
  dot: string;
  label: string;
  href: string;
}

const DOT_TODO = 'var(--color-text)';
const DOT_PROBLEM = 'var(--color-danger)';
const DOT_CHECK = 'var(--color-text)';

/** 먼저 해결해야 하는 문제 줄인지. */
export function isProblemTask(task: TaskRow): boolean {
  return task.dot === DOT_PROBLEM;
}

/** 회차 주문이 기사에게 넘어간 뒤 배송을 기다리는 상태(보류는 따로 센다). */
const ROUND_DELIVERY_STATUSES: ReadonlyArray<Order['status']> = ['PREPARING', 'DELIVERING'];

function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** 회차 주문 줄이 갈 곳 — 한 회차면 그 회차 상세, 여러 회차면 회차 목록. */
function roundHref(orders: ReadonlyArray<Pick<Order, 'roundId'>>): string {
  const roundIds = new Set(orders.map((order) => order.roundId));
  const [onlyRoundId] = [...roundIds];
  return roundIds.size === 1 && onlyRoundId
    ? `/sale-rounds/${encodeURIComponent(onlyRoundId)}`
    : '/sale-rounds';
}

/** 취소가 멈춘 주문 줄이 갈 곳 — 한 건이면 그 주문, 여러 건이면 첫 주문이 있는 탭의 목록. */
function stoppedCancelHref([first, ...rest]: ReadonlyArray<Pick<Order, 'id' | 'status'>>): string {
  return rest.length === 0
    ? `/orders/${encodeURIComponent(first.id)}`
    : buildOrdersHref({ tab: STATUS_GROUP_MAP[first.status] });
}

/**
 * 오늘 화면의 할 일 줄. 건수가 0인 줄은 만들지 않는다.
 * - 신규 주문: 결제가 끝나 준비 시작을 기다리는 일반 주문만(결제 전 PENDING·보류·회차 주문 제외).
 * - 준비 시작 대기: 결제 완료에 머문 회차 주문 — 준비 시작 전에는 기사 화면에 안 보인다.
 * - 배송할 회차 주문: 준비 중·배송 중 회차 주문 중 배송일이 내일 이전인 것(배송 전날 밤부터 보인다).
 * - 취소가 멈춘 주문: 환불이 끝나지 않아 사람이 봐야 하는 주문. 취소가 끝나지 않은 주문은 아래 준비·배송 줄에서 뺀다.
 * - 배송 보류: 처리 필요 탭의 배송 보류만 따로.
 * - 발송 지연: 배송일이 지난 미발송 일반 주문(회차 주문은 회차 화면이 맡는다).
 */
export function buildTodayTasks({
  orders,
  openIssueCount = 0,
  unreadableIssueCount = 0,
  inactiveCount = 0,
  excludeRoundId = null,
  today = todayKey(),
}: {
  orders: readonly Order[];
  openIssueCount?: number;
  /** 형식이 깨져 읽지 못한 열린 운영 기록 수 */
  unreadableIssueCount?: number;
  /** 비활성 상품 수 — 상품 집계를 믿을 수 없으면 0을 넘긴다. */
  inactiveCount?: number;
  /** 지금 할 일 카드에 이미 나온 회차. 준비 시작·배송 줄에서 뺀다(배송 보류는 그대로 센다). */
  excludeRoundId?: string | null;
  today?: string;
}): TaskRow[] {
  const tomorrow = addDays(today, 1);
  const roundAwaitingPrep = orders.filter(
    (order) => isRoundOrder(order) && order.roundId !== excludeRoundId && awaitsPrepare(order),
  );
  const roundAwaitingDelivery = orders.filter((order) => {
    if (order.roundId === excludeRoundId) return false;
    if (!isRoundOrder(order) || !ROUND_DELIVERY_STATUSES.includes(order.status)) return false;
    if (isCancellationUnfinished(order)) return false;
    const dateKey = order.requestedDeliveryDate?.slice(0, 10);
    return !!dateKey && dateKey <= tomorrow;
  });
  const roundDeliveryOverdue = roundAwaitingDelivery.some(
    (order) => (order.requestedDeliveryDate?.slice(0, 10) ?? '') < today,
  );
  const newOrderCount = orders.filter(
    (order) => !isRoundOrder(order) && awaitsPrepare(order),
  ).length;
  const stoppedCancels = orders.filter(isCancellationStopped);
  const heldCount = orders.filter((order) => order.status === 'DELIVERY_HELD').length;
  const delayedCount = orders.filter((order) => isDelayed(order, today)).length;

  const tasks: TaskRow[] = [];
  if (openIssueCount > 0)
    tasks.push({
      key: 'operations',
      dot: DOT_PROBLEM,
      label: `운영 확인 ${openIssueCount}건 보기`,
      href: '/operations',
    });
  if (unreadableIssueCount > 0)
    tasks.push({
      key: 'operations-unreadable',
      dot: DOT_PROBLEM,
      label: `읽지 못한 운영 기록 ${unreadableIssueCount}건 확인`,
      href: '/operations',
    });
  if (stoppedCancels.length > 0)
    tasks.push({
      key: 'cancel-stopped',
      dot: DOT_PROBLEM,
      label: `취소가 멈춘 주문 ${stoppedCancels.length}건 확인`,
      href: stoppedCancelHref(stoppedCancels),
    });
  if (heldCount > 0)
    tasks.push({
      key: 'held',
      dot: DOT_PROBLEM,
      label: `배송 보류 ${heldCount}건 확인`,
      href: buildOrdersHref({ tab: 'ACTION_REQUIRED', heldOnly: true }),
    });
  if (roundAwaitingPrep.length > 0)
    tasks.push({
      key: 'round-prepare',
      dot: DOT_TODO,
      label: `준비 시작 대기 ${roundAwaitingPrep.length}건`,
      href: roundHref(roundAwaitingPrep),
    });
  if (roundAwaitingDelivery.length > 0)
    tasks.push({
      key: 'round-delivery',
      dot: roundDeliveryOverdue ? DOT_PROBLEM : DOT_TODO,
      label: `배송할 회차 주문 ${roundAwaitingDelivery.length}건`,
      href: roundHref(roundAwaitingDelivery),
    });
  if (newOrderCount > 0)
    tasks.push({
      key: 'new',
      dot: DOT_TODO,
      label: `신규 주문 ${newOrderCount}건 처리하기`,
      href: buildOrdersHref({ tab: 'ACTION_REQUIRED' }),
    });
  if (delayedCount > 0)
    tasks.push({
      key: 'delayed',
      dot: DOT_PROBLEM,
      label: `발송 지연 ${delayedCount}건 확인`,
      href: '/prep',
    });
  if (inactiveCount > 0)
    tasks.push({
      key: 'inactive',
      dot: DOT_CHECK,
      label: `비활성 상품 ${inactiveCount}건 점검`,
      href: '/products',
    });
  return tasks;
}
