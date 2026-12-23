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
import { startMockApi } from './mock-api.mjs';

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
    const { normalizeConfig } = overrideExports(filename, { normalizeConfig: async () => ({ a: 1 }) });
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
