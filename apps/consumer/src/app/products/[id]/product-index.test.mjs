import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from '../../../test-support/render.mjs';

// 없는 상품의 화면은 200으로 응답한다. 숨겼다가 다시 연 상품이 저장된 404 화면에 막히지 않게 하려는 것이라,
// 검색엔진에는 noindex로 알린다.

const { load } = createRenderer({
  react: { cache: (read) => read },
  '@/components/BusinessInfoFooter': { __esModule: true, default: () => null },
});
const realFetch = globalThis.fetch;
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

const metadataFor = (id) =>
  load('@/app/products/[id]/layout').generateMetadata({ params: Promise.resolve({ id }) });

test('서버가 없는 상품이라고 답하면 검색에 남기지 않는다', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 404 });
  assert.deepEqual((await metadataFor('gone')).robots, { index: false });
});

test('잠깐 읽지 못한 상품은 검색에서 빼지 않는다', async () => {
  for (const [id, fetchStub] of [
    ['down', async () => new Response('{}', { status: 503 })],
    [
      'timeout',
      async () => {
        throw new Error('시간 초과');
      },
    ],
    ['mismatch', async () => Response.json({ id: 'other', name: '다른 상품' })],
  ]) {
    globalThis.fetch = fetchStub;
    assert.equal((await metadataFor(id)).robots, undefined, id);
  }
});

test('있는 상품은 검색에 남고 주소 하나로 알린다', async () => {
  globalThis.fetch = async () => Response.json({ id: 'p1', name: '만천홍' });
  const metadata = await metadataFor('p1');
  assert.equal(metadata.robots, undefined);
  assert.equal(metadata.alternates.canonical, '/products/p1');
});
