import { ServiceUnavailableException } from '@nestjs/common';
import { isPortoneIdempotencyKeyShape } from '../portone.client';

type OrderRecord = Record<string, any>;

/**
 * 같은 결제의 환불을 다른 시도가 처리 중이거나, 이 시도가 이어받을 수 없는 상태.
 * 환불 완료로 답하지 않는다. 웹훅은 이 503으로 PortOne 재전송을 받는다.
 */
export class RefundInFlightException extends ServiceUnavailableException {
  constructor() {
    super('결제 환불이 아직 끝나지 않았습니다. 잠시 후 다시 시도해 주세요.');
  }
}

/** 주문에 남은 확정 환불 소유 표시. 소유자·형식과 상관없이 표시가 있으면 돌려준다. */
export function readFinalizationRefund(order: OrderRecord | null | undefined): OrderRecord | null {
  const marker = order?.['finalizationRefund'] as unknown;
  return marker && typeof marker === 'object' ? (marker) : null;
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

/** 확정 환불이 이미 정한 PortOne 환불 키. 다른 환불 경로도 같은 결제면 이 키를 이어 쓴다. */
export function finalizationRefundProviderKey(
  order: OrderRecord | null | undefined,
): string | null {
  const key = readFinalizationRefund(order)?.['providerKey'] as unknown;
  return isPortoneIdempotencyKeyShape(key) ? key : null;
}
