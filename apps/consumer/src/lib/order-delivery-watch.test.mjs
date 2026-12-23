import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./order-delivery-watch.ts', import.meta.url), 'utf8');
const loaded = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(loaded, loaded.exports);
const { ORDER_DELIVERY_WATCH_NOTICE, formatCheckedTime, orderDeliveryWatchNote } = loaded.exports;

// 2026-12-05 14:05 KST
const CHECKED_AT = Date.UTC(2026, 11, 5, 5, 5, 0);

test('마지막 확인 시각은 한국 시간으로 쓴다', () => {
  assert.equal(formatCheckedTime(CHECKED_AT), '오후 2:05');
});

test('자동 확인 중이면 안내와 마지막 확인 시각을 보인다', () => {
  assert.equal(
    orderDeliveryWatchNote({ watching: true, isStaleRead: false, checkedAt: CHECKED_AT }),
    `${ORDER_DELIVERY_WATCH_NOTICE} 마지막 확인 오후 2:05`,
  );
});

test('자동 확인 대상이 아니거나 오래된 읽기거나 아직 읽지 못했으면 안내하지 않는다', () => {
  assert.equal(
    orderDeliveryWatchNote({ watching: false, isStaleRead: false, checkedAt: CHECKED_AT }),
    null,
  );
  assert.equal(
    orderDeliveryWatchNote({ watching: true, isStaleRead: true, checkedAt: CHECKED_AT }),
    null,
  );
  assert.equal(
    orderDeliveryWatchNote({ watching: true, isStaleRead: false, checkedAt: null }),
    null,
  );
  assert.equal(
    orderDeliveryWatchNote({ watching: true, isStaleRead: false, checkedAt: Number.NaN }),
    null,
  );
});
