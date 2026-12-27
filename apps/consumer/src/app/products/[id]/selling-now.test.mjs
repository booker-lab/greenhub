import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../../test-support/render.mjs';
import { plainText, serveRounds, testRound } from '../../../test-support/rounds.mjs';

// 끝난 회차 주소로 온 손님을 지금 파는 회차로 잇는지 실제 화면 코드와 회차 조회로 본다.

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

async function openProduct(roundId, rounds) {
  const product = { id: 'p-1', storeId: 's-1', name: '만천홍', images: [] };
  serveRounds({
    ...rounds,
    other: (path) =>
      path === '/products/p-1' ? { ok: true, status: 200, json: async () => product } : undefined,
  });
  const shown = [];
  const empty = { __esModule: true, default: () => null };
  const replaced = [];
  const { load, mount } = createRenderer({
    'next/link': empty,
    'next/navigation': {
      notFound() {},
      usePathname: () => '/products/p-1',
      useRouter: () => ({ replace: (path) => replaced.push(path), push() {} }),
      useSearchParams: () => new URLSearchParams({ round: roundId }),
    },
    '@/components/Button': { Button: () => null, ButtonLink: () => null },
    '@/components/LoadState': { LoadFailureBody: () => null },
    '@/components/ProductTopBar': empty,
    '@/lib/acquisition': { captureAcquisition() {} },
    '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
    '@/lib/public-store-profile': {
      classifyStoreProfileFailure: () => 'error',
      fetchPublicStoreProfile: async () => ({ salesMode: 'round_direct' }),
    },
    './_components/ProductActions': empty,
    './_components/ProductImages': empty,
    './_components/ProductInfo': empty,
    './_components/RoundDetailFrame': {
      ...empty,
      RoundDetailLayout: () => null,
      RoundDetailNotice: () => null,
      RoundDetailSkeleton: () => null,
    },
    './_components/RoundDetailSections': {},
    './_components/RoundProductPhotos': empty,
    './_components/RoundProductDetail': {
      __esModule: true,
      default: (props) => {
        shown.push(props);
        return null;
      },
    },
  });
  const view = mount(load('@/app/products/[id]/ProductDetailClient').default, {
    id: 'p-1',
    hint: null,
  });
  view.start();
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    view.update({});
  }
  assert.deepEqual(replaced, [], '저절로 옮기지 않는다');
  return shown.at(-1);
}

const old = testRound('old', 'ended');

test('끝난 회차 주소로 오면 같은 상품을 파는 회차를 알리고, 값이 다르면 그 값을 함께 준다', async () => {
  const open = testRound('new', 'open', { item: { roundPrice: 40000 } });
  const shown = await openProduct('old', { listed: [open, old] });
  assert.equal(shown.roundProduct.state, 'closed');
  assert.match(plainText(shown.sellingNow.notice), /^지금 .+ 배송 회차에서 팔고 있어요$/);
  assert.equal(shown.sellingNow.price, 40000);
  assert.equal(shown.sellingNow.href, '/products/p-1?round=new');

  // 목록에 없는 오래된 회차 주소도, 값이 같은 예정 회차도 잇는다.
  const next = await openProduct('old', { listed: [testRound('new', 'scheduled')], unlisted: [old] });
  assert.match(plainText(next.sellingNow.notice), /배송 회차가 .+에 열려요$/);
  assert.equal(next.sellingNow.price, null);

  // 자리가 모두 찬 회차도 자리가 나면 살 수 있으므로 잇는다.
  const full = await openProduct('old', { listed: [testRound('new', 'full'), old] });
  assert.match(plainText(full.sellingNow.notice), /배송 회차는 지금 자리가 모두 찼어요$/);
  assert.equal(full.sellingNow.href, '/products/p-1?round=new');
});

test('새 회차에 그 상품이 없거나 품절이거나, 이 회차가 끝나지 않았으면 지금 화면 그대로다', async () => {
  const without = [
    [old, testRound('new', 'open', { item: { productId: 'p-2' } })],
    [old, testRound('new', 'open', { item: { status: 'SOLD_OUT' } })],
    [old, testRound('new', 'open', { item: { status: 'HIDDEN' } })],
    [old],
    [testRound('old', 'full'), testRound('new', 'scheduled')],
    [testRound('old', 'open'), testRound('new', 'scheduled')],
  ];
  for (const listed of without) {
    assert.equal((await openProduct('old', { listed })).sellingNow, null);
  }
});
