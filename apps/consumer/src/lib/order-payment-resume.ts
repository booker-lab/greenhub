/**
 * 주문 상세의 "이어서 결제하기"(소비자 감사 빠진 기능 2순위, 2026-12-05).
 *
 * 결제창을 닫아 결제 대기(PENDING)로 남은 회차 주문은 장바구니에서 다시 결제해야 했다. 주문 상세에서 같은
 * 주문의 결제를 바로 이어서 한다. 결제창을 열기 직전에 서버(`POST /stores/:storeId/orders/:orderId/payment-resume`)가
 * 주문자·결제 대기·예약 유효(HELD·만료 전)를 다시 확인하고 주문 생성과 같은 결제 정보를 준다. 끝난 주문이면
 * `CHECKOUT_ATTEMPT_ENDED`(409)로 거절하므로, 이미 취소된 주문에 결제가 승인돼 자동 환불되는 일이 없다.
 */

export const RESUME_PAYMENT_HINT = '아래에서 바로 이어서 결제할 수 있어요.';
export const RESUME_PAYMENT_LABEL = '이어서 결제하기';
/** 예약이 만료됐거나 주문이 이미 정리됐을 때. how는 다시 살 곳(lib/buy-again-place)이 정한다. */
export function resumePaymentEndedMessage(how: string): string {
  return `결제할 수 있는 시간이 지났어요. ${how} 다시 주문해 주세요.`;
}
// 결제창을 열기 전(서버 확인·결제 설정·모듈 불러오기)에 멈췄을 때. 결제는 시작되지 않았다.
export const RESUME_PAYMENT_NOT_STARTED_MESSAGE =
  '결제를 시작하지 못했어요. 잠시 후 다시 시도해 주세요.';

export interface ResumePayment {
  paymentId: string;
  name: string;
  amount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 서버 결제 정보가 이 주문과 맞는지 확인한다. 주문 ID가 다르거나 금액이 주문 상세와 다르면 결제창을 열지 않는다.
 * PortOne paymentId는 주문 생성과 같이 주문 ID다.
 */
export function readResumePaymentResponse(
  value: unknown,
  expected: { orderId: string; amount: number },
): ResumePayment | null {
  if (!isRecord(value) || value.orderId !== expected.orderId) return null;
  const parameters = value.portonePaymentParams;
  if (
    !isRecord(parameters) ||
    typeof parameters.name !== 'string' ||
    parameters.name.trim().length === 0 ||
    typeof parameters.amount !== 'number' ||
    !Number.isSafeInteger(parameters.amount) ||
    parameters.amount <= 0 ||
    parameters.amount !== expected.amount
  ) {
    return null;
  }
  return { paymentId: expected.orderId, name: parameters.name, amount: parameters.amount };
}
