import type { AdminHeldOrderRow } from '@greenhub/shared';
import type { FirestoreService } from '../firestore/firestore.service';
import {
  isCurrentRedeliveryPaymentRequired,
  resolveRedeliveryPaymentActionability,
} from './redelivery-resume-gate';

type OrderRecord = Record<string, any>;

/** 보류 주문의 재배송비가 어디까지 왔는지. 결제를 기다리면 WAITING, 결제돼 재배송만 남았으면 PAID. */
export type RedeliveryFeeState = NonNullable<AdminHeldOrderRow['redeliveryFeeState']>;

/**
 * 지금 보류에 이어진 재배송비 결제를 읽어 운영 요약과 처리할 일에 쓸 상태를 정한다.
 * 재배송비가 없는 보류, 취소 중인 주문, 손님이 결제할 수 없는 보류는 null이다.
 */
export async function readRedeliveryFeeState(
  firestore: Pick<FirestoreService, 'doc'>,
  orderId: string,
  order: OrderRecord,
): Promise<RedeliveryFeeState | null> {
  if (!isCurrentRedeliveryPaymentRequired(order)) return null;
  const chargeId = order['redeliveryChargeId'];
  const snap =
    typeof chargeId === 'string' && chargeId
      ? await firestore.doc(`orderCharges/${chargeId}`).get()
      : null;
  const { paid, canPay } = resolveRedeliveryPaymentActionability({
    order: { ...order, id: orderId },
    chargeExists: snap?.exists === true,
    charge: snap?.data(),
  });
  if (paid) return 'PAID';
  return canPay ? 'WAITING' : null;
}
