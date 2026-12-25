#!/usr/bin/env node
/**
 * 운영 배포의 범위와 순서를 정한다(읽기 전용). `.github/workflows/production-deploy.yml`이 배포 전에 부른다.
 *
 *   node scripts/release/deploy-plan.mjs plan --sha=<40자리> --scope=<범위> [--api-base=<운영 API 주소>]
 *   node scripts/release/deploy-plan.mjs status
 *
 * plan: 평소에는 API가 앱보다 먼저 나간다(새 앱이 보내는 칸을 예전 API가 거절하기 때문이다).
 *   API를 예전 SHA로 되돌릴 때는 거꾸로 앱이 먼저다. 그래서
 *   - 운영 API가 지정 SHA 이전(또는 같은) 버전이면 `api-first`.
 *   - 아니면 되돌리기로 보고 세 앱의 운영 버전을 읽는다. 지정 SHA보다 새 앱이 이번 범위 안에 있으면 `apps-first`,
 *     범위 밖에 있으면 아무것도 배포하지 않고 먼저 배포할 범위를 알린다.
 *   - 운영 API 버전을 읽지 못해도 되돌리기로 본다(장애 때 되돌리는 경우가 여기에 든다).
 * status: 세 앱의 운영 도메인이 가리키는 배포의 SHA를 적는다. 배포 도구가 이 값을 읽을 수 있는지 미리 볼 때도 쓴다.
 *
 * git 이력이 있어야 한다(checkout fetch-depth: 0). 자격 증명은 VERCEL_PRODUCTION_TOKEN 하나이고 출력하지 않는다.
 * JSON 한 줄을 출력하고, 실패하면 exit 1.
 */
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  assertSha,
  FRONTEND_APPS,
  readDomainSha,
  resolveProductionApiBase,
} from './production-deploy.mjs';

/** 범위가 배포하는 대상. 순서는 기록 표기 순서다. production-deploy.yml의 단계 조건과 같다(spec이 확인). */
export const SCOPE_TARGETS = Object.freeze({
  all: Object.freeze(['api', 'consumer', 'seller', 'driver', 'indexes', 'rules']),
  // 손님 앱을 뺀 서버와 업무 앱. 손님 화면을 그대로 두어야 할 때 쓴다.
  work: Object.freeze(['api', 'seller', 'driver']),
  indexes: Object.freeze(['indexes']),
  api: Object.freeze(['api']),
  frontends: Object.freeze(['consumer', 'seller', 'driver']),
  consumer: Object.freeze(['consumer']),
  'work-apps': Object.freeze(['seller', 'driver']),
  rules: Object.freeze(['rules']),
});
export const SCOPES = Object.freeze(Object.keys(SCOPE_TARGETS));

async function gitIsAncestor(ancestor, descendant) {
  try {
    await promisify(execFile)('git', ['merge-base', '--is-ancestor', ancestor, descendant]);
    return true;
  } catch (error) {
    if (error?.code === 1) return false;
    throw error;
  }
}

/** 운영 API가 알려 주는 commit. `/health`가 503이어도 본문의 commit은 읽는다. 못 읽으면 null. */
async function readRunningApiSha({ apiBase, fetchImpl }) {
  try {
    const res = await fetchImpl(`${apiBase}/health`, { signal: AbortSignal.timeout(15_000) });
    return assertSha((await res.json())?.commit);
  } catch {
    return null;
  }
}

/** 이 앱들만 먼저 배포할 수 있는 가장 좁은 범위. */
function scopeForApps(apps) {
  if (apps.every((app) => app === 'consumer')) return 'consumer';
  return apps.includes('consumer') ? 'frontends' : 'work-apps';
}

export async function planDeploy({
  sha,
  scope,
  apiBase = resolveProductionApiBase(),
  token,
  fetchImpl = fetch,
  isAncestor = gitIsAncestor,
}) {
  assertSha(sha);
  if (!SCOPES.includes(scope)) throw new Error(`scope는 ${SCOPES.join('|')} 중 하나여야 합니다.`);
  const targets = SCOPE_TARGETS[scope];
  const apps = FRONTEND_APPS.filter((app) => targets.includes(app));
  if (!targets.includes('api')) return { scope, apps, order: 'api-first', runningApi: null };

  // 비교할 수 없는 commit(이력에 없음)은 지정 SHA에 들어 있지 않은 것으로 본다.
  const included = async (running) => {
    if (running === sha) return true;
    try {
      return await isAncestor(running, sha);
    } catch {
      return false;
    }
  };
  const runningApi = await readRunningApiSha({ apiBase, fetchImpl });
  if (runningApi && (await included(runningApi))) {
    return { scope, apps, order: 'api-first', runningApi };
  }

  const newer = [];
  const reasons = [];
  for (const app of FRONTEND_APPS) {
    let running;
    try {
      if (!token) throw new Error('VERCEL_PRODUCTION_TOKEN 없음');
      running = await readDomainSha({ app, token, fetchImpl });
    } catch (error) {
      newer.push(app);
      reasons.push(`${app} 버전을 읽지 못함(${error instanceof Error ? error.message : error})`);
      continue;
    }
    if (await included(running)) continue;
    newer.push(app);
    reasons.push(`${app} ${running.slice(0, 8)}`);
  }
  const outside = newer.filter((app) => !apps.includes(app));
  if (outside.length > 0) {
    throw new Error(
      `운영 API(${runningApi ?? '버전을 읽지 못함'})를 지정 SHA로 되돌리는 배포인데, 이 범위(${scope}) 밖에 더 새 앱이 있습니다: ` +
        `${reasons.join(', ')}. 앱을 먼저 되돌려야 합니다. 같은 SHA를 범위 ${scopeForApps(newer)}(으)로 먼저 배포한 뒤 ` +
        `${scope}을(를) 다시 실행하세요. 아무것도 배포하지 않았습니다.`,
    );
  }
  return { scope, apps, order: newer.length > 0 ? 'apps-first' : 'api-first', runningApi };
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
    const match = /^--(sha|scope|api-base)=(.*)$/.exec(arg);
    if (!match) throw new Error(`알 수 없는 인자: ${arg}`);
    options[match[1]] = match[2];
  }
  const token = env.VERCEL_PRODUCTION_TOKEN?.trim();
  if (command === 'status') return readAppStatus({ token, fetchImpl });
  if (command !== 'plan') throw new Error('명령은 plan|status 중 하나여야 합니다.');
  return planDeploy({
    sha: options.sha,
    scope: options.scope,
    apiBase: resolveProductionApiBase(options['api-base']),
    token,
    fetchImpl,
    isAncestor,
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
