import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./order-receipt.ts', import.meta.url), 'utf8');
const loaded = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(loaded, loaded.exports);
const {
  ORDER_RECEIPT_FAILED_MESSAGE,
  ORDER_RECEIPT_NOT_AVAILABLE_MESSAGE,
  RECEIPT_NOT_AVAILABLE_CODE,
  canViewOrderReceipt,
  orderReceiptFailureMessage,
  readOrderReceiptUrl,
} = loaded.exports;

test('결제 대기·취소 주문에는 영수증 보기를 두지 않는다', () => {
  for (const status of ['PENDING', 'CANCELLED']) assert.equal(canViewOrderReceipt(status), false);
  for (const status of [
    'ACCEPTED',
    'PREPARING',
    'DELIVERING',
    'DELIVERY_HELD',
    'DELIVERED',
    'REVIEWED',
    'CLOSED_UNDELIVERED',
  ]) {
    assert.equal(canViewOrderReceipt(status), true, status);
  }
});

test('API 응답에서 https 영수증 주소만 꺼낸다', () => {
  assert.equal(
    readOrderReceiptUrl({ receiptUrl: 'https://receipt.example.test/r/1' }),
    'https://receipt.example.test/r/1',
  );
  assert.equal(readOrderReceiptUrl({ receiptUrl: 'http://receipt.example.test/r/1' }), null);
  assert.equal(readOrderReceiptUrl({ receiptUrl: 'javascript:alert(1)' }), null);
  assert.equal(readOrderReceiptUrl({ receiptUrl: 1 }), null);
  assert.equal(readOrderReceiptUrl(null), null);
  assert.equal(readOrderReceiptUrl('https://receipt.example.test/r/1'), null);
});

test('PG사가 영수증을 주지 않는 결제만 문의 안내로 바꾸고 나머지는 다시 시도 안내다', () => {
  assert.equal(RECEIPT_NOT_AVAILABLE_CODE, 'RECEIPT_NOT_AVAILABLE');
  assert.equal(
    orderReceiptFailureMessage(404, { code: 'RECEIPT_NOT_AVAILABLE' }),
    ORDER_RECEIPT_NOT_AVAILABLE_MESSAGE,
  );
  assert.equal(orderReceiptFailureMessage(404, { code: 'OTHER' }), ORDER_RECEIPT_FAILED_MESSAGE);
  assert.equal(
    orderReceiptFailureMessage(503, { code: 'RECEIPT_LOOKUP_FAILED' }),
    ORDER_RECEIPT_FAILED_MESSAGE,
  );
  assert.equal(orderReceiptFailureMessage(403, null), ORDER_RECEIPT_FAILED_MESSAGE);
});

test('API 코드 문자열과 같다', async () => {
  const api = await readFile(
    new URL('../../../api/src/payments/payments.service.ts', import.meta.url),
    'utf8',
  );
  assert.match(api, /export const RECEIPT_NOT_AVAILABLE_CODE = 'RECEIPT_NOT_AVAILABLE';/);
});
