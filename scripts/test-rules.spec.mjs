import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  PROXY_ENV_NAMES,
  RULES_TEST_COMMAND,
  emulatorEnv,
  hasProxyEnv,
  planRulesTestRun,
} from './test-rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('규칙 시험 실행 환경', () => {
  it('프록시 변수만 빼고 나머지 환경은 그대로 넘긴다', () => {
    const env = {
      HTTPS_PROXY: 'http://127.0.0.1:3128',
      https_proxy: 'http://127.0.0.1:3128',
      HTTP_PROXY: 'http://127.0.0.1:3128',
      http_proxy: 'http://127.0.0.1:3128',
      NO_PROXY: 'localhost,127.0.0.1',
      JAVA_TOOL_OPTIONS: '-Dhttps.proxyHost=127.0.0.1',
      PATH: '/usr/bin',
    };

    assert.deepEqual(emulatorEnv(env), {
      NO_PROXY: 'localhost,127.0.0.1',
      JAVA_TOOL_OPTIONS: '-Dhttps.proxyHost=127.0.0.1',
      PATH: '/usr/bin',
    });
    // 넘겨받은 환경은 바꾸지 않는다(내려받기 단계가 원래 환경을 쓴다).
    assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:3128');
  });

  it('firebase-tools가 읽는 네 이름 가운데 하나라도 있으면 프록시 환경으로 본다', () => {
    for (const name of PROXY_ENV_NAMES) {
      assert.equal(hasProxyEnv({ [name]: 'http://127.0.0.1:3128' }), true, name);
    }
    assert.equal(hasProxyEnv({ NO_PROXY: 'localhost', HTTPS_PROXY: '' }), false);
  });

  it('프록시가 없으면 시험만 실행한다(CI)', () => {
    const steps = planRulesTestRun({ PATH: '/usr/bin' });

    assert.deepEqual(
      steps.map((step) => step.args),
      [
        [
          'emulators:exec',
          '--only',
          'firestore,storage',
          '--project',
          'demo-greenhub',
          RULES_TEST_COMMAND,
        ],
      ],
    );
  });

  it('프록시가 있으면 실행 파일을 원래 환경으로 먼저 받고, 시험은 프록시 없이 실행한다', () => {
    const env = { HTTPS_PROXY: 'http://127.0.0.1:3128', PATH: '/usr/bin' };

    const steps = planRulesTestRun(env);

    assert.deepEqual(
      steps.map((step) => step.args[0]),
      ['setup:emulators:firestore', 'setup:emulators:storage', 'emulators:exec'],
    );
    assert.equal(steps[0].env.HTTPS_PROXY, 'http://127.0.0.1:3128');
    assert.equal(steps[1].env.HTTPS_PROXY, 'http://127.0.0.1:3128');
    assert.equal('HTTPS_PROXY' in steps[2].env, false);
    assert.equal(steps[2].env.PATH, '/usr/bin');
  });

  it('두 규칙 시험 파일을 한 에뮬레이터에서 순서대로 실행한다', () => {
    assert.match(RULES_TEST_COMMAND, /--test-concurrency=1/);
    assert.match(RULES_TEST_COMMAND, /tests\/firestore\/firestore-rules\.test\.mjs/);
    assert.match(RULES_TEST_COMMAND, /tests\/storage\/storage-rules\.test\.mjs/);
  });
});

describe('규칙 시험 진입점', () => {
  it('CI의 규칙 job과 루트 스크립트가 같은 실행 스크립트를 쓴다', () => {
    const workflow = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    const rulesJob = workflow.slice(workflow.indexOf('\n  rules:'), workflow.indexOf('\n  build:'));
    assert.match(rulesJob, /run: node scripts\/test-rules\.mjs/);
    assert.doesNotMatch(rulesJob, /emulators:exec/);

    const rootPackage = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(rootPackage.scripts['test:rules'], 'node scripts/test-rules.mjs');
  });
});
