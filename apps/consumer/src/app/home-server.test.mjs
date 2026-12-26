import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceLoader } from '../test-support/load-source.mjs';

const API = 'https://api.example.test';
const pageSource = await readFile(new URL('./page.tsx', import.meta.url), 'utf8');
const { loadHomeHeroPhoto, loadHomeStoreHint } = createSourceLoader({
  '@/lib/api-base-url': { getApiBaseUrl: () => API },
})('@/app/home-server');

function withFetch(t, handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return handler(String(input));
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('활성 상품이 한 매장 것뿐이면 그 storeId를 단서로 준다(10분 캐시·짧은 제한 시간)', async (t) => {
  const calls = withFetch(t, () => json([{ storeId: 'store-1' }, { storeId: 'store-1' }]));
  assert.equal(await loadHomeStoreHint(), 'store-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${API}/products?isActive=true`);
  assert.deepEqual(calls[0].init.next, { revalidate: 600 });
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('{ items } 형태 응답도 읽는다', async (t) => {
  withFetch(t, () => json({ items: [{ storeId: 'store-1' }] }));
  assert.equal(await loadHomeStoreHint(), 'store-1');
});

test('매장이 여럿이거나 상품이 없거나 형식이 다르면 단서를 주지 않는다', async (t) => {
  let body = [{ storeId: 'store-1' }, { storeId: 'store-2' }];
  withFetch(t, () => json(body));
  assert.equal(await loadHomeStoreHint(), null);
  body = [];
  assert.equal(await loadHomeStoreHint(), null);
  body = { message: 'x' };
  assert.equal(await loadHomeStoreHint(), null);
  body = [{ storeId: 7 }, null];
  assert.equal(await loadHomeStoreHint(), null);
});

test('API 오류·연결 실패·시간 초과는 단서 없음(null)으로 끝낸다', async (t) => {
  let mode = 'status';
  withFetch(t, () => {
    if (mode === 'status') return json({}, 503);
    throw new DOMException('시간 초과', 'TimeoutError');
  });
  assert.equal(await loadHomeStoreHint(), null);
  mode = 'throw';
  assert.equal(await loadHomeStoreHint(), null);
});

const NOW = new Date('2027-01-17T03:00:00.000Z');
const round = (id, status, orderOpenAt, items, extra = {}) => ({
  id,
  storeId: 'store-1',
  status,
  schedule: { orderOpenAt, orderCloseAt: '2027-01-24T15:00:00.000Z' },
  items: items.map(([productImageUrlSnapshot, itemStatus = 'ACTIVE'], displayOrder) => ({
    id: `${id}-${displayOrder}`,
    productNameSnapshot: '빅립',
    productImageUrlSnapshot,
    status: itemStatus,
    displayOrder,
  })),
  ...extra,
});

test('큰 사진은 화면과 같은 규칙으로 지금 회차의 대표 상품에서 고르고 1분만 캐시한다', async (t) => {
  let rounds = [];
  const calls = withFetch(t, (url) =>
    json(url.includes('/products?') ? [{ storeId: 'store-1' }] : { items: rounds }),
  );
  const next = round('next', 'SCHEDULED', '2027-01-31T01:00:00.000Z', [['next.jpg']]);
  const past = round('past', 'CLOSED', '2027-01-03T01:00:00.000Z', [['past.jpg']]);
  const open = round('open', 'OPEN', '2027-01-17T01:00:00.000Z', [
    ['hidden.jpg', 'HIDDEN'],
    ['sold.jpg', 'SOLD_OUT'],
    [' '],
    ['open.jpg'],
  ]);
  rounds = [past, next, open];
  assert.equal(await loadHomeHeroPhoto(NOW), 'open.jpg');
  assert.equal(
    calls.at(-1).url,
    `${API}/stores/store-1/sale-rounds/public?include=items&past=3`,
  );
  assert.deepEqual(calls.at(-1).init.next, { revalidate: 60 });

  // 자리가 모두 찬 이번 회차는 다음 회차보다 먼저다(화면의 "지금 회차"와 같다).
  const full = round('full', 'CLOSED', '2027-01-17T01:00:00.000Z', [['full.jpg']], {
    closeReason: 'CAPACITY',
  });
  rounds = [past, next, full];
  assert.equal(await loadHomeHeroPhoto(NOW), 'full.jpg');
  rounds = [past, next];
  assert.equal(await loadHomeHeroPhoto(NOW), 'next.jpg');
});

test('큰 사진을 정할 수 없으면 사진 없이 둔다', async (t) => {
  let respond = () => json({ items: [] });
  withFetch(t, (url) => (url.includes('/products?') ? json([{ storeId: 'store-1' }]) : respond()));
  assert.equal(await loadHomeHeroPhoto(NOW), null);
  respond = () => json({ items: [round('open', 'OPEN', '2027-01-17T01:00:00.000Z', [['']])] });
  assert.equal(await loadHomeHeroPhoto(NOW), null);
  respond = () => json({ message: 'x' });
  assert.equal(await loadHomeHeroPhoto(NOW), null);
  respond = () => json({}, 503);
  assert.equal(await loadHomeHeroPhoto(NOW), null);
  respond = () => {
    throw new DOMException('시간 초과', 'TimeoutError');
  };
  assert.equal(await loadHomeHeroPhoto(NOW), null);
});

test('홈 페이지는 매장 단서를 Suspense에 두어 상품 목록의 첫 HTML과 하이드레이션을 막지 않는다', () => {
  assert.match(pageSource, /const storeId = await loadHomeStoreHint\(\);/);
  assert.match(pageSource, /<HomeStorePrefetch storeId=\{storeId\} \/>/);
  assert.match(
    pageSource,
    /<Suspense fallback=\{null\}>\s*<HomeStoreHint \/>\s*<\/Suspense>[\s\S]*<HomeProductList /,
  );
  // 홈은 정적으로 만들어 두므로, 큰 사진 조회는 홈을 다시 만들 때만 기다린다. 요청마다 달라지는 값을 읽지 않는다.
  assert.match(pageSource, /const heroPhoto = await loadHomeHeroPhoto\(\);/);
  assert.doesNotMatch(pageSource, /next\/headers|searchParams|force-dynamic/);
});
