import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { WEATHER_DELAY_NOTICE } from '../../../../lib/purchase-notices.ts';

const panelSource = await readFile(new URL('./RoundPurchasePanel.tsx', import.meta.url), 'utf8');
const pageSource = await readFile(new URL('../ProductDetailClient.tsx', import.meta.url), 'utf8');
const detailSource = await readFile(new URL('./RoundProductDetail.tsx', import.meta.url), 'utf8');

test('회차 가격은 상품 원본 가격이 아니라 SaleRoundItem.roundPrice를 사용한다', () => {
  assert.match(panelSource, /price=\{item\.roundPrice\}/);
  assert.doesNotMatch(panelSource, /product\.price/);
});

test('주문 마감은 회차 schedule.orderCloseAt을 Asia\\/Seoul 기준 공통 표기로 보여주고 마감 뒤에는 "까지"를 붙이지 않는다', async () => {
  const labelSource = await readFile(
    new URL('../../../../lib/round-schedule-label.ts', import.meta.url),
    'utf8',
  );
  const stepSource = await readFile(
    new URL('../../../../lib/round-close-step.ts', import.meta.url),
    'utf8',
  );
  // 마감 줄은 공용 판정(isRoundOrderClosed)·표기를 쓰는 roundOrderCloseStep으로 그린다.
  assert.match(panelSource, /import \{ roundOrderCloseStep \} from '@\/lib\/round-close-step'/);
  assert.match(panelSource, /roundOrderCloseStep\(round, now\)/);
  assert.match(stepSource, /formatOrderCloseLabel\(closeAt\)/);
  assert.match(stepSource, /isRoundOrderClosed\(round, nowMillis\)/);
  assert.match(labelSource, /timeZone: 'Asia\/Seoul'/);
  // 마감이 지난 회차에도 "~까지"를 붙이던 직접 호출은 다시 쓰지 않는다.
  assert.doesNotMatch(panelSource, /formatOrderCloseLabel/);
});

test('주문 시작 전 회차는 판매 예정 제목과 주문 시작 시각을 보여준다', () => {
  assert.match(panelSource, /round\.status === 'SCHEDULED'/);
  assert.match(panelSource, /판매 예정 회차/);
  assert.match(panelSource, /주문 시작/);
  assert.match(panelSource, /round\.schedule\.orderOpenAt/);
});

test('이천 직접배송과 화요일 배송 및 기상 연기 원칙을 명확히 고지한다', () => {
  assert.match(panelSource, /경기도 이천시 직접배송/);
  // 배송 약속은 회차 도착 시각에서 만들고, 읽지 못할 때만 "화요일 오전 9시까지"(round-schedule-label 고정 문구, 2026-11-26).
  assert.match(panelSource, /formatRoundDeliveryPromise\(deliveryEndAt\)/);
  assert.match(panelSource, /기상 상황에 따른 배송 연기/);
  // 글은 결제 화면과 함께 쓴다(lib/purchase-notices). 추위·더위로도 미룰 수 있다.
  assert.match(panelSource, /\{WEATHER_DELAY_NOTICE\}/);
  assert.match(WEATHER_DELAY_NOTICE, /재배송비 없이 새 배송 일정/);
});

test('청약철회 제한 조건과 계약 불이행 예외를 함께 고지한다', () => {
  assert.match(panelSource, /청약철회 제한/);
  assert.match(panelSource, /주문 마감 후/);
  assert.match(panelSource, /상품 가치가 현저히 감소/);
  assert.match(panelSource, /표시·광고 또는 계약 내용과 다르게 이행된 경우/);
  // 경매 직후 신선도가 상품 가치라 수령 후 단순 변심 반품은 받지 않는다(2026-11-08 사용자 결정).
  assert.match(panelSource, /단순\s+변심에\s+의한\s+교환·반품\(청약철회\)은\s+할\s+수\s+없습니다/);
  // 불량·오배송 등 법정 청약철회 기간(전자상거래법 제17조 제3항)은 줄이지 않는다.
  assert.match(panelSource, /받은\s+날부터\s+3개월\(그\s+사실을\s+안\s+날부터\s+30일\)/);
  assert.match(panelSource, /판매자\s+부담으로\s+교환·반품/);
});

test('현재와 마감 상태를 구분하고 구매 불가 상태를 구매 가능으로 표시하지 않는다', () => {
  assert.match(panelSource, /state === 'closed'/);
  // 구매할 수 있으면 상태 글자를 붙이지 않고, 구매할 수 없을 때만 이유를 도착일 앞에 붙인다.
  assert.match(panelSource, /const statusLabel = isPurchasable\s*\?\s*null/);
  assert.match(panelSource, /closed\s*\?\s*'판매 마감'/);
  assert.match(panelSource, /data-round-purchasable=\{isPurchasable\}/);
});

test('수량이 찬 현재 회차 상품은 판매 마감이 아니라 품절로 표시한다', async () => {
  assert.match(panelSource, /state: RoundProductState;/);
  assert.match(panelSource, /const soldOut = state === 'sold_out'/);
  assert.match(panelSource, /soldOut\s*\?\s*'품절'/);
  // 품절은 회차가 끝난 것이 아니므로 제목은 현재·예정 회차 문구를 유지한다.
  assert.match(panelSource, /const notOpenYet = !closed && round\.status === 'SCHEDULED'/);
  // 상태·구매 가능 판정은 공용 순수 함수(lib/round-product-state)로 옮겼다. 동작은 그 단위 테스트가 고정한다.
  const stateSource = await readFile(
    new URL('../../../../lib/round-product-state.ts', import.meta.url),
    'utf8',
  );
  assert.match(
    pageSource,
    /return \{ round, item, \.\.\.resolveRoundProductAvailability\(round, item, Date\.now\(\)\) \};/,
  );
  assert.match(stateSource, /const isSoldOut = isCurrentRound && item\.status === 'SOLD_OUT'/);
  assert.match(
    stateSource,
    /state: isCurrentRound && isCurrentItem \? 'current' : isSoldOut \? 'sold_out' : 'closed'/,
  );
  // 판매 중(OPEN)이어도 주문 마감 시각이 지나면 구매할 수 없다(장바구니와 같은 isRoundOrderClosed).
  assert.match(
    stateSource,
    /const isOpenForOrder = round\.status === 'OPEN' && !isRoundOrderClosed\(round, nowMillis\)/,
  );
  assert.match(stateSource, /isPurchasable: isOpenForOrder && isCurrentItem/);
});

test('상품 상세은 Task 4.8이 검증한 회차 상품 구조를 패널에 그대로 전달한다', () => {
  assert.match(
    detailSource,
    /<RoundPurchasePanel\s+round=\{round\}\s+item=\{item\}\s+state=\{state\}\s+isPurchasable=\{isPurchasable\}/,
  );
  assert.match(detailSource, /<RoundScheduleSteps round=\{round\} state=\{state\} \/>/);
  assert.match(detailSource, /schedule=\{round\.schedule\}/);
});

test('상세 첫 화면은 명조 34px 이름 아래에 가격과 도착일을 한 줄로 쓴다', () => {
  assert.match(panelSource, /text-\[34px\]/);
  assert.match(panelSource, /fontFamily: 'var\(--font-title\)'/);
  assert.match(panelSource, /formatRoundDay\(deliveryEndAt\)/);
  assert.match(panelSource, /return '화요일 오전 9시까지 문 앞 도착'/);
  // 도착 시각이 지난 회차는 앞으로 올 일로 읽히지 않게 "배송일"로 쓴다.
  assert.match(panelSource, /isRoundDelivered\(deliveryEndAt, nowMillis\)\) return `배송일/);
  // 배송 지역과 회차 가격 안내는 주문을 받는 회차의 버튼 위에 둔다. 배송 지역은 아래 고지에도 있다.
  assert.match(
    panelSource,
    /\{!closed && !notOpenYet && !full && \([\s\S]*?경기도 이천시 직접 배송이에요\. 결제는 이 회차 가격으로/,
  );
  assert.equal(panelSource.match(/경기도 이천시 직접\s?배송/g).length, 3);
  // 제목 위 상태 태그·회차 이름 라벨은 두지 않는다.
  assert.doesNotMatch(panelSource, /round\.name/);
});

// 2026-11-26 사용자 결정: 상품 상세 필수 고지도 회차의 실제 도착 시각을 쓴다.
test('상품 상세 필수 고지는 회차 도착 시각으로 배송 약속을 쓴다', () => {
  assert.match(panelSource, /export function RoundPurchaseNotices\(\{ deliveryEndAt \}/);
  assert.match(
    panelSource,
    /직접배송만 제공하며, \$\{formatRoundDeliveryPromise\(deliveryEndAt\)\}합니다\./,
  );
  assert.doesNotMatch(panelSource, /제공하며, 화요일 오전 9시까지/);
});
