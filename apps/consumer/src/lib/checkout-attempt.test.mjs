import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const module = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(await readFile(new URL('./checkout-attempt.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(module, module.exports);
const {
  CHECKOUT_ATTEMPT_CLOSED_CODE,
  CHECKOUT_ATTEMPT_STORAGE_KEY,
  checkoutAttemptFingerprint,
  clearCheckoutAttempt,
  isCheckoutAttemptClosedRejection,
  readCheckoutAttempt,
  saveCheckoutAttempt,
} = module.exports;

function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test('API가 쓰는 코드와 같은 값을 쓴다(round-order-create.service.ts)', async () => {
  const api = await readFile(
    new URL('../../../api/src/orders/round-order-create.service.ts', import.meta.url),
    'utf8',
  );
  const match = api.match(/export const CHECKOUT_ATTEMPT_CLOSED = '([^']+)'/);
  assert.ok(match, 'API 코드 상수를 찾지 못했다');
  assert.equal(CHECKOUT_ATTEMPT_CLOSED_CODE, match[1]);
});

test('409와 CHECKOUT_ATTEMPT_CLOSED 코드가 함께 있을 때만 끝난 결제 시도로 본다', () => {
  assert.equal(isCheckoutAttemptClosedRejection(409, { code: 'CHECKOUT_ATTEMPT_CLOSED' }), true);
  assert.equal(isCheckoutAttemptClosedRejection(400, { code: 'CHECKOUT_ATTEMPT_CLOSED' }), false);
  assert.equal(
    isCheckoutAttemptClosedRejection(409, { message: '이전 결제 시도를 아직 처리하고 있어요.' }),
    false,
  );
  assert.equal(isCheckoutAttemptClosedRejection(409, null), false);
  assert.equal(isCheckoutAttemptClosedRejection(409, ['CHECKOUT_ATTEMPT_CLOSED']), false);
});

test('주문 내용 비교값은 결제 시도 ID만 빼고 같다', () => {
  const base = { roundId: 'r1', roundItems: [{ roundItemId: 'i1', quantity: 1 }] };
  assert.equal(
    checkoutAttemptFingerprint({ ...base, clientOrderRequestId: 'a' }),
    checkoutAttemptFingerprint({ ...base, clientOrderRequestId: 'b' }),
  );
  assert.notEqual(
    checkoutAttemptFingerprint({ ...base, clientOrderRequestId: 'a' }),
    checkoutAttemptFingerprint({ ...base, requestNote: '문 앞', clientOrderRequestId: 'a' }),
  );
});

test('저장한 결제 시도는 같은 내용·15분 안에서만 다시 쓰고, 지우면 사라진다', () => {
  const storage = memoryStorage();
  const now = Date.parse('2026-12-05T00:00:00.000Z');
  saveCheckoutAttempt(storage, { id: 'attempt-1', fingerprint: 'f1' }, now);
  assert.equal(readCheckoutAttempt(storage, 'f1', now + 60_000), 'attempt-1');
  assert.equal(readCheckoutAttempt(storage, 'f2', now + 60_000), null);
  assert.equal(readCheckoutAttempt(storage, 'f1', now + 15 * 60_000), null);
  assert.equal(readCheckoutAttempt(storage, 'f1', now - 1), null);
  clearCheckoutAttempt(storage);
  assert.equal(storage.values.has(CHECKOUT_ATTEMPT_STORAGE_KEY), false);
});

test('저장소가 없거나 깨졌거나 막혀도 예외 없이 새 시도로 넘어간다', () => {
  assert.equal(readCheckoutAttempt(null, 'f1', 0), null);
  saveCheckoutAttempt(null, { id: 'a', fingerprint: 'f1' }, 0);
  clearCheckoutAttempt(null);
  const broken = memoryStorage();
  broken.setItem(CHECKOUT_ATTEMPT_STORAGE_KEY, '{not json');
  assert.equal(readCheckoutAttempt(broken, 'f1', 0), null);
  const blocked = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('blocked');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };
  assert.equal(readCheckoutAttempt(blocked, 'f1', 0), null);
  saveCheckoutAttempt(blocked, { id: 'a', fingerprint: 'f1' }, 0);
  clearCheckoutAttempt(blocked);
});
