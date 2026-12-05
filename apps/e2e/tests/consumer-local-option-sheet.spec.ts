import { expect, type Locator, type Page, type Response, test } from '@playwright/test';
import {
  ADMIN_LOCAL_API_BASE,
  ADMIN_LOCAL_SELLER_BASE,
  assertLocalRuntimeReady,
  createLocalSeller,
  type DocData,
  deleteDocs,
  deleteLocalAdmin,
  findDocPaths,
  type LocalAdmin,
  loginLocalAdmin,
  newRunId,
  readDoc,
  seedDocs,
} from './_helpers/admin-local';
import { readConsumerFeatures } from './_helpers/consumer-features';

// 소비자 옵션 시트(option-sheet) — 실제 API + 에뮬레이터(pnpm dev:local)에서 이 spec 전용 가게·상품·회차로 본다.
// 재고에 연결된 선택지의 남은 수량·품절은 실제 공개 조회(GET /products/:id/option-availability)가 준 값이다.
// 판매자가 상품 수정 화면에서 선택지에 재고를 연결하면 손님 옵션 시트에 남은 수량이 보이는 것까지 잇는다.
// 새 상품 등록 화면에서 옵션 묶음을 만들고 재고를 연결해 등록하는 흐름도 본다(저장값·판매자 목록·공개 조회).
// 주문·결제는 하지 않는다(장바구니에 담기는 것까지). 운영·스테이징·원격 Preview에는 붙지 않는다.
//
// 실행: 옵션 시트와 비회원 장바구니가 켜진 빌드여야 한다(NEXT_PUBLIC_GREENHUB_FEATURES=all pnpm dev:local).
// 명령은 apps/e2e/README.md "소비자 로컬 E2E(옵션 시트)"에 있다. CONSUMER_LOCAL_E2E=1이 없으면 건너뛴다.
const CONSUMER_LOCAL_BASE = 'http://localhost:3001';
const REQUIRED_FEATURES = ['option-sheet', 'guest-cart'] as const;
const SKIP_REASON =
  'CONSUMER_LOCAL_E2E=1이 아니어서 건너뜀 — pnpm dev:local 스택에서만 실행한다(apps/e2e/README.md)';

const ROUND_PRICE = 12_000;
const POT_DELTA = 3_000;
const TOPPER_DELTA = 1_000;
// 재고 품목: 넣은 5개 중 결제 중 1·결제 완료 1 → 3개 남음. 넣은 2개가 모두 팔림 → 품절.
const LOW_STOCK = { stockQuantity: 5, reservedQuantity: 1, orderedQuantity: 1, remaining: 3 };

test.describe('소비자 로컬 — 옵션 시트', () => {
  test.skip(process.env.CONSUMER_LOCAL_E2E !== '1', SKIP_REASON);

  let seller: LocalAdmin | null = null;
  const created: string[] = [];
  const fx = {
    storeId: '',
    productId: '',
    roundId: '',
    productName: '',
    choiceIds: { pot: '', topper: '' },
    // 재고 연결 시험 전용 상품: 선택지가 아직 재고에 연결되지 않았다.
    link: { productId: '', productName: '', stockId: '' },
    // 새 상품 등록 시험이 화면에서 만드는 상품 이름.
    newProductName: '',
  };

  test.beforeAll(async ({ browser }) => {
    await assertLocalRuntimeReady();
    // 토글이 꺼진 빌드에서는 시트가 열리지 않아 엉뚱한 실패가 난다. 데이터를 만들기 전에 이유를 밝히고 멈춘다.
    const probe = await browser.newPage();
    try {
      const features = await readConsumerFeatures(probe, CONSUMER_LOCAL_BASE);
      const missing = REQUIRED_FEATURES.filter((key) => !features.isOn(key));
      if (missing.length > 0) {
        throw new Error(
          `소비자 로컬 빌드에 ${missing.join(', ')} 토글이 꺼져 있습니다 — NEXT_PUBLIC_GREENHUB_FEATURES=all pnpm dev:local로 띄우세요.`,
        );
      }
    } finally {
      await probe.close();
    }

    const runId = newRunId(test.info());
    const prefix = `e2e-opt-${runId}`;
    const storeId = `${prefix}-store`;
    seller = await createLocalSeller(runId, storeId);
    const sellerId = seller.id;
    const lowStockId = `${prefix}-pot-low`;
    const soldOutStockId = `${prefix}-pot-out`;
    fx.productId = `${prefix}-product`;
    fx.roundId = `${prefix}-round`;
    fx.productName = `옵션 호접란 ${runId}`;
    fx.choiceIds = { pot: `${prefix}-pot-print`, topper: `${prefix}-topper-congrats` };
    fx.storeId = storeId;
    fx.link = {
      productId: `${prefix}-product-link`,
      productName: `연결 호접란 ${runId}`,
      stockId: lowStockId,
    };
    fx.newProductName = `등록 호접란 ${runId}`;

    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const iso = (offset: number) => new Date(now + offset).toISOString();
    const stamps = { createdAt: iso(0), updatedAt: iso(0) };
    const stock = (id: string, name: string, counts: DocData) => ({
      path: `optionStocks/${id}`,
      data: { storeId, name, ...counts, ...stamps },
    });
    const docs: Array<{ path: string; data: DocData }> = [
      {
        path: `stores/${storeId}`,
        data: {
          id: storeId,
          ownerId: sellerId,
          name: `옵션농원 ${runId}`,
          salesMode: 'round_direct',
          isActive: true,
          status: 'ACTIVE',
          ...stamps,
        },
      },
      stock(lowStockId, '직접 출력 화분', {
        stockQuantity: LOW_STOCK.stockQuantity,
        reservedQuantity: LOW_STOCK.reservedQuantity,
        orderedQuantity: LOW_STOCK.orderedQuantity,
      }),
      stock(soldOutStockId, '금빛 화분', {
        stockQuantity: 2,
        reservedQuantity: 0,
        orderedQuantity: 2,
      }),
      {
        path: `products/${fx.productId}`,
        data: {
          id: fx.productId,
          storeId,
          sellerId,
          name: fx.productName,
          price: ROUND_PRICE,
          status: 'ACTIVE',
          isActive: true,
          stock: 300,
          // 개발 서버의 next/image는 허용하지 않은 호스트의 사진을 만나면 화면을 깨뜨린다. 사진 없이 기본 그림으로 본다.
          images: [],
          thumbnailUrl: null,
          options: [
            {
              id: `${prefix}-pot`,
              name: '화분',
              choices: [
                { id: `${prefix}-pot-basic`, label: '기본 화분', priceDelta: 0 },
                {
                  id: fx.choiceIds.pot,
                  label: '직접 출력 화분',
                  priceDelta: POT_DELTA,
                  stockId: lowStockId,
                },
                {
                  id: `${prefix}-pot-gold`,
                  label: '금빛 화분',
                  priceDelta: 5_000,
                  stockId: soldOutStockId,
                },
              ],
            },
            {
              id: `${prefix}-topper`,
              name: '축하 토퍼',
              choices: [
                { id: `${prefix}-topper-none`, label: '토퍼 없음', priceDelta: 0 },
                { id: fx.choiceIds.topper, label: '축하합니다', priceDelta: TOPPER_DELTA },
              ],
            },
          ],
          ...stamps,
        },
      },
      {
        path: `saleRounds/${fx.roundId}`,
        data: {
          id: fx.roundId,
          storeId,
          name: `E2E 옵션 회차 ${runId}`,
          status: 'OPEN',
          closeReason: null,
          cancellation: null,
          schedule: {
            orderOpenAt: iso(-day),
            orderCloseAt: iso(day),
            auctionAt: iso(day * 2),
            deliveryStartAt: iso(day * 3),
            deliveryEndAt: iso(day * 3 + 9 * 60 * 60 * 1000),
            timezone: 'Asia/Seoul',
          },
          deliveryRegion: {
            id: 'icheon',
            label: '경기도 이천시',
            province: '경기도',
            city: '이천시',
            enabled: true,
          },
          limits: { maxDeliveryAddresses: 100, maxItemQuantity: 300 },
          counters: {
            reservedDeliveryAddresses: 0,
            reservedItemQuantity: 0,
            orderedDeliveryAddresses: 0,
            orderedItemQuantity: 0,
            heldOrderCount: 0,
          },
          carrotLandingUrl: null,
          cancelledAt: null,
          completedAt: null,
          ...stamps,
        },
      },
      {
        path: `saleRoundItems/${fx.roundId}-item-1`,
        data: {
          id: `${fx.roundId}-item-1`,
          roundId: fx.roundId,
          storeId,
          productId: fx.productId,
          productNameSnapshot: fx.productName,
          productImageUrlSnapshot: null,
          roundPrice: ROUND_PRICE,
          saleLimitQuantity: 300,
          displayOrder: 1,
          reservedQuantity: 0,
          orderedQuantity: 0,
          status: 'ACTIVE',
          ...stamps,
        },
      },
      {
        path: `products/${fx.link.productId}`,
        data: {
          id: fx.link.productId,
          storeId,
          sellerId,
          name: fx.link.productName,
          price: ROUND_PRICE,
          status: 'ACTIVE',
          isActive: true,
          stock: 300,
          images: [],
          thumbnailUrl: null,
          saleType: 'normal',
          // 판매자 수정 화면이 단계를 넘어가려면 색상이 하나 이상, 문구가 채워져 있어야 한다(AI 생성을 부르지 않는다).
          selection: {
            colors: ['레드'],
            stemType: '외대',
            fragrance: 'none',
            bloomCondition: 'half',
            careLevel: 'normal',
            bundleUnit: '',
          },
          content: {
            headline: 'E2E 재고 연결 확인용',
            description: '판매자가 선택지에 재고를 연결하는 것을 확인하는 상품입니다.',
            isEditedByUser: true,
          },
          options: [
            {
              id: 'g1',
              name: '화분',
              choices: [
                { id: 'c1', label: '기본 화분', priceDelta: 0 },
                { id: 'c2', label: '직접 출력 화분', priceDelta: POT_DELTA },
              ],
            },
          ],
          ...stamps,
        },
      },
      {
        path: `saleRoundItems/${fx.roundId}-item-2`,
        data: {
          id: `${fx.roundId}-item-2`,
          roundId: fx.roundId,
          storeId,
          productId: fx.link.productId,
          productNameSnapshot: fx.link.productName,
          productImageUrlSnapshot: null,
          roundPrice: ROUND_PRICE,
          saleLimitQuantity: 300,
          displayOrder: 2,
          reservedQuantity: 0,
          orderedQuantity: 0,
          status: 'ACTIVE',
          ...stamps,
        },
      },
    ];
    created.push(...docs.map((doc) => doc.path));
    await seedDocs(docs);
  });

  test.afterAll(async () => {
    // 새 상품 등록 화면의 AI 미리보기 요청이 이 spec 판매자 이름으로 남긴 사용량 기록(aiUsage)도 함께 지운다.
    const aiUsage = seller ? await findDocPaths('aiUsage', 'uid', seller.id) : [];
    await deleteDocs([...created, ...aiUsage]);
    await deleteLocalAdmin(seller);
  });

  const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;
  const choice = (sheet: Locator, groupName: string, label: string) =>
    sheet.getByRole('group', { name: groupName }).getByRole('button', { name: label });

  /** 상품 상세를 열고 하단 바의 장바구니를 눌러 옵션 시트를 연다. 남은 수량이 도착할 때까지 기다린다. */
  async function openOptionSheet(
    page: Page,
    product: { productId: string; productName: string } = fx,
  ): Promise<Locator> {
    await page.goto(`${CONSUMER_LOCAL_BASE}/products/${product.productId}?round=${fx.roundId}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('heading', { name: product.productName })).toBeVisible({
      timeout: 60_000,
    });
    const availability = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/products/${product.productId}/option-availability`) &&
        response.request().method() === 'GET',
    );
    // 상단 바 장바구니 아이콘도 이름이 '장바구니'(aria-label)라, 글자가 '장바구니'인 하단 바 버튼으로 찾는다.
    await page
      .getByRole('button')
      .filter({ hasText: /^장바구니$/ })
      .click();
    expect((await availability).status()).toBe(200);
    const sheet = page.getByRole('dialog', { name: '옵션 고르기' });
    await expect(sheet).toBeVisible();
    return sheet;
  }

  test('추가 금액·남은 수량·품절을 보여 주고 첫 선택지를 미리 고른다', async ({ page }) => {
    const sheet = await openOptionSheet(page);

    const basic = choice(sheet, '화분', '기본 화분');
    await expect(basic).toHaveAttribute('aria-pressed', 'true');
    await expect(basic).toContainText('추가 금액 없음');
    await expect(choice(sheet, '축하 토퍼', '토퍼 없음')).toHaveAttribute('aria-pressed', 'true');

    const printed = choice(sheet, '화분', '직접 출력 화분');
    await expect(printed).toBeEnabled();
    await expect(printed).toContainText(`${LOW_STOCK.remaining}개 남음`);
    await expect(printed).toContainText(`+${won(POT_DELTA)}`);

    const gold = choice(sheet, '화분', '금빛 화분');
    await expect(gold).toBeDisabled();
    await expect(gold).toContainText('품절');

    // 재고에 연결되지 않은 선택지에는 수량 안내가 붙지 않는다.
    await expect(choice(sheet, '축하 토퍼', '축하합니다')).not.toContainText('남음');
    await expect(sheet.getByText('화분: 기본 화분 · 축하 토퍼: 토퍼 없음')).toBeVisible();
    await expect(sheet.getByText(won(ROUND_PRICE), { exact: true })).toBeVisible();
  });

  test('남은 수량보다 많이 담을 수 없다', async ({ page }) => {
    const sheet = await openOptionSheet(page);
    const printed = choice(sheet, '화분', '직접 출력 화분');
    await printed.click();
    await expect(printed).toHaveAttribute('aria-pressed', 'true');

    const more = sheet.getByRole('button', { name: '수량 늘리기' });
    for (let quantity = 1; quantity < LOW_STOCK.remaining; quantity += 1) await more.click();
    await expect(more).toBeDisabled();
    await expect(
      sheet.getByText(won((ROUND_PRICE + POT_DELTA) * LOW_STOCK.remaining), { exact: true }),
    ).toBeVisible();

    // 수량 제한이 없는 선택지로 바꾸면 다시 늘릴 수 있다.
    await choice(sheet, '화분', '기본 화분').click();
    await expect(more).toBeEnabled();
  });

  test('고른 옵션과 수량이 장바구니에 담긴다', async ({ page }) => {
    const sheet = await openOptionSheet(page);
    await choice(sheet, '화분', '직접 출력 화분').click();
    await choice(sheet, '축하 토퍼', '축하합니다').click();
    await sheet.getByRole('button', { name: '수량 늘리기' }).click();

    const unitPrice = ROUND_PRICE + POT_DELTA + TOPPER_DELTA;
    const label = '화분: 직접 출력 화분 · 축하 토퍼: 축하합니다';
    await expect(sheet.getByText(label)).toBeVisible();
    await expect(sheet.getByText(won(unitPrice * 2), { exact: true })).toBeVisible();
    await sheet.getByRole('button', { name: '장바구니 담기' }).click();

    await expect(page).toHaveURL(/\/cart\/?$/);
    // 사진과 이름이 둘 다 상품 링크라 이름 글자로 찾는다. 줄 금액은 옵션 추가 금액을 더한 단가 × 수량이다.
    await expect(page.getByText(fx.productName, { exact: true })).toBeVisible();
    await expect(page.getByText(`${label} (+${won(POT_DELTA + TOPPER_DELTA)})`)).toBeVisible();
    await expect(page.getByText(won(unitPrice * 2), { exact: true }).first()).toBeVisible();

    const stored = await page.evaluate(() => localStorage.getItem('greenhub_cart'));
    const items = JSON.parse(stored ?? '[]') as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      productId: fx.productId,
      roundId: fx.roundId,
      roundItemId: `${fx.roundId}-item-1`,
      roundPrice: ROUND_PRICE,
      price: unitPrice,
      quantity: 2,
      optionChoiceIds: [fx.choiceIds.pot, fx.choiceIds.topper],
      optionLabel: label,
      optionPriceDelta: POT_DELTA + TOPPER_DELTA,
    });
  });

  test('판매자가 선택지에 재고를 연결하면 손님 옵션 시트에 남은 수량이 보인다', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // 연결 전: 재고에 연결된 선택지가 없어 손님 화면에 수량 안내가 없다.
    expect(await readDoc(`products/${fx.link.productId}`)).toMatchObject({
      options: [{ choices: [{ id: 'c1' }, { id: 'c2', priceDelta: POT_DELTA }] }],
    });

    await loginLocalAdmin(page, seller as LocalAdmin);
    await page.goto(`${ADMIN_LOCAL_SELLER_BASE}/products/${fx.link.productId}/edit`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByPlaceholder('상품명')).toHaveValue(fx.link.productName, {
      timeout: 60_000,
    });
    const next = page.getByRole('button', { name: '다음', exact: true });
    await next.click();
    await expect(page.getByRole('button', { name: '레드', exact: true })).toBeVisible();
    await next.click();
    await expect(page.getByPlaceholder(/직접 키운 호접란/)).toBeVisible();
    await next.click();
    await expect(page.getByPlaceholder('AI가 생성한 마케팅 문구')).toHaveValue(
      'E2E 재고 연결 확인용',
    );
    await next.click();
    await expect(page.getByPlaceholder('가격')).toBeVisible();

    // 옵션 칸은 option-sheet 토글이 켜진 판매자 빌드에서만 보인다.
    const stockSelects = page.getByLabel('재고 연결');
    await expect(
      stockSelects,
      '판매자 로컬 빌드에 option-sheet 토글이 켜져 있어야 "재고 연결" 칸이 보입니다',
    ).toHaveCount(2);
    const printedSelect = stockSelects.nth(1);
    await expect(printedSelect.locator(`option[value="${fx.link.stockId}"]`)).toHaveText(
      `직접 출력 화분 (남은 ${LOW_STOCK.remaining}개)`,
    );
    await printedSelect.selectOption(fx.link.stockId);

    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        response.url().endsWith(`/stores/${fx.storeId}/products/${fx.link.productId}`),
    );
    await page.getByRole('button', { name: '저장하기', exact: true }).click();
    const savedResponse = await saved;
    expect(
      savedResponse.status(),
      `상품 수정 응답: ${(await savedResponse.text().catch(() => '')).slice(0, 300)}`,
    ).toBe(200);
    await expect(page).toHaveURL(/\/products\/?$/, { timeout: 15_000 });

    expect(await readDoc(`products/${fx.link.productId}`)).toMatchObject({
      options: [
        {
          id: 'g1',
          choices: [
            { id: 'c1', label: '기본 화분', priceDelta: 0 },
            { id: 'c2', label: '직접 출력 화분', priceDelta: POT_DELTA, stockId: fx.link.stockId },
          ],
        },
      ],
    });

    // 손님 화면은 판매자 세션 없이 본다(같은 localhost라 쿠키가 따라가지 않게 지운다).
    await page.context().clearCookies();
    const sheet = await openOptionSheet(page, fx.link);
    const printed = choice(sheet, '화분', '직접 출력 화분');
    await expect(printed).toBeEnabled();
    await expect(printed).toContainText(`${LOW_STOCK.remaining}개 남음`);
    await expect(choice(sheet, '화분', '기본 화분')).not.toContainText('남음');
  });

  test('판매자가 새 상품을 등록하면서 선택지에 재고를 연결한다', async ({ page }) => {
    // 4단계 AI 문구 생성이 끝나야(성공·실패 모두) 입력칸이 나온다.
    test.setTimeout(180_000);
    const productsUrl = `${ADMIN_LOCAL_API_BASE}/stores/${fx.storeId}/products`;
    const isCreate = (response: Response) =>
      response.request().method() === 'POST' && response.url() === productsUrl;

    await loginLocalAdmin(page, seller as LocalAdmin);
    // 이 화면이 만든 상품은 이 spec이 지운다. 등록 응답을 받는 즉시 정리 목록에 넣어, 뒤 단언이 실패해도 남지 않게 한다.
    const recorded: Promise<void>[] = [];
    page.on('response', (response) => {
      if (!isCreate(response) || !response.ok()) return;
      recorded.push(
        response.json().then((body: { id?: unknown }) => {
          if (typeof body?.id === 'string' && body.id) created.push(`products/${body.id}`);
        }),
      );
    });

    // 화면이 가게 정보를 불러온 뒤(클라이언트 코드가 돈 뒤)에 입력한다. 그 전에 넣은 값은 화면이 다시 그려지며 지워진다.
    const profileLoaded = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().endsWith(`/stores/${fx.storeId}/public-profile`),
      { timeout: 60_000 },
    );
    await page.goto(`${ADMIN_LOCAL_SELLER_BASE}/products/new`, { waitUntil: 'domcontentloaded' });
    await profileLoaded;
    const nameInput = page.getByPlaceholder('상품명');
    await expect(nameInput).toBeVisible({ timeout: 60_000 });
    const next = page.getByRole('button', { name: '다음', exact: true });
    await nameInput.fill(fx.newProductName);
    await expect(nameInput).toHaveValue(fx.newProductName);
    await next.click();
    await page.getByRole('button', { name: '레드', exact: true }).click();
    await next.click();
    await expect(page.getByPlaceholder(/직접 키운 호접란/)).toBeVisible();
    await next.click();
    const headline = page.getByPlaceholder('AI가 생성한 마케팅 문구');
    await expect(headline).toBeVisible({ timeout: 90_000 });
    await headline.fill('E2E 새 상품 재고 연결 확인용');
    await page.getByPlaceholder('AI가 생성한 상세 설명').fill('E2E가 새 상품 등록을 확인합니다.');
    await next.click();
    await page.getByPlaceholder('가격').fill(String(ROUND_PRICE));

    // 옵션 묶음 하나에 선택지 둘: 기본 화분(재고 없음), 직접 출력 화분(+3,000원, 재고 연결).
    const addGroup = page.getByRole('button', { name: '+ 옵션 묶음 추가', exact: true });
    await expect(
      addGroup,
      '판매자 로컬 빌드에 option-sheet 토글이 켜져 있어야 옵션 칸이 보입니다',
    ).toBeVisible();
    await addGroup.click();
    await page.getByLabel('옵션 묶음 이름').fill('화분');
    await page.getByRole('button', { name: '+ 선택지', exact: true }).click();
    const choiceNames = page.getByLabel('선택지 이름');
    await expect(choiceNames).toHaveCount(2);
    await choiceNames.nth(0).fill('기본 화분');
    await choiceNames.nth(1).fill('직접 출력 화분');
    await page.getByLabel('추가 금액').nth(1).fill(String(POT_DELTA));
    const printedSelect = page.getByLabel('재고 연결').nth(1);
    await expect(printedSelect.locator(`option[value="${fx.link.stockId}"]`)).toHaveText(
      `직접 출력 화분 (남은 ${LOW_STOCK.remaining}개)`,
    );
    await printedSelect.selectOption(fx.link.stockId);

    const createResponse = page.waitForResponse(isCreate);
    await page.getByRole('button', { name: '등록하기', exact: true }).click();
    const createdResponse = await createResponse;
    expect(
      createdResponse.status(),
      `상품 등록 응답: ${(await createdResponse.text().catch(() => '')).slice(0, 300)}`,
    ).toBe(201);
    await Promise.all(recorded);
    const productId = ((await createdResponse.json()) as { id: string }).id;
    expect(created, '등록 응답의 상품 ID가 정리 목록에 있어야 합니다').toContain(
      `products/${productId}`,
    );

    // 저장값: 둘째 선택지만 재고를 가리킨다.
    const saved = (await readDoc(`products/${productId}`)) as {
      options: Array<{ choices: Array<{ id: string }> }>;
    };
    expect(saved).toMatchObject({
      storeId: fx.storeId,
      name: fx.newProductName,
      options: [
        {
          name: '화분',
          choices: [
            { label: '기본 화분', priceDelta: 0 },
            { label: '직접 출력 화분', priceDelta: POT_DELTA, stockId: fx.link.stockId },
          ],
        },
      ],
    });
    const [plainChoice, printedChoice] = saved.options[0].choices;
    expect(plainChoice).not.toHaveProperty('stockId');

    // 목록(브라우저가 Firestore를 직접 구독)에 새 상품이 보인다.
    await expect(page).toHaveURL(/\/products\/?$/, { timeout: 15_000 });
    await expect(page.getByText(fx.newProductName, { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    // 손님 화면이 쓰는 공개 조회가 연결된 선택지의 남은 수량만 돌려준다.
    const availability = await page.request.get(
      `${ADMIN_LOCAL_API_BASE}/products/${productId}/option-availability`,
    );
    expect(availability.status()).toBe(200);
    expect(await availability.json()).toEqual({
      choices: [{ choiceId: printedChoice.id, remainingQuantity: LOW_STOCK.remaining }],
    });
  });
});
