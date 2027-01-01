import { ConflictException } from '@nestjs/common';

// 소비자 앱(`apps/consumer/src/lib/checkout-attempt.ts`)이 같은 문자열로 이 거절을 알아본다.
export const PAYMENT_ON_HOLD_CODE = 'PAYMENT_ON_HOLD';
// 2026-12-23 사용자 승인 문장. 이전에 열어 둔 화면은 이 문장을 그대로 보인다.
const PAYMENT_ON_HOLD_MESSAGE = '결제를 확인하고 있어요. 다시 결제하지 마세요.';

/** 확정이 멈춘 결제의 결제 정보를 다시 달라는 요청을 거절한다. 손님 돈이 이미 잡혀 있어 또 결제하면 이중 결제다. */
export function paymentOnHoldRejection(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    message: PAYMENT_ON_HOLD_MESSAGE,
    error: 'Conflict',
    code: PAYMENT_ON_HOLD_CODE,
  });
}
