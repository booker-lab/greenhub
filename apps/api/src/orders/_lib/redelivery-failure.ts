import type {
  OperationIssueTransaction,
  OperationIssueWriterService,
  StagedOperationIssue,
} from '../../operations/operation-issue-writer.service';

type OrderRecord = Record<string, unknown>;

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
