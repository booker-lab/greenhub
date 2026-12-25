import { CONNECTION_UNSTABLE_MESSAGE, isConnectionFailure } from '@/lib/load-error-message';

// 체크아웃 화면에 보이는 결제 오류 문구. 결제 설정·브라우저 원문 대신 고객이 할 일을 해요체로 알린다.

/** 결제 설정(결제사 공개 키 등)을 읽지 못해 결제를 시작할 수 없을 때. */
export const CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE =
  '지금은 결제를 시작할 수 없어요. 잠시 후 다시 시도해 주세요.';

/** 주문 생성이 거절됐는데 API가 안내 문구를 주지 않았을 때. */
export const ORDER_CREATE_FAILED_MESSAGE = '주문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.';

/** 결제 모듈을 받지 못했거나 결제창이 알 수 없는 오류로 멈췄을 때. */
export const PAYMENT_WINDOW_FAILED_MESSAGE = '결제창을 열지 못했어요. 다시 눌러 주세요.';

/** 손님에게 그대로 보여도 되는 문구를 담은 오류. 이 오류가 아니면 원문을 화면에 내지 않는다. */
export class CheckoutMessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckoutMessageError';
  }
}

const HANGUL = /[가-힣]/;

/**
 * 주문 생성 거절 응답의 안내 문구. 서버가 한국어 문장으로 준 안내만 그대로 쓰고, 입력 검증 목록(배열)이나
 * 영문 문구는 기본 안내로 바꾼다.
 */
export function orderCreateRejectionMessage(body: unknown): string {
  const message =
    typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : null;
  return typeof message === 'string' && HANGUL.test(message)
    ? message
    : ORDER_CREATE_FAILED_MESSAGE;
}

/**
 * 결제 진행 중 잡힌 오류를 화면 문구로 바꾼다.
 * 연결 실패("Failed to fetch" 같은 브라우저 원문)는 연결 안내로, 고객 문구로 만든 오류(CheckoutMessageError)는
 * 그 문구로, 그 밖의 오류(파일을 받지 못함·결제 모듈 오류)는 원문 대신 결제창 안내로 바꾼다.
 */
export function checkoutPaymentErrorMessage(error: unknown): string {
  if (error instanceof CheckoutMessageError) return error.message;
  if (isConnectionFailure(error)) return CONNECTION_UNSTABLE_MESSAGE;
  return PAYMENT_WINDOW_FAILED_MESSAGE;
}
