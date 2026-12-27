import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  baseTag,
  buildReleaseBody,
  describeResult,
  main,
  parseResults,
  recordRelease,
  releaseName,
  releaseScope,
  releaseTargets,
  runUrl,
} from './release-record.mjs';

const SHA = '7563488a1b2c3d4e5f60718293a4b5c6d7e8f901';
// 2026-10-23 22:10 UTC = 2026-10-24 07:10 KST. tag 날짜는 KST로 정한다.
const NOW = new Date('2026-10-23T22:10:00Z');
const RESULTS = [
  'indexes\t{"status":"READY"}',
  'railway\t{"ok":true,"deploymentId":"faa88380-1","environmentId":"env","status":"SUCCESS"}',
  'cloudrun-standby\t{"ok":true,"service":"greenhub-api","revision":"greenhub-api-00007","previous":"greenhub-api-00006","image":"img"}',
  'health\t{"ok":true,"commit":"7563488a1b2c3d4e5f60718293a4b5c6d7e8f901"}',
  'vercel\t{"ok":true,"app":"consumer","status":"deployed","deploymentId":"dpl_Consumer1","url":"c.vercel.app"}',
  'vercel\t{"ok":true,"app":"seller","status":"skipped","deploymentId":"dpl_Seller1","servedDeploymentId":"dpl_SellerLive","sameContentAs":"951044f200000000000000000000000000000000","reason":"앱 변경 없음(빌드 생략)"}',
  'rules\t{"status":"deployed"}',
].join('\n');

const NONE = {
  api: null,
  consumer: null,
  seller: null,
  driver: null,
  indexes: null,
  rules: null,
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function githubFetch({
  releases = [],
  existingTags = [],
  notes = "## What's Changed\n* fix by @a in #639",
} = {}) {
  const calls = [];
  const impl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body, auth: init.headers?.Authorization });
    if (method === 'GET' && url.endsWith('/releases?per_page=100')) return json(releases);
    if (method === 'GET' && url.includes('/git/ref/tags/')) {
      const tag = url.split('/git/ref/tags/')[1];
      return existingTags.includes(tag) ? json({ ref: `refs/tags/${tag}` }) : json({}, 404);
    }
    if (method === 'POST' && url.endsWith('/releases/generate-notes')) {
      return json({ name: 'x', body: typeof notes === 'function' ? notes(body) : notes });
    }
    if (method === 'POST' && url.endsWith('/releases')) {
      return json({ html_url: `https://github.test/releases/${body.tag_name}` }, 201);
    }
    return json({ message: 'unexpected' }, 500);
  };
  return { impl, calls };
}

const base = {
  sha: SHA,
  scope: 'all',
  apiPlatform: 'railway',
  e2eRunId: '39926207118',
  runId: '40000000001',
  results: parseResults(RESULTS),
  token: 't',
  now: NOW,
};

test('tag·이름은 KST 날짜와 SHA 앞 8자리로 만들고, 일부 범위·Cloud Run이면 이름에 적는다', () => {
  assert.equal(baseTag({ sha: SHA, now: NOW }), 'prod-20261024-7563488a');
  assert.equal(
    releaseName({ sha: SHA, scope: 'all', apiPlatform: 'railway', now: NOW }),
    '운영 배포 2026-10-24 · 7563488a',
  );
  assert.equal(
    releaseName({ sha: SHA, scope: 'frontends', apiPlatform: 'cloudrun', now: NOW }),
    '운영 배포 2026-10-24 · 7563488a · 범위 frontends · API cloudrun',
  );
});

test('결과 파일: 단계별 JSON을 읽고, JSON이 아닌 줄은 원문으로 남긴다', () => {
  const parsed = parseResults(`${RESULTS}\nweird\tnot-json\n\n`);
  assert.equal(parsed.length, 8);
  assert.equal(parsed[1].result.deploymentId, 'faa88380-1');
  assert.deepEqual(parsed[7], { step: 'weird', result: null, raw: 'not-json' });
});

test('Cloud Run 예비 서버 실패 줄은 실패한 단계와 이전 리비전 유지로 적는다', () => {
  const [failed] = parseResults('cloudrun-standby\t{"ok":false,"stage":"deploy"}');
  assert.deepEqual(describeResult(failed), {
    label: 'Cloud Run 예비 서버',
    value: '실패(단계 `deploy`) — 이전 리비전 유지',
  });
  const [ok] = parseResults(RESULTS.split('\n')[2]);
  assert.equal(describeResult(ok).value, '리비전 `greenhub-api-00007` (이전 `greenhub-api-00006`)');
});

test('본문: 배포 ID·직전 배포·변경 목록을 담는다', () => {
  const body = buildReleaseBody({
    ...base,
    previous: Object.fromEntries(
      ['api', 'consumer', 'seller', 'driver', 'indexes', 'rules'].map((target) => [
        target,
        { tag_name: 'prod-20261023-951044f2', html_url: 'https://github.test/r/prev' },
      ]),
    ),
    changes: '* fix in #639',
  });
  assert.ok(body.startsWith('<!-- release-scope: all -->\n## 운영 배포 기록\n'));
  assert.match(body, new RegExp(`- SHA: \`${SHA}\``));
  assert.match(body, /- 범위: `all` · API: `railway`/);
  assert.ok(body.includes(`- 배포 run: ${runUrl('40000000001')}\n`));
  assert.ok(body.includes(`- 원격 회차 E2E run: ${runUrl('39926207118')}\n`));
  assert.match(body, /직전 배포: \[prod-20261023-951044f2\]\(https:\/\/github.test\/r\/prev\)/);
  // 예전 배포를 다시 연결하지 않고 새로 빌드해 되돌리게 안내한다.
  assert.match(body, /되돌릴 때는 SHA를 골라 Production deploy workflow로 다시 배포한다/);
  assert.match(body, /\| Firestore 인덱스 \| 모두 READY \|/);
  assert.match(body, /\| API\(Railway\) \| 배포 `faa88380-1` SUCCESS \|/);
  assert.match(
    body,
    /\| Cloud Run 예비 서버 \| 리비전 `greenhub-api-00007` \(이전 `greenhub-api-00006`\) \|/,
  );
  assert.match(body, /\| API \/health \| commit `7563488a/);
  assert.match(body, /\| consumer\(Vercel\) \| `dpl_Consumer1` \|/);
  assert.match(
    body,
    /\| seller\(Vercel\) \| 빌드 생략 — 앱 변경 없음\(빌드 생략\)\. 운영은 `dpl_SellerLive` 그대로 \|/,
  );
  assert.match(body, /\| Firestore·Storage 규칙 \| 배포됨 \|/);
  assert.match(body, /### 변경\n\n\* fix in #639/);
});

test('본문: 직전 Release·결과가 없으면 그렇다고 적고, 표 칸의 |는 이스케이프한다', () => {
  const body = buildReleaseBody({
    ...base,
    results: parseResults('odd\ta|b'),
    previous: NONE,
    changes: null,
  });
  assert.match(body, /직전 배포: Release 기록 없음/);
  assert.match(body, /직전 배포 Release가 없어 변경 목록을 생략했다/);
  assert.match(body, /\| odd \| `a\\\|b` \|/);
  const empty = buildReleaseBody({ ...base, results: [], previous: {}, changes: null });
  assert.match(empty, /배포 결과가 전달되지 않았다/);
});

test('첫 기록: 직전 prod Release가 없으면 변경 목록 없이 만들고 Latest로 표시한다', async () => {
  const { impl, calls } = githubFetch({
    releases: [{ tag_name: 'v1.0.0', html_url: 'x', body: 'other' }],
  });
  const result = await recordRelease({ ...base, fetchImpl: impl });
  assert.deepEqual(result, {
    status: 'created',
    tag: 'prod-20261024-7563488a',
    url: 'https://github.test/releases/prod-20261024-7563488a',
    previous: NONE,
  });
  assert.ok(!calls.some((call) => call.url.endsWith('/generate-notes')));
  const create = calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));
  assert.equal(create.body.target_commitish, SHA);
  assert.equal(create.body.make_latest, 'true');
  assert.equal(create.body.name, '운영 배포 2026-10-24 · 7563488a');
  assert.ok(calls.every((call) => call.auth === 'Bearer t'));
});

test('직전 prod Release와 비교한 변경 목록을 넣는다', async () => {
  const { impl, calls } = githubFetch({
    releases: [
      { tag_name: 'prod-20261023-951044f2', html_url: 'https://github.test/r/prev', body: '' },
      { tag_name: 'prod-20261020-71085566', html_url: 'https://github.test/r/older', body: '' },
    ],
  });
  const result = await recordRelease({ ...base, fetchImpl: impl });
  assert.equal(result.previous.api, 'prod-20261023-951044f2');
  const notes = calls.find((call) => call.url.endsWith('/generate-notes'));
  assert.deepEqual(notes.body, {
    tag_name: 'prod-20261024-7563488a',
    target_commitish: SHA,
    previous_tag_name: 'prod-20261023-951044f2',
  });
  const create = calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));
  assert.match(create.body.body, /fix by @a in #639/);
});

test('직전 배포는 목록 순서가 아니라 Release를 만든 시각(published_at)으로 고른다', async () => {
  // 2026-10-27 실제 목록 응답 순서. GitHub는 tag 이름 역순으로 주고, created_at은 대상 커밋 날짜다.
  const { impl, calls } = githubFetch({
    releases: [
      {
        tag_name: 'prod-20261024-dd7b3952',
        html_url: 'https://github.test/r/dd7b',
        body: '',
        created_at: '2026-10-24T06:46:24Z',
        published_at: '2026-10-24T08:37:31Z',
      },
      {
        tag_name: 'prod-20261024-bed4b97c',
        html_url: 'https://github.test/r/bed4',
        body: '',
        created_at: '2026-10-24T06:29:04Z',
        published_at: '2026-10-24T07:00:23Z',
      },
      {
        tag_name: 'prod-20261024-7ad5b07b',
        html_url: 'https://github.test/r/7ad5',
        body: '',
        created_at: '2026-10-24T13:14:30Z',
        published_at: '2026-10-24T13:46:03Z',
      },
      {
        tag_name: 'prod-20261024-2ee48162',
        html_url: 'https://github.test/r/2ee4',
        body: '',
        created_at: '2026-10-24T08:57:56Z',
        published_at: '2026-10-24T10:04:10Z',
      },
      // 초안은 아직 배포 기록이 아니다.
      {
        tag_name: 'prod-20261025-aaaaaaaa',
        html_url: 'https://github.test/r/draft',
        body: '',
        draft: true,
        published_at: null,
      },
    ],
  });
  const result = await recordRelease({ ...base, fetchImpl: impl });
  assert.equal(result.previous.consumer, 'prod-20261024-7ad5b07b');
  const notes = calls.find((call) => call.url.endsWith('/generate-notes'));
  assert.equal(notes.body.previous_tag_name, 'prod-20261024-7ad5b07b');
  const create = calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));
  assert.match(
    create.body.body,
    /직전 배포: \[prod-20261024-7ad5b07b\]\(https:\/\/github.test\/r\/7ad5\)/,
  );
});

// 실제 이력(2026-11): 263a0a74 all → 68b0ef54 api → 7a028753 frontends → 다음 API·프런트 함께.
// 68b0ef54 Release 이름에 `범위 api`가 있고, 7a028753부터는 본문에 기계용 범위 표식이 있다고 본다.
const R263 = {
  tag_name: 'prod-20261031-263a0a74',
  name: '운영 배포 2026-10-31 · 263a0a74',
  html_url: 'https://github.test/r/263a',
  body: '## 운영 배포 기록\n',
  published_at: '2026-10-31T05:00:00Z',
};
const R68B = {
  tag_name: 'prod-20261103-68b0ef54',
  name: '운영 배포 2026-11-03 · 68b0ef54 · 범위 api',
  html_url: 'https://github.test/r/68b0',
  body: '## 운영 배포 기록\n',
  published_at: '2026-11-03T05:00:00Z',
};
const R7A0 = {
  tag_name: 'prod-20261105-7a028753',
  name: '운영 배포 2026-11-05 · 7a028753 · 범위 frontends',
  html_url: 'https://github.test/r/7a02',
  body: '<!-- release-scope: frontends -->\n## 운영 배포 기록\n',
  published_at: '2026-11-05T05:00:00Z',
};
const historyNotes = (body) => `* ${body.previous_tag_name}..${body.tag_name}`;
const notesCalls = (calls) =>
  calls.filter((call) => call.url.endsWith('/generate-notes')).map((call) => call.body);
const createdBody = (calls) =>
  calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases')).body.body;

test('범위: 기계용 표식 → 이름의 범위 → all 순서로 읽는다', () => {
  assert.equal(releaseScope(R263), 'all');
  assert.equal(releaseScope(R68B), 'api');
  assert.equal(releaseScope({ ...R7A0, name: '손으로 바꾼 이름' }), 'frontends');
  assert.equal(
    releaseScope({ name: '운영 배포 · 범위 db', body: '<!-- release-scope: x -->' }),
    'all',
  );
  assert.equal(releaseScope({}), 'all');
});

test('이력: api 배포의 기준·롤백은 마지막으로 API를 낸 all 배포다', async () => {
  const { impl, calls } = githubFetch({ releases: [R263], notes: historyNotes });
  const result = await recordRelease({
    ...base,
    sha: '68b0ef54'.padEnd(40, '0'),
    scope: 'api',
    fetchImpl: impl,
  });
  assert.deepEqual(result.previous, { api: R263.tag_name });
  assert.deepEqual(
    notesCalls(calls).map((body) => body.previous_tag_name),
    [R263.tag_name],
  );
  const body = createdBody(calls);
  assert.ok(body.startsWith('<!-- release-scope: api -->\n'));
  assert.match(body, /직전 배포: \[prod-20261031-263a0a74\]\(https:\/\/github.test\/r\/263a\)/);
});

test('이력: api 배포 뒤 frontends 배포는 api 배포를 건너뛰고 마지막 프런트 배포를 기준·롤백으로 삼는다', async () => {
  const { impl, calls } = githubFetch({ releases: [R68B, R263], notes: historyNotes });
  const sha = '7a028753'.padEnd(40, '0');
  const result = await recordRelease({ ...base, sha, scope: 'frontends', fetchImpl: impl });
  // 68b0ef54(api)에는 프런트 배포 ID가 없다. 롤백 기준이 거기로 잡히면 안 된다.
  assert.deepEqual(result.previous, {
    consumer: R263.tag_name,
    seller: R263.tag_name,
    driver: R263.tag_name,
  });
  assert.deepEqual(notesCalls(calls), [
    { tag_name: result.tag, target_commitish: sha, previous_tag_name: R263.tag_name },
  ]);
  const body = createdBody(calls);
  assert.match(body, /직전 배포: \[prod-20261031-263a0a74\]/);
  assert.doesNotMatch(body, /68b0ef54/);
});

test('이력: 다음 API·프런트 배포는 대상별 기준·롤백을 따로 잡고 변경을 구간별로 나눈다', async () => {
  const { impl, calls } = githubFetch({ releases: [R7A0, R68B, R263], notes: historyNotes });
  const sha = 'f00dcafe'.padEnd(40, '0');
  const result = await recordRelease({ ...base, sha, scope: 'all', fetchImpl: impl });
  assert.deepEqual(result.previous, {
    api: R68B.tag_name,
    consumer: R7A0.tag_name,
    seller: R7A0.tag_name,
    driver: R7A0.tag_name,
    indexes: R263.tag_name,
    rules: R263.tag_name,
  });
  assert.deepEqual(notesCalls(calls), [
    { tag_name: result.tag, target_commitish: sha, previous_tag_name: R7A0.tag_name },
    { tag_name: R7A0.tag_name, previous_tag_name: R68B.tag_name },
    { tag_name: R68B.tag_name, previous_tag_name: R263.tag_name },
  ]);
  const body = createdBody(calls);
  assert.match(
    body,
    /- 직전 배포\(대상별\): API \[prod-20261103-68b0ef54\]\(https:\/\/github.test\/r\/68b0\) · 프런트 \[prod-20261105-7a028753\]\(https:\/\/github.test\/r\/7a02\) · 인덱스 \[prod-20261031-263a0a74\]\(https:\/\/github.test\/r\/263a\) · 규칙 \[prod-20261031-263a0a74\]\(https:\/\/github.test\/r\/263a\) — 되돌릴 때는 SHA를 골라 Production deploy workflow로 다시 배포한다/,
  );
  const changes = body.slice(body.indexOf('### 변경'));
  const newest = changes.indexOf(
    '#### [prod-20261105-7a028753](https://github.test/r/7a02) → 이번 배포 · API, 프런트, 인덱스, 규칙',
  );
  const middle = changes.indexOf(
    '#### [prod-20261103-68b0ef54](https://github.test/r/68b0) → [prod-20261105-7a028753](https://github.test/r/7a02) · API, 인덱스, 규칙',
  );
  const oldest = changes.indexOf(
    '#### [prod-20261031-263a0a74](https://github.test/r/263a) → [prod-20261103-68b0ef54](https://github.test/r/68b0) · 인덱스, 규칙',
  );
  assert.ok(newest > 0 && middle > newest && oldest > middle, changes);
  assert.ok(changes.includes(`* ${R7A0.tag_name}..${result.tag}`));
  assert.ok(changes.includes(`* ${R68B.tag_name}..${R7A0.tag_name}`));
});

test('직전 배포 기록이 없는 대상은 그 전 변경을 생략했다고 적는다', async () => {
  const { impl, calls } = githubFetch({ releases: [R68B], notes: historyNotes });
  const result = await recordRelease({ ...base, scope: 'all', fetchImpl: impl });
  assert.deepEqual(result.previous, {
    ...NONE,
    api: R68B.tag_name,
  });
  const body = createdBody(calls);
  assert.match(
    body,
    /직전 배포\(대상별\): API \[prod-20261103-68b0ef54\].* · 프런트 Release 기록 없음/,
  );
  assert.match(body, /프런트, 인덱스, 규칙: 직전 배포 Release가 없어 그 전 변경은 생략했다/);
});

test('같은 이름 tag가 이미 있으면(같은 날 같은 SHA 재배포) run ID를 붙인다', async () => {
  const fromRelease = githubFetch({
    releases: [{ tag_name: 'prod-20261024-7563488a', html_url: 'x', body: '- 배포 run: other' }],
  });
  const first = await recordRelease({ ...base, fetchImpl: fromRelease.impl });
  assert.equal(first.tag, 'prod-20261024-7563488a-40000000001');

  const fromTag = githubFetch({ existingTags: ['prod-20261024-7563488a'] });
  const second = await recordRelease({ ...base, fetchImpl: fromTag.impl });
  assert.equal(second.tag, 'prod-20261024-7563488a-40000000001');
});

test('같은 배포 run의 Release가 이미 있으면 새로 만들지 않는다(job 재실행)', async () => {
  const { impl, calls } = githubFetch({
    releases: [
      {
        tag_name: 'prod-20261024-7563488a',
        html_url: 'https://github.test/r/same',
        body: `## 운영 배포 기록\n\n- 배포 run: ${runUrl('40000000001')}\n`,
      },
    ],
  });
  const result = await recordRelease({ ...base, fetchImpl: impl });
  assert.deepEqual(result, {
    status: 'exists',
    tag: 'prod-20261024-7563488a',
    url: 'https://github.test/r/same',
  });
  assert.ok(calls.every((call) => call.method === 'GET'));
});

test('run ID가 앞부분만 같은 다른 run의 Release는 같은 run으로 보지 않는다', async () => {
  const { impl } = githubFetch({
    releases: [
      {
        tag_name: 'prod-20261023-951044f2',
        html_url: 'x',
        body: `- 배포 run: ${runUrl('400000000011')}\n`,
      },
    ],
  });
  const result = await recordRelease({ ...base, fetchImpl: impl });
  assert.equal(result.status, 'created');
});

test('일부 범위 배포는 Latest로 표시하지 않는다', async () => {
  const { impl, calls } = githubFetch();
  await recordRelease({ ...base, scope: 'rules', fetchImpl: impl });
  const create = calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));
  assert.equal(create.body.make_latest, 'false');
});

test('입력이 잘못되면 GitHub를 부르기 전에 멈춘다', async () => {
  const { impl, calls } = githubFetch();
  await assert.rejects(recordRelease({ ...base, sha: 'abc', fetchImpl: impl }), /40자리/);
  await assert.rejects(recordRelease({ ...base, scope: 'db', fetchImpl: impl }), /scope/);
  await assert.rejects(
    recordRelease({ ...base, apiPlatform: 'fly', fetchImpl: impl }),
    /api-platform/,
  );
  await assert.rejects(recordRelease({ ...base, runId: '12a', fetchImpl: impl }), /run-id/);
  await assert.rejects(recordRelease({ ...base, e2eRunId: '', fetchImpl: impl }), /e2e-run-id/);
  await assert.rejects(recordRelease({ ...base, token: '', fetchImpl: impl }), /GITHUB_TOKEN/);
  assert.equal(calls.length, 0);
});

test('GitHub 오류는 상태 코드와 함께 실패로 올린다', async () => {
  const impl = async () => json({ message: 'Resource not accessible by integration' }, 403);
  await assert.rejects(recordRelease({ ...base, fetchImpl: impl }), /HTTP 403/);
});

test('main: 인자와 결과 파일을 읽어 기록한다', async () => {
  const { impl, calls } = githubFetch();
  const result = await main(
    [
      `--sha=${SHA}`,
      '--scope=all',
      '--api-platform=railway',
      '--e2e-run-id=39926207118',
      '--run-id=40000000001',
      '--results=/fixture/results.tsv',
    ],
    { env: { GITHUB_TOKEN: ' t ' }, fetchImpl: impl, readFile: () => RESULTS, now: NOW },
  );
  assert.equal(result.status, 'created');
  const create = calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));
  assert.match(create.body.body, /dpl_Consumer1/);
  await assert.rejects(main(['--sha'], { env: {}, fetchImpl: impl }), /알 수 없는 인자/);
});

// ── 앱별 범위(work 등)와 부분 배포 ────────────────────────────────────────────

const RWORK = {
  tag_name: 'prod-20270110-aaaa1111',
  name: '운영 배포 2027-01-10 · aaaa1111 · 범위 work',
  html_url: 'https://github.test/r/work',
  body: '<!-- release-scope: work -->\n## 운영 배포 기록\n',
  published_at: '2027-01-10T12:30:00Z',
};
const createCall = (calls) =>
  calls.find((call) => call.method === 'POST' && call.url.endsWith('/releases'));

test('범위 work: 서버와 판매자·기사 앱만 기록하고 Latest로 표시하지 않는다', async () => {
  assert.equal(releaseScope(RWORK), 'work');
  assert.equal(releaseScope({ name: '운영 배포 · 범위 work-apps' }), 'work-apps');
  assert.deepEqual(releaseTargets(RWORK), ['api', 'seller', 'driver']);

  const { impl, calls } = githubFetch({ releases: [R263], notes: historyNotes });
  const result = await recordRelease({ ...base, scope: 'work', fetchImpl: impl });
  assert.deepEqual(Object.keys(result.previous), ['api', 'seller', 'driver']);
  assert.equal(createCall(calls).body.make_latest, 'false');
  assert.match(createCall(calls).body.name, / · 범위 work$/);
});

test('work 뒤의 all 배포는 손님 앱의 직전 배포를 따로 잡고, 손님 앱에 처음 나가는 변경을 나눠 적는다', async () => {
  const { impl, calls } = githubFetch({ releases: [RWORK, R263], notes: historyNotes });
  const result = await recordRelease({ ...base, scope: 'all', fetchImpl: impl });
  assert.equal(result.previous.consumer, R263.tag_name);
  assert.equal(result.previous.seller, RWORK.tag_name);
  const body = createdBody(calls);
  assert.match(body, /API \[prod-20270110-aaaa1111\]\S* · 손님 앱 \[prod-20261031-263a0a74\]/);
  assert.match(
    body,
    /판매자 앱 \[prod-20270110-aaaa1111\]\S* · 기사 앱 \[prod-20270110-aaaa1111\]/,
  );
  assert.match(
    body,
    /#### \[prod-20261031-263a0a74\]\S* → \[prod-20270110-aaaa1111\]\S* · 손님 앱, 인덱스, 규칙/,
  );
});

test('부분 배포: 실패한 배포는 끝난 대상만 기록하고 Latest로 표시하지 않는다', async () => {
  const { impl, calls } = githubFetch({ releases: [R263], notes: historyNotes });
  const partial = parseResults(RESULTS.split('\n').slice(0, 5).join('\n')); // 인덱스·API·손님 앱까지
  const result = await recordRelease({
    ...base,
    results: partial,
    outcome: 'failure',
    fetchImpl: impl,
  });
  assert.deepEqual(result.previous, {
    api: R263.tag_name,
    consumer: R263.tag_name,
    indexes: R263.tag_name,
  });
  const created = createCall(calls).body;
  assert.equal(created.make_latest, 'false');
  assert.match(created.name, / · 부분 배포$/);
  assert.ok(
    created.body.startsWith(
      '<!-- release-scope: all -->\n<!-- release-targets: api,consumer,indexes -->\n## 운영 배포 기록\n',
    ),
  );
  assert.match(created.body, /부분 배포.*`failure`.*끝나지 않은 대상: 판매자 앱, 기사 앱, 규칙/);

  // 다음 배포는 끝난 대상만 이 기록을 직전 배포로 본다.
  const release = {
    ...created,
    html_url: 'https://github.test/r/partial',
    published_at: '2026-12-01T00:00:00Z',
  };
  assert.deepEqual(releaseTargets(release), ['api', 'consumer', 'indexes']);
  const next = githubFetch({ releases: [release, R263], notes: historyNotes });
  const after = await recordRelease({ ...base, runId: '40000000002', fetchImpl: next.impl });
  assert.equal(after.previous.api, release.tag_name);
  assert.equal(after.previous.seller, R263.tag_name);
});

test('부분 배포: 모든 대상이 나갔고 배포 뒤 확인만 실패하면 그렇게 적는다', async () => {
  const { impl, calls } = githubFetch();
  await recordRelease({
    ...base,
    results: parseResults(
      `${RESULTS}\nvercel\t{"ok":true,"app":"driver","status":"deployed","deploymentId":"dpl_D"}`,
    ),
    outcome: 'failure',
    fetchImpl: impl,
  });
  assert.match(createdBody(calls), /모든 대상이 나갔지만 배포 뒤 확인이 통과하지 못했다/);
});

test('부분 배포: 끝난 대상이 없으면 Release를 만들지 않는다', async () => {
  for (const text of ['', 'cloudrun-standby\t{"ok":false,"stage":"auth"}']) {
    const { impl, calls } = githubFetch();
    const result = await recordRelease({
      ...base,
      results: parseResults(text),
      outcome: 'cancelled',
      fetchImpl: impl,
    });
    assert.deepEqual(result, { status: 'nothing-deployed' });
    assert.equal(calls.length, 0);
  }
});

test('부분 배포: API는 /health SHA 확인까지, 생략한 앱은 같은 내용이 확인된 때만 끝난 대상이다', async () => {
  const [, railway, , health, consumer] = RESULTS.split('\n');
  const targetsOf = async (lines) => {
    const { impl, calls } = githubFetch({ releases: [R263], notes: historyNotes });
    await recordRelease({
      ...base,
      results: parseResults(lines.join('\n')),
      outcome: 'failure',
      fetchImpl: impl,
    });
    return { targets: releaseTargets(createCall(calls).body), body: createdBody(calls) };
  };
  assert.deepEqual((await targetsOf([railway, health])).targets, ['api']);
  // 배포는 됐지만 확인되지 않은 API: 완료로 세지 않되 흔적은 남긴다.
  const unconfirmed = await targetsOf([railway]);
  assert.deepEqual(unconfirmed.targets, []);
  assert.match(unconfirmed.body, /끝난 것이 확인된 대상이 없다/);
  assert.match(unconfirmed.body, /API\(Railway\) \| 배포 `faa88380-1`/);
  assert.deepEqual((await targetsOf([consumer, railway])).targets, ['consumer']);
  const other = `health\t{"ok":true,"commit":"${'0'.repeat(40)}"}`;
  assert.deepEqual((await targetsOf([consumer, railway, other])).targets, ['consumer']);
  const skipped = 'vercel\t{"ok":true,"app":"seller","status":"skipped","deploymentId":"dpl_S"}';
  assert.deepEqual((await targetsOf([consumer, skipped])).targets, ['consumer']);
});

test('같은 run을 다시 실행하면 실행마다 남기고, 같은 실행은 한 번만 남긴다', async () => {
  const first = githubFetch();
  await recordRelease({ ...base, runAttempt: '1', fetchImpl: first.impl });
  const release = { ...createCall(first.calls).body, html_url: 'https://github.test/r/1' };
  assert.ok(release.body.includes(`- 배포 run: ${runUrl('40000000001')}\n`));

  // record job만 다시 돌면 deploy의 실행 번호는 그대로다.
  const again = githubFetch({ releases: [release] });
  const same = await recordRelease({ ...base, runAttempt: '1', fetchImpl: again.impl });
  assert.equal(same.status, 'exists');

  // 끝까지 성공한 뒤 다시 실행한 배포도, 같은 단계에서 또 실패한 배포도 새 실행이면 남긴다.
  for (const outcome of ['success', 'failure']) {
    const retry = githubFetch({
      releases: [release],
      existingTags: [`${release.tag_name}-${base.runId}`],
    });
    const done = await recordRelease({ ...base, outcome, runAttempt: '2', fetchImpl: retry.impl });
    assert.equal(done.status, 'created');
    assert.equal(done.tag, `${release.tag_name}-${base.runId}-2`);
    const body = createdBody(retry.calls);
    assert.ok(body.includes(`- 배포 run: ${runUrl('40000000001')}/attempts/2\n`));
    const third = githubFetch({ releases: [{ ...createCall(retry.calls).body }, release] });
    const repeated = await recordRelease({
      ...base,
      outcome,
      runAttempt: '2',
      fetchImpl: third.impl,
    });
    assert.equal(repeated.status, 'exists');
  }
  await assert.rejects(
    recordRelease({ ...base, runAttempt: 'x', fetchImpl: first.impl }),
    /run-attempt/,
  );
});

test('workflow: 실패·취소된 배포도 끝난 단계의 결과를 넘기고 기록한다', () => {
  const source = readFileSync(
    fileURLToPath(new URL('../../.github/workflows/production-deploy.yml', import.meta.url)),
    'utf8',
  );
  const collect = source.slice(source.indexOf('- name: 배포 결과 모으기'));
  assert.match(collect.slice(0, collect.indexOf('run: |')), /if: always\(\)/);
  const record = source.slice(source.indexOf('\n  record:'));
  assert.match(
    record,
    /if: \$\{\{ always\(\) && needs\.deploy\.result != 'skipped' && \(needs\.deploy\.result == 'success' \|\| needs\.deploy\.outputs\.results != ''\) \}\}/,
  );
  assert.match(record, /OUTCOME: \$\{\{ needs\.deploy\.result \}\}/);
  assert.match(record, /--outcome="\$OUTCOME"/);
  // record job만 다시 돌면 github.run_attempt가 늘어나므로 deploy job이 넘긴 실행 번호를 쓴다.
  const deploy = source.slice(source.indexOf('\n  deploy:'), source.indexOf('\n  record:'));
  assert.match(deploy, /\n {6}attempt: \$\{\{ github\.run_attempt \}\}/);
  assert.match(record, /RUN_ATTEMPT: \$\{\{ needs\.deploy\.outputs\.attempt \}\}/);
  assert.match(record, /--run-attempt="\$RUN_ATTEMPT"/);
});
