import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { perCustomerItemLimit, perCustomerItemLimitLabel } = createSourceLoader()(
  '@/lib/round-item-limit',
);

/** 서버가 주문을 받을 때 쓰는 규칙을 소스에서 그대로 꺼낸다. */
async function serverLimit() {
  const source = await readFile(
    new URL('../../../api/src/orders/order-capacity.service.ts', import.meta.url),
    'utf8',
  );
  const field = source.match(/const PER_CUSTOMER_ITEM_LIMIT_FIELD = .*;/)[0];
  const start = source.indexOf('export function resolvePerCustomerItemLimit');
  const body = source.slice(start, source.indexOf('\n}', start) + 2);
  const { outputText } = ts.transpileModule(`${field}\n${body}`, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  new Function('module', 'exports', outputText)(module, module.exports);
  return module.exports.resolvePerCustomerItemLimit;
}

test('1인 상한은 서버의 주문 규칙과 같다', async () => {
  const resolveOnServer = await serverLimit();
  const items = [
    ...[1, 2, 3, 9, 10, 30, 0, -1, Number.NaN, undefined].map((saleLimitQuantity) => ({
      saleLimitQuantity,
    })),
    ...[1, 3, 0, 1.5, '3', null].map((maxQuantityPerCustomer) => ({
      saleLimitQuantity: 10,
      maxQuantityPerCustomer,
    })),
  ];
  for (const item of items) {
    assert.equal(perCustomerItemLimit(item), resolveOnServer(item), JSON.stringify(item));
  }
  assert.equal(perCustomerItemLimit({ saleLimitQuantity: 9 }), 5);
});

test('상한 문구는 서버의 거절 문구와 같은 말을 쓴다', () => {
  assert.equal(perCustomerItemLimitLabel(5), '한 분당 5개까지');
});
