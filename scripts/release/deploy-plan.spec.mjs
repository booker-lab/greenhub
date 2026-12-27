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
function production({
  api,
  apiStatus = 200,
  consumer = LIVE,
  seller = LIVE,
  driver = LIVE,
  failFirst = 0,
}) {
  const apps = { consumer, seller, driver };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (calls.length <= failFirst) throw new Error('일시 오류');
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

const sleep = async () => {};
/** same: 지정 SHA와 내용이 같은 앱 목록, 또는 직접 만든 비교 함수. */
const plan = (state, sha, scope, order, same = []) =>
  planDeploy({
    sha,
    scope,
    order,
    token: 't',
    fetchImpl: production(state).fetchImpl,
    isAncestor,
    isSameContent: typeof same === 'function' ? same : async ({ app }) => same.includes(app),
    sleep,
  });

test('새 버전이나 같은 버전을 낼 때는 API가 먼저이고 Vercel을 읽지 않는다', async () => {
  for (const sha of [NEXT, LIVE, SIDE]) {
    const { fetchImpl, calls } = production({ api: LIVE });
    const result = await planDeploy({ sha, scope: 'all', token: 't', fetchImpl, isAncestor });
    assert.deepEqual(result, {
      scope: 'all',
      apps: ['consumer', 'seller', 'driver'],
      order: 'api-first',
      decidedBy: 'auto',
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

test('범위 밖 앱의 내용이 지정 SHA와 같으면 SHA가 더 새것이어도 되돌리기를 막지 않는다', async () => {
  const state = { api: NEXT, consumer: NEXT, seller: NEXT, driver: NEXT };
  // 서버만 바뀐 버전을 되돌린다. 세 앱은 배포해도 빌드가 생략돼 운영 SHA가 NEXT 그대로라서, 먼저 내라고 하면 되풀이된다.
  const all = ['consumer', 'seller', 'driver'];
  for (const scope of ['work', 'api', 'all']) {
    assert.equal((await plan(state, LIVE, scope, 'auto', all)).order, 'api-first', scope);
  }
  // 손님 앱만 같으면 work로 되돌리고, 내용이 다른 판매자·기사 앱은 여전히 API보다 먼저다.
  assert.equal((await plan(state, LIVE, 'work', 'auto', ['consumer'])).order, 'apps-first');
  assert.equal(
    (await plan(state, LIVE, 'work', 'auto', ['consumer', 'seller'])).order,
    'apps-first',
  );
  // 내용이 다른 앱이 범위 밖에 있으면 그 앱만 먼저 내라고 한다.
  await assert.rejects(
    plan(state, LIVE, 'api', 'auto', ['consumer']),
    (error) => /범위 work-apps\(으\)로 먼저/.test(error.message) && !/consumer/.test(error.message),
  );
  // 운영 SHA에서 지정 SHA로 비교하고, 이미 지정 SHA에 담긴 앱은 비교하지 않는다.
  const compared = [];
  await plan({ ...state, seller: LIVE, driver: OLD }, LIVE, 'work', 'auto', async (input) => {
    compared.push(input);
    return true;
  });
  assert.deepEqual(compared, [{ app: 'consumer', from: NEXT, to: LIVE }]);
});

test('갈라진 버전에서 새 버전으로 갈 때 내용이 같은 앱 때문에 다른 앱이 API보다 먼저 나가지 않는다', async () => {
  // 판매자 앱은 SIDE로 떠 있지만 내용은 NEXT와 같고, 기사 앱은 NEXT에서 새로 바뀐다.
  const state = { api: SIDE, seller: SIDE };
  assert.equal((await plan(state, NEXT, 'all', 'auto', ['seller'])).order, 'api-first');
});

test('앱 내용을 비교하지 못하면 배포 전에 멈춘다', async () => {
  const broken = async () => {
    throw new Error('bad object');
  };
  for (const scope of ['work', 'api', 'all']) {
    await assert.rejects(
      plan({ api: NEXT, consumer: NEXT }, LIVE, scope, 'auto', broken),
      /consumer 앱 내용.*bad object.*아무것도 배포하지 않았습니다.*order/,
    );
  }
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

test('API 버전을 모르면 순서를 추측하지 않고 멈춘다', async () => {
  for (const scope of ['all', 'work', 'api']) {
    // 응답 없음, commit 없음, 이력에 없는 commit.
    for (const api of [null, undefined, '9'.repeat(40)]) {
      await assert.rejects(
        plan({ api }, NEXT, scope),
        /운영 API 버전.*아무것도 배포하지 않았습니다.*order/,
        `${scope} ${api}`,
      );
    }
  }
  // /health가 503이어도 본문의 commit은 쓴다.
  assert.equal((await plan({ api: LIVE, apiStatus: 503 }, NEXT, 'api')).runningApi, LIVE);
});

test('되돌리기인데 앱 버전을 모르면 멈춘다', async () => {
  for (const scope of ['all', 'api']) {
    await assert.rejects(
      plan({ api: NEXT, consumer: null }, LIVE, scope),
      /consumer 앱 버전.*HTTP 403.*아무것도 배포하지 않았습니다.*order/,
    );
    await assert.rejects(
      plan({ api: NEXT, consumer: '9'.repeat(40) }, LIVE, scope),
      /consumer 앱 버전/,
    );
  }
  await assert.rejects(
    planDeploy({
      sha: LIVE,
      scope: 'api',
      fetchImpl: production({ api: NEXT }).fetchImpl,
      isAncestor,
      sleep,
    }),
    /VERCEL_PRODUCTION_TOKEN/,
  );
});

test('일시적인 조회 실패는 몇 번 다시 읽는다', async () => {
  assert.equal((await plan({ api: LIVE, failFirst: 2 }, NEXT, 'all')).order, 'api-first');
  await assert.rejects(plan({ api: LIVE, failFirst: 3 }, NEXT, 'all'), /운영 API 버전/);
  // 앱 조회의 실패도 다시 읽는다.
  const state = production({ api: NEXT, consumer: NEXT });
  let aliasFailures = 2;
  const result = await planDeploy({
    sha: LIVE,
    scope: 'all',
    token: 't',
    isAncestor,
    isSameContent: async () => false,
    sleep,
    fetchImpl: async (url) => {
      if (url.includes('/v4/aliases/') && aliasFailures-- > 0) throw new Error('일시 오류');
      return state.fetchImpl(url);
    },
  });
  assert.equal(result.order, 'apps-first');
});

test('사람이 순서를 고르면 운영 상태를 읽지 않고 그대로 따른다', async () => {
  for (const order of ['api-first', 'apps-first']) {
    const { fetchImpl, calls } = production({ api: null, consumer: null });
    const result = await planDeploy({
      sha: LIVE,
      scope: 'all',
      order,
      fetchImpl,
      isAncestor,
      sleep,
    });
    assert.equal(result.order, order);
    assert.equal(result.decidedBy, 'manual');
    assert.equal(calls.length, 0);
  }
  await assert.rejects(plan({ api: LIVE }, NEXT, 'all', 'first'), /order/);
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

test('workflow: 순서 입력은 auto가 기본이고 계획에 그대로 넘긴다', () => {
  const input = /\n {6}order:\n[\s\S]*?options:\n((?:\s+- [a-z-]+\n)+)/.exec(source);
  assert.deepEqual(input[1].match(/[a-z][a-z-]*/g), ['auto', 'api-first', 'apps-first']);
  assert.match(input[0], /default: auto/);
  assert.match(source, /ORDER: \$\{\{ inputs\.order \}\}/);
  assert.match(stepOf('배포 순서 정하기'), /--order="\$ORDER"/);
  // 앱 내용 비교는 배포 단계와 같은 지정 SHA checkout을 본다.
  assert.match(stepOf('배포 순서 정하기'), /--target-dir=target/);
});

test('workflow: rebuild는 기본이 꺼짐이고, 켜면 앱 배포 단계 둘 다 반드시 새로 빌드한다', () => {
  const input = /\n {6}rebuild:\n(?: {8}.*\n)+/.exec(source)[0];
  assert.match(input, /type: boolean/);
  assert.match(input, /default: false/);
  assert.match(source, /REBUILD: \$\{\{ inputs\.rebuild \}\}/);
  for (const name of ['앱 먼저 배포(되돌리기, Vercel production)', '앱 배포(Vercel production)']) {
    const step = stepOf(name);
    assert.match(step, /"\$REBUILD" == 'true' \]\]; then rebuild=\(--require-build=true\)/, name);
    assert.match(step, /production-deploy\.mjs vercel .*"\$\{rebuild\[@\]\}"/, name);
  }
  // 앱이 없는 범위에서는 조용히 지나가지 않고 배포 전에 멈춘다.
  assert.match(stepOf('배포 순서 정하기'), /"\$REBUILD" == 'true'[\s\S]*exit 1/);
});

test('workflow: smoke에 범위를 넘기고, 범위 밖 실패는 배포를 막지 않고 알린다', () => {
  assert.match(stepOf('배포 뒤 확인(post-deploy-smoke)'), /--scope="\$SCOPE"/);
  const notice = stepOf('범위 밖 검사 실패 알림');
  assert.match(notice, /if: always\(\) && !cancelled\(\) && steps\.smoke\.outputs\.warnings != ''/);
  assert.match(notice, /::warning/);
  assert.match(notice, /sendMessage/);
  assert.doesNotMatch(notice, /\n\s+exit 1\b/);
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
