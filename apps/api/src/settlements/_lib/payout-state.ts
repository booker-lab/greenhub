import type { SettlementPayoutState } from '@greenhub/shared';
import type { FirestoreService } from '../../firestore/firestore.service';
import { CANCELLATION_IN_PROGRESS_STATUSES } from '../../orders/order-cancellation-state';
import { firstConfirmDateKST } from './confirm-schedule';
import { PROVIDER_REVERSAL_ISSUE_TYPE } from './provider-reversal-hold';

/** 지급 보류를 찾을 때 읽는 열린 결제사 취소·분쟁 기록, 취소 진행 중 주문의 상한(각각). */
const HOLD_SCAN_LIMIT = 1_000;

type Row = Record<string, unknown>;

/** 확정·지급을 막는 주문. 정산 확정·지급 트랜잭션의 보류 판정과 같은 조건을 목록용으로 한 번에 읽는다. */
export interface PayoutHolds {
  /** 열린 결제사 취소·분쟁 기록이 있는 주문(provider-reversal-hold와 같은 조건) */
  reversalOrderIds: ReadonlySet<string>;
  /** 취소·환불이 끝나지 않은 주문(order-payout-hold의 진행 중 상태) */
  cancellingOrderIds: ReadonlySet<string>;
}

const asString = (value: unknown) => (typeof value === 'string' && value.length > 0 ? value : null);

/** 정산의 주문 id. 정산 문서 id는 주문 id와 같다. */
export const settlementOrderId = (row: Row) => asString(row['orderId']) ?? asString(row['id']);

/** 확정·지급 전 정산. 보류는 여기에만 뜻이 있다. */
export const isUnpaidSettlement = (row: Row) =>
  row['status'] === 'pending' || row['status'] === 'confirmed';

async function readOpenReversalOrderIds(
  firestore: Pick<FirestoreService, 'collection'>,
): Promise<Set<string>> {
  const snap = await firestore
    .collection('operationIssues')
    .where('type', '==', PROVIDER_REVERSAL_ISSUE_TYPE)
    .where('status', '==', 'OPEN')
    .limit(HOLD_SCAN_LIMIT)
    .get();
  return new Set(
    snap.docs
      .map((doc) => asString(doc.data()['orderId']))
      .filter((id): id is string => id !== null),
  );
}

/**
 * 목록에 나온 정산의 보류를 찾는다. 줄마다 주문을 읽지 않고 막힌 주문만 두 조회로 읽으며(단일 필드 색인),
 * 확정·지급 전 정산이 없으면 읽지 않는다.
 */
export async function readPayoutHolds(
  firestore: Pick<FirestoreService, 'collection'>,
  rows: readonly Row[],
): Promise<PayoutHolds> {
  if (!rows.some(isUnpaidSettlement)) {
    return { reversalOrderIds: new Set(), cancellingOrderIds: new Set() };
  }
  const [reversalOrderIds, cancelling] = await Promise.all([
    readOpenReversalOrderIds(firestore),
    firestore
      .collection('orders')
      .where('cancellation.status', 'in', [...CANCELLATION_IN_PROGRESS_STATUSES])
      .limit(HOLD_SCAN_LIMIT)
      .get(),
  ]);
  return { reversalOrderIds, cancellingOrderIds: new Set(cancelling.docs.map((doc) => doc.id)) };
}

/** 확정·지급이 막힌 정산인지. 목록 줄의 `held`와 관리자 합계의 지급 보류가 함께 쓰는 판정이다. */
export function isPayoutHeld(row: Row, holds: PayoutHolds): boolean {
  const orderId = settlementOrderId(row);
  return (
    isUnpaidSettlement(row) &&
    orderId !== null &&
    (holds.reversalOrderIds.has(orderId) || holds.cancellingOrderIds.has(orderId))
  );
}

/** 정산 한 줄의 이체 가능 상태와, 아직 대기 중이면 이체할 수 있게 되는 첫날(사용자 결정 Q77). */
export function describePayout(
  row: Row,
  holds: PayoutHolds,
  delayDays: number,
  nowMs: number,
): { payoutState: SettlementPayoutState | null; payableDate: string | null } {
  if (!isUnpaidSettlement(row)) return { payoutState: null, payableDate: null };
  if (isPayoutHeld(row, holds)) return { payoutState: 'held', payableDate: null };
  if (row['status'] === 'confirmed') return { payoutState: 'ready', payableDate: null };
  return {
    payoutState: 'scheduled',
    payableDate: firstConfirmDateKST(row['settledAt'], delayDays, nowMs),
  };
}
