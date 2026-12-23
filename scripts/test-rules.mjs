#!/usr/bin/env node
// Firestore·Storage 규칙 시험을 에뮬레이터에서 실행한다. CI(`Firebase rules (emulator)`)와 로컬이 같은 명령을 쓴다.
//
//   node scripts/test-rules.mjs        (또는 pnpm test:rules)
//
// 프록시가 있는 셸(HTTPS_PROXY 등)에서는 firebase-tools 15.23.0 이후가 에뮬레이터끼리의 127.0.0.1
// 호출까지 프록시로 보낸다. `lib/apiv2.js`가 `proxy-agent` 대신 undici `ProxyAgent`를 쓰면서 NO_PROXY를
// 보지 않기 때문이다. 그러면 Storage 규칙의 `firestore.get/exists` 교차 조회가 실패해, 허용해야 할
// 경우까지 거부된다. 그래서 에뮬레이터 실행 파일은 원래 환경(프록시 포함)으로 먼저 받아 두고,
// 시험은 프록시 변수를 뺀 환경으로 실행한다. 프록시가 없는 환경(CI)에서는 바로 시험만 실행한다.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// firebase-tools `lib/apiv2.js` `proxyURIFromEnv`가 읽는 이름들이다.
export const PROXY_ENV_NAMES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

// demo- 프로젝트는 에뮬레이터 전용이며 실제 Firebase에 접근하지 않는다.
export const RULES_PROJECT_ID = 'demo-greenhub';
export const RULES_EMULATORS = ['firestore', 'storage'];
// 두 파일이 같은 에뮬레이터를 쓰므로 순서대로 실행한다.
export const RULES_TEST_COMMAND =
  'node --test --test-concurrency=1 tests/firestore/firestore-rules.test.mjs tests/storage/storage-rules.test.mjs';

export function hasProxyEnv(env) {
  return PROXY_ENV_NAMES.some((name) => Boolean(env[name]));
}

/** 에뮬레이터와 시험 프로세스에 넘길 환경: 프록시 변수만 빼고 나머지는 그대로 둔다. */
export function emulatorEnv(env) {
  const next = { ...env };
  for (const name of PROXY_ENV_NAMES) delete next[name];
  return next;
}

/** 실행할 firebase 명령 목록. 프록시가 있으면 실행 파일 내려받기를 원래 환경으로 먼저 한다. */
export function planRulesTestRun(env) {
  const steps = [];
  if (hasProxyEnv(env)) {
    for (const emulator of RULES_EMULATORS) {
      steps.push({ args: [`setup:emulators:${emulator}`], env });
    }
  }
  steps.push({
    args: [
      'emulators:exec',
      '--only',
      RULES_EMULATORS.join(','),
      '--project',
      RULES_PROJECT_ID,
      RULES_TEST_COMMAND,
    ],
    env: emulatorEnv(env),
  });
  return steps;
}

function main() {
  // firebase-tools는 npx로 받지 않고 lockfile에 고정된 scripts devDependency를 쓴다(운영 배포 job과 같은 버전).
  const firebaseEntry = path.join(ROOT, 'scripts/node_modules/firebase-tools/lib/bin/firebase.js');
  for (const step of planRulesTestRun(process.env)) {
    const result = spawnSync(process.execPath, [firebaseEntry, ...step.args], {
      cwd: ROOT,
      env: step.env,
      stdio: 'inherit',
    });
    if (result.error) {
      console.error(`[test-rules] firebase ${step.args[0]} 실행 실패: ${result.error.message}`);
      process.exit(1);
    }
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
