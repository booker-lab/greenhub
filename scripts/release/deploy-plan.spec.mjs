import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, planDeploy, SCOPE_TARGETS, SCOPES } from './deploy-plan.mjs';

// main 이력 순서: OLD → LIVE → NEXT. SIDE는 LIVE에서 갈라진 수정 커밋이다.
const OLD = '1'.repeat(40);
const LIVE = '2'.repeat(40);
const NEXT = '3'.repeat(40);
const SIDE = '4'.repeat(40);
const ANCESTORS = { [OLD]: [], [LIVE]: [OLD], [NEXT]: [OLD, LIVE], [SIDE]: [OLD, LIVE] };
const isAncestor = async (ancestor, descendant) => {
  if (!ANCESTORS[ancestor] || !ANCESTORS[descendant]) throw new Error('bad object');
  return ancestor === descendant || ANCESTORS[descendant].includes(ancestor);
};
const HOSTS = {
  'greenlove.co.kr': 'consumer',
  'seller.greenlove.co.kr': 'seller',
  'driver.greenlove.co.kr': 'driver',
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** 운영 상태 흉내: api는 /health commit(null이면 응답 없음), 앱은 운영 도메인이 가리키는 SHA(null이면 403). */
function production({ api, apiStatus = 200, consumer = LIVE, seller = LIVE, driver = LIVE }) {
  const apps = { consumer, seller, driver };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const { pathname } = new URL(url);
    if (pathname === '/health') {
      if (api === null) throw new Error('fetch failed');
      return json({ status: 'ok', commit: api }, apiStatus);
    }
    if (pathname.startsWith('/v4/aliases/')) {
      const app = HOSTS[pathname.split('/').at(-1)];
      return apps[app] ? json({ deploymentId: `dpl_${app}` }) : json({}, 403);
    }
    const app = pathname.split('dpl_')[1];
    return json({ meta: { githubCommitSha: apps[app] } });
  };
  return { fetchImpl, calls };
}

const plan = (state, sha, scope) =>
  planDeploy({ sha, scope, token: 't', fetchImpl: production(state).fetchImpl, isAncestor });

test('새 버전이나 같은 버전을 낼 때는 API가 먼저이고 Vercel을 읽지 않는다', async () => {
  for (const sha of [NEXT, LIVE, SIDE]) {
    const { fetchImpl, calls } = production({ api: LIVE });
    const result = await planDeploy({ sha, scope: 'all', token: 't', fetchImpl, isAncestor });
    assert.deepEqual(result, {
      scope: 'all',
      apps: ['consumer', 'seller', 'driver'],
      order: 'api-first',
      runningApi: LIVE,
    });
    assert.equal(calls.length, 1);
  }
});

test('work는 손님 앱을 빼고 서버와 판매자·기사 앱만, work-apps는 두 앱만 낸다', async () => {
  assert.deepEqual((await plan({ api: LIVE }, NEXT, 'work')).apps, ['seller', 'driver']);
  assert.deepEqual(SCOPE_TARGETS.work, ['api', 'seller', 'driver']);
  assert.deepEqual((await plan({ api: LIVE }, NEXT, 'work-apps')).apps, ['seller', 'driver']);
  assert.deepEqual((await plan({ api: LIVE }, NEXT, 'consumer')).apps, ['consumer']);
  assert.deepEqual((await plan({ api: LIVE }, NEXT, 'api')).apps, []);
});

test('API를 예전 SHA로 되돌리면 앱이 먼저다', async () => {
  const state = { api: NEXT, consumer: NEXT, seller: NEXT, driver: NEXT };
  assert.equal((await plan(state, LIVE, 'all')).order, 'apps-first');
  // 갈라진 수정 커밋도 지금 API의 변경을 담지 않으므로 되돌리기다.
  assert.equal((await plan(state, SIDE, 'all')).order, 'apps-first');
  // 손님 앱은 예전 그대로이고 서버와 업무 앱만 새것이면 work로 함께 되돌린다.
  assert.equal((await plan({ ...state, consumer: LIVE }, LIVE, 'work')).order, 'apps-first');
});

test('범위 밖의 앱이 더 새것이면 멈추고 먼저 낼 범위를 알린다', async () => {
  const all = { api: NEXT, consumer: NEXT, seller: NEXT, driver: NEXT };
  await assert.rejects(plan(all, LIVE, 'api'), /범위 frontends\(으\)로 먼저/);
  await assert.rejects(plan(all, LIVE, 'work'), /범위 frontends\(으\)로 먼저/);
  await assert.rejects(
    plan({ api: NEXT, consumer: NEXT }, LIVE, 'work'),
    /consumer 33333333.*범위 consumer\(으\)로 먼저/,
  );
  await assert.rejects(
    plan({ api: NEXT, seller: NEXT }, LIVE, 'api'),
    /범위 work-apps\(으\)로 먼저/,
  );
});

test('앱을 먼저 되돌린 뒤에는 api만 되돌릴 수 있다', async () => {
  assert.equal((await plan({ api: NEXT }, LIVE, 'api')).order, 'api-first');
});

test('앱만 내는 범위는 운영 상태를 읽지 않는다', async () => {
  for (const scope of ['frontends', 'consumer', 'work-apps', 'indexes', 'rules']) {
    const { fetchImpl, calls } = production({ api: NEXT });
    const result = await planDeploy({ sha: LIVE, scope, token: 't', fetchImpl, isAncestor });
    assert.equal(result.order, 'api-first');
    assert.equal(calls.length, 0);
  }
});

test('API 버전을 읽지 못하면 되돌리기로 보고 앱 버전으로 정한다', async () => {
  const newer = { api: null, consumer: NEXT, seller: NEXT, driver: NEXT };
  assert.equal((await plan(newer, LIVE, 'all')).order, 'apps-first');
  await assert.rejects(plan(newer, LIVE, 'api'), /버전을 읽지 못함.*먼저/);
  assert.equal((await plan({ api: null }, NEXT, 'all')).order, 'api-first');
  // 이력에 없는 commit이 떠 있어도 같은 길을 탄다.
  assert.equal((await plan({ api: '9'.repeat(40) }, NEXT, 'api')).order, 'api-first');
  // /health가 503이어도 본문의 commit은 쓴다.
  assert.equal((await plan({ api: LIVE, apiStatus: 503 }, NEXT, 'api')).runningApi, LIVE);
});

test('되돌리기인데 앱 버전을 읽지 못하면 더 새것으로 본다', async () => {
  assert.equal((await plan({ api: NEXT, consumer: null }, LIVE, 'all')).order, 'apps-first');
  await assert.rejects(
    plan({ api: NEXT, consumer: null }, LIVE, 'api'),
    /consumer 버전을 읽지 못함\(.*HTTP 403/,
  );
  await assert.rejects(
    planDeploy({
      sha: LIVE,
      scope: 'api',
      fetchImpl: production({ api: NEXT }).fetchImpl,
      isAncestor,
    }),
    /VERCEL_PRODUCTION_TOKEN 없음/,
  );
});

test('main: 인자를 확인하고 status는 세 앱의 운영 SHA를 돌려준다', async () => {
  const env = { VERCEL_PRODUCTION_TOKEN: 't' };
  const { fetchImpl } = production({ api: LIVE, consumer: OLD });
  assert.deepEqual(await main(['status'], { env, fetchImpl }), {
    consumer: OLD,
    seller: LIVE,
    driver: LIVE,
  });
  await assert.rejects(main(['status'], { env: {}, fetchImpl }), /VERCEL_PRODUCTION_TOKEN/);
  await assert.rejects(main(['go'], { env, fetchImpl }), /명령은/);
  await assert.rejects(main(['plan', '--sha=1', '--scope=all'], { env, fetchImpl }), /40자리/);
  await assert.rejects(main(['plan', `--sha=${LIVE}`, '--scope=web'], { env, fetchImpl }), /scope/);
  await assert.rejects(
    main(['plan', `--sha=${LIVE}`, '--scope=all', '--api-base=https://x.test'], { env, fetchImpl }),
    /--api-base/,
  );
});

// ── workflow 계약 ─────────────────────────────────────────────────────────────

const source = readFileSync(
  fileURLToPath(new URL('../../.github/workflows/production-deploy.yml', import.meta.url)),
  'utf8',
);
const stepOf = (name) => {
  const start = source.indexOf(`- name: ${name}`);
  assert.ok(start >= 0, `${name} 단계가 있어야 한다`);
  const end = source.indexOf('\n      - ', start + 1);
  return source.slice(start, end === -1 ? undefined : end);
};
/** 단계 `if:`에 적힌 범위 목록. */
const scopesIn = (name) =>
  [...(/^\s+if: (.*)$/m.exec(stepOf(name))?.[1] ?? '').matchAll(/inputs\.scope == '([a-z-]+)'/g)]
    .map((match) => match[1])
    .sort();
const scopesWith = (...targets) =>
  SCOPES.filter((scope) => targets.some((target) => SCOPE_TARGETS[scope].includes(target))).sort();

test('workflow: 입력 선택지와 단계 조건이 범위표와 같다', () => {
  const options = /scope:\n[\s\S]*?options:\n((?:\s+- [a-z-]+\n)+)/.exec(source)[1];
  assert.deepEqual(options.match(/[a-z][a-z-]*/g).sort(), [...SCOPES].sort());
  for (const [name, ...targets] of [
    ['Firebase CLI 설치(lockfile 고정)', 'indexes', 'rules'],
    ['Firestore 인덱스 배포·READY 대기', 'indexes'],
    ['API 배포(Railway)', 'api'],
    ['Google Cloud 인증(Workload Identity Federation)', 'api'],
    ['API 이미지 빌드·푸시(Artifact Registry)', 'api'],
    ['API 배포(Cloud Run)', 'api'],
    ['API /health commit 확인', 'api'],
    ['Firestore·Storage 규칙 배포', 'rules'],
  ]) {
    assert.deepEqual(scopesIn(name), scopesWith(...targets), name);
  }
  // 배포 뒤 확인이 API SHA를 보는 범위.
  const smoke = stepOf('배포 뒤 확인(post-deploy-smoke)');
  const expected = [...smoke.matchAll(/"\$SCOPE" == '([a-z-]+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(expected, scopesWith('api'));
});

test('workflow: 순서를 먼저 정하고, 앱은 정한 순서대로 API 앞이나 뒤에 한 번만 배포한다', () => {
  const plan = source.indexOf('- name: 배포 순서 정하기');
  const before = source.indexOf('- name: 앱 먼저 배포(되돌리기, Vercel production)');
  const api = source.indexOf('- name: API 배포(Railway)');
  const after = source.indexOf('- name: 앱 배포(Vercel production)');
  const rules = source.indexOf('- name: Firestore·Storage 규칙 배포');
  assert.ok(plan < source.indexOf('- name: Firestore 인덱스 배포·READY 대기'));
  assert.ok(0 < plan && plan < before && before < api && api < after && after < rules);
  assert.match(
    stepOf('앱 먼저 배포(되돌리기, Vercel production)'),
    /if: steps\.plan\.outputs\.apps != '' && steps\.plan\.outputs\.apps_first == 'true'/,
  );
  assert.match(
    stepOf('앱 배포(Vercel production)'),
    /if: steps\.plan\.outputs\.apps != '' && steps\.plan\.outputs\.apps_first != 'true'/,
  );
  // git 이력이 없으면 되돌리기인지 판단할 수 없다.
  assert.match(stepOf('배포 도구 checkout(main)'), /fetch-depth: 0/);
});
