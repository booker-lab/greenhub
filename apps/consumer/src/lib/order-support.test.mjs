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
  ORDER_DEFECT_NOTICE_BODY,
  ORDER_DEFECT_NOTICE_TITLE,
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

test('하자 반품 안내는 결제·상품 화면 법정 고지와 같은 기간을 쓰고 카카오톡 사진 접수를 안내한다', async () => {
  assert.equal(ORDER_DEFECT_NOTICE_TITLE, '상품에 문제가 있나요?');
  assert.match(
    ORDER_DEFECT_NOTICE_BODY,
    /받은 날부터 3개월\(그 사실을 안 날부터 30일\) 이내에 판매자 부담으로 교환·반품/,
  );
  assert.match(ORDER_DEFECT_NOTICE_BODY, /상품 사진과 주문번호를 카카오톡으로/);
  // 결제 화면 고지와 기간 문구가 어긋나지 않는다.
  const checkout = await readFile(
    new URL('../app/checkout/_components/CheckoutForm.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    checkout.replace(/\s+/g, ' '),
    /받은 날부터 3개월\(그 사실을 안 날부터 30일\) 이내에 판매자 부담으로 교환·반품/,
  );
});
