import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const actionsSource = await readFile(new URL('./ProductActions.tsx', import.meta.url), 'utf8');
const roundSource = await readFile(
  new URL('./RoundDirectProductActions.tsx', import.meta.url),
  'utf8',
);
const legacySource = await readFile(new URL('./LegacyProductActions.tsx', import.meta.url), 'utf8');
const ctaSource = await readFile(
  new URL('../../../../components/ProductCTABar.tsx', import.meta.url),
  'utf8',
);
const pageSource = await readFile(new URL('../ProductDetailClient.tsx', import.meta.url), 'utf8');
const detailSource = await readFile(new URL('./RoundProductDetail.tsx', import.meta.url), 'utf8');
const buyBarSource = await readFile(new URL('./RoundBuyBar.tsx', import.meta.url), 'utf8');
const sellerInfoSource = await readFile(new URL('./RoundSellerInfo.tsx', import.meta.url), 'utf8');
const quickAddSource = await readFile(
  new URL('../../../../lib/round-quick-add.ts', import.meta.url),
  'utf8',
);

test('상품 상세은 검증한 회차 구매 계약을 ProductActions에 전달하고 legacy 호출을 보존한다', () => {
  assert.match(
    detailSource,
    /<ProductActions\s+product=\{product\}\s+roundProduct=\{roundProduct\}\s+\/>/s,
  );
  assert.match(pageSource, /<ProductActions product=\{product\} \/>/);
  assert.doesNotMatch(actionsSource, /useSaleRounds/);
});

test('round_direct와 legacy 구매 동작은 명시적인 별도 구성요소로 분리한다', () => {
  assert.match(actionsSource, /roundProduct \?/);
  assert.match(actionsSource, /<RoundDirectProductActions/);
  assert.match(actionsSource, /<LegacyProductActions/);
  assert.match(roundSource, /function RoundDirectProductActions/);
  assert.match(legacySource, /function LegacyProductActions/);
  assert.match(legacySource, /DeliveryDatePicker/);
  assert.match(legacySource, /useGroupProduct/);
  assert.match(legacySource, /\['direct', 'hub', 'parcel'\]/);
});

test('round_direct는 회차 가격과 직배송만 사용하고 legacy 선택 UI를 렌더링하지 않는다', () => {
  assert.match(roundSource, /roundProduct\.item\.roundPrice/);
  assert.match(roundSource, /deliveryMethod: 'direct'/);
  assert.doesNotMatch(roundSource, /deliveryLabels|DeliveryDatePicker|useGroupProduct/);
  assert.doesNotMatch(roundSource, /groupConsent|공동구매|택배|거점 픽업|배송 희망일/);
});

test('round_direct는 isPurchasable이 거짓이면 두 구매 동작을 모두 비활성화한다', () => {
  assert.match(roundSource, /canBuy=\{roundProduct\.isPurchasable\}/);
  assert.match(roundSource, /canAddToCart=\{roundProduct\.isPurchasable\}/);
  // 살 수 있으면 총 금액과 "바로 구매", 살 수 없으면 이유(품절·주문 시작 전·마감)를 주 버튼에 쓴다.
  assert.match(roundSource, /<RoundBuyBar/);
  assert.match(
    buyBarSource,
    /\{canBuy \? `\$\{totalAmount\.toLocaleString\(\)\}원 바로 구매` : unavailableLabel\}/,
  );
  assert.match(buyBarSource, />\s*장바구니\s*<\/Button>/);
  assert.match(roundSource, /const soldOut = roundProduct\.state === 'sold_out'/);
  assert.match(
    roundSource,
    /unavailableLabel=\{soldOut \? '품절' : notOpenYet \? '주문 시작 전' : '주문 마감'\}/,
  );
  for (const bar of [buyBarSource, ctaSource]) {
    assert.match(bar, /disabled=\{!canAddToCart\}/);
    assert.match(bar, /disabled=\{!canBuy\}/);
  }
});

test('round_direct는 검증된 회차 장바구니 계약만 저장하고 후속 결제 계약은 선행하지 않는다', () => {
  assert.match(roundSource, /roundId:\s*roundProduct\.item\.roundId/);
  assert.match(roundSource, /roundItemId:\s*roundProduct\.item\.id/);
  assert.match(roundSource, /roundPrice:\s*roundProduct\.item\.roundPrice/);
  assert.match(roundSource, /if \(!result\.ok\)/);
  // 담기 실패 사유별 문구는 홈 바로 담기와 같은 공통 함수가 소유한다.
  assert.match(roundSource, /cartAddFailureMessage\(result\.reason\)/);
  assert.match(quickAddSource, /reason === 'different_round'/);
  assert.doesNotMatch(roundSource, /schemaVersion\s*:/);
  assert.doesNotMatch(roundSource, /acquisition\s*:/);
});

test('round_direct 바로 구매는 단일 회차 스냅샷을 저장하고 회차 checkout을 사용한다', () => {
  const start = roundSource.indexOf('function handleBuyNow');
  const end = roundSource.indexOf('\n  return (', start);
  const buyNowSource = roundSource.slice(start, end);

  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  assert.match(buyNowSource, /sessionStorage\.setItem\('checkout_cart'/);
  assert.match(buyNowSource, /JSON\.stringify\(\[checkoutItem\]\)/);
  assert.match(buyNowSource, /roundId:\s*roundProduct\.item\.roundId/);
  assert.match(buyNowSource, /roundItemId:\s*roundProduct\.item\.id/);
  assert.match(buyNowSource, /roundPrice:\s*roundProduct\.item\.roundPrice/);
  assert.match(buyNowSource, /const checkoutUrl = '\/checkout\?from=cart'/);
  assert.match(buyNowSource, /catch/);
  assert.match(buyNowSource, /setCartError/);
  assert.doesNotMatch(buyNowSource, /addItem\(/);
  assert.doesNotMatch(buyNowSource, /\/checkout\?\$\{parameters/);
});

test('legacy와 round_direct 판매자 연락처는 공개 사업자 주소와 전화번호를 사용한다', () => {
  for (const source of [legacySource, sellerInfoSource]) {
    assert.match(source, /PUBLIC_BUSINESS_INFO\.address/);
    assert.match(source, /PUBLIC_BUSINESS_INFO\.phone/);
    assert.doesNotMatch(source, /store\.address/);
    assert.doesNotMatch(source, /store\.phone/);
    assert.doesNotMatch(source, /store\.ceoName/);
  }
});

test('하단 고정 바는 한 줄이고 살 수 있을 때 총 금액을 주 버튼 글자 앞에 넣는다', async () => {
  const imagesSource = await readFile(new URL('./ProductImages.tsx', import.meta.url), 'utf8');
  assert.match(
    ctaSource,
    /const primaryLabel = canBuy && !isUnavailable \? `\$\{totalAmount\.toLocaleString\(\)\}원 \$\{ctaLabel\}` : ctaLabel;/,
  );
  assert.doesNotMatch(ctaSource, /총 금액<|borderTop/);
  // 그림자 값은 토큰(--bar-shadow, 밝음 0 -4px 16px rgba(17,17,17,0.06) · 어둠 위쪽 1px 선)이다.
  assert.match(ctaSource, /boxShadow: 'var\(--bar-shadow\)'/);
  // 사진 장수는 사진 아래 점(버튼)으로 보여 주고 썸네일 줄은 두지 않는다.
  assert.match(imagesSource, /aria-label=\{`\$\{i \+ 1\}번째 사진 보기`\}/);
  assert.doesNotMatch(imagesSource, /썸네일/);
});
