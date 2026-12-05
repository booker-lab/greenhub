import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./order-support.ts', import.meta.url), 'utf8');
const loaded = { exports: {} };
new Function(
  'module',
  'exports',
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
)(loaded, loaded.exports);
const {
  ORDER_NUMBER_COPIED_MESSAGE,
  ORDER_NUMBER_COPY_FAILED_MESSAGE,
  copyOrderNumber,
  kakaoChannelChatUrl,
  orderSupportClipboardText,
} = loaded.exports;

test('카카오톡 채널 홈 주소에서 1:1 상담 창 주소를 만든다', () => {
  assert.equal(
    kakaoChannelChatUrl('https://pf.kakao.com/_vGfjX'),
    'https://pf.kakao.com/_vGfjX/chat',
  );
  assert.equal(
    kakaoChannelChatUrl('https://pf.kakao.com/_vGfjX/'),
    'https://pf.kakao.com/_vGfjX/chat',
  );
});

test('주문번호를 "주문번호 …" 한 줄로 복사하고 결과 문구를 돌려준다', async () => {
  const written = [];
  const message = await copyOrderNumber(
    { writeText: async (text) => written.push(text) },
    '20261107-194105',
  );
  assert.deepEqual(written, ['주문번호 20261107-194105']);
  assert.equal(message, ORDER_NUMBER_COPIED_MESSAGE);
  assert.equal(orderSupportClipboardText('A'), '주문번호 A');
});

test('복사할 수 없거나 브라우저가 거절하면 던지지 않고 직접 적으라고 안내한다', async () => {
  assert.equal(await copyOrderNumber(undefined, '1'), ORDER_NUMBER_COPY_FAILED_MESSAGE);
  assert.equal(
    await copyOrderNumber(
      {
        writeText: async () => {
          throw new Error('NotAllowedError');
        },
      },
      '1',
    ),
    ORDER_NUMBER_COPY_FAILED_MESSAGE,
  );
});
