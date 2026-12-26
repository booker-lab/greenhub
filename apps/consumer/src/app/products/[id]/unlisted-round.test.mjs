import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../../test-support/render.mjs';

// 예전에 공유된 상품 주소(목록에 없는 회차)를 읽지 못했을 때와 정말 없을 때를 실제 조회 훅으로 그려 본다.

const originalFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('목록 밖 회차를 읽지 못하면 다시 시도할 수 있고, 정말 없을 때만 없다고 한다', async () => {
  let status = 503;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: false, status, json: async () => ({}) };
  };
  const { load, mount } = createRenderer({
    '@/lib/api-base-url': { getApiBaseUrl: () => 'https://api.test' },
  });
  const { usePublicSaleRound } = load('@/hooks/useSaleRounds');
  let lookup;
  const view = mount(function Probe() {
    lookup = usePublicSaleRound('store-1', 'round-old');
    return null;
  }, {});
  const settle = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    view.update({});
  };
  view.start();
  assert.equal(lookup.status, 'loading');
  await settle();
  assert.equal(lookup.status, 'error');
  assert.match(lookup.error, /판매 회차를 불러오지 못했어요/);

  status = 404;
  lookup.refetch();
  await settle();
  await settle();
  assert.equal(calls, 2);
  assert.equal(lookup.status, 'missing');
});
