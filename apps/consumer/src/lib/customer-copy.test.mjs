import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const load = createSourceLoader();
const { addedToCartMessage } = load('@/lib/korean-particle');
const { createReview } = load('@/lib/benchmark-api');
const { checkoutErrorText, isRoundCapacityMessage } = load('@/lib/checkout-round-closed');
const { formatRoundTime } = load('@/lib/round-schedule-label');

const RETRY = '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';

test('담았다는 안내는 상품 이름의 끝소리에 맞는 조사를 쓴다', () => {
  assert.equal(addedToCartMessage('만천홍'), '만천홍을 담았어요');
  assert.equal(addedToCartMessage('오렌지 글로우'), '오렌지 글로우를 담았어요');
  assert.equal(addedToCartMessage('V3'), 'V3를 담았어요');
  assert.equal(addedToCartMessage('K9'), 'K9을 담았어요');
  assert.equal(addedToCartMessage('Big Lip'), 'Big Lip, 장바구니에 담았어요');
  assert.equal(addedToCartMessage(' '), '장바구니에 담았어요');
});

test('후기·문의 실패 안내에 영어 원문, 상태 번호, 내부 말을 내지 않는다', async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const messageOf = async (status, body) => {
    globalThis.fetch = async () => ({ ok: false, status, json: async () => body });
    return createReview('order-1', 'token', {}).then(
      () => assert.fail('실패해야 한다'),
      (error) => error.message,
    );
  };
  assert.equal(await messageOf(500, { message: 'Internal server error' }), RETRY);
  assert.equal(await messageOf(400, { message: ['rating must be an integer number'] }), RETRY);
  assert.equal(await messageOf(400, { message: '후기 식별자 형식이 올바르지 않습니다.' }), RETRY);
  assert.equal(await messageOf(502, null), RETRY);
  assert.equal(
    await messageOf(401, { message: '유효하지 않은 인증 토큰입니다.' }),
    '로그인을 다시 확인하고 있어요. 잠시 뒤 다시 눌러 주세요.',
  );
  const guide = '후기는 다섯 글자 이상 적어 주세요.';
  assert.equal(await messageOf(400, { message: [guide] }), guide);
});

test('자리나 수량이 모자란 거절은 마감이라고 하지 않고 할 일을 알린다', () => {
  for (const message of [
    '회차 상품 수량이 마감되었습니다.',
    '이번 회차 상품 수량 한도가 마감되었습니다.',
    '이번 회차 배송지 한도가 마감되었습니다.',
  ]) {
    assert.equal(isRoundCapacityMessage(message), true);
    assert.doesNotMatch(checkoutErrorText(message), /마감|한도|니다/);
    assert.match(checkoutErrorText(message), /주세요\.$|수 있어요\.$/);
  }
  assert.equal(checkoutErrorText('결제를 취소했어요.'), '결제를 취소했어요.');
});

test('결제 화면은 거절 글을 손님 글로 바꿔 그린다', async () => {
  const form = await readFile(
    new URL('../app/checkout/_components/CheckoutForm.tsx', import.meta.url),
    'utf8',
  );
  assert.match(form, /\{checkoutErrorText\(error\.message\)\}/);
});

test('모르는 알림 종류는 코드 대신 "새 알림"으로 보인다', async () => {
  const source = await readFile(
    new URL('../app/mypage/notifications/_client.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /TEMPLATE_LABELS\[notification\.templateCode\] \?\? DEFAULT_LABEL/);
  assert.match(source, /const DEFAULT_LABEL = '새 알림';/);
});

test('배송 보류의 다음 연락·다음 배송 시각은 회차 일정과 같은 모양이다', async () => {
  const source = await readFile(
    new URL('../app/mypage/orders/[id]/_client.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /다음 연락: \{formatRoundTime\(detail\.deliveryHold\.nextContactAt\)\}/);
  assert.match(source, /\{nextDeliveryLine\}: \{formatRoundTime\(detail\.deliveryHold\.nextDeliveryAt\)\}/);
  assert.equal(formatRoundTime('2027-01-27T00:00:00.000Z'), '1월 27일(수) 오전 9시');
  assert.equal(formatRoundTime('2027-01-26T15:00:00.000Z'), '1월 26일(화) 밤 12시');
});

test('카카오톡 채널 안내는 메시지를 보내 준다고 말하지 않고, 글을 한곳에서만 쓴다', async () => {
  const copy = Object.values(load('@/lib/kakao-channel-copy'));
  for (const text of copy) assert.doesNotMatch(text, /알려|보내|받아|알림/, text);
  for (const file of [
    '../components/benchmark/KakaoChannelCta.tsx',
    '../components/benchmark/OrderSuccessGuide.tsx',
    '../app/mypage/wishlist/page.tsx',
    '../app/products/[id]/_components/RoundDirectProductActions.tsx',
  ]) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /(?:title|description)\s*=\s*\{?['"][^'"]*(?:카카오톡|채널)/, file);
  }
});
