import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./order-payment-resume.ts', import.meta.url), 'utf8');
const loaded = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(loaded, loaded.exports);
const { readResumePaymentResponse, RESUME_PAYMENT_HINT, resumePaymentEndedMessage } =
  loaded.exports;

const expected = { orderId: 'order-1', amount: 12000 };
const good = {
  orderId: 'order-1',
  orderNumber: '20261205-000001',
  reservationId: 'reservation-1',
  portonePaymentParams: { name: 'E2E 호접란', amount: 12000, buyerName: '구매자' },
};

test('주문 ID·금액이 주문 상세와 맞으면 주문 ID를 결제 ID로 돌려준다', () => {
  assert.deepEqual(readResumePaymentResponse(good, expected), {
    paymentId: 'order-1',
    name: 'E2E 호접란',
    amount: 12000,
  });
});

test('주문 ID·금액이 다르거나 응답이 손상되면 결제창을 열지 않는다', () => {
  assert.equal(readResumePaymentResponse({ ...good, orderId: 'order-2' }, expected), null);
  assert.equal(
    readResumePaymentResponse(
      { ...good, portonePaymentParams: { ...good.portonePaymentParams, amount: 13000 } },
      expected,
    ),
    null,
  );
  for (const broken of [
    null,
    [],
    { orderId: 'order-1' },
    { ...good, portonePaymentParams: { name: '', amount: 12000 } },
    { ...good, portonePaymentParams: { name: 'x', amount: 0 } },
    { ...good, portonePaymentParams: { name: 'x', amount: 1.5 } },
  ]) {
    assert.equal(
      readResumePaymentResponse(broken, {
        ...expected,
        amount: broken?.portonePaymentParams?.amount ?? 12000,
      }),
      null,
    );
  }
});

test('안내 문구는 해요체이고 내부 용어를 쓰지 않는다', () => {
  for (const text of [RESUME_PAYMENT_HINT, resumePaymentEndedMessage('장바구니에서')]) {
    assert.doesNotMatch(text, /서버|예약|합니다|PENDING/);
  }
});
