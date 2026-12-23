import type { OperationIssueType } from '@greenhub/shared';
import type { FirestoreService } from '../../firestore/firestore.service';
import {
  type CreateOperationIssueInput,
  operationIssueId,
  type OperationIssueRecord,
  type OperationIssueWriterService,
} from '../../operations/operation-issue-writer.service';

type DocData = Record<string, any>;

const PROVIDER_REVERSAL_ISSUE_TYPE = 'PROVIDER_REVERSAL_DETECTED' satisfies OperationIssueType;

/** 결제사 쪽 취소가 우리 환불의 결과인지. 정상 결과이므로 되돌림으로 기록하지 않는다. */
export function isRefundOwnedLocally(order: DocData, payment: DocData | null): boolean {
  return Boolean(
    payment?.['status'] === 'CANCELLED' ||
      payment?.['refundedAt'] ||
      payment?.['refundClaim'] ||
      order['finalizationRefund'],
  );
}

/** 확정된 주문의 본 결제가 결제사 쪽에서 취소되거나 분쟁이 접수된 운영 기록. 같은 결제사 이벤트는 같은 키다. */
export function orderReversalIssue(input: {
  orderId: string;
  order: DocData;
  payment: DocData | null;
  settlement: DocData | null;
  /** PortOne 웹훅 이벤트 유형. 조회로 확인한 전액 취소는 `Transaction.Cancelled`다. */
  event: string;
  cancellationId: string | undefined;
  providerStatus: string;
  isDispute: boolean;
}): CreateOperationIssueInput {
  const { orderId, order, payment, isDispute } = input;
  const status = (doc: DocData | null) =>
    typeof doc?.['status'] === 'string' ? doc['status'] : null;
  return {
    storeId: String(order['storeId'] ?? ''),
    orderId,
    paymentId: orderId,
    type: PROVIDER_REVERSAL_ISSUE_TYPE,
    severity: 'critical',
    title: isDispute ? '결제사 분쟁 접수' : '결제사 쪽 결제 취소 감지',
    message: isDispute
      ? '결제가 확정된 주문에 결제사 분쟁이 접수됐습니다. 정산 지급 전에 PortOne 콘솔에서 확인하세요.'
      : '결제가 확정된 주문이 결제사 쪽에서 취소됐습니다. 정산 지급 전에 PortOne 콘솔에서 확인하세요.',
    idempotencyKey: `provider-reversal:${orderId}:${input.event}:${input.cancellationId ?? '-'}`,
    latestSnapshot: {
      orderStatus: status(order),
      paymentStatus: status(payment),
      providerStatus: input.providerStatus,
      providerEvent: input.event,
      settlementStatus: status(input.settlement),
      failureStage: 'provider_reversal',
    },
  };
}

/**
 * 정상 결제된 재배송비가 결제사 쪽에서 취소된 운영 기록. 본 결제와 같은 유형이라 그 주문의 정산도 보류된다.
 * 전액 취소는 한 번뿐이라 청구마다 한 기록이다.
 */
export function chargeReversalIssue(
  chargeId: string,
  charge: DocData,
  order: DocData | null,
): CreateOperationIssueInput {
  return {
    storeId: String(charge['storeId'] ?? ''),
    orderId: String(charge['orderId'] ?? ''),
    paymentId: null,
    chargeId,
    type: PROVIDER_REVERSAL_ISSUE_TYPE,
    severity: 'critical',
    title: '결제사 쪽 재배송비 취소 감지',
    message:
      '결제된 재배송비가 결제사 쪽에서 취소됐습니다. 재배송과 정산 지급 전에 PortOne 콘솔에서 확인하세요.',
    idempotencyKey: `provider-reversal:charge:${chargeId}`,
    latestSnapshot: {
      orderStatus: typeof order?.['status'] === 'string' ? order['status'] : null,
      chargeStatus: 'PAID',
      providerStatus: 'CANCELLED',
      providerEvent: 'Transaction.Cancelled',
      failureStage: 'provider_reversal',
    },
  };
}

/**
 * 되돌림 기록을 취소 사실과 같은 트랜잭션에 쓴다. 하나만 남으면 정산이 보류되지 않거나 취소를 모르게 된다.
 * 트랜잭션의 읽기 단계 끝에 부른다. 새로 열린 기록만 돌려주며, 커밋된 뒤 호출자가 알린다. 재전송은 같은 기록에
 * 합치고 사람이 닫은 기록은 다시 열지 않는다.
 */
export async function recordReversalInTransaction(
  firestore: FirestoreService,
  issueWriter: OperationIssueWriterService,
  tx: any,
  issue: CreateOperationIssueInput,
): Promise<OperationIssueRecord | null> {
  const issueRef = firestore.doc(`operationIssues/${operationIssueId(issue.idempotencyKey)}`);
  const existed = Boolean((await tx.get(issueRef)).exists);
  const record = await issueWriter.createOrMergeIssue(issue, tx, { keepClosed: true });
  return existed ? null : record;
}
