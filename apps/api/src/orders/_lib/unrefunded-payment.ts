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
  return (await findUnrefundedPaymentInTransaction(firestore, tx, orderId)) !== null;
}

/** 위와 같은 확인을 하고 무엇이 남았는지 돌려준다. 본 결제와 재배송비가 모두 남았으면 `payment`다. */
export async function findUnrefundedPaymentInTransaction(
  firestore: FirestoreService,
  tx: any,
  orderId: string,
): Promise<'payment' | 'charge' | null> {
  const paymentSnap = await tx.get(firestore.doc(`payments/${orderId}`));
  const payment = paymentSnap.exists ? (paymentSnap.data() as Record<string, unknown>) : null;
  if (payment?.['status'] === 'PAID' && !payment['refundedAt']) return 'payment';
  const paidCharges = await tx.get(
    firestore
      .collection('orderCharges')
      .where('orderId', '==', orderId)
      .where('status', '==', 'PAID'),
  );
  return paidCharges.docs.length > 0 ? 'charge' : null;
}
