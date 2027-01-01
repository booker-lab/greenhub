import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { APPS, harnessSlot } from './apps.mjs';
import { EMULATOR, phoneEmulator, writeEmulatorConfig } from './firebase-emulator.mjs';
import { startMockApi } from './mock-api.mjs';
import { shiftFixedDates } from './phone-dates.mjs';
import { openableScreens, startPage } from './phone-start-page.mjs';
import { startPhoneStorage } from './phone-storage.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'greenhub-visual-phone-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

/** 이동을 따라가지 않고 응답 머리만 읽는다(Host 머리를 바꿔 다른 주소로 연 것처럼 부른다). */
function get(port, pathname, host) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: pathname, headers: { host } }, (res) => {
        res.resume();
        resolve({ status: res.statusCode, headers: res.headers });
      })
      .on('error', reject);
  });
}

async function withMock(browserLogin, run) {
  const port = await freePort();
  const mock = startMockApi({
    port,
    hosts: ['127.0.0.1'],
    allowedOrigins: [],
    fixtures: { user: {}, routes: [] },
    logFile: path.join(tmp, 'mock-api.log'),
    browserLogin,
  });
  try {
    await run(port);
  } finally {
    mock.close();
  }
}

describe('휴대폰 미리보기 실행 자리', () => {
  it('앱마다 포트와 기록 폴더가 자동 촬영과 겹치지 않는다', () => {
    const slots = Object.keys(APPS).flatMap((name) => [
      harnessSlot(name),
      harnessSlot(name, { phone: true }),
    ]);
    const ports = slots.flatMap(({ port, apiPort }) => [port, apiPort]);
    assert.equal(new Set(ports).size, ports.length);
    assert.equal(new Set(slots.map(({ runDir }) => runDir)).size, slots.length);
    assert.equal(harnessSlot('consumer', { phone: true }).port, 3301);
    assert.equal(harnessSlot('consumer', { phone: true }).apiPort, 4301);
    assert.equal(harnessSlot('consumer').port, 3201);
  });
});

describe('휴대폰 미리보기 로그인 주소', () => {
  const login = {
    appUrl: 'http://100.64.0.9:3301',
    cookieName: 'authjs.session-token',
    createCookie: async () => 'forged',
  };

  it('세션 쿠키를 심고 앱으로 돌려보낸다. 로그아웃은 쿠키를 지운다', async () => {
    await withMock(login, async (port) => {
      const host = `100.64.0.9:${port}`;
      const signedIn = await get(port, '/__login', host);
      assert.equal(signedIn.status, 302);
      assert.equal(signedIn.headers.location, 'http://100.64.0.9:3301/');
      assert.match(
        signedIn.headers['set-cookie'][0],
        /^authjs\.session-token=forged; Path=\/; Max-Age=\d{4,}; HttpOnly; SameSite=Lax$/,
      );
      const signedOut = await get(port, '/__logout', host);
      assert.match(signedOut.headers['set-cookie'][0], /^authjs\.session-token=; .*Max-Age=0;/);
    });
  });

  it('next는 앱 안 주소만 따른다', async () => {
    await withMock(login, async (port) => {
      const host = `100.64.0.9:${port}`;
      const to = async (next) =>
        (await get(port, `/__login?next=${encodeURIComponent(next)}`, host)).headers.location;
      assert.equal(await to('/mypage?a=1'), 'http://100.64.0.9:3301/mypage?a=1');
      for (const outside of ['//evil.example/a', '/\\evil.example', 'https://evil.example/']) {
        assert.equal(await to(outside), 'http://100.64.0.9:3301/');
      }
    });
  });

  it('127.0.0.1로 열면 쿠키를 심기 전에 앱과 같은 주소로 옮긴다', async () => {
    await withMock(login, async (port) => {
      const moved = await get(port, '/__login?next=%2Fcart', `127.0.0.1:${port}`);
      assert.equal(moved.status, 302);
      assert.equal(moved.headers.location, `http://100.64.0.9:${port}/__login?next=%2Fcart`);
      assert.equal(moved.headers['set-cookie'], undefined);
    });
  });

  it('휴대폰 미리보기가 아니면 로그인 주소가 없다', async () => {
    await withMock(null, async (port) => {
      const res = await get(port, '/__login', `127.0.0.1:${port}`);
      assert.equal(res.status, 404);
      assert.equal(res.headers['set-cookie'], undefined);
    });
  });
});

describe('휴대폰 미리보기 next 설정', () => {
  it('산출물 폴더를 나누고 개발 표시를 끈다. 앱 설정의 다른 값은 그대로다', async () => {
    const require = createRequire(import.meta.url);
    const { overrideExports, PHONE_DIST_DIR } = require('./phone-next.cjs');
    const appRequire = createRequire(new URL('../../apps/consumer/package.json', import.meta.url));
    // 설치된 Next에 그 함수가 있어야 덧입힌다. Next를 올려 이름이 바뀌면 여기서 드러난다.
    const filename = appRequire.resolve('next/dist/server/config-shared');
    const { normalizeConfig } = overrideExports(filename, {
      normalizeConfig: async () => ({ a: 1 }),
    });
    assert.deepEqual(await normalizeConfig(), {
      a: 1,
      distDir: PHONE_DIST_DIR,
      devIndicators: false,
    });
    assert.equal(typeof appRequire('next/dist/server/config-shared').normalizeConfig, 'function');
    for (const name of ['writeConfigurationDefaults', 'writeAppTypeDeclarations']) {
      const exported = appRequire(`next/dist/lib/typescript/${name}`);
      assert.equal(typeof exported[name], 'function', name);
    }
  });
});

describe('휴대폰 미리보기 사진 저장소', () => {
  const ORIGIN = 'http://100.64.0.9:3302';
  const jpeg = (size, fill = 7) => {
    const file = Buffer.alloc(size, fill);
    file.set([0xff, 0xd8, 0xff]);
    return file;
  };

  async function withStorage(limits, run) {
    const port = await freePort();
    const storage = await startPhoneStorage({
      host: '127.0.0.1',
      port,
      allowedOrigin: ORIGIN,
      ...limits,
    });
    const at = (name, query = '') =>
      `http://127.0.0.1:${port}/v0/b/bucket/o/${encodeURIComponent(name)}${query}`;
    /** Firebase SDK의 uploadBytes와 같은 모양으로 보낸다. */
    const upload = (name, file) =>
      fetch(`http://127.0.0.1:${port}/v0/b/bucket/o?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'multipart/related; boundary=12345' },
        body: Buffer.concat([
          Buffer.from(
            '--12345\r\nContent-Type: application/json; charset=utf-8\r\n\r\n{"name":"x"}\r\n--12345\r\nContent-Type: image/jpeg\r\n\r\n',
          ),
          file,
          Buffer.from('\r\n--12345--'),
        ]),
      });
    const read = (name) => fetch(at(name, '?alt=media&token=visual'));
    try {
      await run({ port, at, upload, read });
    } finally {
      storage.close();
    }
  }

  it('올린 사진을 한 바이트도 바꾸지 않고 돌려준다', async () => {
    await withStorage({}, async ({ at, upload, read }) => {
      const name = 'products/store-1/1_0.jpg';
      // 사진 안에 줄바꿈과 경계 비슷한 글자가 있어도 잘리지 않아야 한다.
      const file = Buffer.concat([jpeg(300_000), Buffer.from('\r\n--1234\r\n\r\n'), jpeg(10)]);
      const info = { name, bucket: 'bucket', contentType: 'image/jpeg', downloadTokens: 'visual' };
      const uploaded = await upload(name, file);
      assert.equal(uploaded.headers.get('access-control-allow-origin'), ORIGIN);
      assert.deepEqual(await uploaded.json(), info);
      assert.deepEqual(await (await fetch(at(name))).json(), info);
      const shown = await read(name);
      assert.equal(shown.headers.get('content-type'), 'image/jpeg');
      assert.deepEqual(Buffer.from(await shown.arrayBuffer()), file);
      assert.equal((await read('products/store-1/none.jpg')).status, 404);
    });
  });

  it('너무 큰 사진은 받지 않고, 총량을 넘으면 오래된 것부터 버린다', async () => {
    await withStorage({ maxUploadBytes: 1_000, maxTotalBytes: 1_500 }, async ({ upload, read }) => {
      assert.equal((await upload('big.jpg', jpeg(1_000))).status, 413);
      assert.equal((await read('big.jpg')).status, 404);
      for (const name of ['a.jpg', 'b.jpg', 'a.jpg', 'c.jpg']) await upload(name, jpeg(600));
      const statuses = await Promise.all(
        ['a.jpg', 'b.jpg', 'c.jpg'].map(async (name) => (await read(name)).status),
      );
      // a는 다시 올려 b보다 새것이고, 같은 이름은 한 번만 센다.
      assert.deepEqual(statuses, [200, 404, 200]);
    });
  });

  it('사진이 아닌 것과 허용하지 않은 방법·주소는 거절한다', async () => {
    await withStorage({}, async ({ port, at, upload, read }) => {
      assert.equal((await upload('page.jpg', Buffer.from('<html></html>'))).status, 400);
      assert.equal((await read('page.jpg')).status, 404);
      await upload('a.jpg', jpeg(10));
      for (const method of ['DELETE', 'PUT', 'PATCH']) {
        const refused = await fetch(at('a.jpg'), { method });
        assert.equal(refused.status, 405);
        assert.equal(refused.headers.get('allow'), 'GET, POST, OPTIONS');
      }
      assert.equal((await read('a.jpg')).status, 200);
      assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 404);
      assert.equal((await fetch(`http://127.0.0.1:${port}/v0/b/bucket/o/%E0%A4%A`)).status, 400);
      const preflight = await fetch(at('a.jpg'), {
        method: 'OPTIONS',
        headers: { 'Access-Control-Request-Headers': 'authorization,x-goog-upload-protocol' },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
      assert.match(preflight.headers.get('access-control-allow-headers'), /x-goog-upload-protocol/);
    });
  });

  it('앱 설정에 그 주소의 사진만 더하고, 줄인 사진을 디스크에 남기지 않는다', async () => {
    const require = createRequire(import.meta.url);
    const { overrideExports } = require('./phone-next.cjs');
    const appRequire = createRequire(new URL('../../apps/seller/package.json', import.meta.url));
    const filename = appRequire.resolve('next/dist/server/config-shared');
    const pattern = { protocol: 'https', hostname: 'photo.example' };
    const config = async () => ({ images: { qualities: [75], remotePatterns: [pattern] } });
    process.env.VISUAL_PHONE_STORAGE = JSON.stringify(phoneEmulator('100.64.0.9').storage);
    try {
      const { normalizeConfig } = overrideExports(filename, { normalizeConfig: config });
      const { port } = phoneEmulator('100.64.0.9').storage;
      assert.deepEqual((await normalizeConfig()).images, {
        qualities: [75],
        remotePatterns: [
          pattern,
          { protocol: 'http', hostname: '100.64.0.9', port: String(port), pathname: '/v0/b/**' },
        ],
        dangerouslyAllowLocalIP: true,
        maximumDiskCacheSize: 0,
      });
    } finally {
      delete process.env.VISUAL_PHONE_STORAGE;
    }
  });
});

describe('휴대폰 미리보기 화면 고르기', () => {
  const screens = [
    { id: 'login', group: '판매자', title: '로그인', path: '/login', auth: false },
    { id: 'orders', group: '판매자', title: '주문 목록', path: '/orders' },
    { id: 'today', group: '판매자', title: '오늘 · 배송 중', path: '/', scenario: 'delivering' },
    { id: 'modal', group: '판매자 · 모달', title: '취소 창', path: '/orders', steps: [] },
  ];

  it('주소만으로 열 수 있는 화면만 싣고, 오늘은 위에 로그인은 아래에 둔다', () => {
    assert.deepEqual(
      openableScreens(screens).map(({ id }) => id),
      ['login', 'orders', 'today'],
    );
    const html = startPage({ appName: 'seller', screens, host: '100.64.0.9' });
    const order = ['today', 'orders', 'login'].map((id) => html.indexOf(`/__open?id=${id}"`));
    assert.ok(order.every((at) => at > 0));
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
    for (const name of Object.keys(APPS)) {
      assert.ok(html.includes(`:${harnessSlot(name, { phone: true }).apiPort}/__start`));
    }
  });

  it('고른 상황으로 들어가고, 다시 로그인하면 처음 상황으로 돌아간다', async () => {
    const port = await freePort();
    const answer = (value) => [['GET', /^\/value$/, () => ({ body: { value } })]];
    const mock = startMockApi({
      port,
      hosts: ['127.0.0.1'],
      allowedOrigins: [],
      fixtures: {
        user: {},
        routes: answer('기본'),
        scenarioRoutes: {
          first: answer('처음'),
          delivering: answer('배송 중'),
          extra: [['GET', /^\/only-extra$/, () => ({ body: { value: '채움' } })]],
        },
      },
      logFile: path.join(tmp, 'open.log'),
      browserLogin: {
        appUrl: 'http://127.0.0.1:3302',
        cookieName: 'authjs.session-token',
        createCookie: async () => 'forged',
        screens,
        defaultScenario: 'first',
        startPage: () => '<p>목록</p>',
      },
    });
    const read = async (pathname) => (await fetch(`http://127.0.0.1:${port}${pathname}`)).json();
    try {
      const host = `127.0.0.1:${port}`;
      const opened = await get(port, '/__open?id=today', host);
      assert.equal(opened.headers.location, 'http://127.0.0.1:3302/');
      assert.match(opened.headers['set-cookie'][0], /^authjs\.session-token=forged;/);
      assert.equal((await read('/value')).value, '배송 중');
      assert.match(
        (await get(port, '/__open?id=login', host)).headers['set-cookie'][0],
        /^authjs\.session-token=;/,
      );
      await get(port, '/__login', host);
      assert.equal((await read('/value')).value, '처음');
      assert.equal((await read('/only-extra')).value, '채움');
      assert.equal((await get(port, '/__open?id=none', host)).status, 404);
    } finally {
      mock.close();
    }
  });

  it('박힌 날짜는 주 단위로 오늘 무렵에 맞추고 다른 날짜는 그대로 둔다', () => {
    const now = Date.parse('2026-12-26T04:00:00.000Z');
    const shift = (text) => shiftFixedDates(text, '2026-10-03', now);
    assert.equal(shift('2026-10-05T00:00:00.000Z'), '2026-12-28T00:00:00.000Z');
    assert.equal(shift('주문 20260928-000101'), '주문 20261221-000101');
    assert.equal(shift('10월 6일 배송 회차'), '12월 29일 배송 회차');
    assert.equal(shift('2026-12-27 · 2026-08-01'), '2026-12-27 · 2026-08-01');
  });
});

describe('휴대폰 미리보기 앱 파일 바꿔 읽기', () => {
  const require = createRequire(import.meta.url);
  const { EMULATOR_ADDRESS_FILES, RUNTIME_CHECK_FILES } = require('./phone-next.cjs');
  const { rewriteSource } = require('./phone-source-loader.cjs');
  const root = path.resolve(import.meta.dirname, '../..');
  const source = (file) => fs.readFileSync(path.join(root, file), 'utf8');

  it('에뮬레이터 주소만 휴대폰이 닿는 주소로 바꾼다', () => {
    const emulator = phoneEmulator('100.64.0.9');
    for (const file of [
      'apps/seller/src/lib/firebase.ts',
      'apps/seller/src/lib/content-security-policy.ts',
    ]) {
      assert.match(path.join(root, file), EMULATOR_ADDRESS_FILES);
      const next = rewriteSource(source(file), { emulator });
      assert.ok(!next.includes('127.0.0.1'));
      assert.ok(!/\b(8080|9099|9199)\b/.test(next));
      assert.ok(next.includes(String(emulator.storage.port)));
      assert.match(next, /100\.64\.0\.9/);
    }
    assert.notEqual(emulator.firestore.port, EMULATOR.firestore.port);
    const dir = writeEmulatorConfig({ root, dir: path.join(tmp, 'firebase'), emulator });
    const config = JSON.parse(fs.readFileSync(path.join(dir, 'firebase.json'), 'utf8'));
    assert.deepEqual(config.emulators.firestore, emulator.firestore);
    assert.equal(
      fs.readFileSync(path.join(dir, 'firestore.rules'), 'utf8'),
      source('firestore.rules'),
    );
  });

  it('손님 앱이 바로 여는 배송 완료 사진은 가짜 API 주소로 바꿔 읽는다', () => {
    const { withPhoneSources } = require('./phone-next.cjs');
    const config = { module: { rules: [] } };
    withPhoneSources(null, { photoOrigin: 'http://100.64.0.9:4301' })(config, {});
    const [rule] = config.module.rules;
    const file = 'apps/consumer/src/app/mypage/orders/[id]/_detail.ts';
    assert.match(path.join(root, file), rule.test);
    const next = rewriteSource(source(file), JSON.parse(rule.use[0].options));
    // 앱이 주소를 읽는 줄이 바뀌면 사진이 다시 깨지므로, 바꿔 읽은 자리가 꼭 하나인지 본다.
    assert.equal(next.split("'http://100.64.0.9:4301'").length, 2);
  });

  it('주소가 바뀌면 빌드 캐시도 새것으로 알게 설정을 글자로 넘긴다', () => {
    const { withPhoneSources } = require('./phone-next.cjs');
    const config = { module: { rules: [] } };
    const emulator = phoneEmulator('100.64.0.9');
    withPhoneSources(null, { emulator: JSON.stringify(emulator), prod: true })(config, {});
    const options = config.module.rules.map((rule) => rule.use[0].options);
    assert.deepEqual(options, [
      JSON.stringify({ emulator }),
      JSON.stringify({ development: true }),
    ]);
  });

  it('완성본은 http 주소를 막는 검사만 개발 값으로 읽는다', () => {
    for (const app of Object.keys(APPS)) {
      const file = `apps/${app}/src/lib/api-base-url.ts`;
      assert.match(path.join(root, file), RUNTIME_CHECK_FILES);
      const next = rewriteSource(source(file), { development: true });
      assert.ok(!next.includes('process.env.NODE_ENV'));
      assert.match(next, /nodeEnv: 'development'/);
      assert.doesNotMatch(path.join(root, `apps/${app}/src/auth.ts`), RUNTIME_CHECK_FILES);
    }
  });
});
