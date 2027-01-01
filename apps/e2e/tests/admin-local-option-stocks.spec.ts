import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  ADMIN_LOCAL_SELLER_BASE,
  ADMIN_LOCAL_SKIP_REASON,
  adminLocalEnabled,
  assertLocalRuntimeReady,
  createLocalSeller,
  deleteDocs,
  deleteLocalAdmin,
  findDocPaths,
  type LocalAdmin,
  loginLocalAdmin,
  newRunId,
  readDoc,
  seedDocs,
} from './_helpers/admin-local';

// 판매자 옵션 재고(설정 → 옵션 재고, 직접 출력한 화분 등) — 실제 API + 에뮬레이터(pnpm dev:local)에서
// 이 spec 전용 판매자·가게로 본다. 품목 추가, 새로 출력한 개수 더하기, 실제 남은 개수 맞추기가
// 화면과 저장값(optionStocks)에 함께 반영되는지 확인한다. 결제 중·판매 수량은 화면이 바꾸지 않는다.
const SEEDED = { stockQuantity: 5, reservedQuantity: 1, orderedQuantity: 1 };

test.describe('판매자 로컬 — 옵션 재고', () => {
  test.skip(!adminLocalEnabled(), ADMIN_LOCAL_SKIP_REASON);

  let seller: LocalAdmin | null = null;
  const created: string[] = [];
  const fx = { storeId: '', seededStockId: '', seededName: '', newName: '' };

  test.beforeAll(async () => {
    await assertLocalRuntimeReady();
    const runId = newRunId(test.info());
    fx.storeId = `e2e-adm-${runId}-store`;
    fx.seededStockId = `e2e-adm-${runId}-pot`;
    fx.seededName = `출력 화분 ${runId}`;
    fx.newName = `새 화분 ${runId}`;
    seller = await createLocalSeller(runId, fx.storeId);
    const now = new Date().toISOString();
    const docs = [
      {
        path: `stores/${fx.storeId}`,
        data: {
          id: fx.storeId,
          ownerId: seller.id,
          name: `옵션재고농원 ${runId}`,
          salesMode: 'round_direct',
          isActive: true,
          status: 'ACTIVE',
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        path: `optionStocks/${fx.seededStockId}`,
        data: {
          id: fx.seededStockId,
          storeId: fx.storeId,
          name: fx.seededName,
          ...SEEDED,
          createdAt: now,
          updatedAt: now,
        },
      },
    ];
    created.push(...docs.map((doc) => doc.path));
    await seedDocs(docs);
  });

  test.afterAll(async () => {
    // 화면에서 추가한 품목은 id를 서버가 정하므로 이 spec 전용 가게의 품목으로 찾아 지운다.
    const stocks = fx.storeId ? await findDocPaths('optionStocks', 'storeId', fx.storeId) : [];
    await deleteDocs([...new Set([...created, ...stocks])]);
    await deleteLocalAdmin(seller);
  });

  test.beforeEach(async ({ page }) => {
    await loginLocalAdmin(page, seller as LocalAdmin);
  });

  async function openOptionStocks(page: Page): Promise<void> {
    await page.goto(`${ADMIN_LOCAL_SELLER_BASE}/settings/option-stocks`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByText('재고 추가', { exact: true })).toBeVisible({ timeout: 60_000 });
  }

  /** 품목 한 칸: 이름 글자를 가진 카드(WorkCard의 section. 입력칸 두 개와 버튼이 함께 들어 있다). */
  const stockCard = (page: Page, name: string): Locator =>
    page
      .locator('section')
      .filter({ has: page.getByText(name, { exact: true }) })
      .filter({ has: page.getByRole('button', { name: '더하기' }) })
      .last();

  async function stockDoc(stockId: string) {
    const doc = await readDoc(`optionStocks/${stockId}`);
    return {
      stockQuantity: doc?.stockQuantity,
      reservedQuantity: doc?.reservedQuantity,
      orderedQuantity: doc?.orderedQuantity,
    };
  }

  test('품목을 추가하면 목록과 저장값에 남은 개수가 생긴다', async ({ page }) => {
    await openOptionStocks(page);
    // 틀린 입력은 서버로 보내지 않고 이유를 알려 준다.
    await page.getByRole('button', { name: '추가', exact: true }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: '재고 이름을 입력해 주세요' }),
    ).toBeVisible();

    await page.getByLabel('이름', { exact: true }).fill(fx.newName);
    await page.getByLabel('지금 있는 개수').fill('12');
    await page.getByRole('button', { name: '추가', exact: true }).click();

    const card = stockCard(page, fx.newName);
    await expect(card.getByText('남은 12개', { exact: true })).toBeVisible();
    await expect(page.getByLabel('이름', { exact: true })).toHaveValue('');

    const paths = (await findDocPaths('optionStocks', 'storeId', fx.storeId)).filter(
      (path) => path !== `optionStocks/${fx.seededStockId}`,
    );
    const added = await Promise.all(paths.map((path) => readDoc(path)));
    expect(added.filter((doc) => doc?.name === fx.newName)).toEqual([
      expect.objectContaining({
        storeId: fx.storeId,
        stockQuantity: 12,
        reservedQuantity: 0,
        orderedQuantity: 0,
      }),
    ]);
  });

  test('새로 출력한 개수를 더하고 실제 남은 개수로 맞춘다', async ({ page }) => {
    // 같은 품목을 chromium·mobile이 차례로 쓰므로 시작값을 다시 깔아 둔다.
    await seedDocs([
      {
        path: `optionStocks/${fx.seededStockId}`,
        data: {
          id: fx.seededStockId,
          storeId: fx.storeId,
          name: fx.seededName,
          ...SEEDED,
        },
      },
    ]);
    await openOptionStocks(page);
    const card = stockCard(page, fx.seededName);
    // 넣은 5개 − 결제 중 1 − 판매 1 = 남은 3개.
    await expect(card.getByText('남은 3개', { exact: true })).toBeVisible();
    await expect(card.getByText('결제 중 1개 · 판매 1개')).toBeVisible();

    await card.getByLabel('새로 출력한 개수').fill('4');
    await card.getByRole('button', { name: '더하기' }).click();
    await expect(card.getByText('남은 7개', { exact: true })).toBeVisible();
    await expect(card.getByLabel('새로 출력한 개수')).toHaveValue('');
    expect(await stockDoc(fx.seededStockId)).toEqual({
      stockQuantity: 9,
      reservedQuantity: 1,
      orderedQuantity: 1,
    });

    // 실제로 세어 보니 2개뿐일 때: 남은 개수만 2로 맞추고 결제 중·판매 수량은 그대로 둔다.
    await card.getByLabel('실제 남은 개수').fill('2');
    await card.getByRole('button', { name: '맞추기' }).click();
    await expect(card.getByText('남은 2개', { exact: true })).toBeVisible();
    expect(await stockDoc(fx.seededStockId)).toEqual({
      stockQuantity: 4,
      reservedQuantity: 1,
      orderedQuantity: 1,
    });
  });
});
