#!/usr/bin/env node
/**
 * 회차 E2E를 돌리기 전에, E2E Firebase 프로젝트가 `firestore.indexes.json`의 복합 인덱스를 모두 갖췄는지
 * 모양(이름·필드)으로만 확인한다(읽기 전용). `.github/workflows/e2e-round-direct.yml`이 부른다.
 *
 *   firebase firestore:indexes --project <E2E 프로젝트> --json > project.json
 *   node scripts/release/e2e-index-precheck.mjs --project-output=project.json --project=<E2E 프로젝트> \
 *     [--file=firestore.indexes.json] [--cli-status=<firebase 종료 코드>]
 *
 * 왜 있나: 새 복합 인덱스를 요구하는 쿼리가 main에 들어가도 E2E 프로젝트에는 인덱스를 올리는 경로가 없어,
 * 회차 E2E가 수 분 뒤 화면 시험 여러 건의 실패로만 드러났다(BACKLOG `E2E-FIREBASE-INDEX-SYNC`).
 *
 * 판정:
 * - PASS    파일의 복합 인덱스가 프로젝트에 모두 있다. exit 0.
 * - MISSING 파일에는 있는데 프로젝트에 없는 복합 인덱스가 있다. 목록과 올리는 명령을 내고 exit 1.
 * - UNKNOWN 프로젝트 인덱스를 조회하지 못했다(권한 없음·CLI 오류·출력 해석 실패). 경고만 내고 exit 0.
 *           이 검사는 진단을 앞당기는 장치이고, 판정은 뒤따르는 E2E가 한다. 못 본 것을 통과로 적지 않는다.
 * - 저장소의 index 파일을 읽거나 해석하지 못하면 exit 1(자기 입력은 fail closed).
 *
 * 프로젝트에만 있는 인덱스와 fieldOverrides 차이는 쿼리를 막지 않거나 판정 근거가 약해 참고로만 적는다.
 * 비교 규칙은 `firestore-index-drift.mjs`와 같다. 문서 데이터는 읽지 않는다.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  DriftInputError,
  describeFieldOverride,
  describeIndex,
  diffSpecs,
  normalizeSpec,
  parseProductionOutput,
} from './firestore-index-drift.mjs';

export const PASS = 'PASS';
export const MISSING = 'MISSING';
export const UNKNOWN = 'UNKNOWN';

const PROJECT_ID_PATTERN = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const MESSAGE_LIMIT = 300;

function oneLine(value) {
  return String(value).replace(/\s+/g, ' ').trim().slice(0, MESSAGE_LIMIT);
}

export function parseArgs(argv) {
  const args = { file: 'firestore.indexes.json', cliStatus: 0 };
  for (const arg of argv) {
    const match = /^--(project-output|file|project|cli-status)=(.+)$/.exec(arg);
    if (!match) throw new DriftInputError(`알 수 없는 인자: ${oneLine(arg)}`);
    if (match[1] === 'project-output') args.projectOutput = match[2];
    else if (match[1] === 'cli-status') {
      if (!/^\d{1,3}$/.test(match[2])) throw new DriftInputError('--cli-status는 숫자여야 합니다.');
      args.cliStatus = Number(match[2]);
    } else args[match[1]] = match[2];
  }
  if (!args.projectOutput) {
    throw new DriftInputError(
      '--project-output=<firestore:indexes --json 출력 파일>이 필요합니다.',
    );
  }
  if (!args.project || !PROJECT_ID_PATTERN.test(args.project)) {
    throw new DriftInputError('--project=<Firebase 프로젝트 ID>가 필요합니다.');
  }
  return args;
}

/** 프로젝트에 인덱스를 올리는 명령. MISSING일 때 그대로 보여 준다. */
export function deployCommand(project) {
  return `firebase deploy --only firestore:indexes --project ${project}`;
}

/**
 * 프로젝트 인덱스 조회 결과를 읽는다. 조회하지 못했으면 { ok: false, reason }.
 * CLI가 실패했는데 출력이 성공처럼 보이는 경우도 조회 실패로 본다.
 */
export function readProjectSpec({ text, cliStatus }) {
  const exit = cliStatus === 0 ? '' : `(firebase exit ${cliStatus})`;
  if (text === null) return { ok: false, reason: `프로젝트 인덱스 출력 파일이 없습니다.${exit}` };
  try {
    const spec = normalizeSpec(parseProductionOutput(text), 'project');
    if (cliStatus !== 0) {
      return { ok: false, reason: `firebase firestore:indexes가 실패했습니다.${exit}` };
    }
    return { ok: true, spec };
  } catch (error) {
    const message =
      error instanceof DriftInputError ? error.message : '출력을 해석하지 못했습니다.';
    // parseProductionOutput의 문구는 운영 점검용이라 여기서는 대상 이름만 바꿔 쓴다.
    return {
      ok: false,
      reason: `${oneLine(message.replaceAll('운영 인덱스', '프로젝트 인덱스'))}${exit}`,
    };
  }
}

/** 정규화된 파일·프로젝트 spec을 비교해 판정한다. */
export function evaluate({ file, project }) {
  const diff = diffSpecs({ production: project, file });
  const missing = diff.indexes.onlyInFile;
  return {
    status: missing.length > 0 ? MISSING : PASS,
    counts: { file: diff.indexes.file, project: diff.indexes.production },
    missing,
    extraInProject: diff.indexes.onlyInProduction,
    fieldOverrides: diff.fieldOverrides,
  };
}

export function formatResult(result, project) {
  const lines = [
    `composite_indexes: ${result.status} - 프로젝트 ${result.counts.project}, 파일 ${result.counts.file}`,
  ];
  for (const index of result.missing) lines.push(`  프로젝트에 없음: ${describeIndex(index)}`);
  for (const index of result.extraInProject) {
    lines.push(`  참고(프로젝트에만 있음): ${describeIndex(index)}`);
  }
  const fo = result.fieldOverrides;
  for (const o of fo.onlyInFile) {
    lines.push(`  참고(fieldOverride가 프로젝트에 없음): ${describeFieldOverride(o)}`);
  }
  for (const { production, file } of fo.different) {
    lines.push(`  참고(fieldOverride 다름, 프로젝트): ${describeFieldOverride(production)}`);
    lines.push(`  참고(fieldOverride 다름, 파일): ${describeFieldOverride(file)}`);
  }
  if (result.status === MISSING) {
    lines.push(
      `E2E 프로젝트에 인덱스를 올린 뒤(READY까지 기다림) 다시 실행하세요: ${deployCommand(project)}`,
    );
  }
  lines.push(
    JSON.stringify({
      status: result.status,
      project: result.counts.project,
      file: result.counts.file,
      missing: result.missing.length,
      extraInProject: result.extraInProject.length,
    }),
  );
  return `${lines.join('\n')}\n`;
}

function defaultAppendSummary(env) {
  const file = env.GITHUB_STEP_SUMMARY;
  return file ? (text) => appendFileSync(file, text) : () => {};
}

function readOptional(readFile, path) {
  try {
    return readFile(path);
  } catch {
    return null;
  }
}

/** 검사를 실행한다. exitCode 1은 인덱스가 빠졌거나 저장소 입력을 읽지 못한 경우뿐이다. */
export function run({
  argv = process.argv.slice(2),
  env = process.env,
  readFile = (path) => readFileSync(path, 'utf8'),
  write = (text) => process.stdout.write(text),
  appendSummary = defaultAppendSummary(env),
} = {}) {
  const title = '## E2E Firestore 인덱스 사전 검사(E2E 프로젝트 ↔ firestore.indexes.json)\n\n';
  const inActions = env.GITHUB_ACTIONS === 'true';
  const report = (text, result) => {
    write(text);
    appendSummary(`${title}\`\`\`\n${text}\`\`\`\n`);
    return result;
  };

  let args;
  let fileSpec;
  try {
    args = parseArgs(argv);
    const fileText = readOptional(readFile, args.file);
    if (fileText === null) throw new DriftInputError('index 파일을 읽지 못했습니다.');
    let parsed;
    try {
      parsed = JSON.parse(fileText);
    } catch {
      throw new DriftInputError('index 파일이 JSON이 아닙니다.');
    }
    fileSpec = normalizeSpec(parsed, 'file');
  } catch (error) {
    const message =
      error instanceof DriftInputError ? error.message : (error?.name ?? '알 수 없는 오류');
    return report(`error: ${message}\n`, { status: 'ERROR', exitCode: 1 });
  }

  const project = readProjectSpec({
    text: readOptional(readFile, args.projectOutput),
    cliStatus: args.cliStatus,
  });
  if (!project.ok) {
    const text =
      `composite_indexes: ${UNKNOWN} - ${project.reason}\n` +
      '사전 검사를 건너뜁니다. 인덱스가 빠졌는지는 확인하지 못했고, 판정은 뒤따르는 E2E가 합니다.\n';
    if (inActions) {
      write(
        '::warning title=E2E 인덱스 사전 검사 건너뜀::E2E 프로젝트 인덱스를 조회하지 못했습니다. Step summary를 확인하세요.\n',
      );
    }
    return report(text, { status: UNKNOWN, exitCode: 0, reason: project.reason });
  }

  const result = evaluate({ file: fileSpec, project: project.spec });
  if (result.status === MISSING && inActions) {
    write(
      `::error title=E2E 프로젝트에 인덱스 없음::firestore.indexes.json의 복합 인덱스 ${result.missing.length}개가 E2E 프로젝트에 없습니다. Step summary를 확인하세요.\n`,
    );
  }
  return report(formatResult(result, args.project), {
    status: result.status,
    exitCode: result.status === MISSING ? 1 : 0,
    missing: result.missing.length,
    extraInProject: result.extraInProject.length,
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exit(run().exitCode);
}
