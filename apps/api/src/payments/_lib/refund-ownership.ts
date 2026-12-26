import { ServiceUnavailableException } from '@nestjs/common';
import {
  FINALIZATION_REFUND_OWNER,
  isOrderCancellationInProgress,
} from '../../orders/order-cancellation-state';
import { isPortoneIdempotencyKeyShape } from '../portone.client';

type OrderRecord = Record<string, any>;

export { FINALIZATION_REFUND_OWNER };

export type FinalizationRefundReasonClass =
  | 'amount_mismatch'
  | 'payment_context_mismatch'
  | 'late_capacity_round'
  | 'late_capacity_legacy';

// 환불 사유 분류별 PortOne 사유. 같은 환불 키의 재요청은 본문도 같아야 하므로 표시의 분류에서 정한다.
export const FINALIZATION_REFUND_PROVIDER_REASONS: Record<FinalizationRefundReasonClass, string> = {
  amount_mismatch: '금액 위변조 감지',
  payment_context_mismatch: '결제 상점·통화·채널 불일치',
  late_capacity_round: '결제 만료 후 회차 한도 마감',
  late_capacity_legacy: '결제 만료 후 일일 배송 용량 재확보 실패',
};

/** 받을 수 없는 결제라 돌려주는 환불. 끝나면 PENDING 주문을 이 사유로 닫고, 늦은 결제 환불로 기록하지 않는다. */
export function isMismatchRefund(
  reason: FinalizationRefundReasonClass | null | undefined,
): reason is 'amount_mismatch' | 'payment_context_mismatch' {
  return reason === 'amount_mismatch' || reason === 'payment_context_mismatch';
}

export type FinalizationRefundMarker = {
  token: string;
  owner: typeof FINALIZATION_REFUND_OWNER;
  reason: FinalizationRefundReasonClass;
  status: 'CLAIMED' | 'UNKNOWN' | 'REFUNDED';
  /**
   * PortOne Idempotency-Key for this refund operation. Fixed at the first
   * claim and reused by every UNKNOWN-recovery retry POST so the provider
   * treats them as one operation (MONEY-4). Markers written before this
   * field existed have none; their prior POST, if any, was unkeyed.
   */
  providerKey: string | null;
  expiresAt: number;
  /** 주기 작업이 이 환불을 이어받은 횟수. 웹훅·손님 결제 확인은 세지 않는다. */
  autoRetryCount: number;
};

/**
 * 같은 결제의 환불을 다른 시도가 처리 중이거나, 이 시도가 이어받을 수 없는 상태.
 * 환불 완료로 답하지 않는다. 웹훅은 이 503으로 PortOne 재전송을 받는다.
 */
export class RefundInFlightException extends ServiceUnavailableException {
  constructor() {
    super('결제 환불이 아직 끝나지 않았습니다. 잠시 후 다시 시도해 주세요.');
  }
}

/** 이 버전이 읽을 수 없는 표시가 있거나 두 표시의 환불 키가 달라 자동으로 환불할 수 없는 결제. */
export class RefundOwnershipConflictException extends RefundInFlightException {}

/** 주문에 남은 확정 환불 소유 표시. 소유자·형식과 상관없이 표시가 있으면 돌려준다. */
export function readFinalizationRefund(order: OrderRecord | null | undefined): OrderRecord | null {
  const marker = order?.['finalizationRefund'] as unknown;
  return marker && typeof marker === 'object' ? marker : null;
}

/** 확정 환불이 시작됐고 아직 끝나지 않은 주문. 주문을 닫는 일은 그 환불을 끝낸 시도가 맡는다. */
export function isFinalizationRefundUnfinished(order: OrderRecord | null | undefined): boolean {
  const marker = readFinalizationRefund(order);
  return marker !== null && marker['status'] !== 'REFUNDED';
}

/** 자동 마무리 대상: 소유 기한이 지났고 자동 재시도 상한을 사람에게 넘기지 않은 확정 환불. */
export function isFinalizationRefundResumeDue(order: OrderRecord, nowMs: number): boolean {
  if (!isFinalizationRefundUnfinished(order)) return false;
  const marker = readFinalizationRefund(order)!;
  return !marker['autoRetryExhaustedAt'] && finalizationRefundExpiresAt(order) <= nowMs;
}

export function finalizationRefundExpiresAt(order: OrderRecord): number {
  const value = readFinalizationRefund(order)?.['expiresAt'] as unknown;
  return typeof value === 'number' ? value : 0;
}

/** 10분 작업의 조회 조건(status가 REFUNDED가 아닌 값)이 찾을 수 있는 표시인지. */
export function isFinalizationRefundQueryable(order: OrderRecord): boolean {
  return readFinalizationRefund(order)?.['status'] != null;
}

/**
 * 주기 작업이 본 결제를 환불해도 되는 주문. 결제 뒤 주문의 진행 중 취소는 정산·재배송비까지 그 취소 소유자가
 * 끝내므로 제외한다. PENDING 주문은 결제 전이라 정산·재배송비가 없어, 취소나 확정 환불이 시작됐으면 대상이다.
 */
export function isAutomaticRefundTarget(order: OrderRecord | null | undefined): boolean {
  if (order?.['status'] === 'PENDING') {
    return isOrderCancellationInProgress(order) || readFinalizationRefund(order) !== null;
  }
  return (
    order?.['status'] === 'CANCELLED' &&
    (!isOrderCancellationInProgress(order) ||
      order['cancellation']?.['owner'] === FINALIZATION_REFUND_OWNER)
  );
}

/** 이 버전이 이어받을 수 있는 확정 환불 표시. 소유자·상태·사유·토큰을 모르면 null이다. */
export function readFinalizationRefundMarker(
  order: OrderRecord | null | undefined,
): FinalizationRefundMarker | null {
  const marker = readFinalizationRefund(order);
  if (!marker || marker['owner'] !== FINALIZATION_REFUND_OWNER) return null;
  const { status, token, reason, providerKey, expiresAt, autoRetryCount } = marker;
  if (status !== 'CLAIMED' && status !== 'UNKNOWN' && status !== 'REFUNDED') return null;
  if (typeof token !== 'string' || token.length === 0) return null;
  if (typeof reason !== 'string' || !Object.hasOwn(FINALIZATION_REFUND_PROVIDER_REASONS, reason)) {
    return null;
  }
  return {
    token,
    owner: FINALIZATION_REFUND_OWNER,
    reason: reason as FinalizationRefundReasonClass,
    status,
    providerKey: isPortoneIdempotencyKeyShape(providerKey) ? providerKey : null,
    expiresAt: typeof expiresAt === 'number' ? expiresAt : 0,
    autoRetryCount: typeof autoRetryCount === 'number' ? autoRetryCount : 0,
  };
}
