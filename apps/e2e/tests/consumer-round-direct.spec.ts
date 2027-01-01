import { expect, test as base, type Page } from '@playwright/test';
import {
  installPortOneBrowserStub,
  installRoundDirectCart,
  roundDirectFixture,
  type RoundDirectFixture,
} from './_helpers/round-direct';
import { orderCommandsSettleTimeout } from './_helpers/order-command-timeout';
import { resolveE2ETargetUrl } from './_helpers/target-url';

const BASE = resolveE2ETargetUrl('consumer');

// 상품 상세 아래쪽 '장바구니' 담기 버튼. 상단 바 장바구니 아이콘도 이름이 '장바구니'(aria-label)라
// 이름으로는 둘이 걸리므로, 글자가 '장바구니'인 버튼으로 찾는다.
const addToCartButton = (page: Page) => page.getByRole('button').filter({ hasText: /^장바구니$/ });

type RoundDirectConsumerFixtures = {
  roundDirect: RoundDirectFixture;
  providerEgressGuard: void;
};

const test = base.extend<RoundDirectConsumerFixtures>({
  roundDirect: async ({}, use, testInfo) => {
    await use(roundDirectFixture(testInfo));
  },
  storageState: async ({ roundDirect }, use) => {
    await use(roundDirect.statePath);
  },
  providerEgressGuard: [
    async ({ page }, use) => {
      const provider = await installPortOneBrowserStub(page);
      await use();
      provider.assertNoProviderEgress();
    },
    { auto: true },
  ],
});

test.describe('Consumer 회차 직배송 공개 화면 계약', () => {
  test('홈은 현재 회차와 주문 마감, 회차 도착일 배송 약속을 표시한다', async ({ page, roundDirect }) => {
    await page.goto(`${BASE}/?storeId=${encodeURIComponent(roundDirect.storeId)}`);

    await expect(page.getByRole('heading', { name: /이번 주 판매/ })).toBeVisible();
    await expect(page.getByText(/주문 마감/)).toBeVisible();
    // 문구는 회차 도착 시각(시드: 실행일 + 3일 18시)에서 만들어지므로 날짜·시각 형식만 본다.
    await expect(
      page.getByText(
        /\d+월 \d+일\([일월화수목금토]\) (오전|오후|밤) \d+시( \d+분)?까지 문 앞 배송/,
      ),
    ).toBeVisible();
  });

  test('홈은 현재·지난 회차 상품만 노출하고 공동구매 진입을 숨긴다', async ({ page, roundDirect }) => {
    await page.goto(`${BASE}/?storeId=${encodeURIComponent(roundDirect.storeId)}`);

    await expect(page.getByRole('link', { name: /지난 회차/ }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /공동구매/ })).toHaveCount(0);
    await expect(page.getByText(/거점 픽업|택배/)).toHaveCount(0);
  });

  test('상품 상세은 회차 가격과 마감, 경기 이천 직접배송 고지를 표시한다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/products/${roundDirect.productId}?round=${roundDirect.openRoundId}`,
    );

    await expect(page.getByText(/회차 가격/).first()).toBeVisible();
    await expect(page.getByText('주문 마감', { exact: true })).toBeVisible();
    await expect(page.getByText(/경기 이천 직접배송/)).toBeVisible();
    await expect(page.getByText('청약철회 제한 안내', { exact: true })).toBeVisible();
  });

  test('상품 상세은 배송 방식·날짜·공동구매 선택 없이 회차 구매 동작만 제공한다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/products/${roundDirect.productId}?round=${roundDirect.openRoundId}`,
    );

    // 회차를 다 불러온 뒤에 본다. 불러오는 동안에는 아래 '없음' 확인이 내용을 보지 않고 통과한다.
    await expect(page.locator('section[data-round-state="current"]')).toBeVisible();
    await expect(page.getByText(/배송 방법/)).toHaveCount(0);
    await expect(page.getByText(/배송 희망일/)).toHaveCount(0);
    await expect(page.getByText(/공동구매/)).toHaveCount(0);
    await expect(addToCartButton(page)).toBeVisible();
    await expect(page.getByRole('button', { name: /바로 구매/ })).toBeVisible();
  });

  test('상품별 한도가 찬 회차 상품은 품절로 보이고 담거나 살 수 없다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/products/${roundDirect.soldOutProductId}?round=${roundDirect.openRoundId}`,
    );

    await expect(page.locator('section[data-round-state="sold_out"]')).toBeVisible();
    await expect(page.getByRole('button', { name: '품절', exact: true })).toBeDisabled();
    await expect(addToCartButton(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: /바로 구매/ })).toHaveCount(0);
  });
});

test.describe('Consumer 회차 직배송 인증 화면 계약', () => {
  test.beforeEach(async ({ page, roundDirect }) => {
    await installRoundDirectCart(page, roundDirect);
  });

  test('장바구니는 같은 회차 식별자의 상품만 한 주문으로 묶고 회차 가격을 표시한다', async ({
    page,
  }) => {
    await page.goto(`${BASE}/cart`);

    await expect(page.getByText(/이번 주 판매/)).toBeVisible();
    // 결제 버튼에도 '한 번에 결제'가 있어 안내 문장 하나만 집어 확인한다(#826 C-19 고객 문구).
    await expect(page.getByText('이번 회차 상품을 한 번에 결제해요.')).toBeVisible();
    await expect(page.getByText(/회차 가격/).first()).toBeVisible();
    // 안내 문장에도 '한 번에 결제'가 있어 서버 확인이 끝나면 버튼과 두 곳이 잡힌다. 결제 버튼으로 확인한다.
    await expect(page.getByRole('button', { name: /한 번에 결제/ })).toBeVisible();
    await expect(page.getByText(/다른 회차 상품/)).toHaveCount(0);
  });

  test('장바구니는 변경·마감 상품을 남겨 알리고 결제 대상에서 뺀다', async ({
    page,
    roundDirect,
  }) => {
    await installRoundDirectCart(page, roundDirect, 'changed-and-closed');
    await page.goto(`${BASE}/cart`);

    await expect(page.getByText(/가격이 바뀌었어요/)).toBeVisible();
    await expect(page.getByText(/판매가 마감/)).toBeVisible();
    await expect(page.getByText(/결제 대상에서 빠(졌|져)요/).first()).toBeVisible();
  });

  test('결제는 여러 회차 상품을 한 주문 요약과 한 번의 결제로 표시한다', async ({ page }) => {
    await page.goto(`${BASE}/checkout?from=cart`);

    await expect(page.getByText('주문 정보', { exact: true })).toBeVisible();
    await expect(page.getByText(/총 .*개 상품/)).toBeVisible();
    await expect(page.getByRole('button', { name: /결제하기/ })).toHaveCount(1);
  });

  test('결제는 배송 연락처와 이천 주소·필수 고지만 노출하고 마케팅 동의는 노출하지 않는다', async ({
    page,
  }) => {
    await page.goto(`${BASE}/checkout?from=cart`);

    await expect(page.getByLabel(/배송 연락처/)).toBeVisible();
    await expect(page.getByText(/이천시 배송 가능 주소/)).toBeVisible();
    await expect(page.getByText(/필수 고지/)).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /마케팅 정보 수신/ })).toHaveCount(0);
  });

  test('결제는 계정의 기본 배송지와 전화번호로 빈 칸을 채운다', async ({ page }) => {
    // 계정 응답에 기본 배송지·전화번호를 더한다. 저장·조회 자체는 API 단위 테스트가 맡고,
    // 여기서는 결제 화면이 그 값으로 빈 칸만 채우는지 본다.
    await page.route('**/auth/me', async (route) => {
      const response = await route.fetch();
      const profile = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: {
          ...profile,
          phone: '010-2345-6789',
          savedAddresses: [
            {
              id: 'e2e-default-address',
              address: '경기도 이천시 중리천로 1',
              addressDetail: '2층',
              zipCode: '17379',
              isDefault: true,
            },
          ],
        },
      });
    });
    await page.goto(`${BASE}/checkout?from=cart`);

    await expect(page.getByLabel('이천시 배송 가능 주소')).toHaveValue('경기도 이천시 중리천로 1');
    await expect(page.getByPlaceholder('상세 주소')).toHaveValue('2층');
    await expect(page.getByLabel(/배송 연락처/)).toHaveValue('010-2345-6789');
  });

  test('결제 직전 재검증 변경은 사용자 재확인 없이는 결제를 진행하지 않는다', async ({
    page,
  }) => {
    await page.goto(`${BASE}/checkout?from=cart`);

    // 결제 직전 확인 체크는 필수이고, 상품 정보가 바뀌면 체크가 풀린다고 안내한다(#826 C-03).
    await expect(page.getByText(/정보가 바뀌면 체크가 풀려요/)).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: /주문 상품·수량·회차 가격을 확인했어요/ }),
    ).not.toBeChecked();
    await expect(page.getByRole('button', { name: /결제하기/ })).toBeDisabled();
  });

  test('배송 보류 주문 상세은 다중 상품과 재배송비 결제를 표시한다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/mypage/orders/${roundDirect.orderId('round-direct-order-held')}`,
    );

    await expect(page.getByRole('heading', { name: /주문 상세/ })).toBeVisible();
    await expect(page.getByText(/총 2개 상품/)).toBeVisible();
    await expect(page.getByRole('paragraph').filter({ hasText: /^배송 보류$/ })).toBeVisible();
    // 보류 안내는 사유 코드별 고정 문구다(C-28, lib/order-delivery-hold-notice.ts). 시드는 출입 실패·고객 책임·3,000원.
    await expect(page.getByText('출입이 어려워 배송하지 못했어요', { exact: true })).toBeVisible();
    await expect(page.getByText('재배송비 3,000원을 결제하면 다시 배송해요.', { exact: true })).toBeVisible();
    await expect(page.getByText('담당자 메모: 출입 정보 확인 필요', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '재배송비 결제 계속하기' })).toBeEnabled();
    await expect(page.getByRole('img', { name: /배송 완료 사진/ })).toHaveCount(0);
  });

  test('배송 완료 주문 상세은 완료 상태와 배송 사진을 표시한다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/mypage/orders/${roundDirect.orderId('round-direct-order-delivered')}`,
    );

    await expect(page.getByRole('paragraph').filter({ hasText: /^배송 완료$/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /배송 완료 사진/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /재배송비 결제/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /주문 취소/ })).toHaveCount(0);
  });

  test('주문 마감 전 활성 주문 상세만 주문 취소를 제공한다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/mypage/orders/${roundDirect.orderId('round-direct-order-accepted')}`,
    );

    // 결제가 끝나 접수된 주문(ACCEPTED)의 상태 이름은 '결제 완료'다(#826 C-08, lib/order-status.ts).
    await expect(page.getByRole('paragraph').filter({ hasText: /^결제 완료$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /주문 취소/ })).toBeVisible();
    await expect(page.getByText(/배송 보류/)).toHaveCount(0);
    await expect(page.getByRole('img', { name: /배송 완료 사진/ })).toHaveCount(0);
  });

  test('결제 시간이 지나 자동 취소된 주문 상세는 취소 사유를 한국어로 보여 준다', async ({
    page,
    roundDirect,
  }) => {
    await page.goto(
      `${BASE}/mypage/orders/${roundDirect.orderId('round-direct-order-cancelled-timeout')}`,
    );

    await expect(page.getByText('주문이 취소됐어요', { exact: true })).toBeVisible();
    await expect(page.getByText('사유: 결제 시간이 지나 주문이 자동으로 취소됐어요')).toBeVisible();
    await expect(page.getByText(/timeout/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /주문 취소/ })).toHaveCount(0);
  });

  test('주문하고 결제하면 완료 화면에서 확정되고 주문 상세에서 취소·환불까지 이어진다', async ({
    page,
  }) => {
    // 결제창과 결제 기관은 대역이고 주문 만들기·결제 확인·취소는 실제 화면과 API가 처리한다.
    await page.goto(`${BASE}/checkout?from=cart`);
    await page.getByRole('button', { name: /직접 입력하기/ }).click();
    await page.getByLabel('이천시 배송 가능 주소').fill('경기도 이천시 중리천로 1');
    await page.getByPlaceholder('상세 주소').fill('2층');
    await page.getByLabel(/배송 연락처/).fill('010-0000-0000');
    await page.getByRole('checkbox', { name: /주문 상품·수량·회차 가격을 확인했어요/ }).check();
    const payButton = page.getByRole('button', { name: /결제하기$/ });
    await expect(payButton).toBeEnabled();
    await payButton.click();

    // 시드에 같은 회차·같은 상품의 결제된 주문이 있어 새로 주문하기 전에 한 번 더 확인한다.
    const alreadyPaid = page.getByTestId('checkout-already-paid');
    await expect(alreadyPaid).toBeVisible();
    await alreadyPaid.getByRole('button', { name: '하나 더 결제하기' }).click();

    await page.waitForURL(/\/order\/success\?/);
    const orderId = new URL(page.url()).searchParams.get('orderId');
    expect(orderId).toMatch(/^[0-9a-f]{32}$/);

    // 완료 화면은 결제 확인을 몇 초 뒤에 요청하므로 명령 응답만큼 기다린다.
    await expect(page.getByRole('heading', { name: '주문이 완료됐어요' })).toBeVisible({
      timeout: orderCommandsSettleTimeout(),
    });
    await expect(page.getByRole('paragraph').filter({ hasText: /^결제 완료$/ })).toBeVisible();
    await expect(page.getByText('18,000원', { exact: true })).toBeVisible();

    await page.goto(`${BASE}/mypage/orders/${orderId}`);
    await page.getByRole('button', { name: '주문 취소', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('18,000원 · 결제한 수단', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: '주문 취소하기', exact: true }).click();

    await expect(page.getByText('주문이 취소됐어요', { exact: true })).toBeVisible({
      timeout: orderCommandsSettleTimeout(),
    });
    await expect(page.getByRole('button', { name: /주문 취소/ })).toHaveCount(0);
  });
});
