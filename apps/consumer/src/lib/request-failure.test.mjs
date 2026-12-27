import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const { SESSION_RECHECK_MESSAGE, settleRequestFailure } =
  createSourceLoader()('@/lib/request-failure');

function settle(failure) {
  let reads = 0;
  const text = settleRequestFailure({
    message: '고정 문구',
    reread: () => {
      reads += 1;
    },
    ...failure,
  });
  return { text, reads };
}

test('거절은 고정 문구를 보이고 다시 읽는다', () => {
  for (const httpStatus of [400, 403, 404, 409, 429, 500]) {
    assert.deepEqual(settle({ httpStatus }), { text: '고정 문구', reads: 1 }, String(httpStatus));
  }
});

test('로그인 확인이 필요하면 그렇게 알리고, 끝난 토큰으로 다시 읽지 않는다', () => {
  assert.equal(
    SESSION_RECHECK_MESSAGE,
    '로그인을 다시 확인하고 있어요. 잠시 뒤 다시 눌러 주세요.',
  );
  assert.deepEqual(settle({ httpStatus: 401 }), { text: SESSION_RECHECK_MESSAGE, reads: 0 });
});

test('연결이 끊기면 연결 안내를, 모르는 오류면 고정 문구를 보이고 다시 읽는다', () => {
  for (const raw of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch']) {
    assert.deepEqual(settle({ error: new TypeError(raw) }), {
      text: '연결이 불안정해요. 잠시 후 다시 시도해 주세요.',
      reads: 1,
    });
  }
  assert.deepEqual(settle({ error: new Error('unknown') }), { text: '고정 문구', reads: 1 });
});
