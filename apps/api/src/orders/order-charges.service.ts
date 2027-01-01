import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { OrderCharge } from '@greenhub/shared';
import { FirestoreService } from '../firestore/firestore.service';
import {
  OperationIssueWriterService,
  type StagedOperationIssue,
} from '../operations/operation-issue-writer.service';
import { isPaymentHeld } from '../payments/_lib/payment-context-hold';
import { paymentOnHoldRejection } from '../payments/_lib/payment-on-hold-rejection';
import { redeliveryFailurePatch, stageRedeliveryFailure } from './_lib/redelivery-failure';
import { isPayableStoredRedeliveryFee } from './dto/update-status.dto';
import { isOrderCancellationInProgress } from './order-cancellation-state';
import {
  CHARGE_PAYMENT_REQUESTED_FIELD,
  isChargeForCurrentHold,
  isCurrentRedeliveryPaymentRequired,
  isUnpayableCancelledCharge,
  readChargeRevision,
} from './redelivery-resume-gate';
import { textField } from '../common/text-field';

@Injectable()
export class OrderChargesService {
  constructor(
    @Inject(FirestoreService)
    private readonly firestore: FirestoreService,
    @Inject(OperationIssueWriterService)
    private readonly issueWriter: OperationIssueWriterService,
  ) {}

  async createRedeliveryFeeCharge(input: {
    storeId: string;
    orderId: string;
    requesterId: string;
    idempotencyKey: string;
  }) {
    const orderRef = this.firestore.doc(`orders/${input.orderId}`);
    let result: Record<string, unknown> | null = null;
    let failureIssue: StagedOperationIssue | null = null;
    await this.firestore.runTransaction(async (tx: any) => {
      // 재시도되면 앞 시도의 결과를 남기지 않는다.
      failureIssue = null;
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists || orderSnap.data()?.['storeId'] !== input.storeId) {
        throw new NotFoundException('주문을 찾을 수 없습니다.');
      }
      const order = orderSnap.data()!;
      if (order['userId'] !== input.requesterId) {
        throw new ForbiddenException('주문자만 재배송비 결제를 만들 수 있습니다.');
      }
      if (isOrderCancellationInProgress(order)) {
        throw new ConflictException('주문 취소가 진행 중이어서 재배송비 결제를 만들 수 없습니다.');
      }
      const hold = order['deliveryHold'] as Record<string, unknown> | null | undefined;
      if (
        !hold ||
        order['schemaVersion'] !== 2 ||
        !['DELIVERY_HELD', 'PREPARING'].includes(String(order['status'])) ||
        hold['reasonCode'] === 'WEATHER' ||
        !isCurrentRedeliveryPaymentRequired({ ...order, id: input.orderId })
      ) {
        throw new ConflictException('고객 사유 배송 보류 주문만 재배송비를 만들 수 있습니다.');
      }
      const heldAt = textField(hold['heldAt']);
      if (heldAt.trim().length === 0) {
        throw new ConflictException('현재 배송 보류의 식별자를 확인할 수 없습니다.');
      }
      const previousChargeId = order['redeliveryChargeId'] as string | undefined;
      if (!previousChargeId && order['redeliveryChargeHoldAt'] != null) {
        throw new ConflictException('재배송비 결제 연결이 손상되었습니다.');
      }
      if (previousChargeId) {
        const previousChargeSnap = await tx.get(
          this.firestore.doc(`orderCharges/${previousChargeId}`),
        );
        if (!previousChargeSnap.exists) {
          throw new ConflictException('기존 재배송비 결제 기록을 확인할 수 없습니다.');
        }
        if (order['redeliveryChargeHoldAt'] === heldAt) {
          const previousCharge = previousChargeSnap.data()!;
          if (isPaymentHeld(previousCharge)) throw paymentOnHoldRejection();
          if (
            !isChargeForCurrentHold(
              { ...order, id: input.orderId },
              previousCharge,
              previousChargeId,
            )
          ) {
            throw new ConflictException('현재 배송 보류와 기존 결제 기록이 일치하지 않습니다.');
          }
          result = this.withPaymentParams(
            this.openChargePayment(tx, previousChargeId, previousCharge),
          );
          return;
        }
        // 보류를 저장할 때 이미 남긴 기록이다. 그 기록이 없는 예전 보류만 여기서 새로 남긴다.
        failureIssue = await stageRedeliveryFailure(this.issueWriter, tx, {
          order,
          orderId: input.orderId,
          heldAt,
        });
        failureIssue.write();
        tx.update(orderRef, {
          ...redeliveryFailurePatch(failureIssue, heldAt),
          updatedAt: this.firestore.Timestamp.now(),
        });
        result = failureIssue.issue;
        return;
      }

      const chargeId = this.chargeId(input, readChargeRevision(order));
      const chargeRef = this.firestore.doc(`orderCharges/${chargeId}`);
      const existing = await tx.get(chargeRef);
      if (existing.exists) {
        const existingCharge = existing.data()!;
        if (isPaymentHeld(existingCharge)) throw paymentOnHoldRejection();
        if (!isChargeForCurrentHold({ ...order, id: input.orderId }, existingCharge, chargeId)) {
          throw new ConflictException('기존 결제 기록이 현재 배송 보류와 일치하지 않습니다.');
        }
        result = this.withPaymentParams(this.openChargePayment(tx, chargeId, existingCharge));
        tx.update(orderRef, {
          redeliveryChargeId: chargeId,
          redeliveryChargeHoldAt: heldAt,
          updatedAt: this.firestore.Timestamp.now(),
        });
        return;
      }
      const amount: unknown = hold['redeliveryFee'];
      if (!isPayableStoredRedeliveryFee(amount)) {
        throw new BadRequestException('재배송비 금액이 올바르지 않습니다.');
      }
      const now = this.firestore.Timestamp.now();
      const portonePaymentId = `order-charge-${chargeId}`;
      const charge = {
        id: chargeId,
        orderId: input.orderId,
        storeId: input.storeId,
        userId: input.requesterId,
        type: 'REDELIVERY_FEE',
        status: 'PENDING',
        amount,
        reason: '고객 사유 재배송비',
        attemptNumber: 1,
        customerResponsible: true,
        holdAt: heldAt,
        portonePaymentId,
        idempotencyKey: input.idempotencyKey,
        paidAt: null,
        failedAt: null,
        refundedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      result = this.withPaymentParams(charge);
      tx.set(chargeRef, charge);
      tx.update(orderRef, {
        redeliveryChargeId: chargeId,
        redeliveryChargeHoldAt: heldAt,
        updatedAt: now,
      });
    });
    this.issueWriter.alertIfOpened(failureIssue);
    return result!;
  }

  /**
   * 손님에게 결제 정보를 다시 줄 때 그 시각을 남긴다. 오래된 청구라도 막 연 결제창이 끝나기 전에 닫거나 종결하지
   * 않기 위해서다. 실패로 닫힌 청구는 PENDING으로 되돌린다. PENDING이어야 매분 작업과 손님 결제 확인이 웹훅 없이도
   * 결제를 찾는다. PortOne은 결제가 끝나지 않은 결제 ID로 다시 결제할 수 있어 ID는 그대로 쓴다. 결제사에서 취소된
   * 결제 ID는 다시 쓸 수 없으므로 거절한다.
   */
  private openChargePayment(tx: any, chargeId: string, charge: Record<string, any>) {
    if (isUnpayableCancelledCharge(charge)) {
      throw new ConflictException(
        '취소된 재배송비 결제는 다시 결제할 수 없어요. 고객센터로 문의해 주세요.',
      );
    }
    if (charge['status'] !== 'PENDING' && charge['status'] !== 'FAILED') return charge;
    const now = this.firestore.Timestamp.now();
    const reopened =
      charge['status'] === 'FAILED' ? { status: 'PENDING', failedAt: null, updatedAt: now } : {};
    tx.update(this.firestore.doc(`orderCharges/${chargeId}`), {
      ...reopened,
      [CHARGE_PAYMENT_REQUESTED_FIELD]: now,
    });
    return { ...charge, ...reopened };
  }

  private chargeId(
    input: {
      storeId: string;
      orderId: string;
      requesterId: string;
      idempotencyKey: string;
    },
    revision: number,
  ) {
    const base = `${input.storeId}:${input.orderId}:${input.requesterId}:${input.idempotencyKey}`;
    return createHash('sha256')
      .update(revision > 0 ? `${base}:revision-${revision}` : base)
      .digest('hex')
      .slice(0, 32);
  }

  /** 공통 타입 OrderCharge의 필드와 결제창 값만 싣는다. 환불 소유 표시(키 포함)·멈춤 같은 내부 기록은 내보내지 않는다. */
  private withPaymentParams(
    charge: Record<string, any>,
  ): Record<keyof OrderCharge | 'portonePaymentParams', unknown> {
    return {
      id: charge['id'],
      orderId: charge['orderId'],
      storeId: charge['storeId'],
      userId: charge['userId'],
      type: charge['type'],
      status: charge['status'],
      amount: charge['amount'],
      reason: charge['reason'],
      attemptNumber: charge['attemptNumber'],
      customerResponsible: charge['customerResponsible'],
      portonePaymentId: charge['portonePaymentId'],
      idempotencyKey: charge['idempotencyKey'],
      paidAt: charge['paidAt'],
      failedAt: charge['failedAt'],
      refundedAt: charge['refundedAt'],
      createdAt: charge['createdAt'],
      updatedAt: charge['updatedAt'],
      portonePaymentParams: {
        paymentId: charge['portonePaymentId'],
        amount: charge['amount'],
        name: charge['reason'],
      },
    };
  }
}
