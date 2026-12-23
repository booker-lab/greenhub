import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  buildChildSpecs,
  buildRuntimeEnvironment,
  ChildProcessExitError,
  checkReadinessOnce,
  createLocalRuntime,
  FIXED_PORTS,
  JAVA_RUNTIME_CONTRACT,
  JavaRuntimeConfigurationError,
  LOCAL_BROWSER_URLS,
  LocalRuntimeConfigurationError,
  LocalRuntimeError,
  LocalRuntimeLeaseError,
  PortCollisionError,
  parseLauncherOptions,
  ReadinessTimeoutError,
  resolveJavaRuntime,
  runLocalRuntime,
  terminateOwnedProcessTree,
  waitForReadiness,
} from './launcher.mjs';
import {
  acquireRuntimeLease,
  resolveLeaseFilePath,
} from './runtime-lease.mjs';

const TEST_JAVA_RUNTIME = Object.freeze({
  executable: 'C:\\Java\\21\\bin\\java.exe',
  javaHome: 'C:\\Java\\21',
  majorVersion: JAVA_RUNTIME_CONTRACT.minimumMajorVersion,
  source: 'test',
});

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => true;
  return child;
}

let leaseCounter = 0;

function runTestRuntime(options = {}) {
  if (
    !('acquireRuntimeLeaseImpl' in options) &&
    !('leaseDirectory' in options) &&
    !('leaseOptions' in options)
  ) {
    return runLocalRuntime({
      javaRuntime: TEST_JAVA_RUNTIME,
      acquireRuntimeLeaseImpl: async () => ({
        resourceKey: 'GREENHUB_LOCAL_RUNTIME_STACK',
        ownerPid: process.pid,
        checkoutPath: 'test-checkout',
        acquiredAt: new Date().toISOString(),
        launcherIdentity: 'test-launcher',
        ports: [...FIXED_PORTS],
        leaseId: `test-lease-${leaseCounter++}`,
        leasePath: 'test-lease-path',
        directory: 'test-lease-directory',
      }),
      releaseRuntimeLeaseImpl: async () => ({ released: true, reason: 'released' }),
      ...options,
    });
  }
  return runLocalRuntime({ javaRuntime: TEST_JAVA_RUNTIME, ...options });
}

function makeIsolatedLeaseDirectory(prefix = 'greenhub-launcher-lease-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function removeIsolatedLeaseDirectory(directory) {
  rmSync(directory, { recursive: true, force: true });
}

function readLeaseDocument(leasePath) {
  return JSON.parse(readFileSync(leasePath, 'utf8'));
}

function leaseFileExists(leasePath) {
  try {
    readFileSync(leasePath, 'utf8');
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

function waitForServerListening(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host: '127.0.0.1', exclusive: true }, resolve);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

function spawnLongLivedProcess() {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], {
    detached: process.platform !== 'win32',
    stdio: 'ignore',
    windowsHide: true,
  });
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessState(pid, expected, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (isProcessAlive(pid) === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`PID ${pid} 상태가 ${expected}가 되지 않았습니다.`);
}

test('동결된 포트·marker·Firebase identity를 모든 child spec에 투영한다', () => {
  const specs = buildChildSpecs({
    baseEnvironment: {
      PATH: 'test-path',
      JAVA_HOME: 'C:\\Java\\17',
      GREENHUB_JAVA_HOME: 'C:\\Local\\Java\\21',
      NODE_ENV: 'development',
      PORTONE_V2_SECRET: '외부 비밀값',
      ALIGO_API_KEY: '외부 비밀값',
      KAKAO_CLIENT_SECRET: '외부 비밀값',
      GEMINI_API_KEY: '외부 비밀값',
      GOOGLE_API_KEY: '외부 비밀값',
      FIREBASE_SERVICE_ACCOUNT_JSON: '{"private_key":"외부 비밀값"}',
      FIREBASE_SERVICE_ACCOUNT_PATH: 'C:\\비밀\\firebase-adminsdk.json',
      JWT_SECRET: '외부 비밀값',
      JWT_REFRESH_SECRET: '외부 비밀값',
      NEXTAUTH_SECRET: '외부 비밀값',
      NEXT_PUBLIC_KAKAO_MAP_KEY: '외부 비밀값',
      E2E_TEST: 'true',
      E2E_TEST_SECRET: '외부 비밀값',
      CORS_ORIGIN: 'https://production.example',
      VERCEL_ENV: 'preview',
    },
    platform: 'win32',
    pnpmCommand: 'pnpm.cmd',
    firebaseCommand: 'firebase.cmd',
    repositoryRoot: 'C:\\repo',
    javaRuntime: TEST_JAVA_RUNTIME,
  });

  assert.equal(specs.length, 5);
  assert.deepEqual(
    specs.map((spec) => spec.name),
    ['firebase-emulator-suite', 'api', 'consumer', 'seller-admin', 'driver'],
  );
  assert.deepEqual(
    specs.filter((spec) => spec.name !== 'firebase-emulator-suite').map((spec) => spec.env.PORT),
    ['3000', '3001', '3002', '3003'],
  );
  assert.deepEqual(specs.find((spec) => spec.name === 'consumer').args, [
    '--filter',
    'consumer',
    'dev',
    '--port',
    '3001',
  ]);
  assert.deepEqual(specs.find((spec) => spec.name === 'seller-admin').args, [
    '--filter',
    'seller',
    'dev',
    '--port',
    '3002',
  ]);

  for (const spec of specs) {
    assert.equal('GREENHUB_JAVA_HOME' in spec.env, false);
    assert.equal(spec.env.GREENHUB_LOCAL_RUNTIME, 'true');
    assert.equal(spec.env.NEXT_PUBLIC_GREENHUB_LOCAL_RUNTIME, 'true');
    assert.equal(spec.env.NODE_ENV, 'development');
    assert.equal(spec.env.GREENHUB_SCHEDULES_ENABLED, 'false');
    assert.equal(
      spec.env.CORS_ORIGIN,
      'http://localhost:3001,http://localhost:3002,http://localhost:3003',
    );
    assert.equal(spec.env.FIREBASE_PROJECT_ID, 'greenhub-local');
    assert.equal(spec.env.FIREBASE_STORAGE_BUCKET, 'greenhub-local.appspot.com');
    assert.equal(spec.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
    assert.equal(spec.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
    assert.equal(spec.env.STORAGE_EMULATOR_HOST, 'http://127.0.0.1:9199');
    assert.equal(spec.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9199');
    assert.equal(
      spec.env.GREENHUB_LOCAL_PROVIDER_OUTBOUND_POLICY,
      'DENY_ALL_EXTERNAL_PROVIDER_DISPATCH',
    );
    assert.equal(spec.env.PORTONE_V2_SECRET, '');
    assert.equal(spec.env.ALIGO_API_KEY, '');
    assert.equal(spec.env.KAKAO_CLIENT_SECRET, '');
    assert.equal(spec.env.GEMINI_API_KEY, '');
    assert.equal(spec.env.GOOGLE_API_KEY, '');
    assert.equal(spec.env.FIREBASE_SERVICE_ACCOUNT_JSON, '');
    assert.equal(spec.env.FIREBASE_SERVICE_ACCOUNT_PATH, '');
    assert.equal(spec.env.JWT_SECRET, 'greenhub-local-jwt-secret');
    assert.equal(spec.env.JWT_REFRESH_SECRET, 'greenhub-local-jwt-refresh-secret');
    assert.equal(spec.env.NEXTAUTH_SECRET, '');
    assert.equal(spec.env.NEXT_PUBLIC_KAKAO_MAP_KEY, '');
    assert.equal(spec.env.E2E_TEST, '');
    assert.equal(spec.env.E2E_TEST_SECRET, '');
    assert.equal('VERCEL_ENV' in spec.env, false);
  }

  const appUrls = new Map([
    ['consumer', 'http://localhost:3001'],
    ['seller-admin', 'http://localhost:3002'],
    ['driver', 'http://localhost:3003'],
  ]);
  for (const spec of specs.filter((candidate) => appUrls.has(candidate.name))) {
    assert.equal(spec.env.NEXTAUTH_URL, appUrls.get(spec.name));
    assert.equal(spec.env.AUTH_URL, appUrls.get(spec.name));
    assert.equal(spec.env.JAVA_HOME, 'C:\\Java\\17');
    assert.equal(spec.env.PATH, 'test-path');
  }

  const firebaseSpec = specs.find((spec) => spec.name === 'firebase-emulator-suite');
  assert.equal(firebaseSpec.env.JAVA_HOME, 'C:\\Java\\21');
  assert.equal(firebaseSpec.env.PATH, 'C:\\Java\\21\\bin;test-path');
});

test('저장소에 고정된 Firebase CLI가 있으면 플랫폼별 실행 파일을 기본으로 쓴다', () => {
  const cases = [
    {
      platform: 'win32',
      repositoryRoot: 'C:\\repo',
      expected: 'C:\\repo\\scripts\\node_modules\\.bin\\firebase.CMD',
    },
    {
      platform: 'linux',
      repositoryRoot: '/repo',
      expected: '/repo/scripts/node_modules/.bin/firebase',
    },
  ];

  for (const { platform, repositoryRoot, expected } of cases) {
    const checkedPaths = [];
    const specs = buildChildSpecs({
      baseEnvironment: { NODE_ENV: 'development' },
      platform,
      repositoryRoot,
      javaRuntime: TEST_JAVA_RUNTIME,
      fileExists: (candidate) => {
        checkedPaths.push(candidate);
        return candidate === expected;
      },
    });

    assert.equal(
      specs.find((spec) => spec.name === 'firebase-emulator-suite').command,
      expected,
    );
    assert.ok(checkedPaths.includes(expected));
  }
});

test('저장소 고정 Firebase CLI가 없으면 전역 firebase로 돌아간다', () => {
  for (const [platform, expected] of [
    ['win32', 'firebase.cmd'],
    ['linux', 'firebase'],
  ]) {
    const specs = buildChildSpecs({
      baseEnvironment: { NODE_ENV: 'development' },
      platform,
      repositoryRoot: platform === 'win32' ? 'C:\\repo' : '/repo',
      javaRuntime: TEST_JAVA_RUNTIME,
      fileExists: () => false,
    });

    assert.equal(
      specs.find((spec) => spec.name === 'firebase-emulator-suite').command,
      expected,
    );
  }
});

test('env와 인자 firebaseCommand는 저장소 고정 Firebase CLI보다 앞선다', () => {
  const common = {
    baseEnvironment: {
      NODE_ENV: 'development',
      GREENHUB_FIREBASE_COMMAND: 'env-firebase',
    },
    platform: 'win32',
    repositoryRoot: 'C:\\repo',
    javaRuntime: TEST_JAVA_RUNTIME,
    fileExists: () => true,
  };

  const envSpecs = buildChildSpecs(common);
  assert.equal(
    envSpecs.find((spec) => spec.name === 'firebase-emulator-suite').command,
    'env-firebase',
  );

  const argSpecs = buildChildSpecs({ ...common, firebaseCommand: 'arg-firebase' });
  assert.equal(
    argSpecs.find((spec) => spec.name === 'firebase-emulator-suite').command,
    'arg-firebase',
  );
});

test('Java 21 선택 순서는 JAVA_HOME, PATH, Windows JBR fallback을 구분한다', () => {
  const javaHomeResult = resolveJavaRuntime({
    baseEnvironment: { JAVA_HOME: 'C:\\Java\\21' },
    platform: 'win32',
    windowsFallbackHomes: [],
    probeJavaRuntime: ({ source }) =>
      source === 'java-home' ? { majorVersion: 21 } : { majorVersion: 17 },
  });
  assert.equal(javaHomeResult.source, 'java-home');
  assert.equal(javaHomeResult.javaHome, 'C:\\Java\\21');

  const fallbackResult = resolveJavaRuntime({
    baseEnvironment: {
      JAVA_HOME: 'C:\\Java\\17',
      ProgramFiles: 'C:\\Program Files',
    },
    platform: 'win32',
    windowsFallbackHomes: ['C:\\Program Files\\Android\\Android Studio\\jbr'],
    probeJavaRuntime: ({ source }) =>
      source === 'windows-jbr-fallback' ? { majorVersion: 21 } : { majorVersion: 17 },
  });
  assert.equal(fallbackResult.source, 'windows-jbr-fallback');
  assert.equal(fallbackResult.javaHome, 'C:\\Program Files\\Android\\Android Studio\\jbr');
});

test('Java 17만 있으면 Java 21 미충족으로 fail-closed한다', () => {
  assert.throws(
    () =>
      resolveJavaRuntime({
        baseEnvironment: { JAVA_HOME: 'C:\\Java\\17' },
        platform: 'win32',
        windowsFallbackHomes: [],
        probeJavaRuntime: () => ({ majorVersion: 17 }),
      }),
    (error) => error instanceof JavaRuntimeConfigurationError && /Java 21\+/.test(error.message),
  );
});

test('잘못된 GREENHUB_JAVA_HOME은 fallback보다 먼저 fail-closed한다', () => {
  const sources = [];
  assert.throws(
    () =>
      resolveJavaRuntime({
        baseEnvironment: {
          GREENHUB_JAVA_HOME: 'C:\\missing-java',
          JAVA_HOME: 'C:\\Java\\17',
        },
        platform: 'win32',
        windowsFallbackHomes: ['C:\\Program Files\\Android\\Android Studio\\jbr'],
        probeJavaRuntime: ({ source }) => {
          sources.push(source);
          return source === 'explicit-override' ? undefined : { majorVersion: 21 };
        },
      }),
    (error) => error instanceof JavaRuntimeConfigurationError,
  );
  assert.deepEqual(sources, ['explicit-override']);
});

test('빈 GREENHUB_JAVA_HOME도 명시 override 오류로 fail-closed한다', () => {
  assert.throws(
    () =>
      resolveJavaRuntime({
        baseEnvironment: { GREENHUB_JAVA_HOME: '  ' },
        platform: 'win32',
        windowsFallbackHomes: ['C:\\Program Files\\Android\\Android Studio\\jbr'],
        probeJavaRuntime: () => ({ majorVersion: 21 }),
      }),
    (error) => error instanceof JavaRuntimeConfigurationError,
  );
});

test('Java 런타임을 결정하지 못하면 child spawn을 0회로 유지한다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  try {
    let spawnCount = 0;
    await assert.rejects(
      runLocalRuntime({
        leaseDirectory,
        baseEnvironment: {
          NODE_ENV: 'development',
          GREENHUB_JAVA_HOME: 'C:\\missing-java',
        },
        javaRuntimeResolver: ({ baseEnvironment, platform }) =>
          resolveJavaRuntime({
            baseEnvironment,
            platform,
            windowsFallbackHomes: [],
            probeJavaRuntime: () => undefined,
          }),
        portAvailabilityProbe: async () => true,
        spawnImpl: () => {
          spawnCount += 1;
          return fakeChild(2750 + spawnCount);
        },
        signalSource: new EventEmitter(),
      }),
      (error) => error instanceof JavaRuntimeConfigurationError,
    );
    assert.equal(spawnCount, 0);
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});

test('production marker가 있으면 local child 환경을 만들지 않고 fail-closed한다', () => {
  assert.throws(
    () => buildRuntimeEnvironment({ NODE_ENV: 'production' }),
    (error) => error instanceof LocalRuntimeConfigurationError,
  );
  assert.throws(
    () => buildRuntimeEnvironment({ VERCEL_ENV: 'production' }),
    (error) => error instanceof LocalRuntimeConfigurationError,
  );
  const environment = buildRuntimeEnvironment(
    { NODE_ENV: 'development' },
    { NODE_ENV: 'production', FIREBASE_PROJECT_ID: 'green-e4fe3' },
  );
  assert.equal(environment.NODE_ENV, 'development');
  assert.equal(environment.FIREBASE_PROJECT_ID, 'greenhub-local');
});

test('production marker가 있으면 launcher도 child spawn 전에 fail-closed한다', async () => {
  let spawnCount = 0;
  await assert.rejects(
    runTestRuntime({
      baseEnvironment: { NODE_ENV: 'production' },
      spawnImpl: () => {
        spawnCount += 1;
        return fakeChild(2000 + spawnCount);
      },
      signalSource: new EventEmitter(),
    }),
    (error) => error instanceof LocalRuntimeConfigurationError,
  );
  assert.equal(spawnCount, 0);
});

test('포트 충돌은 child spawn보다 먼저 실패하고 spawn을 0회로 유지한다', async () => {
  let spawnCount = 0;
  await assert.rejects(
    runTestRuntime({
      baseEnvironment: { NODE_ENV: 'development' },
      portAvailabilityProbe: async (port) => port !== 3000,
      spawnImpl: () => {
        spawnCount += 1;
        return fakeChild(1000 + spawnCount);
      },
      signalSource: new EventEmitter(),
    }),
    (error) => error instanceof PortCollisionError && error.ports.includes(3000),
  );
  assert.equal(spawnCount, 0);
});

test('실제 점유 listener가 있으면 launcher는 child를 하나도 시작하지 않는다', async () => {
  const port = 3000;
  const server = createServer();
  let spawnCount = 0;
  await waitForServerListening(server, port);

  try {
    await assert.rejects(
      runTestRuntime({
        ports: [port],
        baseEnvironment: { NODE_ENV: 'development' },
        spawnImpl: () => {
          spawnCount += 1;
          return fakeChild(2500 + spawnCount);
        },
        signalSource: new EventEmitter(),
      }),
      (error) => error instanceof PortCollisionError && error.ports.includes(port),
    );
    assert.equal(spawnCount, 0);
  } finally {
    await closeServer(server);
  }
});

test('readiness aggregate는 세 emulator listener와 네 HTTP 조건을 모두 확인한다', async () => {
  const probedPorts = [];
  const requestedUrls = [];
  const result = await checkReadinessOnce({
    portProbe: async (port) => {
      probedPorts.push(port);
      return true;
    },
    fetchImpl: async (url) => {
      requestedUrls.push(url);
      return {
        status: 200,
        json: async () => (url.endsWith('/health') ? { status: 'ok' } : {}),
      };
    },
  });

  assert.equal(result.ready, true);
  assert.deepEqual(
    probedPorts.sort((left, right) => left - right),
    [8080, 9099, 9199],
  );
  assert.deepEqual(requestedUrls.sort(), [
    'http://localhost:3000/health',
    'http://localhost:3001/login',
    'http://localhost:3002/login',
    'http://localhost:3003/login',
  ]);
});

test('readiness timeout은 마지막 aggregate 실패를 보존한다', async () => {
  await assert.rejects(
    waitForReadiness({
      timeoutMs: 1,
      pollIntervalMs: 0,
      portProbe: async () => false,
      fetchImpl: async () => ({ status: 503, json: async () => ({}) }),
      requestTimeoutMs: 10,
    }),
    (error) => error.name === 'ReadinessTimeoutError' && error.result.failures.length > 0,
  );
});

test('readiness failure 뒤 owned child cleanup이 실행되고 브라우저는 열지 않는다', async () => {
  const cleanedPids = [];
  let nextPid = 4500;
  let browserOpenCount = 0;

  await assert.rejects(
    runTestRuntime({
      baseEnvironment: { NODE_ENV: 'development' },
      portAvailabilityProbe: async () => true,
      spawnImpl: () => fakeChild(nextPid++),
      readinessOptions: {
        timeoutMs: 1,
        pollIntervalMs: 0,
        portProbe: async () => false,
        fetchImpl: async () => ({ status: 503, json: async () => ({}) }),
      },
      openBrowserImpl: async () => {
        browserOpenCount += 1;
      },
      terminateProcessTree: async (child) => {
        cleanedPids.push(child.pid);
      },
      signalSource: new EventEmitter(),
      openBrowser: true,
    }),
    (error) => error instanceof ReadinessTimeoutError,
  );

  assert.equal(browserOpenCount, 0);
  assert.deepEqual(
    cleanedPids.sort((left, right) => left - right),
    [4500, 4501, 4502, 4503, 4504],
  );
});

test('브라우저 열기는 READY 로그 뒤에만 실행되고 API URL은 포함하지 않는다', async () => {
  const events = [];
  const cleanedPids = [];
  const signalSource = new EventEmitter();
  let nextPid = 4700;

  const exitCode = await runTestRuntime({
    baseEnvironment: { NODE_ENV: 'development' },
    portAvailabilityProbe: async () => true,
    spawnImpl: () => fakeChild(nextPid++),
    readinessOptions: {
      portProbe: async () => true,
      fetchImpl: async (url) => ({
        status: 200,
        json: async () => (url.endsWith('/health') ? { status: 'ok' } : {}),
      }),
    },
    openBrowser: true,
    openBrowserImpl: async (urls) => {
      events.push({ kind: 'browser', urls });
      signalSource.emit('SIGINT');
    },
    terminateProcessTree: async (child) => {
      cleanedPids.push(child.pid);
    },
    signalSource,
    logger: {
      log: (message) => events.push({ kind: 'log', message }),
      error: () => {},
    },
  });

  assert.equal(exitCode, 130);
  const readyIndex = events.findIndex((event) => event.kind === 'log' && /READY/.test(event.message));
  assert.ok(readyIndex >= 0);
  const browserIndex = events.findIndex((event) => event.kind === 'browser');
  assert.ok(browserIndex > readyIndex);
  assert.deepEqual(events[browserIndex].urls, LOCAL_BROWSER_URLS);
  assert.equal(
    events[browserIndex].urls.some((url) => url.includes(':3000')),
    false,
  );
  assert.deepEqual(
    cleanedPids.sort((left, right) => left - right),
    [4700, 4701, 4702, 4703, 4704],
  );
});

test('browser 기본값은 닫혀 있고 명시적 옵션만 연다', () => {
  assert.equal(parseLauncherOptions([], {}).openBrowser, false);
  assert.equal(parseLauncherOptions(['--open-browser'], {}).openBrowser, true);
  assert.equal(
    parseLauncherOptions(['--no-browser'], { GREENHUB_OPEN_BROWSER: 'true' }).openBrowser,
    false,
  );
});

test('owned process tree cleanup은 정확한 child PID만 Windows taskkill에 전달한다', async () => {
  const calls = [];
  const child = fakeChild(4242);
  await terminateOwnedProcessTree(child, {
    platform: 'win32',
    execFileImpl: (command, args, options, callback) => {
      calls.push({ command, args, options });
      callback(null);
    },
  });

  assert.deepEqual(calls, [
    {
      command: 'taskkill.exe',
      args: ['/PID', '4242', '/T', '/F'],
      options: { windowsHide: true },
    },
  ]);
});

test('실제 OS process cleanup은 launcher가 시작한 process만 종료하고 unrelated process는 보존한다', {
  timeout: 20000,
}, async () => {
  const owned = spawnLongLivedProcess();
  const unrelated = spawnLongLivedProcess();

  try {
    await waitForProcessState(owned.pid, true);
    await waitForProcessState(unrelated.pid, true);
    await terminateOwnedProcessTree(owned, { platform: process.platform });
    await waitForProcessState(owned.pid, false);
    assert.equal(isProcessAlive(unrelated.pid), true);
  } finally {
    await terminateOwnedProcessTree(unrelated, { platform: process.platform });
    await waitForProcessState(unrelated.pid, false).catch(() => {});
  }
});

test('startup failure 뒤 launcher가 시작한 child 전부를 정리하고 unrelated PID를 건드리지 않는다', async () => {
  const children = [];
  const cleanedPids = [];
  let spawnCount = 0;

  await assert.rejects(
    runTestRuntime({
      baseEnvironment: { NODE_ENV: 'development' },
      portAvailabilityProbe: async () => true,
      spawnImpl: () => {
        const child = fakeChild(5000 + spawnCount);
        spawnCount += 1;
        children.push(child);
        if (spawnCount === 2) {
          setTimeout(() => child.emit('error', new Error('기동 실패')), 0);
        }
        return child;
      },
      terminateProcessTree: async (child) => {
        cleanedPids.push(child.pid);
      },
      signalSource: new EventEmitter(),
    }),
    (error) => error instanceof LocalRuntimeError || error instanceof ChildProcessExitError,
  );

  assert.equal(spawnCount, 5);
  assert.deepEqual(
    cleanedPids.sort((left, right) => left - right),
    [5000, 5001, 5002, 5003, 5004],
  );
  assert.equal(cleanedPids.includes(9999), false);
  assert.equal(children.length, 5);
});

test('owned child의 정상 코드 조기 종료도 premature termination failure로 처리한다', async () => {
  const cleanedPids = [];
  let nextPid = 5500;
  let firstChild;

  await assert.rejects(
    runTestRuntime({
      baseEnvironment: { NODE_ENV: 'development' },
      portAvailabilityProbe: async () => true,
      spawnImpl: () => {
        const child = fakeChild(nextPid++);
        if (!firstChild) {
          firstChild = child;
          setTimeout(() => {
            child.exitCode = 0;
            child.emit('exit', 0, null);
          }, 0);
        }
        return child;
      },
      terminateProcessTree: async (child) => {
        cleanedPids.push(child.pid);
      },
      signalSource: new EventEmitter(),
    }),
    (error) => error instanceof ChildProcessExitError && error.code === 0,
  );

  assert.deepEqual(
    cleanedPids.sort((left, right) => left - right),
    [5500, 5501, 5502, 5503, 5504],
  );
});

test('interrupt 요청은 idempotent cleanup으로 수렴한다', async () => {
  const cleanedPids = [];
  let nextPid = 6000;
  const runtime = createLocalRuntime({
    baseEnvironment: { NODE_ENV: 'development' },
    platform: 'win32',
    javaRuntime: TEST_JAVA_RUNTIME,
    spawnImpl: () => fakeChild(nextPid++),
    terminateProcessTree: async (child) => {
      cleanedPids.push(child.pid);
    },
  });

  runtime.start();
  runtime.requestStop(130, 'SIGINT');
  assert.deepEqual(await runtime.waitForTermination(), {
    kind: 'stop',
    exitCode: 130,
    signal: 'SIGINT',
  });
  await runtime.cleanup();
  await runtime.cleanup();

  assert.deepEqual(
    cleanedPids.sort((left, right) => left - right),
    [6000, 6001, 6002, 6003, 6004],
  );
});

test('--apps는 고른 앱만 정해진 순서로 해석하고 기본값은 세 앱 모두다', () => {
  assert.deepEqual(parseLauncherOptions([], {}).apps, ['consumer', 'seller', 'driver']);
  assert.deepEqual(parseLauncherOptions(['--apps=seller'], {}).apps, ['seller']);
  assert.deepEqual(parseLauncherOptions(['--apps=driver, seller,driver'], {}).apps, [
    'seller',
    'driver',
  ]);
});

test('모르는 앱 이름이나 빈 --apps는 거절한다', () => {
  for (const argument of ['--apps=admin', '--apps=seller,nope', '--apps=', '--apps', '--apps=,']) {
    assert.throws(
      () => parseLauncherOptions([argument], {}),
      (error) =>
        error instanceof LocalRuntimeConfigurationError &&
        /consumer, seller, driver/.test(error.message),
      argument,
    );
  }
});

test('모르는 앱 이름이면 lease·spawn 전에 끝난다', async () => {
  let started = 0;
  const count = () => {
    started += 1;
  };
  await assert.rejects(
    runTestRuntime({
      apps: ['nope'],
      baseEnvironment: { NODE_ENV: 'development' },
      acquireRuntimeLeaseImpl: async () => count(),
      spawnImpl: count,
      signalSource: new EventEmitter(),
    }),
    LocalRuntimeConfigurationError,
  );
  assert.equal(started, 0);
});

test('고른 앱만 띄우고 준비를 확인하되 lease·포트 확인은 전체 포트로 한다', async () => {
  const spawned = [];
  const requestedUrls = new Set();
  const probedPorts = [];
  const cleanedPids = [];
  const logs = [];
  let browserUrls;
  const signalSource = new EventEmitter();

  const exitCode = await runTestRuntime({
    apps: ['seller'],
    baseEnvironment: { NODE_ENV: 'development' },
    platform: 'linux',
    portAvailabilityProbe: async (port) => {
      probedPorts.push(port);
      return true;
    },
    spawnImpl: (_command, args) => {
      spawned.push(args.slice(0, 2).join(' '));
      return fakeChild(4800 + spawned.length);
    },
    readinessOptions: {
      portProbe: async () => true,
      fetchImpl: async (url) => {
        requestedUrls.add(url);
        return { status: 200, json: async () => ({ status: 'ok' }) };
      },
    },
    openBrowser: true,
    openBrowserImpl: async (urls) => {
      browserUrls = urls;
      signalSource.emit('SIGINT');
    },
    terminateProcessTree: async (child) => {
      cleanedPids.push(child.pid);
    },
    signalSource,
    logger: { log: (message) => logs.push(message), error: () => {} },
  });

  assert.equal(exitCode, 130);
  assert.deepEqual(spawned, ['emulators:start --only', '--filter api', '--filter seller']);
  assert.deepEqual([...requestedUrls].sort(), [
    'http://localhost:3000/health',
    'http://localhost:3002/login',
  ]);
  assert.deepEqual(probedPorts, [...FIXED_PORTS]);
  assert.deepEqual(browserUrls, ['http://localhost:3002/login']);
  assert.deepEqual(cleanedPids.sort(), [4801, 4802, 4803]);
  assert.ok(logs.includes('[local-runtime] READY: emulator, API, Seller/Admin'));
});

test('브라우저 URL은 API 없이 세 login 화면만 가진다', () => {
  assert.deepEqual(LOCAL_BROWSER_URLS, [
    'http://localhost:3001/login',
    'http://localhost:3002/login',
    'http://localhost:3003/login',
  ]);
});

test('동결된 fixed port 집합을 축소하지 않는다', () => {
  assert.deepEqual(FIXED_PORTS, [3000, 3001, 3002, 3003, 8080, 9099, 9199]);
});

test('C-lease. active foreign owner가 있으면 child spawn 전에 lease attribution과 함께 실패한다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  let spawnCount = 0;
  try {
    const owner = acquireRuntimeLease({
      directory: leaseDirectory,
      repositoryRoot: 'C:\\Develop\\greenhub-task-fe-local-01',
      launcherIdentity: 'foreign-launcher',
      ownerPid: 42421,
      leaseId: 'foreign-owner-lease',
    });

    await assert.rejects(
      runTestRuntime({
        leaseDirectory,
        leaseOptions: { isOwnerAlive: () => true },
        baseEnvironment: { NODE_ENV: 'development' },
        portAvailabilityProbe: async () => true,
        spawnImpl: () => {
          spawnCount += 1;
          return fakeChild(8000 + spawnCount);
        },
        readinessOptions: {
          timeoutMs: 200,
          pollIntervalMs: 10,
          portProbe: async () => false,
          fetchImpl: async () => ({ status: 503, json: async () => ({}) }),
        },
        signalSource: new EventEmitter(),
      }),
      (error) => {
        assert.ok(error instanceof LocalRuntimeLeaseError);
        assert.equal(error.ownerPid, 42421);
        assert.equal(error.ownerCheckout, 'C:\\Develop\\greenhub-task-fe-local-01');
        assert.match(error.message, /42421/);
        assert.match(error.message, /greenhub-task-fe-local-01/);
        return true;
      },
    );

    assert.equal(spawnCount, 0);
    assert.equal(leaseFileExists(owner.leasePath), true);
    assert.equal(readLeaseDocument(owner.leasePath).leaseId, 'foreign-owner-lease');
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});

test('lease 획득은 port preflight와 child spawn보다 먼저 발생한다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  const events = [];
  let spawnCount = 0;
  try {
    await assert.rejects(
      runTestRuntime({
        leaseDirectory,
        baseEnvironment: { NODE_ENV: 'development' },
        portAvailabilityProbe: async (port) => {
          events.push(`preflight:${port}`);
          return port !== 3000;
        },
        acquireRuntimeLeaseImpl: async (options) => {
          events.push('lease-acquire');
          return acquireRuntimeLease(options);
        },
        spawnImpl: () => {
          events.push('spawn');
          spawnCount += 1;
          return fakeChild(8100 + spawnCount);
        },
        signalSource: new EventEmitter(),
      }),
      (error) => error instanceof PortCollisionError,
    );

    assert.equal(spawnCount, 0);
    assert.equal(events[0], 'lease-acquire');
    assert.ok(events.some((event) => event.startsWith('preflight:')));
    assert.equal(events.includes('spawn'), false);
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});

test('F. lease 획득 후 port preflight가 실패하면 own lease를 해제한다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  let spawnCount = 0;
  try {
    await assert.rejects(
      runTestRuntime({
        leaseDirectory,
        baseEnvironment: { NODE_ENV: 'development' },
        portAvailabilityProbe: async () => false,
        spawnImpl: () => {
          spawnCount += 1;
          return fakeChild(8200 + spawnCount);
        },
        signalSource: new EventEmitter(),
      }),
      (error) => error instanceof PortCollisionError && error.ports.length === FIXED_PORTS.length,
    );

    assert.equal(spawnCount, 0);
    assert.equal(leaseFileExists(resolveLeaseFilePath(leaseDirectory)), false);
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});

test('G. 정상 shutdown에서 own lease를 해제하고 foreign lease는 건드리지 않는다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  const signalSource = new EventEmitter();
  const cleanedPids = [];
  let nextPid = 8300;
  try {
    const exitCode = await runTestRuntime({
      leaseDirectory,
      baseEnvironment: { NODE_ENV: 'development' },
      portAvailabilityProbe: async () => true,
      spawnImpl: () => fakeChild(nextPid++),
      readinessOptions: {
        portProbe: async () => true,
        fetchImpl: async (url) => ({
          status: 200,
          json: async () => (url.endsWith('/health') ? { status: 'ok' } : {}),
        }),
      },
      openBrowserImpl: async () => {
        signalSource.emit('SIGINT');
      },
      openBrowser: true,
      terminateProcessTree: async (child) => {
        cleanedPids.push(child.pid);
      },
      signalSource,
      logger: { log: () => {}, error: () => {} },
    });

    assert.equal(exitCode, 130);
    assert.equal(leaseFileExists(resolveLeaseFilePath(leaseDirectory)), false);
    assert.deepEqual(
      cleanedPids.sort((left, right) => left - right),
      [8300, 8301, 8302, 8303, 8304],
    );
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});

test('H-lease. launcher 실패 경로는 foreign lease instance를 삭제하지 않는다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  try {
    const owner = acquireRuntimeLease({
      directory: leaseDirectory,
      repositoryRoot: 'C:\\Develop\\greenhub-task-fe-local-01',
      ownerPid: 42421,
      leaseId: 'foreign-owner-h',
    });

    await assert.rejects(
      runTestRuntime({
        leaseDirectory,
        leaseOptions: { isOwnerAlive: () => true },
        baseEnvironment: { NODE_ENV: 'development' },
        portAvailabilityProbe: async () => true,
        spawnImpl: () => fakeChild(8400),
        readinessOptions: {
          timeoutMs: 200,
          pollIntervalMs: 10,
          portProbe: async () => false,
          fetchImpl: async () => ({ status: 503, json: async () => ({}) }),
        },
        signalSource: new EventEmitter(),
      }),
      (error) => error instanceof LocalRuntimeLeaseError,
    );

    assert.equal(leaseFileExists(owner.leasePath), true);
    assert.equal(readLeaseDocument(owner.leasePath).leaseId, 'foreign-owner-h');
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});

test('J. 기존 PortCollisionError 계약이 lease 도입 후에도 유지된다', async () => {
  const leaseDirectory = makeIsolatedLeaseDirectory();
  let spawnCount = 0;
  try {
    await assert.rejects(
      runTestRuntime({
        leaseDirectory,
        baseEnvironment: { NODE_ENV: 'development' },
        portAvailabilityProbe: async (port) => port !== 9099,
        spawnImpl: () => {
          spawnCount += 1;
          return fakeChild(8500 + spawnCount);
        },
        signalSource: new EventEmitter(),
      }),
      (error) => {
        assert.ok(error instanceof PortCollisionError);
        assert.deepEqual(error.ports, [9099]);
        assert.match(error.message, /9099/);
        return true;
      },
    );
    assert.equal(spawnCount, 0);
  } finally {
    removeIsolatedLeaseDirectory(leaseDirectory);
  }
});
