import type { FirestoreService } from '../../firestore/firestore.service';
import {
  isOrderCancellationInProgress,
  systemCloseReason,
} from '../../orders/order-cancellation-state';
import { autoResolvePatch } from './finished-refund-issue';
import { readFinalizationRefundMarker } from './refund-ownership';

type Data = Record<string, any>;

export const PAYMENT_LOOKUP_FAILED_TYPE = 'PAYMENT_LOOKUP_FAILED';
const LOOKUP_FINISHED_REASON = '결제사 확인이 끝난 것을 보고 자동으로 닫음';

/** 매분 결제 정리가 남기는 조회 실패 기록의 키. 재배송비·닫힌 주문의 늦은 결제 기록은 같은 종류지만 키가 다르다. */
export function paymentLookupIssueKey(orderId: string): string {
  return `payment-lookup-failed:${orderId}`;
}

/**
 * 결제사 조회 실패로 열린 기록을 그 뒤 조회가 끝났으면 닫는다. 결제가 확정됐거나 시스템이 결제 없음·실패로 닫은
 * 주문은 결제사에 물어 답을 받은 것이다. 결제를 확인한 뒤 확정하지 않고 환불을 끝낸 주문(금액이 다름 등)도 같다.
 * 손님·판매자가 취소한 주문은 결제가 환불된 기록이 있을 때만 닫고, 없으면 돈이 남았는지 알 수 없어 열어 둔다.
 */
export async function closeFinishedLookupIssue(
  firestore: FirestoreService,
  issueId: string,
): Promise<boolean> {
  return firestore.runTransaction(async (tx): Promise<boolean> => {
    const read = async (path: string): Promise<Data | null> => {
      const snap = await tx.get(firestore.doc(path));
      return snap.exists ? (snap.data() as Data) : null;
    };
    const issue = await read(`operationIssues/${issueId}`);
    if (issue?.['type'] !== PAYMENT_LOOKUP_FAILED_TYPE || issue['status'] !== 'OPEN') return false;
    const orderId = issue['orderId'];
    if (typeof orderId !== 'string' || !orderId) return false;
    if (issue['idempotencyKey'] !== paymentLookupIssueKey(orderId)) return false;

    const order = await read(`orders/${orderId}`);
    if (!order || order['status'] === 'PENDING' || isOrderCancellationInProgress(order)) {
      return false;
    }
    if (
      order['status'] === 'CANCELLED' &&
      !systemCloseReason(order) &&
      readFinalizationRefundMarker(order)?.status !== 'REFUNDED'
    ) {
      const payment = await read(`payments/${orderId}`);
      if (payment?.['orderId'] !== orderId) return false;
      if (payment['status'] !== 'CANCELLED' && !payment['refundedAt']) return false;
    }
    tx.update(
      firestore.doc(`operationIssues/${issueId}`),
      autoResolvePatch(issue, firestore.Timestamp.now(), LOOKUP_FINISHED_REASON),
    );
    return true;
  });
}
