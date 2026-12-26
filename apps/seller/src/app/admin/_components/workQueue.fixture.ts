import type {
  AdminHeldOrderRow,
  AdminOpenIssueRow,
  AdminStalledCancellationRow,
  AdminStalledRoundRow,
  AdminWorkQueue,
  AdminWorkQueueListSection,
} from '@greenhub/shared';
import type { HeldOrderRowWithFee } from './workQueue';

// "처리할 일" 테스트 자료(테스트에서만 쓴다).

export const OWN = 'store-own';
export const OTHER = 'store-other';

export function ok<Row>(
  items: Row[],
  extra: Partial<AdminWorkQueueListSection<Row>> = {},
): AdminWorkQueueListSection<Row> {
  return { status: 'ok', count: items.length, items, more: false, capped: false, ...extra };
}

export const cancellation = (
  extra: Partial<AdminStalledCancellationRow> = {},
): AdminStalledCancellationRow => ({
  kind: 'round_cancel',
  orderId: 'order-c',
  orderNumber: '20261223-000012',
  storeId: OTHER,
  storeName: '새싹 농원',
  orderStatus: 'PREPARING',
  cancellationStatus: 'REFUND_FAILED',
  stalledSince: '2026-12-23T00:10:00.000Z',
  ...extra,
});

export const round = (extra: Partial<AdminStalledRoundRow> = {}): AdminStalledRoundRow => ({
  roundId: 'round-1',
  roundName: '12월 24일 회차',
  storeId: OTHER,
  storeName: '새싹 농원',
  roundStatus: 'CLOSED',
  cancellationStatus: 'LOCAL_FAILED',
  failedOrderId: 'order-r',
  failedOrderNumber: '20261222-000003',
  stalledSince: '2026-12-23T00:10:00.000Z',
  ...extra,
});

export const issue = (extra: Partial<AdminOpenIssueRow> = {}): AdminOpenIssueRow => ({
  id: 'issue-1',
  storeId: OTHER,
  storeName: '새싹 농원',
  orderId: 'order-i',
  type: 'AUTO_REFUND_FAILED',
  severity: 'critical',
  createdAt: '2026-12-23T00:10:00.000Z',
  updatedAt: '2026-12-23T00:10:00.000Z',
  ...extra,
});

export const held = (extra: Partial<HeldOrderRowWithFee> = {}): HeldOrderRowWithFee => ({
  orderId: 'order-h',
  orderNumber: '20261221-000007',
  storeId: OTHER,
  storeName: '새싹 농원',
  heldAt: '2026-12-22T05:00:00.000Z',
  reasonCode: 'CUSTOMER_UNREACHABLE',
  nextDeliveryAt: null,
  ...extra,
});

export function queueOf(extra: Partial<AdminWorkQueue> = {}): AdminWorkQueue {
  return {
    generatedAt: '2026-12-24T05:32:00.000Z',
    stalledCancellations: ok<AdminStalledCancellationRow>([]),
    stalledRounds: ok<AdminStalledRoundRow>([]),
    openIssues: ok<AdminOpenIssueRow>([]),
    payouts: {
      status: 'ok',
      payable: { count: 0, netAmount: 0 },
      held: { count: 0, netAmount: 0 },
      capped: false,
    },
    heldOrders: ok<AdminHeldOrderRow>([]),
    pendingDrivers: { status: 'ok', count: 0, capped: false },
    ...extra,
  };
}

/** 지시문의 아침: 멈춘 환불 1건, 배송 보류 2건, 지급 대기 3건, 지급 보류 1건. */
export const morning = () =>
  queueOf({
    stalledCancellations: ok([cancellation()]),
    heldOrders: ok([held(), held({ orderId: 'order-h2', orderNumber: '20261221-000008' })]),
    payouts: {
      status: 'ok',
      payable: { count: 4, netAmount: 200_000 },
      held: { count: 1, netAmount: 50_000 },
      capped: false,
    },
  });
