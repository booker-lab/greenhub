import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  deployCommand,
  evaluate,
  MISSING,
  PASS,
  parseArgs,
  readProjectSpec,
  run,
  UNKNOWN,
} from './e2e-index-precheck.mjs';
import { normalizeSpec } from './firestore-index-drift.mjs';

const PROJECT = 'greenhub-round-direct-e2e';
const ORDERS_INDEX = {
  collectionGroup: 'orders',
  queryScope: 'COLLECTION',
  fields: [
    { fieldPath: 'userId', order: 'ASCENDING' },
    { fieldPath: 'createdAt', order: 'DESCENDING' },
  ],
};
// #946이 새로 요구한 인덱스. 이 인덱스가 E2E 프로젝트에 없어 run 47541914655가 10건 실패했다.
const PAST_ROUNDS_INDEX = {
  collectionGroup: 'saleRounds',
  queryScope: 'COLLECTION',
  fields: [
    { fieldPath: 'storeId', order: 'ASCENDING' },
    { fieldPath: 'status', order: 'ASCENDING' },
    { fieldPath: 'schedule.orderOpenAt', order: 'DESCENDING' },
  ],
};
const OVERRIDE = {
  collectionGroup: 'orders',
  fieldPath: 'expiresAt',
  ttl: true,
  indexes: [{ order: 'ASCENDING', queryScope: 'COLLECTION' }],
};

const cliSuccess = (spec) => JSON.stringify({ status: 'success', result: spec });

function runWith({ file, projectText, cliStatus, env = {} }) {
  const files = new Map([['firestore.indexes.json', file]]);
  if (projectText !== undefined) files.set('project.json', projectText);
  const out = [];
  const summary = [];
  const argv = ['--project-output=project.json', `--project=${PROJECT}`];
  if (cliStatus !== undefined) argv.push(`--cli-status=${cliStatus}`);
  const result = run({
    argv,
    env,
    readFile: (path) => {
      if (!files.has(path) || files.get(path) === undefined) throw new Error('ENOENT');
      return files.get(path);
    },
    write: (text) => out.push(text),
    appendSummary: (text) => summary.push(text),
  });
  return { result, out: out.join(''), summary: summary.join('') };
}

test('파일의 복합 인덱스가 프로젝트에 모두 있으면 PASS', () => {
  const spec = { indexes: [ORDERS_INDEX, PAST_ROUNDS_INDEX], fieldOverrides: [OVERRIDE] };
  const { result, out } = runWith({
    file: JSON.stringify(spec),
    // 목록 순서와 생략된 기본값(queryScope·ASCENDING)이 달라도 같은 인덱스다.
    projectText: cliSuccess({
      indexes: [
        {
          collectionGroup: 'saleRounds',
          fields: [
            { fieldPath: 'storeId' },
            { fieldPath: 'status' },
            { fieldPath: 'schedule.orderOpenAt', order: 'DESCENDING' },
          ],
        },
        ORDERS_INDEX,
      ],
      fieldOverrides: [OVERRIDE],
    }),
  });
  assert.equal(result.status, PASS);
  assert.equal(result.exitCode, 0);
  assert.match(out, /composite_indexes: PASS - 프로젝트 2, 파일 2/);
});

test('파일에만 있는 복합 인덱스가 있으면 이름과 올리는 명령을 내고 실패한다', () => {
  const { result, out, summary } = runWith({
    file: JSON.stringify({ indexes: [ORDERS_INDEX, PAST_ROUNDS_INDEX] }),
    projectText: cliSuccess({ indexes: [ORDERS_INDEX], fieldOverrides: [] }),
    env: { GITHUB_ACTIONS: 'true' },
  });
  assert.equal(result.status, MISSING);
  assert.equal(result.exitCode, 1);
  assert.equal(result.missing, 1);
  assert.match(
    out,
    /프로젝트에 없음: saleRounds \(COLLECTION\) \[storeId ASC, status ASC, schedule\.orderOpenAt DESC\]/,
  );
  assert.ok(out.includes(deployCommand(PROJECT)));
  assert.match(out, /^::error title=E2E 프로젝트에 인덱스 없음::/m);
  assert.match(summary, /E2E Firestore 인덱스 사전 검사/);
});

test('필드 순서나 방향이 다르면 다른 인덱스로 본다', () => {
  const reversed = {
    ...PAST_ROUNDS_INDEX,
    fields: [
      PAST_ROUNDS_INDEX.fields[0],
      PAST_ROUNDS_INDEX.fields[1],
      { fieldPath: 'schedule.orderOpenAt', order: 'ASCENDING' },
    ],
  };
  const result = evaluate({
    file: normalizeSpec({ indexes: [PAST_ROUNDS_INDEX] }, 'file'),
    project: normalizeSpec({ indexes: [reversed] }, 'project'),
  });
  assert.equal(result.status, MISSING);
  assert.equal(result.missing.length, 1);
  assert.equal(result.extraInProject.length, 1);
});

test('프로젝트에만 있는 인덱스와 fieldOverride 차이는 참고로만 적고 통과한다', () => {
  const { result, out } = runWith({
    file: JSON.stringify({ indexes: [ORDERS_INDEX], fieldOverrides: [OVERRIDE] }),
    projectText: cliSuccess({ indexes: [ORDERS_INDEX, PAST_ROUNDS_INDEX], fieldOverrides: [] }),
    env: { GITHUB_ACTIONS: 'true' },
  });
  assert.equal(result.status, PASS);
  assert.equal(result.exitCode, 0);
  assert.equal(result.extraInProject, 1);
  assert.match(out, /참고\(프로젝트에만 있음\): saleRounds/);
  assert.match(out, /참고\(fieldOverride가 프로젝트에 없음\): orders\.expiresAt/);
  assert.doesNotMatch(out, /::error/);
});

test('조회 권한이 없어 CLI가 오류를 내면 UNKNOWN으로 경고만 하고 계속한다', () => {
  const { result, out } = runWith({
    file: JSON.stringify({ indexes: [ORDERS_INDEX] }),
    projectText: JSON.stringify({
      status: 'error',
      error:
        'Authorization failed. This account is missing the following required permissions on project greenhub-round-direct-e2e:\n\n  datastore.indexes.list',
    }),
    cliStatus: 1,
    env: { GITHUB_ACTIONS: 'true' },
  });
  assert.equal(result.status, UNKNOWN);
  assert.equal(result.exitCode, 0);
  assert.match(out, /composite_indexes: UNKNOWN - 프로젝트 인덱스 조회 실패: Authorization failed/);
  assert.match(out, /\(firebase exit 1\)/);
  assert.match(out, /^::warning title=E2E 인덱스 사전 검사 건너뜀::/m);
  assert.match(out, /확인하지 못했고/);
  assert.doesNotMatch(out, /PASS/);
});

test('출력이 없거나 JSON이 아니거나, CLI가 실패했는데 출력만 성공이어도 UNKNOWN이다', () => {
  const file = JSON.stringify({ indexes: [ORDERS_INDEX] });
  for (const input of [
    { projectText: undefined, cliStatus: 2 },
    { projectText: '', cliStatus: 1 },
    { projectText: 'Error: something', cliStatus: 0 },
    { projectText: cliSuccess({ indexes: [ORDERS_INDEX] }), cliStatus: 1 },
    { projectText: cliSuccess({ indexes: 'x' }), cliStatus: 0 },
  ]) {
    const { result } = runWith({ file, ...input });
    assert.equal(result.status, UNKNOWN, JSON.stringify(input));
    assert.equal(result.exitCode, 0, JSON.stringify(input));
  }
});

test('저장소의 index 파일을 읽거나 해석하지 못하면 실패한다(자기 입력은 fail closed)', () => {
  const projectText = cliSuccess({ indexes: [ORDERS_INDEX] });
  for (const file of [undefined, 'not json', JSON.stringify({ indexes: 'x' })]) {
    const { result, out } = runWith({ file, projectText });
    assert.equal(result.status, 'ERROR');
    assert.equal(result.exitCode, 1);
    assert.match(out, /^error: /);
  }
});

test('인자: 프로젝트 출력과 프로젝트 ID가 있어야 하고 모르는 인자는 거절한다', () => {
  assert.deepEqual(parseArgs(['--project-output=p.json', `--project=${PROJECT}`]), {
    file: 'firestore.indexes.json',
    cliStatus: 0,
    projectOutput: 'p.json',
    project: PROJECT,
  });
  assert.equal(
    parseArgs(['--project-output=p.json', `--project=${PROJECT}`, '--cli-status=2']).cliStatus,
    2,
  );
  for (const argv of [
    [`--project=${PROJECT}`],
    ['--project-output=p.json'],
    ['--project-output=p.json', '--project=Bad Project; rm -rf'],
    ['--project-output=p.json', `--project=${PROJECT}`, '--cli-status=abc'],
    ['--project-output=p.json', `--project=${PROJECT}`, '--deploy'],
  ]) {
    assert.throws(() => parseArgs(argv), /인자|필요|숫자/);
  }
  const { result } = runWith({ file: '{}', projectText: '{}', cliStatus: 'abc' });
  assert.equal(result.exitCode, 1);
});

test('readProjectSpec은 조회 실패 사유에 CLI 종료 코드를 붙인다', () => {
  assert.deepEqual(readProjectSpec({ text: null, cliStatus: 0 }), {
    ok: false,
    reason: '프로젝트 인덱스 출력 파일이 없습니다.',
  });
  assert.match(
    readProjectSpec({ text: '', cliStatus: 7 }).reason,
    /JSON이 아닙니다\.\(firebase exit 7\)$/,
  );
});

test('실제 firestore.indexes.json은 자기 자신과 비교하면 PASS이고, 지난 회차 인덱스를 빼면 MISSING이다', () => {
  const path = fileURLToPath(new URL('../../firestore.indexes.json', import.meta.url));
  const real = JSON.parse(readFileSync(path, 'utf8'));
  const file = normalizeSpec(real, 'file');
  assert.equal(evaluate({ file, project: normalizeSpec(real, 'project') }).status, PASS);

  const isPastRounds = (index) =>
    index.collectionGroup === 'saleRounds' &&
    JSON.stringify(index.fields.map((f) => f.fieldPath)) ===
      JSON.stringify(['storeId', 'status', 'schedule.orderOpenAt']);
  assert.equal(real.indexes.filter(isPastRounds).length, 1);
  const withoutPastRounds = { ...real, indexes: real.indexes.filter((i) => !isPastRounds(i)) };
  const result = evaluate({ file, project: normalizeSpec(withoutPastRounds, 'project') });
  assert.equal(result.status, MISSING);
  assert.equal(result.missing.length, 1);
  assert.equal(result.missing[0].collectionGroup, 'saleRounds');
});

test('workflow는 Playwright 설치 전에 사전 검사를 부르고, 조회 실패를 검사 스크립트에 넘긴다', () => {
  const workflow = readFileSync(
    fileURLToPath(new URL('../../.github/workflows/e2e-round-direct.yml', import.meta.url)),
    'utf8',
  );
  const precheck = workflow.indexOf('- name: E2E 프로젝트 Firestore 인덱스 사전 검사');
  assert.ok(precheck > workflow.indexOf('- name: 비운영 readiness 확인'));
  assert.ok(precheck < workflow.indexOf('- name: Playwright chromium 설치'));
  const step = workflow.slice(precheck, workflow.indexOf('- name: Playwright chromium 설치'));
  assert.match(
    step,
    /firestore:indexes --project "\$FIREBASE_PROJECT_ID" --json --non-interactive/,
  );
  assert.match(step, /node scripts\/release\/e2e-index-precheck\.mjs/);
  assert.match(step, /--cli-status="\$status"/);
  // 조회만 한다. 이 단계가 E2E 프로젝트에 인덱스를 올리지는 않는다.
  assert.doesNotMatch(step, /firebase[^\n]* deploy|firestore:indexes:|--force/);
  // 서비스 계정 키 파일은 단계가 끝나면 지운다.
  assert.match(step, /trap 'rm -f "\$key" "\$output"' EXIT/);
});
