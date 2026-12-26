import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildVercelProductionBody,
  compareAppContent,
  deployCloudRun,
  deployRailway,
  deployVercel,
  main,
  resolveProductionApiBase,
  verifyE2eRun,
  waitHealthCommit,
} from './production-deploy.mjs';

const SHA = 'bd159830b238458fff2e566d7397f3b7ade321aa';
const OTHER = '55ed02d9662096a30b6d8c6c4794a0d818948768';
const noSleep = async () => {};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function githubFetch({
  path = '.github/workflows/e2e-round-direct.yml',
  conclusion = 'success',
  headBranch = 'main',
  event = 'workflow_dispatch',
  log,
} = {}) {
  const calls = [];
  const impl = async (url) => {
    calls.push(url);
    if (url.endsWith('/runs/123')) {
      return json({
        path,
        head_branch: headBranch,
        event,
        status: 'completed',
        conclusion,
        html_url: 'https://github.test/run/123',
      });
    }
    if (url.includes('/runs/123/jobs')) {
      return json({
        jobs: [
          { id: 9, name: '비운영 E2E 승인 사전 검증' },
          { id: 10, name: 'e2e' },
        ],
      });
    }
    if (url.endsWith('/jobs/9/logs')) {
      return new Response(log ?? `run_id=123\n2026-10-12T15:00:00Z expected_sha=${SHA}\n`);
    }
    return json({}, 404);
  };
  return { impl, calls };
}

test('verify-e2e: 같은 SHA로 통과한 회차 E2E만 받는다', async () => {
  const { impl } = githubFetch();
  const result = await verifyE2eRun({ sha: SHA, runId: '123', token: 't', fetchImpl: impl });
  assert.equal(result.runId, 123);
});

test('verify-e2e: 다른 SHA·실패·다른 workflow는 거부한다', async () => {
  await assert.rejects(
    verifyE2eRun({
      sha: SHA,
      runId: '123',
      token: 't',
      fetchImpl: githubFetch({ log: `expected_sha=${OTHER}\n` }).impl,
    }),
    /검증 대상 SHA/,
  );
  await assert.rejects(
    verifyE2eRun({
      sha: SHA,
      runId: '123',
      token: 't',
      fetchImpl: githubFetch({ log: `expected_sha=${SHA}0\n` }).impl,
    }),
    /검증 대상 SHA/,
  );
  await assert.rejects(
    verifyE2eRun({
      sha: SHA,
      runId: '123',
      token: 't',
      fetchImpl: githubFetch({ conclusion: 'failure' }).impl,
    }),
    /통과하지 않았습니다/,
  );
  await assert.rejects(
    verifyE2eRun({
      sha: SHA,
      runId: '123',
      token: 't',
      fetchImpl: githubFetch({ path: '.github/workflows/ci.yml' }).impl,
    }),
    /회차 E2E가 아닙니다/,
  );
  await assert.rejects(
    verifyE2eRun({ sha: SHA, runId: 'abc', token: 't', fetchImpl: githubFetch().impl }),
    /숫자/,
  );
});

test('verify-e2e: main이 아닌 브랜치·수동 실행이 아닌 run은 로그를 보기 전에 거부한다', async () => {
  for (const options of [
    { headBranch: 'feature/skip-tests' },
    { headBranch: null },
    { event: 'push' },
    { event: 'pull_request', headBranch: 'main' },
  ]) {
    const { impl, calls } = githubFetch(options);
    await assert.rejects(
      verifyE2eRun({ sha: SHA, runId: '123', token: 't', fetchImpl: impl }),
      /main에서 수동 실행한 회차 E2E가 아닙니다/,
      JSON.stringify(options),
    );
    assert.equal(calls.length, 1, '실행 브랜치가 틀리면 job·로그를 조회하지 않는다');
  }
});

function railwayFetch(statuses, { deployResult = 'dep_1' } = {}) {
  const requests = [];
  let poll = 0;
  const impl = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, headers: init.headers, body });
    if (body.query.includes('projectToken')) {
      return json({ data: { projectToken: { projectId: 'p1', environmentId: 'env_prod' } } });
    }
    if (body.query.includes('serviceInstanceDeployV2')) {
      return json({ data: { serviceInstanceDeployV2: deployResult } });
    }
    return json({
      data: {
        deployment: { id: 'dep_1', status: statuses[Math.min(poll++, statuses.length - 1)] },
      },
    });
  };
  return { impl, requests };
}

test('railway: 지정 SHA로 배포하고 SUCCESS까지 기다린다', async () => {
  const { impl, requests } = railwayFetch(['BUILDING', 'DEPLOYING', 'SUCCESS']);
  const result = await deployRailway({
    sha: SHA,
    token: 'tok',
    serviceId: 'svc',
    fetchImpl: impl,
    sleep: noSleep,
  });
  assert.deepEqual(result, { deploymentId: 'dep_1', environmentId: 'env_prod', status: 'SUCCESS' });
  const deploy = requests.find((r) => r.body.query.includes('serviceInstanceDeployV2'));
  assert.deepEqual(deploy.body.variables, {
    serviceId: 'svc',
    environmentId: 'env_prod',
    commitSha: SHA,
  });
  assert.equal(deploy.headers['Project-Access-Token'], 'tok');
});

test('railway: FAILED·CRASHED는 실패로 끝낸다', async () => {
  for (const status of ['FAILED', 'CRASHED']) {
    const { impl } = railwayFetch(['BUILDING', status]);
    await assert.rejects(
      deployRailway({ sha: SHA, token: 'tok', serviceId: 'svc', fetchImpl: impl, sleep: noSleep }),
      new RegExp(status),
    );
  }
});

test('railway: GraphQL 오류를 그대로 드러낸다', async () => {
  const impl = async () => json({ errors: [{ message: 'Not Authorized' }] });
  await assert.rejects(
    deployRailway({ sha: SHA, token: 'tok', serviceId: 'svc', fetchImpl: impl, sleep: noSleep }),
    /Not Authorized/,
  );
});

test('health: 이전 SHA가 응답하는 동안 기다렸다가 새 SHA를 확인한다', async () => {
  const commits = [OTHER, OTHER, SHA];
  let i = 0;
  const impl = async () => json({ status: 'ok', commit: commits[i++] });
  assert.deepEqual(
    await waitHealthCommit({
      sha: SHA,
      apiBase: 'https://api.test',
      fetchImpl: impl,
      sleep: noSleep,
    }),
    {
      commit: SHA,
    },
  );
});

test('health: 끝까지 바뀌지 않으면 실패한다', async () => {
  const impl = async () => json({ status: 'ok', commit: OTHER });
  await assert.rejects(
    waitHealthCommit({
      sha: SHA,
      apiBase: 'https://api.test',
      fetchImpl: impl,
      sleep: noSleep,
      timeoutMs: -1,
    }),
    new RegExp(OTHER),
  );
});

test('vercel: 운영 대상·Git 원본 SHA로 배포 본문을 만든다', () => {
  assert.deepEqual(buildVercelProductionBody({ app: 'seller', sha: SHA }), {
    name: 'greenhub-seller',
    project: 'prj_OPOveVw4QADTbTE7mt32mo14H5dv',
    target: 'production',
    gitSource: { type: 'github', org: 'booker-lab', repo: 'greenhub', ref: 'main', sha: SHA },
  });
  assert.throws(() => buildVercelProductionBody({ app: 'api', sha: SHA }), /알 수 없는 앱/);
});

// domain: 운영 도메인을 조회할 때마다 차례로 돌려줄 배포 ID(마지막 값은 계속). latest: 마지막으로 READY가 된 운영 배포.
// shas: 이번에 만든 배포(dpl_abc)가 아닌 배포의 Git SHA.
function vercelFetch(
  states,
  { target = 'production', gitSha = SHA, domain = ['dpl_abc'], latest = 'dpl_abc', shas = {} } = {},
) {
  let poll = 0;
  let domainReads = 0;
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET' });
    if (init.method === 'POST') return json({ id: 'dpl_abc', readyState: 'QUEUED' });
    if (url.includes('/v4/aliases/')) {
      const deploymentId = domain[Math.min(domainReads++, domain.length - 1)];
      return deploymentId ? json({ deploymentId }) : json({ error: { code: 'forbidden' } }, 403);
    }
    if (url.includes('/v7/deployments')) {
      return json({ deployments: latest ? [{ uid: latest }] : [] });
    }
    const id = new URL(url).pathname.split('/').at(-1);
    if (id !== 'dpl_abc') return json({ id, meta: { githubCommitSha: shas[id] } });
    return json({
      id: 'dpl_abc',
      readyState: states[Math.min(poll++, states.length - 1)],
      target,
      url: 'greenhub-seller-x.vercel.app',
      meta: { githubCommitSha: gitSha },
    });
  };
  return { impl, calls };
}

test('vercel: READY와 SHA·운영 대상을 확인한다', async () => {
  const { impl, calls } = vercelFetch(['BUILDING', 'READY']);
  const result = await deployVercel({
    app: 'seller',
    sha: SHA,
    token: 't',
    fetchImpl: impl,
    sleep: noSleep,
  });
  assert.equal(result.status, 'deployed');
  assert.equal(result.deploymentId, 'dpl_abc');
  assert.match(calls[0].url, /teamId=team_/);
});

test('vercel: 운영 도메인이 새 배포를 가리킬 때까지 기다린 뒤에만 배포됨으로 끝낸다', async () => {
  const { impl, calls } = vercelFetch(['READY'], { domain: ['dpl_old', null, 'dpl_abc'] });
  const result = await deployVercel({
    app: 'seller',
    sha: SHA,
    token: 't',
    fetchImpl: impl,
    sleep: noSleep,
  });
  assert.equal(result.status, 'deployed');
  const reads = calls.filter((call) => call.url.includes('/v4/aliases/'));
  assert.equal(reads.length, 3);
  assert.match(reads[0].url, /\/v4\/aliases\/seller\.greenlove\.co\.kr\?teamId=team_/);
  assert.ok(reads.every((call) => call.method === 'GET'));
});

test('vercel: 운영 도메인이 끝내 다른 배포를 가리키면 실패하고 할 일을 알린다', async () => {
  const deploy = (options) =>
    deployVercel({
      app: 'consumer',
      sha: SHA,
      token: 't',
      fetchImpl: vercelFetch(['READY'], options).impl,
      sleep: noSleep,
      domainTimeoutMs: -1,
    });
  await assert.rejects(
    deploy({ domain: ['dpl_old'] }),
    /greenlove\.co\.kr.*dpl_abc.*dpl_old.*Promote to Production/,
  );
  // 조회하지 못해도 반영됐다고 보지 않는다.
  await assert.rejects(deploy({ domain: [null] }), /greenlove\.co\.kr.*HTTP 403/);
});

const SERVED = 'c'.repeat(40);
const LATEST = 'd'.repeat(40);
const canceled = (options, sameContent, app = 'driver') => {
  const compared = [];
  const { impl } = vercelFetch(['CANCELED'], {
    domain: ['dpl_served'],
    latest: 'dpl_last',
    shas: { dpl_served: SERVED, dpl_last: LATEST },
    ...options,
  });
  return {
    compared,
    result: deployVercel({
      app,
      sha: SHA,
      token: 't',
      fetchImpl: impl,
      sleep: noSleep,
      domainTimeoutMs: -1,
      isSameContent: async (input) => {
        compared.push(input);
        return sameContent(input);
      },
    }),
  };
};

test('vercel: 취소된 배포는 운영에 떠 있는 내용이 지정 SHA와 같을 때만 생략으로 본다', async () => {
  const same = canceled({}, () => true);
  assert.deepEqual(await same.result, {
    app: 'driver',
    status: 'skipped',
    deploymentId: 'dpl_abc',
    servedDeploymentId: 'dpl_served',
    sameContentAs: SERVED,
    reason: '앱 변경 없음(빌드 생략). 빌드 값만 바꿨으면 rebuild를 켜고 다시 실행한다',
  });
  assert.deepEqual(same.compared, [{ app: 'driver', from: SERVED, to: SHA }]);
});

test('vercel: 바뀐 내용이 있는데 취소됐으면 실패하고, Promote는 내용이 같은 배포에만 안내한다', async () => {
  // 사람이 취소했거나 다른 이유로 멈췄다. 마지막 운영 배포도 지정 SHA와 다르므로 Promote를 권하지 않는다.
  await assert.rejects(canceled({}, () => false).result, (error) => {
    assert.match(error.message, /바뀐 내용이 있는데 빌드가 취소됐습니다/);
    assert.match(error.message, /driver\.greenlove\.co\.kr.*dpl_served.*cccccccc/);
    assert.match(error.message, /어느 버전을 낼지 먼저 정하세요/);
    assert.doesNotMatch(error.message, /Promote/);
    return true;
  });
  // 도메인만 예전 배포에 묶여 있고, 마지막 운영 배포가 지정 SHA와 같은 내용이면 그 배포를 Promote하면 된다.
  await assert.rejects(
    canceled({}, ({ from }) => from === LATEST).result,
    /dpl_last을\(를\) Promote to Production/,
  );
  // 손님 앱은 결제 키가 빌드에 들어 있어, 내용이 같아도 예전 배포를 다시 연결하지 않고 새로 빌드하게 한다.
  await assert.rejects(canceled({}, ({ from }) => from === LATEST, 'consumer').result, (error) => {
    assert.match(error.message, /dpl_last.*rebuild를 켜고 같은 범위를 다시 실행하세요/);
    assert.doesNotMatch(error.message, /Promote/);
    return true;
  });
  // 비교하지 못하거나 운영 도메인을 읽지 못해도 생략으로 보지 않는다.
  await assert.rejects(
    canceled({}, () => {
      throw new Error('bad object');
    }).result,
    /같은지 확인하지 못했습니다.*bad object/,
  );
  await assert.rejects(canceled({ domain: [null] }, () => true).result, /HTTP 403/);
});

test('vercel: 새 빌드가 운영 도메인에 연결되지 않으면 그 배포를 Promote하라고 안내한다', async () => {
  const run = (app, requireBuild) =>
    deployVercel({
      app,
      sha: SHA,
      token: 't',
      requireBuild,
      fetchImpl: vercelFetch(['READY'], { domain: ['dpl_old'] }).impl,
      sleep: noSleep,
      domainTimeoutMs: -1,
    });
  const promote = /dpl_abc을\(를\) Promote to Production한 뒤 같은 범위를 다시 실행하세요/;
  const builtNow = /방금 새로 빌드돼 지금 결제 키가 들어 있습니다/;
  for (const requireBuild of [false, true]) {
    await assert.rejects(run('consumer', requireBuild), (error) => {
      assert.match(error.message, promote);
      assert.match(error.message, builtNow);
      return true;
    });
  }
  await assert.rejects(run('driver', false), (error) => {
    assert.match(error.message, promote);
    assert.doesNotMatch(error.message, builtNow);
    return true;
  });
});

test('compareAppContent: Vercel 빌드 생략 규칙과 같은 판정을 쓴다', async () => {
  const repo = mkdtempSync(path.join(tmpdir(), 'greenhub-same-content-'));
  try {
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], {
        cwd: repo,
        encoding: 'utf8',
      }).trim();
    const commit = (file, text) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
      git('add', '-A');
      git('commit', '-qm', file);
      return git('rev-parse', 'HEAD');
    };
    git('init', '-q');
    writeFileSync(
      path.join(repo, 'pnpm-workspace.yaml'),
      "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    );
    commit('packages/shared/package.json', '{"name":"@greenhub/shared"}');
    const first = commit(
      'apps/seller/package.json',
      '{"name":"seller","dependencies":{"@greenhub/shared":"workspace:*"}}',
    );
    const api = commit('apps/api/main.ts', '1');
    const shared = commit('packages/shared/index.ts', '1');
    const same = (from, to) =>
      compareAppContent({ app: 'seller', from, to, repositoryRoot: repo, targetRoot: repo });
    assert.equal(await same(first, first), true);
    assert.equal(await same(first, api), true);
    assert.equal(await same(api, shared), false);
    await assert.rejects(same('e'.repeat(40), shared));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('vercel: --require-build일 때만 생성 요청이 빌드 생략 규칙을 건너뛴다', async () => {
  const plain = vercelFetch(['READY']);
  await deployVercel({
    app: 'seller',
    sha: SHA,
    token: 't',
    fetchImpl: plain.impl,
    sleep: noSleep,
  });
  const plainQuery = new URL(plain.calls[0].url).searchParams;
  assert.equal(plain.calls[0].method, 'POST');
  assert.equal(plainQuery.get('forceNew'), '1');
  assert.equal(plainQuery.has('skipIgnoreBuildStep'), false);

  const forced = vercelFetch(['READY']);
  await deployVercel({
    app: 'seller',
    sha: SHA,
    token: 't',
    requireBuild: true,
    fetchImpl: forced.impl,
    sleep: noSleep,
  });
  const forcedQuery = new URL(forced.calls[0].url).searchParams;
  assert.equal(forced.calls[0].method, 'POST');
  assert.equal(forcedQuery.get('forceNew'), '1');
  assert.equal(forcedQuery.get('skipIgnoreBuildStep'), '1');
  // 배포 상태 조회 요청에는 붙이지 않는다.
  assert.equal(new URL(forced.calls[1].url).searchParams.has('skipIgnoreBuildStep'), false);
});

test('vercel: --require-build인데 생략, ERROR·SHA 불일치·비운영은 실패', async () => {
  // 생략 규칙을 건너뛰라고 요청했는데도 생략되면 새 값이 반영되지 않으므로 실패로 본다.
  await assert.rejects(
    deployVercel({
      app: 'driver',
      sha: SHA,
      token: 't',
      requireBuild: true,
      fetchImpl: vercelFetch(['CANCELED']).impl,
      sleep: noSleep,
    }),
    /빌드가 생략됐습니다/,
  );
  await assert.rejects(
    deployVercel({
      app: 'driver',
      sha: SHA,
      token: 't',
      fetchImpl: vercelFetch(['ERROR']).impl,
      sleep: noSleep,
    }),
    /ERROR/,
  );
  await assert.rejects(
    deployVercel({
      app: 'driver',
      sha: SHA,
      token: 't',
      fetchImpl: vercelFetch(['READY'], { gitSha: OTHER }).impl,
      sleep: noSleep,
    }),
    /SHA 불일치/,
  );
  await assert.rejects(
    deployVercel({
      app: 'driver',
      sha: SHA,
      token: 't',
      fetchImpl: vercelFetch(['READY'], { target: null }).impl,
      sleep: noSleep,
    }),
    /운영 대상이 아닙니다/,
  );
});

test('main: 자격 증명이 없거나 인자가 틀리면 요청 전에 멈춘다', async () => {
  const fetchImpl = async () => {
    throw new Error('요청하면 안 됨');
  };
  await assert.rejects(main(['railway', `--sha=${SHA}`], { env: {}, fetchImpl }), /RAILWAY_TOKEN/);
  await assert.rejects(
    main(['vercel', `--sha=${SHA}`, '--app=api'], { env: {}, fetchImpl }),
    /--app/,
  );
  await assert.rejects(main(['railway', '--sha=bd159830'], { env: {}, fetchImpl }), /40자리/);
  await assert.rejects(main(['deploy-all', `--sha=${SHA}`], { env: {}, fetchImpl }), /명령은/);
});

const DIGEST = `sha256:${'a'.repeat(64)}`;
const RUN_BASE = 'https://greenhub-api-988412563635.asia-northeast3.run.app';
const IMAGE_REPO = 'asia-northeast3-docker.pkg.dev/green-e4fe3/greenhub/api';

function fakeGcloud({
  digest = DIGEST,
  before = { revision: 'greenhub-api-00041-old' },
  created = 'greenhub-api-00042-new',
  // 새 리비전 Ready 조건을 읽을 때마다 차례로 돌려줄 값. 마지막 값은 그 뒤로 계속 돌려준다.
  readySequence = ['True'],
  // 배포 전 서비스 트래픽 설정(spec)이 100%로 가리키는 리비전. 없으면 spec을 돌려주지 않는다.
  desired = null,
  // 이 리비전으로 트래픽을 옮기는 update-traffic은 실패한다.
  failTraffic = [],
} = {}) {
  const calls = [];
  let describes = 0;
  let readyReads = 0;
  const impl = async (args) => {
    calls.push(args);
    const [group, sub, verb] = args;
    if (group === 'artifacts') return `${digest}\n`;
    if (group === 'run' && sub === 'services' && verb === 'describe') {
      describes += 1;
      const traffic = before.revision ? [{ revisionName: before.revision, percent: 100 }] : [];
      return JSON.stringify({
        ...(describes === 1 && desired
          ? { spec: { traffic: [{ revisionName: desired, percent: 100 }] } }
          : {}),
        status:
          describes === 1
            ? { latestCreatedRevisionName: before.revision, traffic }
            : { latestCreatedRevisionName: created, traffic },
      });
    }
    if (group === 'run' && sub === 'revisions' && verb === 'describe') {
      const status = readySequence[Math.min(readyReads, readySequence.length - 1)];
      readyReads += 1;
      return JSON.stringify({
        status: {
          conditions: [
            {
              type: 'Ready',
              status,
              message: status === 'False' ? 'Startup probe failed' : undefined,
            },
          ],
        },
      });
    }
    if (group === 'run' && sub === 'services' && verb === 'update-traffic') {
      const to = args.find((arg) => arg.startsWith('--to-revisions='));
      const revision = to?.slice('--to-revisions='.length).replace(/=100$/, '');
      if (failTraffic.includes(revision)) {
        throw new Error(`Routing traffic failed: ${revision} startup probe`);
      }
    }
    return '';
  };
  return { calls, impl };
}

const trafficCalls = (calls) =>
  calls.filter((args) => args[2] === 'update-traffic').map((args) => args.at(-2));

test('cloudrun: 시작 검사를 통과한 새 리비전에만 트래픽을 옮기고 공개 /health로 SHA를 확인한다', async () => {
  const gcloud = fakeGcloud();
  const healthUrls = [];
  const commits = [OTHER, SHA];
  let i = 0;
  const fetchImpl = async (url) => {
    healthUrls.push(url);
    return json({ status: 'ok', commit: commits[i++] });
  };
  const result = await deployCloudRun({ sha: SHA, gcloud: gcloud.impl, fetchImpl, sleep: noSleep });

  assert.deepEqual(result, {
    service: 'greenhub-api',
    revision: 'greenhub-api-00042-new',
    previous: 'greenhub-api-00041-old',
    image: `${IMAGE_REPO}@${DIGEST}`,
  });
  assert.deepEqual(healthUrls, [`${RUN_BASE}/health`, `${RUN_BASE}/health`]);
  assert.deepEqual(gcloud.calls[0].slice(0, 5), [
    'artifacts',
    'docker',
    'images',
    'describe',
    `${IMAGE_REPO}:${SHA}`,
  ]);
  assert.deepEqual(gcloud.calls[2], [
    'run',
    'deploy',
    'greenhub-api',
    '--project=green-e4fe3',
    '--region=asia-northeast3',
    `--image=${IMAGE_REPO}@${DIGEST}`,
    '--no-traffic',
    `--update-env-vars=GREENHUB_COMMIT_SHA=${SHA}`,
    '--quiet',
  ]);
  assert.deepEqual(trafficCalls(gcloud.calls), ['--to-revisions=greenhub-api-00042-new=100']);
});

test('cloudrun: 공개 /health가 끝내 SHA가 아니면 이전 리비전으로 되돌리고 실패한다', async () => {
  const gcloud = fakeGcloud();
  const fetchImpl = async () => json({ status: 'ok', commit: OTHER });
  await assert.rejects(
    deployCloudRun({
      sha: SHA,
      gcloud: gcloud.impl,
      fetchImpl,
      sleep: noSleep,
      healthTimeoutMs: -1,
    }),
    /이전 리비전 greenhub-api-00041-old/,
  );
  assert.deepEqual(trafficCalls(gcloud.calls), [
    '--to-revisions=greenhub-api-00042-new=100',
    '--to-revisions=greenhub-api-00041-old=100',
  ]);
});

test('cloudrun: digest를 못 읽거나 새 리비전이 없거나 Ready가 아니면 트래픽을 옮기지 않는다', async () => {
  const fetchImpl = async () => {
    throw new Error('요청하면 안 됨');
  };
  const noDigest = fakeGcloud({ digest: '' });
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: noDigest.impl, fetchImpl, sleep: noSleep }),
    /digest/,
  );
  assert.equal(noDigest.calls.length, 1);

  const notCreated = fakeGcloud({ created: 'greenhub-api-00041-old' });
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: notCreated.impl, fetchImpl, sleep: noSleep }),
    /새 리비전을 만들지 않았습니다/,
  );
  const notReady = fakeGcloud({ readySequence: ['Unknown', 'False'] });
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: notReady.impl, fetchImpl, sleep: noSleep }),
    /Ready가 아닙니다\(시작 검사 실패: Startup probe failed\)/,
  );
  assert.deepEqual(trafficCalls([...notCreated.calls, ...notReady.calls]), []);
});

test('cloudrun: 첫 배포처럼 되돌릴 리비전이 없으면 되돌리지 않고 실패만 한다', async () => {
  const gcloud = fakeGcloud({ before: { revision: null } });
  const fetchImpl = async () => json({ status: 'ok', commit: OTHER });
  await assert.rejects(
    deployCloudRun({
      sha: SHA,
      gcloud: gcloud.impl,
      fetchImpl,
      sleep: noSleep,
      healthTimeoutMs: -1,
    }),
    new RegExp(OTHER),
  );
  assert.deepEqual(trafficCalls(gcloud.calls), ['--to-revisions=greenhub-api-00042-new=100']);
});

test('cloudrun: 트래픽 전환이 실패하면 이전 리비전으로 되돌리고 /health는 보지 않는다', async () => {
  const gcloud = fakeGcloud({ failTraffic: ['greenhub-api-00042-new'] });
  const fetchImpl = async () => {
    throw new Error('요청하면 안 됨');
  };
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: gcloud.impl, fetchImpl, sleep: noSleep }),
    /Routing traffic failed: greenhub-api-00042-new startup probe 트래픽을 이전 리비전 greenhub-api-00041-old\(으\)로 되돌렸습니다/,
  );
  assert.deepEqual(trafficCalls(gcloud.calls), [
    '--to-revisions=greenhub-api-00042-new=100',
    '--to-revisions=greenhub-api-00041-old=100',
  ]);
});

test('cloudrun: 되돌리기마저 실패하면 트래픽 설정을 직접 확인하라고 알린다', async () => {
  const gcloud = fakeGcloud({
    failTraffic: ['greenhub-api-00042-new', 'greenhub-api-00041-old'],
  });
  const fetchImpl = async () => json({ status: 'ok', commit: OTHER });
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: gcloud.impl, fetchImpl, sleep: noSleep }),
    /이전 리비전 greenhub-api-00041-old\(으\)로 되돌리지도 못했습니다.*직접 확인해야 합니다/,
  );
});

test('cloudrun: 첫 배포에서 트래픽 전환이 실패하면 되돌리지 않고 원래 오류로 실패한다', async () => {
  const gcloud = fakeGcloud({
    before: { revision: null },
    failTraffic: ['greenhub-api-00042-new'],
  });
  const fetchImpl = async () => json({ status: 'ok', commit: OTHER });
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: gcloud.impl, fetchImpl, sleep: noSleep }),
    (error) => /startup probe$/.test(error.message),
  );
  assert.deepEqual(trafficCalls(gcloud.calls), ['--to-revisions=greenhub-api-00042-new=100']);
});

test('cloudrun: 트래픽 설정이 실제 트래픽과 다른 리비전을 가리키면 배포 전에 멈추고 맞출 명령을 알린다', async () => {
  const gcloud = fakeGcloud({ desired: 'greenhub-api-00040-bad' });
  const fetchImpl = async () => {
    throw new Error('요청하면 안 됨');
  };
  await assert.rejects(
    deployCloudRun({ sha: SHA, gcloud: gcloud.impl, fetchImpl, sleep: noSleep }),
    /트래픽 설정은 greenhub-api-00040-bad.*실제 트래픽은 greenhub-api-00041-old.*gcloud run services update-traffic greenhub-api --project=green-e4fe3 --region=asia-northeast3 --to-revisions=greenhub-api-00041-old=100/,
  );
  assert.equal(
    gcloud.calls.some((args) => args[1] === 'deploy'),
    false,
  );
  assert.deepEqual(trafficCalls(gcloud.calls), []);

  // 설정과 실제가 같으면 평소대로 배포한다.
  const settled = fakeGcloud({ desired: 'greenhub-api-00041-old' });
  const commits = [SHA];
  const result = await deployCloudRun({
    sha: SHA,
    gcloud: settled.impl,
    fetchImpl: async () => json({ status: 'ok', commit: commits[0] }),
    sleep: noSleep,
  });
  assert.equal(result.revision, 'greenhub-api-00042-new');
});

test('health --api-base: 운영 API origin만 받는다', () => {
  assert.equal(resolveProductionApiBase(undefined), 'https://api-production-13e7.up.railway.app');
  assert.equal(
    resolveProductionApiBase('https://greenhub-api-988412563635.asia-northeast3.run.app'),
    'https://greenhub-api-988412563635.asia-northeast3.run.app',
  );
  assert.equal(
    resolveProductionApiBase('https://api.greenlove.co.kr'),
    'https://api.greenlove.co.kr',
  );
  for (const value of [
    'https://api-staging-94af.up.railway.app',
    'http://api.greenlove.co.kr',
    'https://api.greenlove.co.kr/health',
    'https://api.greenlove.co.kr/',
    'not a url',
  ]) {
    assert.throws(() => resolveProductionApiBase(value), /--api-base/, value);
  }
});

test('main: cloudrun은 주입한 gcloud로 배포하고 health는 --api-base 주소를 본다', async () => {
  const gcloud = fakeGcloud();
  const deployUrls = [];
  const fetchImpl = async (url) => {
    deployUrls.push(url);
    return json({ status: 'ok', commit: SHA });
  };
  const deployed = await main(
    ['cloudrun', `--sha=${SHA}`, '--api-base=https://api.greenlove.co.kr'],
    { env: {}, fetchImpl, sleep: noSleep, gcloud: gcloud.impl },
  );
  assert.equal(deployed.revision, 'greenhub-api-00042-new');
  assert.deepEqual(deployUrls, ['https://api.greenlove.co.kr/health']);
  await assert.rejects(
    main(['cloudrun', `--sha=${SHA}`, '--api-base=https://api.example.test'], {
      env: {},
      fetchImpl,
      sleep: noSleep,
      gcloud: fakeGcloud().impl,
    }),
    /--api-base/,
  );

  const urls = [];
  await main(['health', `--sha=${SHA}`, '--api-base=https://api.greenlove.co.kr'], {
    env: {},
    sleep: noSleep,
    fetchImpl: async (url) => {
      urls.push(url);
      return json({ status: 'ok', commit: SHA });
    },
  });
  assert.deepEqual(urls, ['https://api.greenlove.co.kr/health']);
});

// 전환 뒤에는 ingress를 부하분산기만 허용으로 바꿔 인터넷에서 run.app에 직접 닿지 않는다(404).
const blockedRunAppFetch = (urls) => async (url) => {
  urls.push(url);
  if (new URL(url).hostname.endsWith('.run.app')) return new Response('Not Found', { status: 404 });
  return json({ status: 'ok', commit: SHA });
};

test('cloudrun: run.app 직접 접속이 막혀도 고정 주소로 확인하면 되돌리지 않는다', async () => {
  const gcloud = fakeGcloud();
  const urls = [];
  const result = await deployCloudRun({
    sha: SHA,
    apiBase: 'https://api.greenlove.co.kr',
    gcloud: gcloud.impl,
    fetchImpl: blockedRunAppFetch(urls),
    sleep: noSleep,
    healthTimeoutMs: -1,
  });
  assert.equal(result.revision, 'greenhub-api-00042-new');
  assert.deepEqual(urls, ['https://api.greenlove.co.kr/health']);
  assert.deepEqual(trafficCalls(gcloud.calls), ['--to-revisions=greenhub-api-00042-new=100']);
});

test('main: cloudrun은 --api-base가 없으면 배포 전에 멈춘다(run.app으로 몰래 확인하지 않는다)', async () => {
  const gcloud = fakeGcloud();
  const urls = [];
  await assert.rejects(
    main(['cloudrun', `--sha=${SHA}`], {
      env: {},
      fetchImpl: blockedRunAppFetch(urls),
      sleep: noSleep,
      gcloud: gcloud.impl,
    }),
    /--api-base/,
  );
  assert.deepEqual(gcloud.calls, []);
  assert.deepEqual(urls, []);
});

test('workflow: Cloud Run 배포 명령은 CLOUD_RUN_API_BASE로 확인한다', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../../.github/workflows/production-deploy.yml', import.meta.url)),
    'utf8',
  );
  assert.match(source, /^\s+CLOUD_RUN_API_BASE: https:\/\/\S+$/m);
  const calls = source
    .split('\n')
    .filter((line) => line.includes('production-deploy.mjs cloudrun'));
  assert.ok(calls.length > 0, 'workflow에 cloudrun 배포 명령이 있어야 한다');
  for (const line of calls) assert.ok(line.includes('--api-base="$CLOUD_RUN_API_BASE"'), line);
});

test('workflow: Cloud Run 예비 서버 단계가 실패하면 경고·결과·알림을 남기고 운영 배포는 막지 않는다', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../../.github/workflows/production-deploy.yml', import.meta.url)),
    'utf8',
  );
  // 세 예비 서버 단계는 id를 갖고 railway 운영일 때 계속 진행한다.
  for (const id of ['cloudrun-auth', 'cloudrun-image', 'cloudrun-deploy']) {
    assert.match(
      source,
      new RegExp(
        `id: ${id}\\n\\s+continue-on-error: \\$\\{\\{ inputs\\.api_platform == 'railway' \\}\\}`,
      ),
      id,
    );
  }
  const start = source.indexOf('- name: Cloud Run 예비 서버 실패 알림');
  assert.ok(
    start > source.indexOf('- name: API 배포(Cloud Run)'),
    '알림은 Cloud Run 배포 뒤에 있어야 한다',
  );
  const end = source.indexOf('\n      - name:', start + 1);
  const step = source.slice(start, end);
  assert.match(step, /always\(\) && !cancelled\(\) && inputs\.api_platform == 'railway'/);
  for (const id of ['cloudrun-auth', 'cloudrun-image', 'cloudrun-deploy']) {
    assert.ok(step.includes(`steps.${id}.outcome == 'failure'`), id);
  }
  assert.ok(step.includes('::warning title=Cloud Run 예비 서버::'));
  assert.ok(step.includes('"$GITHUB_STEP_SUMMARY"'));
  assert.ok(step.includes(`printf 'cloudrun-standby\\t{"ok":false,"stage":"%s"}\\n'`));
  // 텔레그램 비밀값이 없거나 전송이 실패해도 이 단계는 실패하지 않는다.
  assert.ok(step.includes('if [[ -z "${BOT_TOKEN:-}" || -z "${CHAT_ID:-}" ]]; then'));
  assert.ok(
    step.includes("|| echo '::warning::텔레그램 알림을 보내지 못했습니다(배포에는 영향 없음).'"),
  );
  assert.doesNotMatch(step, /\n\s+exit 1\b/);
});

test('cloudrun: 배포 명령이 Ready 전에 끝나도 Ready가 될 때까지 기다린 뒤 트래픽을 옮긴다', async () => {
  // 2026-10-24 운영 배포 3회에서 생긴 경합: --no-traffic 배포 직후에는 아직 Unknown이었다.
  const gcloud = fakeGcloud({ readySequence: ['Unknown', 'Unknown', 'True'] });
  const fetchImpl = async () => json({ status: 'ok', commit: SHA });
  const result = await deployCloudRun({ sha: SHA, gcloud: gcloud.impl, fetchImpl, sleep: noSleep });
  assert.equal(result.revision, 'greenhub-api-00042-new');
  const readyReads = gcloud.calls.filter(
    (args) => args[1] === 'revisions' && args[2] === 'describe',
  );
  assert.equal(readyReads.length, 3);
  assert.deepEqual(readyReads[0].slice(3), [
    'greenhub-api-00042-new',
    '--project=green-e4fe3',
    '--region=asia-northeast3',
    '--format=json',
  ]);
  assert.deepEqual(trafficCalls(gcloud.calls), ['--to-revisions=greenhub-api-00042-new=100']);
});

test('cloudrun: 제한 시간 안에 Ready가 정해지지 않으면 트래픽을 옮기지 않고 실패한다', async () => {
  const gcloud = fakeGcloud({ readySequence: ['Unknown'] });
  const fetchImpl = async () => {
    throw new Error('요청하면 안 됨');
  };
  await assert.rejects(
    deployCloudRun({
      sha: SHA,
      gcloud: gcloud.impl,
      fetchImpl,
      sleep: noSleep,
      readyTimeoutMs: -1,
    }),
    /제한 시간 안에 Ready가 되지 않았습니다/,
  );
  assert.deepEqual(trafficCalls(gcloud.calls), []);
});
