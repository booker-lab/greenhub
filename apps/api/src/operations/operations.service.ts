import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { OperationIssueType, OrderStatus, PostDeliveryRefundRecord } from '@greenhub/shared';
import { textField } from '../common/text-field';
import { FirestoreService } from '../firestore/firestore.service';
import { NotificationsService } from '../notifications/notifications.service';
import { isRoundCancellationStarted } from '../orders/customer-fault-closure.service';
import { isOrderCancellationInProgress } from '../orders/order-cancellation-state';
import { PostDeliveryRefundService } from '../orders/post-delivery-refund.service';
import { readRedeliveryFeeState } from '../orders/redelivery-fee-state';
import { RoundOrderLifecycleService } from '../orders/round-order-lifecycle.service';
import { isAutomaticRefundTarget } from '../payments/_lib/refund-ownership';
import { PaymentsService } from '../payments/payments.service';
import { isSettlementCancellationFinished } from '../settlements/_lib/settlement-cancellation';
import {
  OPERATION_ISSUE_LIST_DEFAULT_LIMIT,
  OPERATION_ISSUE_LIST_MAX_LIMIT,
  OPERATION_ISSUE_LIST_SCAN_LIMIT,
} from './dto/list-operation-issues.dto';
import type { OperationActionType } from './dto/operation-action.dto';
import {
  ADMIN_ONLY_MANUAL_RESOLVE_TYPES,
  OPERATION_ISSUE_RESOLVE_MEMO_MAX_LENGTH,
} from './dto/resolve-operation-issue.dto';
import {
  type CreateOperationIssueInput,
  type OperationIssueTransaction,
  OperationIssueWriterService,
} from './operation-issue-writer.service';

type OperationIssue = Record<string, unknown> & {
  id: string;
  orderId?: string | null;
  paymentId?: string | null;
  // 재배송비 환불 기록은 본 결제가 아니라 orderCharges 문서를 가리킨다.
  chargeId?: string | null;
  status: string;
  actions?: OperationAction[];
};

type OperationAction = {
  actorId: string;
  actionType: string;
  performedAt: unknown;
  status: 'SUCCEEDED' | 'FAILED';
  failureReason?: string;
  failureCode?: string;
};

type ExecuteActionInput = {
  issueId: string;
  actorId: string;
  actionType: OperationActionType;
};

type ActionFailure = { resolved: false; failureCode: string; failureReason: string };

// resolved는 조치 결과를 권위 있는 상태에서 확인했을 때만 true다.
type ActionOutcome = { resolved: true } | ActionFailure;

export type ListOperationIssuesOptions = {
  // 쿼리 문자열이 그대로 오는 경로도 있어 숫자·문자열을 모두 받는다.
  limit?: number | string;
  orderId?: string;
};

const REFUND_RETRY_REASON = '운영 예외 환불 재시도';

/**
 * 사람이 메모와 함께 닫은 기록. 기록을 닫은 마지막 경위만 `resolution`에 두고,
 * 다시 열려도 지워지지 않는 이력은 `resolutionHistory`에 쌓는다.
 * `actions`에 넣지 않는 이유: 기존 판매자 앱은 모르는 조치 유형이 있으면 기록 전체를 버린다.
 */
type ManualResolution = {
  method: 'MANUAL';
  actorId: string;
  actorRole: 'seller' | 'admin';
  memo: string;
  resolvedAt: unknown;
};

const ACTION_IN_PROGRESS_MESSAGE = '진행 중인 운영 조치가 있습니다. 잠시 후 다시 시도하세요.';

// 끝난 주문의 지금 상태를 알리는 안내. 고객 사유 종결은 따로 보내는 안내가 없다.
const FINISHED_ORDER_NOTICES: Record<string, readonly string[] | undefined> = {
  DELIVERED: ['ORDER_DELIVERED', 'GROUP_DELIVERED'],
  CANCELLED: ['ORDER_CANCELLED', 'GROUP_CANCELLED_LACK', 'GROUP_CANCELLED_SELF'],
  CLOSED_UNDELIVERED: [],
};

@Injectable()
export class OperationsService {
  constructor(
    @Inject(FirestoreService)
    private readonly firestore: FirestoreService,
    @Inject(forwardRef(() => PaymentsService))
    private readonly payments: PaymentsService,
    @Inject(forwardRef(() => NotificationsService))
    private readonly notifications: NotificationsService,
    @Optional()
    private readonly issueWriter?: OperationIssueWriterService,
    // 멈춘 취소를 그 취소를 시작한 경로로 끝낸다. 없으면(직접 만든 시험 등) 취소를 끝내지 못한 것으로 본다.
    @Optional()
    @Inject(RoundOrderLifecycleService)
    private readonly roundLifecycle?: RoundOrderLifecycleService,
    @Optional()
    @Inject(PostDeliveryRefundService)
    private readonly postDeliveryRefunds?: PostDeliveryRefundService,
  ) {}

  async createOrMergeIssue(
    input: CreateOperationIssueInput,
    transaction?: OperationIssueTransaction,
  ): Promise<OperationIssue> {
    const writer = this.issueWriter ?? new OperationIssueWriterService(this.firestore);
    return (await writer.createOrMergeIssue(input, transaction)) as OperationIssue;
  }

  async listIssuesForStore(
    storeId: string,
    requesterId: string,
    role: string,
    options: ListOperationIssuesOptions = {},
  ): Promise<{ items: Record<string, unknown>[]; hasMore: boolean }> {
    await this.assertStoreAccess(storeId, requesterId, role);
    const limit = this.resolveListLimit(options.limit);
    const byStore = this.firestore.collection('operationIssues').where('storeId', '==', storeId);
    const scoped = options.orderId ? byStore.where('orderId', '==', options.orderId) : byStore;
    // 동등 조건만 사용해 단일 필드 인덱스 병합으로 처리한다(복합 인덱스 불필요).
    // 정렬 조건 없는 조회는 문서 ID(해시) 순서라, 응답 한도만큼만 읽으면 임의의 기록이 남는다.
    // 그래서 훑기 상한까지 읽어 메모리에서 정렬한 뒤 한도만큼 돌려준다.
    // 열린 기록은 따로 읽어, 해결된 기록이 많아져도 미해결 기록이 범위 밖으로 밀려나지 않게 한다.
    const [openSnap, scopedSnap] = await Promise.all([
      scoped
        .where('status', '==', 'OPEN')
        .limit(OPERATION_ISSUE_LIST_SCAN_LIMIT)
        .get(),
      scoped.limit(OPERATION_ISSUE_LIST_SCAN_LIMIT).get(),
    ]);
    const byId = new Map<string, OperationIssue>();
    for (const doc of [...openSnap.docs, ...scopedSnap.docs]) {
      byId.set(doc.id, doc.data() as OperationIssue);
    }
    const sorted = [...byId.values()].sort((left, right) => this.compareIssues(left, right));
    const listed = sorted.slice(0, limit);
    const orderNumbers = await this.readOpenIssueOrderNumbers(storeId, listed);
    return {
      items: listed.map((issue) => {
        const orderNumber = issue.status === 'OPEN' && orderNumbers.get(issue.orderId ?? '');
        return { ...this.toSafeResponse(issue), ...(orderNumber ? { orderNumber } : {}) };
      }),
      hasMore: sorted.length > limit,
    };
  }

  /**
   * 열린 기록의 주문번호. 판매자 앱이 모르는 종류의 기록도 어느 주문인지 보이게 한다.
   * 읽지 못한 주문은 빼고, 기록 목록은 그대로 돌려준다.
   */
  private async readOpenIssueOrderNumbers(storeId: string, issues: OperationIssue[]) {
    const orderIds = [
      ...new Set(
        issues.flatMap((issue) => (issue.status === 'OPEN' && issue.orderId ? [issue.orderId] : [])),
      ),
    ];
    const orders = await Promise.allSettled(
      orderIds.map((orderId) => this.readRelatedDocument('orders', orderId)),
    );
    const numbers = new Map<string, string>();
    orders.forEach((result, index) => {
      const order = result.status === 'fulfilled' ? result.value : null;
      const orderNumber = order?.['storeId'] === storeId ? order['orderNumber'] : null;
      if (typeof orderNumber === 'string' && orderNumber) numbers.set(orderIds[index], orderNumber);
    });
    return numbers;
  }

  /**
   * 모든 가게의 열린 기록(어드민 "처리할 일"). 긴급 → 주의 → 참고, 같은 중요도는 최근 갱신 순이다.
   * 권한은 부르는 관리자 컨트롤러가 확인한다. 응답 필드는 판매자 목록과 같은 안전한 필드다.
   */
  async listOpenIssuesForAdmin(
    limit: number,
  ): Promise<{ items: Record<string, unknown>[]; count: number; capped: boolean }> {
    const open = this.firestore.collection('operationIssues').where('status', '==', 'OPEN');
    const openSnap = await open.limit(OPERATION_ISSUE_LIST_SCAN_LIMIT).get();
    const capped = openSnap.docs.length >= OPERATION_ISSUE_LIST_SCAN_LIMIT;
    const byId = new Map<string, OperationIssue>();
    for (const doc of openSnap.docs) byId.set(doc.id, doc.data() as OperationIssue);
    if (capped) {
      // 훑기 상한은 문서 ID 순서로 자르므로, 긴급 기록이 범위 밖에 남지 않게 따로 읽는다.
      const criticalSnap = await open
        .where('severity', '==', 'critical')
        .limit(OPERATION_ISSUE_LIST_SCAN_LIMIT)
        .get();
      for (const doc of criticalSnap.docs) byId.set(doc.id, doc.data() as OperationIssue);
    }
    const rank = (issue: OperationIssue) => {
      const index = ['critical', 'warning', 'info'].indexOf(String(issue['severity']));
      return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };
    const sorted = [...byId.values()].sort(
      (left, right) => rank(left) - rank(right) || this.compareIssues(left, right),
    );
    return {
      items: sorted.slice(0, limit).map((issue) => this.toSafeResponse(issue)),
      count: sorted.length,
      capped,
    };
  }

  async getIssueForStore(
    storeId: string,
    issueId: string,
    requesterId: string,
    role: string,
  ): Promise<Record<string, unknown>> {
    const issue = await this.readAuthorizedIssue(storeId, issueId, requesterId, role);
    return this.toSafeResponse(issue);
  }

  async refreshIssueForStore(
    storeId: string,
    issueId: string,
    requesterId: string,
    role: string,
  ): Promise<Record<string, unknown>> {
    const issue = await this.readAuthorizedIssue(storeId, issueId, requesterId, role);
    const order = await this.readRelatedDocument('orders', issue.orderId);
    const payment = await this.readRefundTarget(issue);
    return {
      ...this.toSafeResponse(issue),
      currentState: {
        orderStatus: this.safeStatus(order?.['status']),
        paymentStatus: this.safeStatus(payment?.['status']),
      },
    };
  }

  async executeActionForStore(
    storeId: string,
    issueId: string,
    requesterId: string,
    role: string,
    actionType: OperationActionType,
  ): Promise<Record<string, unknown>> {
    await this.readAuthorizedIssue(storeId, issueId, requesterId, role);
    const result = await this.executeAction({
      issueId,
      actorId: requesterId,
      actionType,
    });
    return this.toSafeResponse(result);
  }

  /**
   * 자동으로 닫히지 않는 기록을 메모와 함께 RESOLVED로 닫는다.
   * - 판매자는 자기 가게 기록만, 관리자는 모든 가게 기록을 닫는다(가게 범위 확인은 조회·조치와 같다).
   * - 이미 닫힌 기록은 바꾸지 않고 그대로 돌려준다(멱등). 동시 요청은 트랜잭션에서 한 번만 닫힌다.
   * - 환불 재시도·문자 재발송이 진행 중(claim 유효)이면 외부 조치와 겹치지 않게 409로 거부한다.
   * - 같은 원인이 다시 생기면 기록 작성기가 다시 열고 `resolution`을 비운다(이력은 남는다).
   */
  async resolveIssueForStore(
    storeId: string,
    issueId: string,
    requesterId: string,
    role: string,
    memo: string,
  ): Promise<Record<string, unknown>> {
    const issue = await this.readAuthorizedIssue(storeId, issueId, requesterId, role);
    const actorRole = role === 'admin' ? 'admin' : 'seller';
    if (
      actorRole !== 'admin' &&
      ADMIN_ONLY_MANUAL_RESOLVE_TYPES.has(issue['type'] as OperationIssueType)
    ) {
      throw new ForbiddenException('이 운영 기록은 관리자만 닫을 수 있습니다.');
    }
    const normalizedMemo = this.normalizeMemo(typeof memo === 'string' ? memo : '');
    if (!normalizedMemo) {
      throw new BadRequestException('닫는 이유를 메모로 남겨 주세요.');
    }
    const issueRef = this.firestore.doc(`operationIssues/${issueId}`);
    const committed = await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(issueRef);
      const fresh = snap.exists ? (snap.data() as OperationIssue) : null;
      if (!fresh || fresh['storeId'] !== storeId) {
        throw new NotFoundException('운영 예외를 찾을 수 없습니다.');
      }
      if (fresh.status !== 'OPEN') return fresh;
      const claim = fresh['actionClaim'] as { expiresAt?: unknown } | null | undefined;
      if (typeof claim?.expiresAt === 'number' && claim.expiresAt > Date.now()) {
        throw new ConflictException(ACTION_IN_PROGRESS_MESSAGE);
      }
      const resolvedAt = this.firestore.Timestamp.now();
      const resolution: ManualResolution = {
        method: 'MANUAL',
        actorId: requesterId,
        actorRole,
        memo: normalizedMemo,
        resolvedAt,
      };
      const history = Array.isArray(fresh['resolutionHistory'])
        ? (fresh['resolutionHistory'] as unknown[])
        : [];
      const patch = {
        status: 'RESOLVED',
        resolvedAt,
        updatedAt: resolvedAt,
        resolution,
        resolutionHistory: [...history, resolution],
        // 만료된 claim을 비워, 늦게 끝난 이전 조치가 닫힌 기록을 덮지 못하게 한다.
        actionClaim: null,
      };
      tx.update(issueRef, patch);
      return { ...fresh, ...patch };
    });
    return this.toSafeResponse(committed);
  }

  async executeAction(input: ExecuteActionInput): Promise<OperationIssue> {
    const issueRef = this.firestore.doc(`operationIssues/${input.issueId}`);
    const issueSnap = await issueRef.get();
    if (!issueSnap.exists) {
      throw new NotFoundException('운영 예외를 찾을 수 없습니다.');
    }

    const issue = issueSnap.data() as OperationIssue;
    this.assertActionAllowed(issue, input.actionType);
    const order = await this.readRelatedDocument('orders', issue.orderId);

    if (issue.status !== 'OPEN') return issue;

    if (input.actionType === 'RETRY_REFUND') {
      const payment = await this.readRefundTarget(issue);
      if (
        !this.refundTargetFailure(issue, payment) &&
        this.isRefunded(payment) &&
        !(await this.isOrderLeftOpen(issue, order))
      ) {
        return this.recordSuccess(issueRef, issue, input, true);
      }
      const claim = await this.claimAction(input);
      if (!claim) return this.readLatestIssue(issueRef, issue);
      return this.runAction(issueRef, issue, input, () => this.retryRefund(issue, payment), claim);
    }

    if (this.isOutdatedNotice(issue, order)) {
      throw new ConflictException(
        '배송이 끝났거나 취소된 주문이라 지난 안내는 보내지 않아요. 필요하면 전화로 알려 주세요.',
      );
    }
    await this.assertRedeliveryFeeAwaited(issue, order);
    const claim = await this.claimAction(input);
    if (!claim) return this.readLatestIssue(issueRef, issue);
    return this.runAction(
      issueRef,
      issue,
      input,
      async () => {
        const notifications = this.notifications as unknown as {
          resendSms: (issue: OperationIssue) => Promise<unknown>;
        };
        await notifications.resendSms(issue);
        return { resolved: true };
      },
      claim,
    );
  }

  /**
   * 기존 환불 경로를 부른 뒤 결제 문서를 다시 읽어 환불 완료를 확인한다.
   * 환불 경로는 아무 일도 하지 않고 정상 종료할 수 있다(결제 없음, 다른 시도가 처리 중,
   * PAID가 아닌 상태 등). 그래서 호출 성공만으로는 해결로 보지 않는다.
   * 주문 취소가 진행 중이면 그 취소까지 끝내고, 환불됐어도 주문이 끝나지 않았으면 해결로 보지 않는다.
   */
  private async retryRefund(
    issue: OperationIssue,
    payment: Record<string, unknown> | null,
  ): Promise<ActionOutcome> {
    // 기록이 가리키는 결제가 이 주문의 결제가 아니면 주문 결제를 환불하지 않는다.
    const targetFailure = this.refundTargetFailure(issue, payment);
    if (targetFailure) return targetFailure;
    if (this.isChargeIssue(issue)) {
      const result = await this.payments.retryOrderChargeRefund(
        String(issue.chargeId),
        REFUND_RETRY_REASON,
      );
      if (result === 'not_refundable') {
        return {
          resolved: false,
          failureCode: 'CHARGE_REFUND_NOT_ELIGIBLE',
          failureReason:
            '환불해야 하는 재배송비인지(취소된 주문 또는 필요 없어진 결제) 확인되지 않아 환불하지 않았습니다. 주문과 결제사 결제를 확인하세요.',
        };
      }
      if (result === 'claim_unreadable') {
        return {
          resolved: false,
          failureCode: 'CHARGE_REFUND_CLAIM_UNREADABLE',
          failureReason:
            '이 재배송비에 남은 환불 표시를 읽을 수 없어 환불하지 않았습니다. 이미 요청했을 수 있으니 결제사 결제를 확인하고 기술 담당자에게 알리세요.',
        };
      }
    } else if (
      !this.canFinishCancellation(await this.readRelatedDocument('orders', issue.orderId))
    ) {
      await this.payments.processRefundByOrderId(String(issue.orderId), REFUND_RETRY_REASON);
    }
    await this.finishStoppedCancellation(String(issue.orderId));

    const fresh = await this.readRefundTarget(issue);
    const freshTargetFailure = this.refundTargetFailure(issue, fresh);
    if (freshTargetFailure) return freshTargetFailure;
    if (this.isRefunded(fresh)) {
      const order = await this.readRelatedDocument('orders', issue.orderId);
      if (!(await this.isOrderLeftOpen(issue, order))) return { resolved: true };
      return {
        resolved: false,
        failureCode: 'ORDER_CANCELLATION_INCOMPLETE',
        failureReason:
          '환불은 끝났지만 주문 취소가 끝나지 않았습니다. 주문 화면에서 취소·환불을 한 번 더 누르세요.',
      };
    }
    if (fresh?.['refundClaim']) {
      return {
        resolved: false,
        failureCode: 'REFUND_PENDING',
        failureReason: '환불 처리가 아직 끝나지 않았습니다. 잠시 후 결제 상태를 다시 확인하세요.',
      };
    }
    return {
      resolved: false,
      failureCode: 'REFUND_NOT_CONFIRMED',
      failureReason: `환불 완료를 확인하지 못했습니다(결제 상태 ${this.safeStatus(fresh?.['status']) ?? '알 수 없음'}).`,
    };
  }

  /**
   * finishStoppedCancellation이 환불까지 맡아 끝낼 수 있는, 취소가 진행 중인 주문인지. 회차가 없는 예전 방식 주문의
   * 취소는 끝내지 못하므로 환불만 따로 한다.
   */
  private canFinishCancellation(order: Record<string, unknown> | null): boolean {
    if (!order || !isOrderCancellationInProgress(order)) return false;
    return (
      isAutomaticRefundTarget(order) ||
      Boolean(order['postDeliveryRefund']) ||
      (order['schemaVersion'] === 2 && Boolean(order['roundId']))
    );
  }

  /** 배송 후 환불에서 돈과 주문은 끝났지만 정산 취소와 손님 안내가 남았는지. */
  private async isPostDeliverySettlementLeft(order: Record<string, unknown>): Promise<boolean> {
    if (!order['postDeliveryRefund'] || order['status'] !== 'CANCELLED') return false;
    return !isSettlementCancellationFinished(
      await this.readRelatedDocument('settlements', textField(order['id'])),
    );
  }

  /**
   * 멈춘 주문 취소를 그 취소를 맡은 경로로 이어서 끝낸다(환불 포함, 이미 환불된 결제는 다시 요청하지 않는다).
   * 배송 후 환불은 정산 취소만 남았어도 이어 간다. 그 밖에 진행 중인 취소가 없거나 이 경로로 끝낼 수 없는 예전 방식
   * 주문이면 아무것도 하지 않는다.
   */
  private async finishStoppedCancellation(orderId: string): Promise<void> {
    let order = await this.readRelatedDocument('orders', orderId);
    if (!order) return;
    order = { ...order, id: orderId };
    if (!isOrderCancellationInProgress(order) && !(await this.isPostDeliverySettlementLeft(order))) {
      return;
    }
    if (!order['postDeliveryRefund'] && isAutomaticRefundTarget(order)) {
      // 결제 전에 취소된 주문에 뒤늦게 확인된 결제다. 결제 확정 경로가 환불·마무리·안내를 맡는다.
      await this.payments.retryCancelledOrderRefund(orderId);
      order = await this.readRelatedDocument('orders', orderId);
      if (!order || !isOrderCancellationInProgress(order)) return;
    }

    const storeId = textField(order['storeId']);
    const started = order['postDeliveryRefund'] as PostDeliveryRefundRecord | null | undefined;
    if (started) {
      // 처음 기록한 사유·처리자로 이어서 끝낸다.
      await this.postDeliveryRefunds?.refund({
        storeId,
        orderId,
        reasonCode: started.reasonCode,
        memo: started.memo,
        actorRole: started.actorRole,
        actorId: started.actorId,
      });
      return;
    }
    if (order['schemaVersion'] !== 2 || !order['roundId']) return;
    const cancellation = order['cancellation'] as { reason?: unknown };
    await this.roundLifecycle?.cancelForRound({
      storeId,
      orderId,
      expectedStatus: order['status'] as OrderStatus,
      reason:
        typeof cancellation.reason === 'string' && cancellation.reason
          ? cancellation.reason
          : REFUND_RETRY_REASON,
      // 회차 취소가 시작한(또는 곧 이어서 처리할) 취소면 그 안내와 같은 종류·키를 써서 한 번만 가게 한다.
      customerNotice: isRoundCancellationStarted(
        (await this.readRelatedDocument('saleRounds', textField(order['roundId']))) ?? undefined,
      )
        ? 'ROUND_CANCELLED'
        : 'ADMIN_REFUND',
    });
  }

  /**
   * 환불됐어도 기록을 닫으면 안 되는 주문인지. 취소가 진행 중이거나, 배송 후 환불의 정산 취소가 남았거나, 본 결제를
   * 돌려줬는데 주문이 취소되지 않았다.
   * 필요 없어진 재배송비의 환불은 주문을 취소하지 않으므로 진행 중인 취소만 본다.
   */
  private async isOrderLeftOpen(
    issue: OperationIssue,
    order: Record<string, unknown> | null,
  ): Promise<boolean> {
    if (!order) return false;
    if (isOrderCancellationInProgress(order)) return true;
    if (await this.isPostDeliverySettlementLeft({ ...order, id: issue.orderId })) return true;
    return !this.isChargeIssue(issue) && order['status'] !== 'CANCELLED';
  }

  private refundTargetFailure(
    issue: OperationIssue,
    payment: Record<string, unknown> | null,
  ): ActionFailure | null {
    if (!payment) {
      return {
        resolved: false,
        failureCode: 'PAYMENT_NOT_FOUND',
        failureReason: '이 기록의 결제를 찾을 수 없어 환불을 진행하지 않았습니다.',
      };
    }
    if (!issue.orderId || payment['orderId'] !== issue.orderId) {
      return {
        resolved: false,
        failureCode: 'PAYMENT_ORDER_MISMATCH',
        failureReason: '이 기록의 결제가 주문 결제와 일치하지 않아 환불을 진행하지 않았습니다.',
      };
    }
    return null;
  }

  private async runAction(
    issueRef: ReturnType<FirestoreService['doc']>,
    issue: OperationIssue,
    input: ExecuteActionInput,
    action: () => Promise<ActionOutcome>,
    claimToken: string,
  ) {
    const confirmed = await this.confirmActionClaim(issueRef, claimToken);
    if (!confirmed) throw new ConflictException(ACTION_IN_PROGRESS_MESSAGE);
    let failure: ActionFailure;
    try {
      const outcome = await action();
      if (outcome.resolved) {
        return await this.recordSuccess(issueRef, issue, input, true, claimToken);
      }
      failure = outcome;
    } catch (error) {
      await this.recordFailure(issueRef, input, claimToken, {
        failureCode: this.failureCode(error),
        failureReason: this.safeFailureReason(error),
      });
      throw error;
    }
    // 조치는 끝났지만 결과를 확인하지 못했다. 기록은 OPEN으로 두고 시도와 원인만 남긴다.
    await this.recordFailure(issueRef, input, claimToken, failure);
    throw new ConflictException(failure.failureReason);
  }

  private async recordFailure(
    issueRef: ReturnType<FirestoreService['doc']>,
    input: ExecuteActionInput,
    claimToken: string,
    failure: Pick<ActionFailure, 'failureCode' | 'failureReason'>,
  ) {
    await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(issueRef);
      if (!snap.exists) return null;
      const fresh = snap.data() as OperationIssue;
      const current = fresh['actionClaim'] as { token?: unknown } | null | undefined;
      if (current?.token !== claimToken) return null;
      const performedAt = this.firestore.Timestamp.now();
      const failedAction: OperationAction = {
        actorId: input.actorId,
        actionType: input.actionType,
        performedAt,
        status: 'FAILED',
        failureReason: failure.failureReason,
        failureCode: failure.failureCode,
      };
      tx.update(issueRef, {
        actions: [...(fresh.actions ?? []), failedAction],
        actionClaim: null,
        updatedAt: performedAt,
      });
      return null;
    });
  }

  private async confirmActionClaim(
    issueRef: ReturnType<FirestoreService['doc']>,
    claimToken: string,
  ): Promise<boolean> {
    return this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(issueRef);
      if (!snap.exists) return false;
      const fresh = snap.data() as OperationIssue;
      const current = fresh['actionClaim'] as { token?: unknown } | null | undefined;
      return current?.token === claimToken;
    });
  }

  private async recordSuccess(
    issueRef: ReturnType<FirestoreService['doc']>,
    issue: OperationIssue,
    input: ExecuteActionInput,
    resolve: boolean,
    claimToken?: string,
  ) {
    void issue;
    const committed = await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(issueRef);
      if (!snap.exists) {
        throw new NotFoundException('운영 예외를 찾을 수 없습니다.');
      }
      const fresh = snap.data() as OperationIssue;
      if (claimToken !== undefined) {
        const current = fresh['actionClaim'] as { token?: unknown } | null | undefined;
        if (current?.token !== claimToken) {
          return fresh;
        }
      }
      const performedAt = this.firestore.Timestamp.now();
      const action: OperationAction = {
        actorId: input.actorId,
        actionType: input.actionType,
        performedAt,
        status: 'SUCCEEDED',
      };
      const nextActions = [...(fresh.actions ?? []), action];
      const nextStatus = resolve ? 'RESOLVED' : fresh.status;
      const nextResolvedAt = resolve
        ? performedAt
        : ((fresh as Record<string, unknown>)['resolvedAt'] ?? null);
      const patch: Record<string, unknown> = {
        actions: nextActions,
        status: nextStatus,
        resolvedAt: nextResolvedAt,
        updatedAt: performedAt,
      };
      if (claimToken !== undefined) {
        patch['actionClaim'] = null;
      }
      tx.update(issueRef, patch);
      return {
        ...fresh,
        actions: nextActions,
        status: nextStatus,
        resolvedAt: nextResolvedAt,
        ...(claimToken !== undefined ? { actionClaim: null } : {}),
        updatedAt: performedAt,
      };
    });
    return committed;
  }

  private async readRelatedDocument(collection: string, id: string | null | undefined) {
    if (!id) return null;
    const snap = await this.firestore.doc(`${collection}/${id}`).get();
    return snap.exists ? (snap.data() as Record<string, unknown>) : null;
  }

  private async readAuthorizedIssue(
    storeId: string,
    issueId: string,
    requesterId: string,
    role: string,
  ): Promise<OperationIssue> {
    await this.assertStoreAccess(storeId, requesterId, role);
    const snap = await this.firestore.doc(`operationIssues/${issueId}`).get();
    const issue = snap.exists ? (snap.data() as OperationIssue) : null;
    if (!issue || issue['storeId'] !== storeId) {
      throw new NotFoundException('운영 예외를 찾을 수 없습니다.');
    }
    return issue;
  }

  private async assertStoreAccess(storeId: string, requesterId: string, role: string) {
    if (role === 'admin') return;
    const snap = await this.firestore.doc(`stores/${storeId}`).get();
    if (!snap.exists || snap.data()?.['ownerId'] !== requesterId) {
      throw new ForbiddenException('권한이 없습니다.');
    }
  }

  private toSafeResponse(issue: OperationIssue): Record<string, unknown> {
    return {
      id: issue.id,
      storeId: issue['storeId'],
      orderId: issue.orderId ?? null,
      paymentId: issue.paymentId ?? null,
      type: issue['type'],
      // 코드가 정한 고정 문구다. 앱이 모르는 종류일 때 무슨 기록인지 알려 준다.
      title: typeof issue['title'] === 'string' ? issue['title'] : null,
      // 고객 안내 실패는 경우마다 할 일이 달라 고정 본문을 함께 싣는다. 다른 종류의 본문은 싣지 않는다.
      ...(issue['type'] === 'CUSTOMER_NOTICE_FAILED' && typeof issue['message'] === 'string'
        ? { message: issue['message'] }
        : {}),
      severity: issue['severity'],
      status: issue.status,
      createdAt: issue['createdAt'],
      updatedAt: issue['updatedAt'],
      resolvedAt: issue['resolvedAt'] ?? null,
      resolution: issue.status === 'OPEN' ? null : this.safeResolution(issue['resolution']),
      latestSnapshot: this.safeSnapshot(issue['latestSnapshot']),
      actions: (issue.actions ?? []).map((action) => ({
        actorId: action.actorId,
        actionType: action.actionType,
        performedAt: action.performedAt,
        status: action.status,
        ...(action.failureReason ? { failureReason: action.failureReason } : {}),
        ...(action.failureCode ? { failureCode: action.failureCode } : {}),
      })),
    };
  }

  private safeResolution(value: unknown): ManualResolution | null {
    if (!value || typeof value !== 'object') return null;
    const resolution = value as Record<string, unknown>;
    if (
      resolution['method'] !== 'MANUAL' ||
      typeof resolution['actorId'] !== 'string' ||
      (resolution['actorRole'] !== 'seller' && resolution['actorRole'] !== 'admin') ||
      typeof resolution['memo'] !== 'string'
    ) {
      return null;
    }
    return {
      method: 'MANUAL',
      actorId: resolution['actorId'],
      actorRole: resolution['actorRole'],
      memo: this.normalizeMemo(resolution['memo']),
      resolvedAt: resolution['resolvedAt'] ?? null,
    };
  }

  /** DTO 검증을 거친 값도 저장 전에 한 번 더 한 줄·길이 상한으로 맞춘다. */
  private normalizeMemo(value: string) {
    return value
      .replace(/\p{Cc}+/gu, ' ')
      .trim()
      .slice(0, OPERATION_ISSUE_RESOLVE_MEMO_MAX_LENGTH);
  }

  private resolveListLimit(value: unknown) {
    const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < 1) {
      return OPERATION_ISSUE_LIST_DEFAULT_LIMIT;
    }
    return Math.min(parsed, OPERATION_ISSUE_LIST_MAX_LIMIT);
  }

  /** 열린 기록 → 열린 기록 중 critical → 최근 갱신 순. */
  private compareIssues(left: OperationIssue, right: OperationIssue) {
    const leftOpen = left.status === 'OPEN';
    const rightOpen = right.status === 'OPEN';
    if (leftOpen !== rightOpen) return leftOpen ? -1 : 1;
    if (leftOpen) {
      const leftCritical = left['severity'] === 'critical';
      const rightCritical = right['severity'] === 'critical';
      if (leftCritical !== rightCritical) return leftCritical ? -1 : 1;
    }
    const byUpdatedAt = this.timeValue(right['updatedAt']) - this.timeValue(left['updatedAt']);
    if (byUpdatedAt !== 0) return byUpdatedAt;
    return String(left.id).localeCompare(String(right.id));
  }

  private timeValue(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      return Number.isNaN(parsed) ? 0 : parsed;
    }
    if (value && typeof value === 'object') {
      const timestamp = value as { toMillis?: unknown; seconds?: unknown; _seconds?: unknown };
      if (typeof timestamp.toMillis === 'function') return Number(timestamp.toMillis());
      const seconds = timestamp.seconds ?? timestamp._seconds;
      if (typeof seconds === 'number') return seconds * 1000;
    }
    return 0;
  }

  private safeSnapshot(value: unknown) {
    const snapshot =
      value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined;
    if (!snapshot) return {};
    return {
      orderStatus: this.safeStatus(snapshot['orderStatus']),
      paymentStatus: this.safeStatus(snapshot['paymentStatus']),
      failureStage: this.safeStatus(snapshot['failureStage']),
      templateCode: this.safeStatus(snapshot['templateCode']),
      // 결제사 취소·분쟁 기록(PROVIDER_REVERSAL_DETECTED)의 상태 문자열. 개인정보는 담기지 않는다.
      providerStatus: this.safeStatus(snapshot['providerStatus']),
      providerEvent: this.safeStatus(snapshot['providerEvent']),
      settlementStatus: this.safeStatus(snapshot['settlementStatus']),
    };
  }

  private safeStatus(value: unknown) {
    return typeof value === 'string' ? value.slice(0, 80) : null;
  }

  private isChargeIssue(issue: OperationIssue) {
    return typeof issue.chargeId === 'string' && issue.chargeId.length > 0;
  }

  /** 기록이 가리키는 환불 대상: 재배송비 기록이면 orderCharges, 아니면 payments 문서. */
  private readRefundTarget(issue: OperationIssue) {
    return this.isChargeIssue(issue)
      ? this.readRelatedDocument('orderCharges', issue.chargeId)
      : this.readRelatedDocument('payments', issue.paymentId);
  }

  private isRefunded(payment: Record<string, unknown> | null) {
    return payment?.['status'] === 'REFUNDED' || payment?.['status'] === 'CANCELLED';
  }

  /** 끝난 주문에는 그 끝을 알리는 안내만 다시 보낸다. 배송 시작·보류 같은 지난 안내는 보내지 않는다. */
  private isOutdatedNotice(issue: OperationIssue, order: Record<string, unknown> | null): boolean {
    const current = FINISHED_ORDER_NOTICES[String(order?.['status'])];
    if (!current) return false;
    return !current.includes(this.noticeTemplate(issue));
  }

  private noticeTemplate(issue: OperationIssue): string {
    const snapshot = issue['latestSnapshot'] as Record<string, unknown> | null | undefined;
    return String(snapshot?.['templateCode']);
  }

  /** 재배송비 결제 안내는 손님의 결제를 아직 기다릴 때만 다시 보낸다. */
  private async assertRedeliveryFeeAwaited(
    issue: OperationIssue,
    order: Record<string, unknown> | null,
  ): Promise<void> {
    if (this.noticeTemplate(issue) !== 'ORDER_REDELIVERY_PAYMENT_REQUESTED') return;
    const state = order
      ? await readRedeliveryFeeState(this.firestore, String(issue.orderId), order)
      : null;
    if (state === 'WAITING') return;
    throw new ConflictException(
      state === 'PAID'
        ? '손님이 재배송비를 이미 결제해서 결제 안내를 보내지 않아요.'
        : '지금은 받을 재배송비가 없는 주문이라 결제 안내를 보내지 않아요.',
    );
  }

  /** 조치를 맡으려는 사이 기록이 닫혔으면 닫힌 기록을 돌려준다. */
  private async readLatestIssue(
    issueRef: ReturnType<FirestoreService['doc']>,
    issue: OperationIssue,
  ): Promise<OperationIssue> {
    const snap = await issueRef.get();
    return snap.exists ? (snap.data() as OperationIssue) : issue;
  }

  private safeFailureReason(error: unknown) {
    const message = error instanceof Error ? error.message : '운영 조치 실패';
    if (/authorization|bearer|token|secret|phone|address|messageBody/i.test(message)) {
      return '외부 연동 오류';
    }
    return message.replace(/[\r\n\t]/g, ' ').slice(0, 300);
  }

  /** 오류 클래스와(있으면) 제공자 오류 유형·코드만 남긴다. 메시지는 넣지 않는다. */
  private failureCode(error: unknown) {
    if (!(error instanceof Error)) return 'UNKNOWN_ERROR';
    const detail = error as { type?: unknown; code?: unknown };
    const kind =
      typeof detail.type === 'string'
        ? detail.type
        : typeof detail.code === 'string' || typeof detail.code === 'number'
          ? String(detail.code)
          : null;
    const name = error.name || 'Error';
    return (kind ? `${name}:${kind}` : name).replace(/[^A-Za-z0-9_:.-]/g, '_').slice(0, 80);
  }

  private assertActionAllowed(issue: OperationIssue, actionType: OperationActionType) {
    const allowed: Record<string, OperationActionType | undefined> = {
      AUTO_REFUND_FAILED: 'RETRY_REFUND',
      CUSTOMER_NOTICE_FAILED: 'RESEND_SMS',
    };
    if (allowed[String(issue['type'])] !== actionType) {
      throw new ForbiddenException('허용되지 않은 운영 조치입니다.');
    }
  }

  private async claimAction(input: ExecuteActionInput): Promise<string | null> {
    const issueRef = this.firestore.doc(`operationIssues/${input.issueId}`);
    const token = randomUUID();
    const committed = await this.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(issueRef);
      if (!snap.exists) return null;
      const fresh = snap.data() as OperationIssue;
      const current = fresh['actionClaim'] as { expiresAt?: number } | null | undefined;
      if (fresh.status !== 'OPEN') return null;
      if ((current?.expiresAt ?? 0) > Date.now()) {
        throw new ConflictException(ACTION_IN_PROGRESS_MESSAGE);
      }
      tx.update(issueRef, {
        actionClaim: { token, actionType: input.actionType, expiresAt: Date.now() + 300_000 },
        updatedAt: this.firestore.Timestamp.now(),
      });
      return token;
    });
    return committed ?? null;
  }
}
