import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startMockApi } from './mock-api.mjs';
import { listPhotos, PHOTO_BUCKET_ENV, PHOTO_DIR_ENV } from './photos.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'greenhub-visual-photos-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// 바깥 셸의 설정과 무관하게 예시 사진·기본 버킷으로 본다(fixture는 import할 때 사진 주소를 만든다).
delete process.env[PHOTO_DIR_ENV];
delete process.env[PHOTO_BUCKET_ENV];
const consumer = await import('./fixtures/consumer.mjs');
const seller = await import('./fixtures/seller.mjs');

function get(fixture, pathname) {
  const url = new URL(pathname, 'http://visual.invalid');
  for (const [method, pattern, handle] of fixture.routes) {
    const match = method === 'GET' && url.pathname.match(pattern);
    if (match) return handle({ url, params: match.slice(1), body: '' }).body;
  }
  throw new Error(`fixture 없음: ${pathname}`);
}

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

describe('상품 사진 목록', () => {
  it('저장소 예시 사진은 장당 150KB 이하이고 앱이 허용하는 주소 모양이다', () => {
    const photos = listPhotos({ dir: '', bucket: 'b.appspot.com' });
    assert.equal(photos.length, 3);
    for (const { file, pathname, search } of photos) {
      assert.ok(fs.statSync(file).size <= 150_000, file);
      assert.match(pathname, /^\/v0\/b\/b\.appspot\.com\/o\/products%2F[^/]+\.jpg$/);
      assert.match(search, /^\?alt=media&token=[0-9a-f]{16}$/);
    }
  });

  it('폴더를 주면 jpg만 이름순으로 쓰고, 내용이 바뀌면 주소도 바뀐다', () => {
    const dir = path.join(tmp, 'custom');
    fs.mkdirSync(dir);
    for (const name of ['b.jpg', 'a.JPG', 'c.png', 'note.txt'])
      fs.writeFileSync(path.join(dir, name), name);
    const first = listPhotos({ dir });
    assert.deepEqual(
      first.map((photo) => path.basename(photo.file)),
      ['a.JPG', 'b.jpg'],
    );
    fs.writeFileSync(path.join(dir, 'b.jpg'), 'changed');
    const second = listPhotos({ dir });
    assert.equal(second[0].search, first[0].search);
    assert.notEqual(second[1].search, first[1].search);
  });

  it('없는 폴더와 jpg가 없는 폴더는 거절한다', () => {
    const empty = path.join(tmp, 'empty');
    fs.mkdirSync(empty);
    assert.throws(() => listPhotos({ dir: path.join(tmp, 'none') }), /폴더가 없습니다/);
    assert.throws(() => listPhotos({ dir: empty }), /jpg가 없습니다/);
  });
});

describe('fixture 상품 사진', () => {
  it('소비자: 여러 장·한 장·사진 없음이 모두 있고 회차·주문 사진이 상품과 같다', () => {
    const products = get(consumer, '/products');
    assert.deepEqual(
      products.map((product) => product.images.length),
      [2, 1, 0],
    );
    const { items } = get(consumer, '/stores/s/sale-rounds/public/round-open');
    assert.deepEqual(
      items.map((item) => item.productImageUrlSnapshot),
      products.map((product) => product.images[0] ?? null),
    );
    assert.deepEqual(
      items.map((item) => Boolean(item.roundNote)),
      [true, false, false],
    );
    const order = get(consumer, '/orders/order-round-accepted');
    assert.equal(order.orderItems[0].productImageUrl, products[0].images[0]);
  });

  it('판매자: 회차 상품 넷 가운데 하나만 사진이 없다', () => {
    const { products } = seller.firestoreSeed;
    assert.deepEqual(
      [1, 2, 3, 4].map((n) => products[`product-${n}`].images.length),
      [2, 1, 0, 1],
    );
  });
});

describe('사진 요청', () => {
  it('next 이미지 최적화의 조회·요청이 밖으로 나가지 않고 로컬 파일을 받는다', async () => {
    const port = await freePort();
    const photos = listPhotos();
    const mock = startMockApi({
      port,
      hosts: ['127.0.0.1'],
      allowedOrigins: [],
      fixtures: { user: {}, routes: [] },
      photos,
      logFile: path.join(tmp, 'mock-api.log'),
    });
    try {
      // next/dist/server/image-optimizer.js requestUpstreamImage와 같은 호출 방식.
      const script = `
        const https = require('https');
        const { lookup } = require('dns/promises');
        const get = (path) => new Promise((resolve, reject) => {
          const req = https.request(new URL('https://firebasestorage.googleapis.com' + path),
            { agent: new https.Agent(), lookup: () => reject(new Error('lookup')) }, async (res) => {
              let size = 0;
              for await (const chunk of res) size += chunk.length;
              resolve({ status: res.statusCode, type: res.headers['content-type'], size });
            });
          req.on('error', reject);
          req.end();
        });
        (async () => {
          const found = await get(process.argv[1]);
          const missing = await get('/v0/b/x/o/none.jpg');
          const blocked = await new Promise((resolve) =>
            https.request('https://example.com/a').on('error', (e) => resolve(e.message)).end());
          const addresses = await lookup('firebasestorage.googleapis.com', { all: true });
          console.log(JSON.stringify({ found, missing: missing.status, blocked, addresses }));
        })();`;
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          '--require',
          path.join(HERE, 'node-guard.cjs'),
          '-e',
          script,
          photos[0].pathname + photos[0].search,
        ],
        { env: { ...process.env, VISUAL_PHOTO_ORIGIN: `http://127.0.0.1:${port}` } },
      );
      const result = JSON.parse(stdout);
      assert.deepEqual(result.found, {
        status: 200,
        type: 'image/jpeg',
        size: fs.statSync(photos[0].file).size,
      });
      assert.equal(result.missing, 404);
      assert.match(result.blocked, /외부 요청 차단/);
      assert.deepEqual(result.addresses, [{ address: '8.8.8.8', family: 4 }]);
      assert.deepEqual(
        mock.log.filter((entry) => entry.kind === 'missing').map((entry) => entry.path),
        ['/v0/b/x/o/none.jpg'],
      );
    } finally {
      mock.close();
    }
  });
});
