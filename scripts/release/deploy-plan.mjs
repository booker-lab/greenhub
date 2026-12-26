#!/usr/bin/env node
/**
 * 운영 배포의 범위와 순서를 정한다(읽기 전용). `.github/workflows/production-deploy.yml`이 배포 전에 부른다.
 *
 *   node scripts/release/deploy-plan.mjs plan --sha=<40자리> --scope=<범위> [--order=auto|api-first|apps-first] \
 *     [--api-base=<운영 API 주소>] [--target-dir=<지정 SHA를 checkout한 폴더>]
 *   node scripts/release/deploy-plan.mjs status
 *
 * plan: 평소에는 API가 앱보다 먼저 나간다(새 앱이 보내는 칸을 예전 API가 거절하기 때문이다).
 *   API를 예전 SHA로 되돌릴 때는 거꾸로 앱이 먼저다. 그래서
 *   - 운영 API가 지정 SHA 이전(또는 같은) 버전이면 `api-first`.
 *   - 아니면 되돌리기로 보고 세 앱의 운영 버전을 읽는다. 지정 SHA보다 새 앱이 이번 범위 안에 있으면 `apps-first`,
 *     범위 밖에 있으면 아무것도 배포하지 않고 먼저 배포할 범위를 알린다.
 *   - 앱 내용이 지정 SHA와 같으면 SHA가 달라도 새 앱으로 보지 않는다(범위 안팎 모두). 그런 앱은 배포해도 빌드가 생략돼
 *     운영 SHA가 그대로라서, 먼저 내라고 하면 같은 안내가 되풀이된다.
 *   - 판단에 필요한 버전을 몇 번 읽어도 모르면 추측하지 않고 멈춘다. 장애 때 되돌리기가 막히지 않게 사람이
 *     `--order`로 순서를 고를 수 있고, 그때는 운영 상태를 읽지 않고 그대로 따른다.
 * status: 세 앱의 운영 도메인이 가리키는 배포의 SHA를 적는다. 배포 도구가 이 값을 읽을 수 있는지 미리 볼 때도 쓴다.
 *
 * git 이력이 있어야 한다(checkout fetch-depth: 0). 자격 증명은 VERCEL_PRODUCTION_TOKEN 하나이고 출력하지 않는다.
 * JSON 한 줄을 출력하고, 실패하면 exit 1.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { assertScope, SCOPE_TARGETS, SCOPES } from './deploy-scopes.mjs';
import {
  assertSha,
  compareAppContent,
  FRONTEND_APPS,
  readDomainSha,
  resolveProductionApiBase,
} from './production-deploy.mjs';

export { SCOPE_TARGETS, SCOPES };
/** 배포 순서를 정하는 방법. auto가 정하지 못할 때만 사람이 고른다(회차 런북 §11.2). */
export const ORDERS = Object.freeze(['auto', 'api-first', 'apps-first']);
const READ_ATTEMPTS = 3;
const READ_INTERVAL_MS = 5_000;

async function gitIsAncestor(ancestor, descendant) {
  try {
    await promisify(execFile)('git', ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch (error) {
    if (error?.code === 1) return false;
    throw error;
  }
}

/** 운영 API가 알려 주는 commit. `/health`가 503이어도 본문의 commit은 읽는다. */
async function readRunningApiSha({ apiBase, fetchImpl }) {
  const res = await fetchImpl(`${apiBase}/health`, { signal: AbortSignal.timeout(15_000) });
  const commit = (await res.json())?.commit;
  if (!commit) throw new Error(`/health에 commit이 없음(HTTP ${res.status})`);
  return assertSha(commit);
}

/** 일시적인 조회 실패는 몇 번 다시 읽고, 끝내 모르면 배포 전에 멈추게 던진다. */
async function readOrStop({ label, read, sleep }) {
  let reason;
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await sleep(READ_INTERVAL_MS);
    try {
      return await read();
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(
    `${label}을(를) 확인하지 못해 배포 순서를 정할 수 없습니다(${reason}). 아무것도 배포하지 않았습니다. ` +
      '잠시 뒤 다시 실행하고, 장애 때문에 기다릴 수 없으면 회차 런북 §11.2를 보고 order 입력으로 순서를 직접 고르세요.',
  );
}

/** 이 앱들만 먼저 배포할 수 있는 가장 좁은 범위. */
function scopeForApps(apps) {
  if (apps.every((app) => app === 'consumer')) return 'consumer';
  return apps.includes('consumer') ? 'frontends' : 'work-apps';
}

export async function planDeploy({
  sha,
  scope,
  order = 'auto',
  apiBase = resolveProductionApiBase(),
  token,
  fetchImpl = fetch,
  isAncestor = gitIsAncestor,
  isSameContent = compareAppContent,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  assertSha(sha);
  const targets = SCOPE_TARGETS[assertScope(scope)];
  if (!ORDERS.includes(order)) throw new Error(`order는 ${ORDERS.join('|')} 중 하나여야 합니다.`);
  const apps = FRONTEND_APPS.filter((app) => targets.includes(app));
  const plan = (chosen, runningApi = null) => ({
    scope,
    apps,
    order: chosen,
    decidedBy: order === 'auto' ? 'auto' : 'manual',
    runningApi,
  });
  if (order !== 'auto') return plan(order);
  if (!targets.includes('api')) return plan('api-first');

  // 지정 SHA가 떠 있는 버전을 담고 있는지까지 한 번에 읽는다. 이력에 없는 commit이면 비교할 수 없어 멈춘다.
  const inspect = (label, readSha) =>
    readOrStop({
      label,
      sleep,
      read: async () => {
        const running = await readSha();
        return { running, included: running === sha || (await isAncestor(running, sha)) };
      },
    });
  const api = await inspect('운영 API 버전', () => readRunningApiSha({ apiBase, fetchImpl }));
  if (api.included) return plan('api-first', api.running);

  const newer = [];
  for (const app of FRONTEND_APPS) {
    const { running, included } = await inspect(`${app} 앱 버전`, () => {
      if (!token) throw new Error('VERCEL_PRODUCTION_TOKEN 없음');
      return readDomainSha({ app, token, fetchImpl });
    });
    if (included) continue;
    const same = await readOrStop({
      label: `${app} 앱 내용이 지정 SHA와 같은지`,
      sleep,
      read: () => isSameContent({ app, from: running, to: sha }),
    });
    if (!same) newer.push({ app, running });
  }
  if (newer.some(({ app }) => !apps.includes(app))) {
    const list = newer.map(({ app, running }) => `${app} ${running.slice(0, 8)}`).join(', ');
    throw new Error(
      `운영 API(${api.running.slice(0, 8)})를 지정 SHA로 되돌리는 배포인데, 이 범위(${scope}) 밖에 더 새 앱이 있습니다: ` +
        `${list}. 앱을 먼저 되돌려야 합니다. 같은 SHA를 범위 ${scopeForApps(newer.map(({ app }) => app))}(으)로 먼저 배포한 뒤 ` +
        `${scope}을(를) 다시 실행하세요. 아무것도 배포하지 않았습니다.`,
    );
  }
  return plan(newer.length > 0 ? 'apps-first' : 'api-first', api.running);
}

/** 세 앱의 운영 도메인이 서비스하는 SHA. */
export async function readAppStatus({ token, fetchImpl = fetch }) {
  if (!token) throw new Error('VERCEL_PRODUCTION_TOKEN이 없어 실행을 멈춥니다.');
  const status = {};
  for (const app of FRONTEND_APPS) status[app] = await readDomainSha({ app, token, fetchImpl });
  return status;
}

export async function main(argv, { env = process.env, fetchImpl = fetch, isAncestor } = {}) {
  const [command, ...rest] = argv;
  const options = {};
  for (const arg of rest) {
    const match = /^--(sha|scope|order|api-base|target-dir)=(.*)$/.exec(arg);
    if (!match) throw new Error(`알 수 없는 인자: ${arg}`);
    options[match[1]] = match[2];
  }
  const token = env.VERCEL_PRODUCTION_TOKEN?.trim();
  if (command === 'status') return readAppStatus({ token, fetchImpl });
  if (command !== 'plan') throw new Error('명령은 plan|status 중 하나여야 합니다.');
  return planDeploy({
    sha: options.sha,
    scope: options.scope,
    order: options.order || 'auto',
    apiBase: resolveProductionApiBase(options['api-base']),
    token,
    fetchImpl,
    isAncestor,
    isSameContent: (input) =>
      compareAppContent({ ...input, targetRoot: options['target-dir'] || undefined }),
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    console.log(JSON.stringify({ ok: true, ...(await main(process.argv.slice(2))) }));
  } catch (error) {
    console.error(
      JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    process.exit(1);
  }
}
