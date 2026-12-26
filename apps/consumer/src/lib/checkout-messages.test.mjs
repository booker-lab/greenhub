import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const transpile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

// 연결 실패 판정은 실제 load-error-message 모듈을 쓴다.
const loadErrorModule = { exports: {} };
new Function(
  'module',
  'exports',
  transpile(await readFile(new URL('./load-error-message.ts', import.meta.url), 'utf8')),
)(loadErrorModule, loadErrorModule.exports);

const messagesModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  transpile(await readFile(new URL('./checkout-messages.ts', import.meta.url), 'utf8')),
)(
  (specifier) => {
    if (specifier === '@/lib/load-error-message') return loadErrorModule.exports;
    throw new Error(`예상하지 못한 결제 문구 모듈 요청: ${specifier}`);
  },
  messagesModule,
  messagesModule.exports,
);
const {
  PAYMENT_WINDOW_FAILED_MESSAGE,
  CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE,
  ORDER_CREATE_FAILED_MESSAGE,
  CheckoutMessageError,
  checkoutPaymentErrorMessage,
  orderCreateRejectionMessage,
} = messagesModule.exports;

test('결제 오류 문구는 고객 기준 해요체이고 설정·서버 같은 내부 말을 쓰지 않는다', () => {
  assert.equal(
    CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE,
    '지금은 결제를 시작할 수 없어요. 잠시 후 다시 시도해 주세요.',
  );
  assert.equal(ORDER_CREATE_FAILED_MESSAGE, '주문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
  assert.equal(
    PAYMENT_WINDOW_FAILED_MESSAGE,
    '결제창을 열지 못했어요. 다시 눌러 주세요.',
  );
  for (const message of [
    CHECKOUT_PAYMENT_UNAVAILABLE_MESSAGE,
    ORDER_CREATE_FAILED_MESSAGE,
    PAYMENT_WINDOW_FAILED_MESSAGE,
  ]) {
    assert.doesNotMatch(message, /니다|설정|서버|[A-Za-z]/);
  }
});

test('연결 실패 원문은 연결 안내로, 정해 둔 문구가 아닌 오류는 결제창 안내로 바꾼다', () => {
  const connection = '연결이 불안정해요. 잠시 후 다시 시도해 주세요.';
  assert.equal(checkoutPaymentErrorMessage(new TypeError('Failed to fetch')), connection);
  assert.equal(checkoutPaymentErrorMessage(new TypeError('Load failed')), connection);
  assert.equal(checkoutPaymentErrorMessage(new Error('')), PAYMENT_WINDOW_FAILED_MESSAGE);
  assert.equal(checkoutPaymentErrorMessage('문자열'), PAYMENT_WINDOW_FAILED_MESSAGE);
  assert.equal(checkoutPaymentErrorMessage(null), PAYMENT_WINDOW_FAILED_MESSAGE);
  // 파일을 받지 못한 오류와 결제 모듈 오류의 원문은 보이지 않는다.
  for (const raw of [
    'Loading chunk 1970 failed. (error: https://shop.test/_next/static/chunks/1970.js)',
    '5 NOT_FOUND: {"code":"x"}',
    '[PG] 결제 모듈 오류',
  ]) {
    assert.equal(checkoutPaymentErrorMessage(new Error(raw)), PAYMENT_WINDOW_FAILED_MESSAGE);
  }
  // 이미 고객 문구로 만든 오류는 그대로 쓴다.
  assert.equal(
    checkoutPaymentErrorMessage(new CheckoutMessageError('결제를 취소했어요. 다시 결제할 수 있어요.')),
    '결제를 취소했어요. 다시 결제할 수 있어요.',
  );
});

test('주문 거절 안내는 한국어 문장만 쓰고 입력 검증 목록·영문은 기본 안내로 바꾼다', () => {
  assert.equal(
    orderCreateRejectionMessage({ message: '이번 회차 상품 수량 한도가 마감되었습니다.' }),
    '이번 회차 상품 수량 한도가 마감되었습니다.',
  );
  for (const body of [
    { message: ['deliveryAddress.addressDetail must be shorter than or equal to 100 characters'] },
    { message: 'Internal server error' },
    { message: '유효하지 않은 인증 토큰입니다.' },
    { message: '같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.' },
    { message: '' },
    {},
    null,
  ]) {
    assert.equal(orderCreateRejectionMessage(body), ORDER_CREATE_FAILED_MESSAGE);
  }
});
