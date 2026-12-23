import type { FirestoreService } from '../../firestore/firestore.service';

/**
 * 주문의 본 결제나 재배송비 중 결제된 채 환불되지 않은 것이 있는지 본다.
 * 회차 취소와 배송 후 환불이 완료를 쓰는 트랜잭션 안에서 부른다(쓰기 전에 불러야 한다).
 */
export async function hasUnrefundedPaymentInTransaction(
  firestore: FirestoreService,
  tx: any,
  orderId: string,
): Promise<boolean> {
  const paymentSnap = await tx.get(firestore.doc(`payments/${orderId}`));
  const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, unknown>) : null;
  if (payment?.['status'] === 'PAID' && !payment['refundedAt']) return true;
  const paidCharges = await tx.get(
    firestore
      .collection('orderCharges')
      .where('orderId', '==', orderId)
      .where('status', '==', 'PAID'),
  );
  return paidCharges.docs.length > 0;
}
