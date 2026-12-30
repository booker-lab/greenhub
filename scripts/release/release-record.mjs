#!/usr/bin/env node
/**
 * 운영 배포 기록을 GitHub Release로 남긴다. `.github/workflows/production-deploy.yml`의 `record` job이
 * 배포 job 뒤에 부른다. 배포 기록 PR(docs/memory.md)을 손으로 쓰던 일을 대신한다.
 *
 *   node scripts/release/release-record.mjs --sha=<40자리> --scope=<deploy-scopes.mjs의 범위> \
 *     --api-platform=<railway|cloudrun> --e2e-run-id=<회차 E2E run ID> --run-id=<배포 run ID> \
 *     --results=<배포 결과 파일> [--outcome=<배포 job 결과, 기본 success>] [--run-attempt=<배포 job의 실행 번호, 기본 1>]
 *
 * - 결과 파일은 한 줄에 `단계<TAB>JSON`이다(배포 job이 production-deploy.mjs 출력을 모은 것).
 * - tag는 `prod-<KST 날짜>-<SHA 앞 8자리>`. 같은 이름이 이미 있으면 뒤에 run ID를 붙인다.
 * - 범위에 든 대상(API·앱 셋·인덱스·규칙)마다 그 대상을 마지막으로 배포한 `prod-` Release를 직전 배포로 본다.
 *   일부 범위 배포가 끼면 대상마다 직전 배포가 다르다. 직전 배포 링크(되돌릴 기준)는 대상별로 적고,
 *   변경 목록은 직전 배포들을 경계로 구간을 나눠 각 구간이 어느 대상에 처음 나가는지 적는다.
 *   직전 배포 기록이 없는 대상은 그 전 변경을 생략한다.
 * - 본문 첫 줄에 기계용 범위 표식(`<!-- release-scope: api -->`)을 남긴다. 표식이 없는 옛 Release는
 *   이름의 `범위 <scope>`로 읽고, 그것도 없으면 all로 본다.
 * - outcome이 success가 아니면 "부분 배포"다. 결과 파일에 있는 끝난 대상만 표식(`<!-- release-targets: api,seller -->`)과
 *   함께 남기고, 뒤의 배포도 그 대상만 이 기록을 직전 배포로 본다. API는 `/health`가 지정 SHA를 답한 것까지, 생략한 앱은
 *   운영 내용이 지정 SHA와 같은 것까지 확인된 때만 끝난 것으로 센다. 시작한 단계가 없으면 남기지 않는다.
 * - 범위가 all이고 끝까지 성공했을 때만 Latest로 표시한다. 일부 범위·부분 배포는 기록만 남긴다.
 * - 같은 배포 run의 같은 실행(run attempt)이 이미 있으면 새로 만들지 않는다. 같은 run을 다시 실행해 또 배포했으면
 *   새로 만든다. record job만 다시 돌 때는 실행 번호가 그대로이도록 배포 job이 넘긴 번호를 쓴다.
 *
 * 자격 증명: GITHUB_TOKEN(contents:write). 출력하지 않는다. JSON 한 줄을 출력하고, 실패하면 exit 1.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { assertScope, SCOPE_TARGETS, SCOPES } from './deploy-scopes.mjs';
import { assertSha, FRONTEND_APPS, REPO_NAME, REPO_ORG } from './production-deploy.mjs';

export const TAG_PREFIX = 'prod-';
export const API_PLATFORMS = Object.freeze(['railway', 'cloudrun']);
/** 배포 대상과 본문에 쓰는 이름. 순서는 본문 표기 순서다. */
export const TARGETS = Object.freeze({
  api: 'API',
  consumer: '손님 앱',
  seller: '판매자 앱',
  driver: '기사 앱',
  indexes: '인덱스',
  rules: '규칙',
});
/** 세 앱의 기준이 같을 때 한 이름으로 묶어 쓴다. */
const ALL_APPS_LABEL = '프런트';
const REPO_URL = `https://github.com/${REPO_ORG}/${REPO_NAME}`;
const API = `https://api.github.com/repos/${REPO_ORG}/${REPO_NAME}`;
// GitHub Release 본문 한도(125,000자)보다 여유를 둔다.
const MAX_BODY_LENGTH = 120_000;

export const runUrl = (runId) => `${REPO_URL}/actions/runs/${runId}`;
/** 본문에서 배포 run을 찾는 줄. 줄 끝까지 맞춰 run 123이 run 1234와 겹치지 않게 한다. */
const runLine = (runId, runAttempt = '1') =>
  `- 배포 run: ${runUrl(runId)}${Number(runAttempt) > 1 ? `/attempts/${runAttempt}` : ''}`;
/** 본문 첫 줄의 기계용 범위 표식. 화면에는 보이지 않는다. */
export const scopeMark = (scope) => `<!-- release-scope: ${scope} -->`;

/**
 * 이미 있는 Release의 범위. 기계용 표식 → 이름의 `범위 <scope>`(옛 Release) → all 순서로 읽는다.
 * 이름에 범위가 없던 것은 all 배포였다(releaseName은 all일 때 범위를 적지 않는다).
 */
export function releaseScope(release) {
  const mark = /^<!-- release-scope: ([a-z-]+) -->$/m.exec(release?.body ?? '');
  if (mark && SCOPES.includes(mark[1])) return mark[1];
  const named = /(?:^| · )범위 ([a-z-]+)(?: · |$)/.exec(release?.name ?? '');
  if (named && SCOPES.includes(named[1])) return named[1];
  return 'all';
}

/** 부분 배포에서 끝난 대상의 기계용 표식. */
const targetsMark = (targets) => `<!-- release-targets: ${targets.join(',')} -->`;

/** 부분 배포 기록이면 끝난 대상, 아니면 null. */
function partialTargets(release) {
  const mark = /^<!-- release-targets: ([a-z,]*) -->$/m.exec(release?.body ?? '');
  return mark ? mark[1].split(',').filter((target) => Object.hasOwn(TARGETS, target)) : null;
}

/** 이미 있는 Release가 실제로 배포한 대상. */
export function releaseTargets(release) {
  return partialTargets(release) ?? SCOPE_TARGETS[releaseScope(release)];
}

/** 배포 결과에서 끝난 것이 확인된 대상을 고른다. 예비 서버는 운영 대상이 아니라 세지 않는다. */
function completedTargets({ results, scope, sha }) {
  const done = new Set();
  for (const { step, result } of results) {
    if (!result || result.ok === false) continue;
    // API는 배포 명령이 끝난 것만으로는 부족하고, 운영 /health가 지정 SHA를 답해야 한다.
    if (step === 'health' && result.commit === sha) done.add('api');
    if (step === 'vercel' && (result.status !== 'skipped' || result.sameContentAs)) {
      done.add(result.app);
    }
    if (step === 'indexes' || step === 'rules') done.add(step);
  }
  return SCOPE_TARGETS[scope].filter((target) => done.has(target));
}

const byPublishedDesc = (a, b) =>
  String(b.published_at ?? '').localeCompare(String(a.published_at ?? ''));

/**
 * 이번 범위의 대상마다 그 대상을 마지막으로 배포한 Release를 고른다(없으면 null).
 * 목록 순서는 배포 순서가 아니다(같은 날 tag는 이름 역순으로 온다). created_at도 대상 커밋 날짜라
 * 쓸 수 없고, record job이 Release를 만든 시각인 published_at이 늦을수록 나중 배포로 본다.
 */
export function previousByTarget({ releases, targets }) {
  const published = releases
    .filter((release) => release.tag_name?.startsWith(TAG_PREFIX) && !release.draft)
    .sort(byPublishedDesc);
  return Object.fromEntries(
    targets.map((target) => [
      target,
      published.find((release) => releaseTargets(release).includes(target)) ?? null,
    ]),
  );
}

/**
 * 직전 배포들을 경계로 변경 구간을 나눈다. 새 구간부터 돌려준다.
 * 구간 `from → to`(to가 null이면 이번 배포)의 변경은 직전 배포가 from 이전(포함)인 대상에 이번에 처음 나간다.
 */
export function changeSegments(previous) {
  const bases = [];
  for (const release of Object.values(previous)) {
    if (release && !bases.some((known) => known.tag_name === release.tag_name)) bases.push(release);
  }
  bases.sort(byPublishedDesc).reverse();
  const order = (release) => bases.findIndex((known) => known.tag_name === release?.tag_name);
  return bases
    .map((from, index) => ({
      from,
      to: bases[index + 1] ?? null,
      targets: Object.keys(previous).filter((target) => {
        const at = order(previous[target]);
        return at !== -1 && at <= index;
      }),
    }))
    .reverse();
}

export function kstDate(now) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(now);
}

export function baseTag({ sha, now }) {
  return `${TAG_PREFIX}${kstDate(now).replaceAll('-', '')}-${sha.slice(0, 8)}`;
}

export function releaseName({ sha, scope, apiPlatform, now, partial = false }) {
  const parts = [`운영 배포 ${kstDate(now)} · ${sha.slice(0, 8)}`];
  if (scope !== 'all') parts.push(`범위 ${scope}`);
  if (apiPlatform !== 'railway') parts.push(`API ${apiPlatform}`);
  if (partial) parts.push('부분 배포');
  return parts.join(' · ');
}

/** `단계<TAB>JSON` 줄을 읽는다. JSON이 아닌 줄은 원문 그대로 둔다. */
export function parseResults(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const tab = line.indexOf('\t');
      const step = tab === -1 ? line : line.slice(0, tab);
      const raw = tab === -1 ? '' : line.slice(tab + 1);
      try {
        return { step, result: JSON.parse(raw), raw };
      } catch {
        return { step, result: null, raw };
      }
    });
}

const code = (value) => `\`${String(value).replaceAll('`', "'")}\``;
const cell = (value) => String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');

export function describeResult({ step, result, raw }) {
  if (!result) return { label: step, value: code(raw || '(빈 결과)') };
  switch (step) {
    case 'indexes':
      return { label: 'Firestore 인덱스', value: '모두 READY' };
    case 'railway':
      return {
        label: 'API(Railway)',
        value: `배포 ${code(result.deploymentId)} ${result.status ?? ''}`.trim(),
      };
    case 'cloudrun':
    case 'cloudrun-standby':
      if (result.ok === false) {
        return {
          label: step === 'cloudrun' ? 'API(Cloud Run)' : 'Cloud Run 예비 서버',
          value: `실패(단계 ${code(result.stage ?? '알 수 없음')}) — 이전 리비전 유지`,
        };
      }
      return {
        label: step === 'cloudrun' ? 'API(Cloud Run)' : 'Cloud Run 예비 서버',
        value: `리비전 ${code(result.revision)}${result.previous ? ` (이전 ${code(result.previous)})` : ''}`,
      };
    case 'health':
      return { label: 'API /health', value: `commit ${code(result.commit)}` };
    case 'vercel':
      return {
        label: `${result.app}(Vercel)`,
        value:
          result.status === 'skipped'
            ? `빌드 생략 — ${result.reason ?? ''}. 운영은 ${code(result.servedDeploymentId)} 그대로`
            : code(result.deploymentId),
      };
    case 'rules':
      return { label: 'Firestore·Storage 규칙', value: '배포됨' };
    default:
      return { label: step, value: code(raw) };
  }
}

const releaseLink = (release) => `[${release.tag_name}](${release.html_url})`;
/** 대상을 이름으로 묶는다. 세 앱이 모두 있고 sameKey가 같으면 하나로 묶는다. */
function labelled(targets, sameKey = () => '') {
  const together =
    FRONTEND_APPS.every((app) => targets.includes(app)) &&
    new Set(FRONTEND_APPS.map(sameKey)).size === 1;
  return targets
    .filter((target) => !together || !FRONTEND_APPS.includes(target) || target === FRONTEND_APPS[0])
    .map((target) => ({
      target,
      label: together && target === FRONTEND_APPS[0] ? ALL_APPS_LABEL : TARGETS[target],
    }));
}
const targetNames = (targets) =>
  labelled(targets)
    .map(({ label }) => label)
    .join(', ');

/** 앱을 예전 배포에 다시 연결하면 그때 빌드에 든 설정(결제 키 등)도 함께 돌아간다. 그래서 새로 빌드해 되돌린다. */
const ROLLBACK_NOTE =
  '되돌릴 때는 SHA를 골라 Production deploy workflow로 다시 배포한다(회차 런북 §11.2의 표).';

/** 직전 배포 줄. 대상마다 직전 배포가 다르면 대상별로 적는다(되돌릴 때 대상마다 기준이 다르다). */
function previousLine(previous) {
  const entries = Object.entries(previous ?? {});
  const tags = new Set(entries.map(([, release]) => release?.tag_name ?? null));
  if (tags.size <= 1) {
    const release = entries[0]?.[1];
    return release
      ? `- 직전 배포: ${releaseLink(release)} — ${ROLLBACK_NOTE}`
      : '- 직전 배포: Release 기록 없음. 그 전 이력은 `docs/memory.md` 5절.';
  }
  const parts = labelled(Object.keys(previous), (app) => previous[app]?.tag_name ?? '').map(
    ({ target, label }) =>
      `${label} ${previous[target] ? releaseLink(previous[target]) : 'Release 기록 없음'}`,
  );
  return `- 직전 배포(대상별): ${parts.join(' · ')} — ${ROLLBACK_NOTE}`;
}

/** 구간별 변경 목록을 본문 텍스트로 만든다. 구간이 하나뿐이면 예전처럼 목록만 둔다. */
export function renderChanges({ previous, segments, notes }) {
  const missing = Object.keys(previous).filter((target) => !previous[target]);
  const lines = [];
  if (segments.length > 1) {
    lines.push(
      '대상마다 직전 배포가 달라 구간을 나눈다. 각 구간의 변경은 적힌 대상에 이번에 처음 나간다.',
      '',
    );
  }
  segments.forEach((segment, index) => {
    if (segments.length > 1) {
      const to = segment.to ? releaseLink(segment.to) : '이번 배포';
      lines.push(`#### ${releaseLink(segment.from)} → ${to} · ${targetNames(segment.targets)}`, '');
    }
    lines.push(notes[index]?.trim() || '(변경 목록을 받지 못했다)', '');
  });
  if (missing.length && segments.length) {
    lines.push(`${targetNames(missing)}: 직전 배포 Release가 없어 그 전 변경은 생략했다.`);
  }
  return lines.join('\n').trim() || null;
}

function partialLine({ scope, outcome, targets }) {
  if (targets.length === 0) {
    return (
      `- **부분 배포**: 배포 run이 끝까지 성공하지 못했고(결과 ${code(outcome)}) 끝난 것이 확인된 대상이 없다. ` +
      '아래 표의 대상은 이미 바뀌었을 수 있으니 배포 run과 운영 상태를 본다.'
    );
  }
  const left = SCOPE_TARGETS[scope].filter((target) => !targets.includes(target));
  const detail = left.length
    ? `끝나지 않은 대상: ${targetNames(left)}. 이 대상은 중간 상태일 수 있으니 배포 run을 본다.`
    : '모든 대상이 나갔지만 배포 뒤 확인이 통과하지 못했다.';
  return `- **부분 배포**: 배포 run이 끝까지 성공하지 못했다(결과 ${code(outcome)}). ${detail}`;
}

export function buildReleaseBody({
  sha,
  scope,
  apiPlatform,
  e2eRunId,
  runId,
  runAttempt,
  results,
  previous,
  changes,
  outcome = 'success',
  targets = SCOPE_TARGETS[scope],
}) {
  const partial = outcome !== 'success';
  const lines = [
    scopeMark(scope),
    ...(partial ? [targetsMark(targets)] : []),
    '## 운영 배포 기록',
    '',
    ...(partial ? [partialLine({ scope, outcome, targets })] : []),
    `- SHA: ${code(sha)}`,
    `- 범위: ${code(scope)} · API: ${code(apiPlatform)}`,
    runLine(runId, runAttempt),
    `- 원격 회차 E2E run: ${runUrl(e2eRunId)}`,
    ...(targets.length ? [previousLine(previous)] : []),
    '',
    '### 배포 결과',
    '',
  ];
  if (results.length) {
    lines.push('| 대상 | 결과 |', '|---|---|');
    for (const entry of results) {
      const { label, value } = describeResult(entry);
      lines.push(`| ${cell(label)} | ${cell(value)} |`);
    }
  } else {
    lines.push('배포 결과가 전달되지 않았다. 배포 run 요약을 본다.');
  }
  lines.push('', '### 변경', '');
  const noChanges = targets.length
    ? '직전 배포 Release가 없어 변경 목록을 생략했다.'
    : '끝난 것이 확인된 대상이 없어 변경 목록을 생략했다.';
  lines.push(changes?.trim() || noChanges);
  const body = `${lines.join('\n')}\n`;
  return body.length > MAX_BODY_LENGTH
    ? `${body.slice(0, MAX_BODY_LENGTH)}\n\n(길이 한도로 잘림. 배포 run 요약을 본다.)\n`
    : body;
}

async function github({ token, fetchImpl, method = 'GET', path, body, allow404 = false }) {
  const res = await fetchImpl(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (allow404 && res.status === 404) return null;
  const text = await res.text();
  if (!res.ok)
    throw new Error(`GitHub ${method} ${path} HTTP ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export async function recordRelease({
  sha,
  scope,
  apiPlatform,
  e2eRunId,
  runId,
  runAttempt = '1',
  results,
  outcome = 'success',
  token,
  fetchImpl = fetch,
  now = new Date(),
}) {
  assertSha(sha);
  assertScope(scope);
  if (!API_PLATFORMS.includes(apiPlatform)) {
    throw new Error(`api-platform은 ${API_PLATFORMS.join('|')} 중 하나여야 합니다.`);
  }
  for (const [name, value] of [
    ['e2e-run-id', e2eRunId],
    ['run-id', runId],
    ['run-attempt', runAttempt],
  ]) {
    if (!/^\d+$/.test(String(value ?? ''))) throw new Error(`${name}은(는) 숫자여야 합니다.`);
  }
  if (!token) throw new Error('GITHUB_TOKEN이 없어 실행을 멈춥니다.');
  const partial = outcome !== 'success';
  const targets = partial ? completedTargets({ results, scope, sha }) : SCOPE_TARGETS[scope];
  if (partial && !results.some(({ step }) => step !== 'cloudrun-standby'))
    return { status: 'nothing-deployed' };
  const call = (options) => github({ token, fetchImpl, ...options });

  // 배포 기록은 하루 몇 건이라 첫 쪽(100건)만 본다.
  const releases = (await call({ path: '/releases?per_page=100' })) ?? [];
  const existing = releases.find((release) =>
    release.body?.split('\n').includes(runLine(runId, runAttempt)),
  );
  if (existing) {
    return { status: 'exists', tag: existing.tag_name, url: existing.html_url };
  }
  const previous = previousByTarget({ releases, targets });

  const taken = async (name) =>
    releases.some((release) => release.tag_name === name) ||
    (await call({ path: `/git/ref/tags/${name}`, allow404: true })) !== null;
  let tag = baseTag({ sha, now });
  if (await taken(tag)) {
    const withRun = `${tag}-${runId}`;
    tag = withRun;
    for (let n = 2; await taken(tag); n += 1) tag = `${withRun}-${n}`;
  }

  // 구간마다 GitHub가 변경 목록을 만든다. 마지막 구간의 끝은 새 tag(아직 없음), 나머지는 이미 있는 tag다.
  const segments = changeSegments(previous);
  const notes = [];
  for (const segment of segments) {
    const result = await call({
      method: 'POST',
      path: '/releases/generate-notes',
      body: segment.to
        ? { tag_name: segment.to.tag_name, previous_tag_name: segment.from.tag_name }
        : { tag_name: tag, target_commitish: sha, previous_tag_name: segment.from.tag_name },
    });
    notes.push(result?.body ?? null);
  }
  const changes = renderChanges({ previous, segments, notes });

  const created = await call({
    method: 'POST',
    path: '/releases',
    body: {
      tag_name: tag,
      target_commitish: sha,
      name: releaseName({ sha, scope, apiPlatform, now, partial }),
      body: buildReleaseBody({
        sha,
        scope,
        apiPlatform,
        e2eRunId,
        runId,
        runAttempt,
        results,
        previous,
        changes,
        outcome,
        targets,
      }),
      make_latest: scope === 'all' && !partial ? 'true' : 'false',
    },
  });
  return {
    status: 'created',
    tag,
    url: created?.html_url ?? null,
    previous: Object.fromEntries(
      Object.entries(previous).map(([target, release]) => [target, release?.tag_name ?? null]),
    ),
  };
}

export function parseArgs(argv) {
  const options = {};
  for (const arg of argv) {
    const match = /^--([a-z0-9-]+)=(.*)$/.exec(arg);
    if (!match) throw new Error(`알 수 없는 인자: ${arg}`);
    options[match[1]] = match[2];
  }
  return options;
}

export async function main(
  argv,
  {
    env = process.env,
    fetchImpl = fetch,
    readFile = (path) => readFileSync(path, 'utf8'),
    now,
  } = {},
) {
  const options = parseArgs(argv);
  return recordRelease({
    sha: options.sha,
    scope: options.scope,
    apiPlatform: options['api-platform'],
    e2eRunId: options['e2e-run-id'],
    runId: options['run-id'],
    runAttempt: options['run-attempt'] || '1',
    results: options.results ? parseResults(readFile(options.results)) : [],
    outcome: options.outcome || 'success',
    token: env.GITHUB_TOKEN?.trim(),
    fetchImpl,
    now,
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const result = await main(process.argv.slice(2));
    console.log(JSON.stringify({ ok: true, ...result }));
  } catch (error) {
    console.error(
      JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    process.exit(1);
  }
}
