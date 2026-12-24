import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./checkout-attempt.ts', import.meta.url), 'utf8');
const loaded = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(loaded, loaded.exports);
const {
  CHECKOUT_ATTEMPT_MAX_AGE_MS,
  CHECKOUT_ATTEMPT_STORAGE_KEY,
  checkoutAttemptFingerprint,
  clearOwnCheckoutAttempt,
  isCheckoutAttemptEndedRejection,
  isPaymentOnHoldRejection,
  loadCheckoutAttempt,
  readCheckoutAttemptPaidRejection,
  saveCheckoutAttempt,
} = loaded.exports;

function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

const body = {
  deliveryAddress: { address: '경기도 이천시 창전동', addressDetail: '101호', zipCode: '17369' },
  deliveryPhone: '010-1234-5678',
  roundId: 'round-1',
  roundItems: [{ roundItemId: 'item-1', quantity: 1 }],
  clientOrderRequestId: 'attempt-1',
};

test('지문은 결제 시도 ID와 키 순서를 무시하고 내용이 바뀌면 달라진다', () => {
  const base = checkoutAttemptFingerprint('store-1', body);
  assert.equal(base, checkoutAttemptFingerprint('store-1', { ...body, clientOrderRequestId: 'x' }));
  const reordered = Object.fromEntries(Object.entries(body).reverse());
  assert.equal(base, checkoutAttemptFingerprint('store-1', reordered));
  assert.notEqual(base, checkoutAttemptFingerprint('store-2', body));
  assert.notEqual(base, checkoutAttemptFingerprint('store-1', { ...body, requestNote: '문 앞' }));
  assert.notEqual(
    base,
    checkoutAttemptFingerprint('store-1', {
      ...body,
      roundItems: [{ roundItemId: 'item-1', quantity: 2 }],
    }),
  );
});

test('같은 지문·30분 안의 기록만 결제 시도 ID로 돌려주고 지우면 사라진다', () => {
  const storage = memoryStorage();
  const fingerprint = checkoutAttemptFingerprint('store-1', body);
  saveCheckoutAttempt(storage, { id: 'attempt-1', fingerprint, savedAt: 1_000 });
  assert.ok(storage.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY));
  assert.deepEqual(loadCheckoutAttempt(storage, fingerprint, 2_000), {
    id: 'attempt-1',
    orderId: null,
  });
  assert.equal(loadCheckoutAttempt(storage, 'other', 2_000), null);
  assert.equal(
    loadCheckoutAttempt(storage, fingerprint, 1_000 + CHECKOUT_ATTEMPT_MAX_AGE_MS + 1),
    null,
  );
  // 시계가 거꾸로 가면(저장 시각보다 이른 지금) 믿지 않는다.
  assert.equal(loadCheckoutAttempt(storage, fingerprint, 500), null);
  clearOwnCheckoutAttempt(storage, { id: 'attempt-9', orderId: 'order-9' });
  assert.ok(loadCheckoutAttempt(storage, fingerprint, 2_000));
  clearOwnCheckoutAttempt(storage, { id: 'attempt-1' });
  assert.equal(loadCheckoutAttempt(storage, fingerprint, 2_000), null);
});

test('저장소가 없거나 깨졌거나 접근이 막혀도 던지지 않는다', () => {
  assert.equal(loadCheckoutAttempt(null, 'f', 0), null);
  saveCheckoutAttempt(null, { id: 'a', fingerprint: 'f', savedAt: 0 });
  clearOwnCheckoutAttempt(null, { id: 'a' });
  const broken = memoryStorage();
  broken.setItem(CHECKOUT_ATTEMPT_STORAGE_KEY, '{not json');
  assert.equal(loadCheckoutAttempt(broken, 'f', 0), null);
  const blocked = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
    removeItem() {
      throw new Error('SecurityError');
    },
  };
  assert.equal(loadCheckoutAttempt(blocked, 'f', 0), null);
  saveCheckoutAttempt(blocked, { id: 'a', fingerprint: 'f', savedAt: 0 });
  clearOwnCheckoutAttempt(blocked, { id: 'a' });
});

test('끝난 시도 거절은 409와 CHECKOUT_ATTEMPT_ENDED 코드가 함께일 때만이다', () => {
  assert.equal(isCheckoutAttemptEndedRejection(409, { code: 'CHECKOUT_ATTEMPT_ENDED' }), true);
  assert.equal(isCheckoutAttemptEndedRejection(400, { code: 'CHECKOUT_ATTEMPT_ENDED' }), false);
  assert.equal(isCheckoutAttemptEndedRejection(409, { message: '이전 결제 시도' }), false);
  assert.equal(isCheckoutAttemptEndedRejection(409, null), false);
});

test('결제 멈춤 거절은 409와 PAYMENT_ON_HOLD 코드가 함께일 때만이다', async () => {
  assert.equal(isPaymentOnHoldRejection(409, { code: 'PAYMENT_ON_HOLD' }), true);
  assert.equal(isPaymentOnHoldRejection(400, { code: 'PAYMENT_ON_HOLD' }), false);
  assert.equal(isPaymentOnHoldRejection(409, { code: 'CHECKOUT_ATTEMPT_ENDED' }), false);
  assert.equal(isPaymentOnHoldRejection(409, null), false);
  const api = await readFile(
    new URL('../../../api/src/payments/_lib/payment-on-hold-rejection.ts', import.meta.url),
    'utf8',
  );
  assert.match(api, /export const PAYMENT_ON_HOLD_CODE = 'PAYMENT_ON_HOLD';/);
});

test('주문을 적은 시도 기록은 시도 ID를 몰라도 그 주문의 것이면 지운다(주문 상세에서 이어서 결제)', () => {
  const storage = memoryStorage();
  const attempt = { id: 'attempt-1', fingerprint: 'f', savedAt: 1_000, orderId: 'order-1' };
  saveCheckoutAttempt(storage, attempt);
  assert.deepEqual(loadCheckoutAttempt(storage, 'f', 2_000), {
    id: 'attempt-1',
    orderId: 'order-1',
  });
  clearOwnCheckoutAttempt(storage, { id: null, orderId: 'order-2' });
  assert.ok(storage.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY));
  clearOwnCheckoutAttempt(storage, { id: null, orderId: 'order-1' });
  assert.equal(storage.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY), false);
});

test('이미 결제한 시도 거절은 409와 CHECKOUT_ATTEMPT_PAID 코드가 함께일 때만이고 주문 ID를 돌려준다', () => {
  const body = { code: 'CHECKOUT_ATTEMPT_PAID', orderId: 'order-1' };
  assert.deepEqual(readCheckoutAttemptPaidRejection(409, body), { orderId: 'order-1' });
  assert.deepEqual(readCheckoutAttemptPaidRejection(409, { code: body.code }), { orderId: null });
  assert.equal(readCheckoutAttemptPaidRejection(400, body), null);
  assert.equal(readCheckoutAttemptPaidRejection(409, { code: 'CHECKOUT_ATTEMPT_ENDED' }), null);
  assert.equal(readCheckoutAttemptPaidRejection(409, null), null);
});

test('앱과 API가 같은 코드 문자열을 쓴다', async () => {
  const api = await readFile(
    new URL('../../../api/src/orders/round-order-create.service.ts', import.meta.url),
    'utf8',
  );
  assert.match(api, /export const CHECKOUT_ATTEMPT_ENDED_CODE = 'CHECKOUT_ATTEMPT_ENDED';/);
  assert.match(source, /export const CHECKOUT_ATTEMPT_ENDED_CODE = 'CHECKOUT_ATTEMPT_ENDED';/);
});
