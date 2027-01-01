import {
  apiPathSegment,
  isChargeableRedeliveryFee,
  MAX_REDELIVERY_FEE_KRW,
  type Order,
  type RedeliveryFeeActions,
} from '@greenhub/shared';
import { parseRedeliveryFee } from './delivery-hold-form';

// 결제 전 재배송비를 고치거나, 받지 않거나, 다시 요청하는 판매자 동작의 규칙과 문구.
// 할 수 있는 일은 서버가 상세 응답의 redeliveryFeeActions로 정한다.

export type RedeliveryFeeCommand =
  | { kind: 'change'; amount: number }
  | { kind: 'waive' }
  | { kind: 'request' };

const krw = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

export function buildRedeliveryFeeRequest(
  storeId: string,
  orderId: string,
  heldAt: string,
  command: RedeliveryFeeCommand,
): { path: string; init: { method: 'PATCH' | 'POST'; body: string } } {
  const base = `/stores/${apiPathSegment(storeId)}/orders/${apiPathSegment(orderId)}/redelivery-fee`;
  if (command.kind === 'change') {
    return {
      path: base,
      init: { method: 'PATCH', body: JSON.stringify({ heldAt, amount: command.amount }) },
    };
  }
  return {
    path: `${base}/${command.kind}`,
    init: { method: 'POST', body: JSON.stringify({ heldAt }) },
  };
}

/** 버튼을 하나라도 보일지. 예전 서버의 응답에는 칸이 없으므로 보이지 않는다. */
export function hasRedeliveryFeeActions(
  actions: RedeliveryFeeActions | undefined,
): actions is RedeliveryFeeActions {
  return actions !== undefined && (actions.canChangeAmount || actions.canWaive);
}

/** 배송 보류 칸의 재배송비 값. 고객 책임이 아니면 받지 않는 보류다. */
export function redeliveryFeeLabel(hold: NonNullable<Order['deliveryHold']>): string {
  if (typeof hold.redeliveryFee === 'number') return krw(hold.redeliveryFee);
  return hold.customerResponsible ? '아직 정해지지 않음' : '받지 않음';
}

/** 배송 보류 칸의 결제 여부. 결제가 필요한 보류가 아니면 null. */
export function redeliveryFeePaidLabel(payment: Order['redeliveryPayment']): string | null {
  if (!payment?.required) return null;
  if (payment.paid) return '결제함';
  return payment.requiresRecovery ? '확인 필요' : '아직 결제하지 않음';
}

export const FEE_AMOUNT_RANGE_HINT = `1원부터 ${krw(MAX_REDELIVERY_FEE_KRW)}까지 정할 수 있어요.`;
export const FEE_SAME_AMOUNT_HINT = '지금 금액과 같아요.';

/** 금액 고치기 창의 입력 검사. 보낼 수 있으면 금액, 아니면 고칠 방법. */
export function checkNewRedeliveryFee(
  value: string | number,
  current: number,
): { ok: true; amount: number } | { ok: false; hint: string } {
  const amount = parseRedeliveryFee(value);
  if (!isChargeableRedeliveryFee(amount)) return { ok: false, hint: FEE_AMOUNT_RANGE_HINT };
  if (amount === current) return { ok: false, hint: FEE_SAME_AMOUNT_HINT };
  return { ok: true, amount };
}

export function changeFeeConfirmMessage(current: number, next: number): string {
  return `재배송비를 ${krw(current)}에서 ${krw(next)}으로 바꿔요. 고객에게 알리려면 바꾼 뒤 '결제 다시 요청'을 눌러 주세요.`;
}

export function waiveFeeConfirmMessage(current: number): string {
  return `재배송비 ${krw(current)}을 받지 않아요. 고객이 결제하지 않아도 다시 배송할 수 있어요. 받지 않기로 하면 되돌릴 수 없어요.`;
}

export function requestsLeftMessage(left: number): string {
  return left > 0
    ? `결제 요청 알림톡은 오늘 ${left}번 더 보낼 수 있어요.`
    : '오늘은 결제 요청을 더 보낼 수 없어요. 내일 다시 보낼 수 있어요.';
}

export const REDELIVERY_FEE_DONE_MESSAGE: Record<RedeliveryFeeCommand['kind'], string> = {
  change: '재배송비를 바꿨어요.',
  waive: '재배송비를 받지 않기로 했어요. 결제 없이 다시 배송할 수 있어요.',
  // 서버는 발송을 맡기고 바로 답한다. 알림톡과 문자가 모두 실패하면 그 주문의 운영 기록이 열린다.
  request:
    '결제 요청을 보내고 있어요. 보내지 못하면 아래 연락·환불·분쟁 기록에 남아요.',
};
