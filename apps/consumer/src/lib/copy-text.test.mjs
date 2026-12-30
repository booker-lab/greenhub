import assert from 'node:assert/strict';
import test from 'node:test';
import { copyText } from './copy-text.ts';

test('클립보드가 되면 그것만 쓴다', async () => {
  const written = [];
  let legacy = 0;
  const copied = await copyText('주소', {
    clipboard: { writeText: async (text) => void written.push(text) },
    legacyCopy: () => {
      legacy += 1;
      return true;
    },
  });
  assert.equal(copied, true);
  assert.deepEqual(written, ['주소']);
  assert.equal(legacy, 0);
});

test('앱 안 브라우저가 클립보드를 막거나 없으면 예전 방식으로 복사한다', async () => {
  const refused = { writeText: async () => Promise.reject(new Error('NotAllowedError')) };
  for (const clipboard of [refused, undefined]) {
    assert.equal(await copyText('주소', { clipboard, legacyCopy: () => true }), true);
    assert.equal(await copyText('주소', { clipboard, legacyCopy: () => false }), false);
  }
});

test('예전 방식이 던져도 실패로만 알린다', async () => {
  const copied = await copyText('주소', {
    clipboard: undefined,
    legacyCopy: () => {
      throw new Error('blocked');
    },
  });
  assert.equal(copied, false);
});
