import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { randomUuid } = createSourceLoader()('@/lib/random-uuid');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('randomUUID가 없는 화면(https가 아니거나 오래된 브라우저)에서도 겹치지 않는 UUID를 만든다', () => {
  const own = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined });
  try {
    const ids = Array.from({ length: 200 }, randomUuid);
    for (const id of ids) assert.match(id, UUID_V4);
    assert.equal(new Set(ids).size, ids.length);
  } finally {
    if (own) Object.defineProperty(crypto, 'randomUUID', own);
    else delete crypto.randomUUID;
  }
  assert.match(randomUuid(), UUID_V4);
});
