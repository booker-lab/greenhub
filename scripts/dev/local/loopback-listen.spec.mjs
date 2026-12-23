import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildChildSpecs,
  isLoopbackPortFree,
  LOOPBACK_LISTEN_PRELOAD,
  loopbackNodeOptions,
  REPOSITORY_ROOT,
} from './launcher.mjs';

const JAVA = Object.freeze({
  executable: 'java',
  javaHome: '/java/21',
  majorVersion: 21,
  source: 'test',
});

/** 새 Node 프로세스에서 서버를 열고 실제로 열린 주소를 돌려받는다. */
function listenAddress(listenCall, nodeOptions) {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_TEST_CONTEXT;
  if (nodeOptions !== undefined) env.NODE_OPTIONS = nodeOptions;
  const code = `
    const server = require('node:http').createServer();
    const done = () => { console.log(server.address().address); server.close(); };
    server.once('listening', done);
    ${listenCall};
  `;
  const result = spawnSync(process.execPath, ['-e', code], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

const WILDCARDS = ['::', '0.0.0.0'];

test('dev:local이 주는 NODE_OPTIONS가 있으면 주소를 안 정한 서버가 127.0.0.1에만 열린다', () => {
  const options = loopbackNodeOptions();
  // API(app.listen(port) → listen(port, cb))와 Next(listen(port, undefined))의 실제 호출 모양.
  for (const call of [
    'server.listen(0)',
    'server.listen("0", () => {})',
    'server.listen(0, undefined)',
    'server.listen(0, 511, () => {})',
    'server.listen({ port: 0 })',
    'server.listen()',
    'server.listen(0, "0.0.0.0")',
    'server.listen({ port: 0, host: "::" })',
  ]) {
    assert.equal(listenAddress(call, options), '127.0.0.1', call);
  }
});

test('NODE_OPTIONS가 없으면(운영·스테이징·컨테이너) 접속 주소는 지금과 같다', () => {
  assert.ok(WILDCARDS.includes(listenAddress('server.listen(0)')));
  assert.equal(listenAddress('server.listen(0, "0.0.0.0")'), '0.0.0.0');
});

test('이미 있는 NODE_OPTIONS를 지우지 않고, 공백이 든 경로에서도 동작한다', () => {
  assert.match(
    loopbackNodeOptions('--max-old-space-size=2048'),
    /^--max-old-space-size=2048 --require=/,
  );

  const directory = mkdtempSync(join(tmpdir(), 'greenhub loopback '));
  try {
    const preload = join(directory, 'a b', 'loopback-listen.cjs');
    mkdirSync(join(directory, 'a b'));
    copyFileSync(LOOPBACK_LISTEN_PRELOAD, preload);
    assert.equal(
      listenAddress('server.listen(0)', loopbackNodeOptions(undefined, preload)),
      '127.0.0.1',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('launcher는 API와 앱에만 루프백 사전 로드를 준다', () => {
  const specs = buildChildSpecs({
    baseEnvironment: { NODE_ENV: 'development' },
    pnpmCommand: 'pnpm',
    firebaseCommand: 'firebase',
    javaRuntime: JAVA,
  });
  for (const spec of specs) {
    const expected = spec.name === 'firebase-emulator-suite' ? undefined : loopbackNodeOptions();
    assert.equal(spec.env.NODE_OPTIONS, expected, spec.name);
  }
});

test('서비스 코드와 컨테이너는 사전 로드 파일을 참조하지 않는다', () => {
  for (const file of ['apps/api/src/main.ts', 'apps/api/package.json', 'package.json']) {
    assert.doesNotMatch(readFileSync(join(REPOSITORY_ROOT, file), 'utf8'), /loopback-listen/, file);
  }
});

test('다른 프로그램이 모든 주소(0.0.0.0·::)로 포트를 쓰고 있으면 비었다고 보지 않는다', async () => {
  for (const host of [undefined, '0.0.0.0', '127.0.0.1']) {
    const server = createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ port: 0, host }, resolve);
    });
    const { port } = server.address();
    try {
      assert.equal(await isLoopbackPortFree(port), false, String(host));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    assert.equal(await isLoopbackPortFree(port), true, String(host));
  }
});
