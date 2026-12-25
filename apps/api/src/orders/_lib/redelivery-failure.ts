import type {
  OperationIssueTransaction,
  OperationIssueWriterService,
  StagedOperationIssue,
} from '../../operations/operation-issue-writer.service';
import { isCurrentRedeliveryPaymentRequired } from '../redelivery-resume-gate';

type OrderRecord = Record<string, unknown>;

/**
 * 재배송비를 낸 재배송이 다시 고객 책임으로 보류되는지. 재배송비는 한 번만 받으므로 손님은 새 보류를 결제할 수 없고
 * 사람이 봐야 한다. 재배송비가 필요 없는 보류(날씨 등)는 결제 없이 다시 배송하므로 해당하지 않는다.
 * @param held 새 보류를 반영한 주문
 */
export function isPaidRedeliveryFailed(held: OrderRecord): boolean {
  return (
    typeof held['redeliveryChargeId'] === 'string' &&
    isCurrentRedeliveryPaymentRequired(held) &&
    held['redeliveryChargeHoldAt'] !== (held['deliveryHold'] as OrderRecord)['heldAt']
  );
}

/** 유료 재배송 실패 기록을 호출자 트랜잭션에 준비한다. 같은 보류에서 사람이 닫은 기록은 다시 열지 않는다. */
export function stageRedeliveryFailure(
  issueWriter: OperationIssueWriterService,
  tx: OperationIssueTransaction,
  input: { order: OrderRecord; orderId: string; heldAt: string },
): Promise<StagedOperationIssue> {
  return issueWriter.stageIssue(
    {
      storeId: input.order['storeId'],
      orderId: input.orderId,
      paymentId: null,
      type: 'REDELIVERY_FAILED',
      status: 'OPEN',
      severity: 'warning',
      title: '고객 사유 재배송 실패',
      message: '유료 재배송까지 실패하여 운영 확인이 필요합니다.',
      idempotencyKey: `redelivery-failed:${input.orderId}`,
      latestSnapshot: {
        orderStatus: input.order['status'],
        redeliveryChargeId: input.order['redeliveryChargeId'],
        failureStage: 'paid_redelivery_failed',
      },
    },
    tx,
    { keepClosed: input.order['redeliveryFailureHoldAt'] === input.heldAt },
  );
}

/** 기록과 함께 주문에 남기는 표시. */
export function redeliveryFailurePatch(staged: StagedOperationIssue, heldAt: string) {
  return {
    redeliveryFailureIssueId: staged.issue.id,
    redeliveryFailureHoldAt: heldAt,
    requiresOperationalReview: true,
  };
}
