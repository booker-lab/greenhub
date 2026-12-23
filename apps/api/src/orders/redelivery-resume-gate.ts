import { ConflictException } from '@nestjs/common';
import type { RedeliveryPaymentActionability, RedeliveryPaymentState } from '@greenhub/shared';
import { isPaymentHeld } from '../payments/_lib/payment-context-hold';
import { isProviderCancelled } from '../payments/_lib/provider-cancellation';
import { throwDriverOrderStateConflict } from './driver-order-error';
import { isOrderCancellationInProgress } from './order-cancellation-state';

type OrderRecord = Record<string, any>;

const CHARGE_STATUSES = new Set<RedeliveryPaymentState>([
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
]);

export function isCurrentRedeliveryPaymentRequired(order: OrderRecord): boolean {
  const hold = order['deliveryHold'] as OrderRecord | null | undefined;
  if (!hold || hold['customerResponsible'] !== true) return false;

  const fee = hold['redeliveryFee'];
  return typeof fee === 'number' && Number.isFinite(fee) && fee > 0 && isUnresolved(hold['resolvedAt']);
}

export function isCurrentRedeliveryChargeLinked(
  order: OrderRecord,
  charge: OrderRecord,
  chargeId: string,
): boolean {
  const holdAt = currentHoldAt(order);
  return (
    typeof order['redeliveryChargeId'] === 'string' &&
    order['redeliveryChargeId'] === chargeId &&
    order['redeliveryChargeHoldAt'] === holdAt &&
    isChargeForCurrentHold(order, charge, chargeId)
  );
}

/**
 * 운영에서 받을 수 없는 결제(TEST 채널·KRW가 아닌 통화)로 기록돼 환불하는 청구인지. PAID로 남아 있는 동안에도
 * 재배송비를 낸 것으로 보지 않는다.
 */
export function isMismatchedChargePayment(charge: OrderRecord): boolean {
  return Boolean(charge['paymentContextMismatch']);
}

/** 결제된 뒤 결제사 쪽에서 전액 취소된 청구인지. PAID로 남아 있어도 재배송비를 낸 것으로 보지 않는다. */
function isReversedChargePayment(charge: OrderRecord): boolean {
  return charge['status'] === 'PAID' && isProviderCancelled(charge);
}

export function isChargeForCurrentHold(
  order: OrderRecord,
  charge: OrderRecord,
  chargeId: string,
): boolean {
  const hold = order['deliveryHold'] as OrderRecord | null | undefined;
  const holdAt = currentHoldAt(order);
  const fee = hold?.['redeliveryFee'];
  return (
    isCurrentRedeliveryPaymentRequired(order) &&
    !isMismatchedChargePayment(charge) &&
    !isReversedChargePayment(charge) &&
    typeof holdAt === 'string' &&
    charge['id'] === chargeId &&
    charge['orderId'] === order['id'] &&
    charge['storeId'] === order['storeId'] &&
    charge['userId'] === order['userId'] &&
    charge['type'] === 'REDELIVERY_FEE' &&
    charge['customerResponsible'] === true &&
    charge['holdAt'] === holdAt &&
    charge['amount'] === fee &&
    typeof charge['portonePaymentId'] === 'string' &&
    charge['portonePaymentId'].length > 0
  );
}

export async function assertPaidRedeliveryResume(input: {
  tx: any;
  firestore: { doc(path: string): any };
  order: OrderRecord;
  orderId: string;
  requesterRole?: string;
}) {
  if (!isCurrentRedeliveryPaymentRequired(input.order)) return null;

  const holdAt = currentHoldAt(input.order);
  const chargeId = input.order['redeliveryChargeId'];
  if (
    !holdAt ||
    typeof chargeId !== 'string' ||
    input.order['redeliveryChargeHoldAt'] !== holdAt
  ) {
    if (input.requesterRole === 'driver') {
      throwDriverOrderStateConflict('현재 유료 재배송의 결제 연결을 확인할 수 없습니다.', true);
    }
    throw new ConflictException('현재 유료 재배송의 결제 연결을 확인할 수 없습니다.');
  }

  const chargeSnap = await input.tx.get(input.firestore.doc(`orderCharges/${chargeId}`));
  if (!chargeSnap.exists) {
    if (input.requesterRole === 'driver') {
      throwDriverOrderStateConflict('현재 유료 재배송 결제를 찾을 수 없습니다.', true);
    }
    throw new ConflictException('현재 유료 재배송 결제를 찾을 수 없습니다.');
  }
  const charge = chargeSnap.data() as OrderRecord;
  if (!isCurrentRedeliveryChargeLinked({ ...input.order, id: input.orderId }, charge, chargeId)) {
    if (input.requesterRole === 'driver') {
      throwDriverOrderStateConflict('현재 유료 재배송과 연결된 결제가 아닙니다.', true);
    }
    throw new ConflictException('현재 유료 재배송과 연결된 결제가 아닙니다.');
  }
  if (charge['status'] !== 'PAID') {
    if (input.requesterRole === 'driver') {
      throwDriverOrderStateConflict('유료 재배송 결제가 완료되지 않았습니다.', true);
    }
    throw new ConflictException('유료 재배송 결제가 완료되지 않았습니다.');
  }
  return charge;
}

export function resolveRedeliveryPaymentActionability(input: {
  order: OrderRecord;
  chargeExists: boolean;
  charge?: OrderRecord;
}): RedeliveryPaymentActionability {
  const { order, chargeExists, charge } = input;
  // 취소가 진행 중이면 재배송비 결제 생성이 409로 막히므로 결제 버튼을 열지 않는다.
  const cancelling = isOrderCancellationInProgress(order);
  const holdAt = currentHoldAt(order);
  const chargeId = typeof order['redeliveryChargeId'] === 'string' ? order['redeliveryChargeId'] : null;
  // 손님은 결제했지만 우리 결제인지 확인이 멈췄다. 다시 결제하게 하지 않는다. 멈춘 이유는 알리지 않는다.
  const onHold = Boolean(chargeId && charge && isPaymentHeld(charge));
  const base = { holdAt, chargeId, required: true, ...(onHold ? { onHold } : {}) };

  if (!isCurrentRedeliveryPaymentRequired(order)) {
    return {
      required: false,
      holdAt: null,
      chargeId: null,
      status: 'NOT_REQUIRED',
      canPay: false,
      paid: false,
      requiresRecovery: false,
    };
  }

  if (!holdAt) {
    return { ...base, status: 'MISMATCHED', canPay: false, paid: false, requiresRecovery: true };
  }
  if (!chargeId) {
    if (order['redeliveryChargeHoldAt'] !== null && order['redeliveryChargeHoldAt'] !== undefined) {
      return { ...base, status: 'MISMATCHED', canPay: false, paid: false, requiresRecovery: true };
    }
    const payableStatus = order['status'] === 'DELIVERY_HELD' || order['status'] === 'PREPARING';
    return {
      ...base,
      status: 'MISSING',
      canPay: payableStatus && !cancelling,
      paid: false,
      requiresRecovery: !payableStatus,
    };
  }
  if (order['redeliveryChargeHoldAt'] !== holdAt) {
    return { ...base, status: 'MISMATCHED', canPay: false, paid: false, requiresRecovery: true };
  }
  if (!chargeExists || !charge) {
    return { ...base, status: 'MISSING', canPay: false, paid: false, requiresRecovery: true };
  }
  if (!isCurrentRedeliveryChargeLinked({ ...order, id: order['id'] }, charge, chargeId)) {
    return { ...base, status: 'MISMATCHED', canPay: false, paid: false, requiresRecovery: true };
  }

  const status = CHARGE_STATUSES.has(charge['status'])
    ? (charge['status'] as RedeliveryPaymentState)
    : 'MISMATCHED';
  return {
    ...base,
    status,
    canPay: status === 'PENDING' && !cancelling && !onHold,
    paid: status === 'PAID',
    requiresRecovery: status === 'FAILED' || status === 'REFUNDED' || status === 'MISMATCHED',
  };
}

function currentHoldAt(order: OrderRecord): string | null {
  const heldAt = (order['deliveryHold'] as OrderRecord | null | undefined)?.['heldAt'];
  return typeof heldAt === 'string' && heldAt.trim().length > 0 ? heldAt : null;
}

export function isDeliveryHoldUnresolved(hold: unknown): boolean {
  if (!hold || typeof hold !== 'object') return false;
  return isUnresolved((hold as OrderRecord)['resolvedAt']);
}

function isUnresolved(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length === 0 || Number.isNaN(new Date(trimmed).getTime());
  }
  if (value instanceof Date) return false;
  if (typeof (value as { toDate?: unknown })?.toDate === 'function') return false;
  return true;
}
