import { Logger } from '@nestjs/common';
import type { FirestoreService } from '../../firestore/firestore.service';
import { isOrderCancellationInProgress } from '../../orders/order-cancellation-state';
import { isSettlementCancellationFinished } from '../../settlements/_lib/settlement-cancellation';

type Data = Record<string, any>;

export const AUTO_REFUND_FAILED_TYPE = 'AUTO_REFUND_FAILED';
const REFUND_FINISHED_REASON = '환불이 끝난 것을 확인해 자동으로 닫음';

/** 서버가 운영 기록을 스스로 닫을 때 쓰는 값. 사람이 닫은 것과 구분되게 까닭을 남긴다. */
export function autoResolvePatch(issue: Data, now: unknown, reason: string): Data {
  const resolution = { method: 'AUTO', reason, resolvedAt: now };
  const history = Array.isArray(issue['resolutionHistory']) ? issue['resolutionHistory'] : [];
  return {
    status: 'RESOLVED',
    resolvedAt: now,
    updatedAt: now,
    resolution,
    resolutionHistory: [...history, resolution],
  };
}

/** 이 주문의 열린 환불 실패 기록 가운데 환불이 끝난 것을 닫는다. 같음 조건만 써서 색인이 필요 없다. */
async function closeFinishedRefundIssues(
  firestore: FirestoreService,
  orderId: string,
): Promise<void> {
  const snap = await firestore
    .collection('operationIssues')
    .where('orderId', '==', orderId)
    .where('type', '==', AUTO_REFUND_FAILED_TYPE)
    .where('status', '==', 'OPEN')
    .get();
  for (const doc of snap.docs) await closeFinishedRefundIssue(firestore, String(doc.id));
}

/**
 * 환불을 끝낸 요청이 그 주문의 기록을 바로 닫을 때 쓴다. 환불·취소는 이미 끝났으므로 실패해도 던지지 않는다.
 * 남은 기록은 10분 작업이 닫는다.
 */
export async function tidyFinishedRefundIssues(
  firestore: FirestoreService,
  orderId: string,
): Promise<void> {
  try {
    await closeFinishedRefundIssues(firestore, orderId);
  } catch (error) {
    new Logger('FinishedRefundIssue').warn(
      `끝난 환불 기록 닫기 미룸 orderId=${orderId} error=${error instanceof Error ? error.name : 'unknown'}`,
    );
  }
}

/**
 * 환불 실패 기록이 가리키는 본 결제나 재배송비가 환불됐으면 닫는다. 다른 종류의 기록과 이미 닫힌 기록은 바꾸지
 * 않는다. 주문 취소나 정산 정리가 남았으면 기록의 "환불 재시도"로 이어서 끝낼 수 있게 열어 두고, 운영자가 그
 * 조치를 하는 중이면 그 결과에 맡긴다.
 */
export async function closeFinishedRefundIssue(
  firestore: FirestoreService,
  issueId: string,
): Promise<boolean> {
  return firestore.runTransaction(async (tx): Promise<boolean> => {
    const read = async (path: string): Promise<Data | null> => {
      const snap = await tx.get(firestore.doc(path));
      return snap.exists ? (snap.data() as Data) : null;
    };
    const issue = await read(`operationIssues/${issueId}`);
    if (issue?.['type'] !== AUTO_REFUND_FAILED_TYPE || issue['status'] !== 'OPEN') return false;
    if (issue['actionClaim']?.['expiresAt'] > Date.now()) return false;
    const { orderId, paymentId, chargeId } = issue;
    if (typeof orderId !== 'string' || !orderId) return false;

    const target = chargeId
      ? `orderCharges/${chargeId}`
      : paymentId
        ? `payments/${paymentId}`
        : null;
    const paid = target ? await read(target) : null;
    if (paid?.['orderId'] !== orderId) return false;
    const refundedStatus = chargeId ? 'REFUNDED' : 'CANCELLED';
    if (paid['status'] !== refundedStatus && !paid['refundedAt']) return false;

    const order = await read(`orders/${orderId}`);
    if (isOrderCancellationInProgress(order)) return false;
    // 필요 없어진 재배송비의 환불은 주문을 취소하지 않는다.
    if (!chargeId && order?.['status'] !== 'CANCELLED') return false;
    if (
      order?.['status'] === 'CANCELLED' &&
      !isSettlementCancellationFinished(await read(`settlements/${orderId}`))
    ) {
      return false;
    }
    tx.update(
      firestore.doc(`operationIssues/${issueId}`),
      autoResolvePatch(issue, firestore.Timestamp.now(), REFUND_FINISHED_REASON),
    );
    return true;
  });
}
