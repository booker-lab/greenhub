/**
 * 결제창 실패·취소를 고객에게 보일 문구로 바꾼다.
 *
 * PortOne 결제창 응답(PC Promise)과 모바일 리다이렉트 복귀 쿼리의 `code`·`message`는
 * "[PAY_PROCESS_CANCELED] 사용자가 결제를 취소하였습니다"처럼 PG 원문 코드가 섞여 온다.
 * 원문은 어떤 경우인지 가르는 데에만 쓰고 화면에는 쓰지 않는다(`payment-redirect.ts`의 pgMessage 규칙과 같다).
 */

// 바로 구매로 온 손님은 장바구니가 비어 있을 수 있어 장바구니를 말하지 않는다(다시 살 곳은 lib/buy-again-place).
export const PAYMENT_CANCELED_MESSAGE = '결제를 취소했어요. 다시 결제할 수 있어요.';
export const PAYMENT_NOT_COMPLETED_MESSAGE = '결제가 완료되지 않았어요. 다시 결제해 주세요.';

export interface PaymentFailureInput {
  code?: string | null;
  message?: string | null;
  pgCode?: string | null;
}

/**
 * PortOne 결제창 Promise 응답이 실패인지 판정한다. SDK 타입(`PaymentResponse`)은 성공 응답에도 `code`를
 * 선택 필드로 두므로 키가 있는지(`'code' in response`)가 아니라 값이 있는지로 본다(PortOne 안내 `code !== undefined`).
 * `null`도 값 없음으로 본다. 응답이 없으면 실패로 보지 않는다(결제 결과는 서버 확인이 최종이다).
 * 모바일 리다이렉트 복귀 쿼리는 `code` 파라미터가 있으면 실패다(`payment-redirect.ts`).
 */
export function isPaymentWindowFailure<T extends { code?: string | null }>(
  response: T | null | undefined,
): response is T & { code: string } {
  return response != null && response.code != null;
}

/**
 * PortOne 결제창 Promise 응답이 성공인지 판정한다. 응답이 없으면(SDK 타입 `undefined`) 결과를 모르는 것이라 성공도
 * 실패도 아니다. 장바구니에서 결제한 상품을 빼는 일은 이 값이 참일 때만 한다.
 */
export function isPaymentWindowSuccess(
  response: { code?: string | null } | null | undefined,
): boolean {
  return response != null && response.code == null;
}

// 고객이 결제창을 닫은 경우만 취소로 본다. code·pgCode의 취소 코드(PAY_PROCESS_CANCELED, USER_CANCEL 등),
// 메시지 앞 대괄호 코드("[PAY_PROCESS_CANCELED] ..."), "사용자가 취소"·"결제를 취소" 문장이 그 신호다.
// "취소된 카드입니다"·"거래 취소 불가"처럼 고객이 닫지 않은 PG 실패는 '취소'라는 글자가 있어도 취소로 보지 않는다.
const CANCEL_CODE_PATTERN = /CANCEL/i;
const BRACKETED_CANCEL_CODE_PATTERN = /\[[^\]]*CANCEL[^\]]*\]/i;
const USER_CANCEL_SENTENCE_PATTERN = /결제를\s*취소|사용자가?\s*취소/;

export function isPaymentCanceled({ code, message, pgCode }: PaymentFailureInput): boolean {
  if (
    [code, pgCode].some((value) => typeof value === 'string' && CANCEL_CODE_PATTERN.test(value))
  ) {
    return true;
  }
  return (
    typeof message === 'string' &&
    (BRACKETED_CANCEL_CODE_PATTERN.test(message) || USER_CANCEL_SENTENCE_PATTERN.test(message))
  );
}

/**
 * 결제 화면 안내의 종류. canceled는 고객이 결제창을 닫은 경우라 문제 상태가 아니고(중립 면),
 * failed는 그 밖의 실패·거절이다(빨강 면, design-standard.md §2 "빨강은 문제 상태에만").
 */
export type PaymentFailureKind = 'canceled' | 'failed';

/** 화면에 보일 문구와 종류를 함께 담는다. 종류를 문구 비교로 다시 가리지 않게 한 값으로 묶는다. */
export interface PaymentFailureNotice {
  kind: PaymentFailureKind;
  message: string;
}

/** 결제창 실패 응답을 고객 문구와 종류로 바꾼다. 원문 코드·메시지는 돌려주지 않는다. */
export function paymentFailureNotice(failure: PaymentFailureInput): PaymentFailureNotice {
  return isPaymentCanceled(failure)
    ? { kind: 'canceled', message: PAYMENT_CANCELED_MESSAGE }
    : { kind: 'failed', message: PAYMENT_NOT_COMPLETED_MESSAGE };
}

/** 결제 취소가 아닌 실패·거절 안내(주문 생성 거절, 결제 불가, 상품 확인 실패 등)를 같은 모양으로 만든다. */
export function failedPaymentNotice(message: string): PaymentFailureNotice {
  return { kind: 'failed', message };
}

/** 결제창 실패 응답을 고객 문구로 바꾼다. 원문 코드·메시지는 돌려주지 않는다. */
export function paymentFailureMessage(failure: PaymentFailureInput): string {
  return paymentFailureNotice(failure).message;
}
