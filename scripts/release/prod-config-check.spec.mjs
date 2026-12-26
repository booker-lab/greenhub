import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CHECK_NAMES,
  CONSUMER_CHANNEL_KEYS,
  CONSUMER_STORE_ID_KEY,
  evaluate,
  maskCommands,
  previewOriginStatus,
  readConsumerPaymentEnv,
  readRailwayVariables,
  run,
  summarize,
  trustProxyHopsStatus,
} from './prod-config-check.mjs';

const JWT = 'j'.repeat(40);
const REFRESH = 'r'.repeat(40);
const STORE = 'store-11111111-2222-3333-4444-555555555555';
const OTHER_STORE = 'store-99999999-2222-3333-4444-555555555555';
const WEBHOOK = 'whsec_bGl2ZS1tb2RlLXBsYWNlaG9sZGVy';
const WEBHOOK_TEST = 'whsec_dGVzdC1tb2RlLXBsYWNlaG9sZGVy';
const CARD_KEY = 'channel-key-11111111-aaaa-4aaa-8aaa-111111111111';
const KAKAO_KEY = 'channel-key-22222222-bbbb-4bbb-8bbb-222222222222';
const BUILT_AT = Date.parse('2027-01-14T02:00:00Z');
const BEFORE_BUILD = Date.parse('2027-01-14T01:12:00Z');
const AFTER_BUILD = Date.parse('2027-01-14T03:30:00Z');
const OTHER_VAR_VALUE = 'unrelated-private-value-should-not-be-read';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const BASE_RAILWAY = {
  JWT_SECRET: JWT,
  JWT_REFRESH_SECRET: REFRESH,
  PORTONE_STORE_ID: STORE,
  PORTONE_WEBHOOK_SECRET: WEBHOOK,
  KAKAO_APP_ID: '1234567',
  FIREBASE_PRIVATE_KEY: OTHER_VAR_VALUE,
};

const BASE_ENV = {
  GITHUB_ACTIONS: 'true',
  RAILWAY_TOKEN: 'railway-token',
  RAILWAY_API_SERVICE_ID: 'svc-api',
  VERCEL_PRODUCTION_TOKEN: 'vercel-token',
};

const prodEnv = (id, key, updatedAt = BEFORE_BUILD) => ({
  id,
  key,
  type: 'encrypted',
  target: ['production'],
  updatedAt,
});
const STORE_ENV = prodEnv('env_prod', 'NEXT_PUBLIC_PORTONE_STORE_ID');
const CARD_ENV = prodEnv('env_card', 'NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY');
const KAKAO_ENV = prodEnv('env_kakao', 'NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY');
const envValue = (value) => ({ type: 'encrypted', value, decrypted: true });

/**
 * Railway GraphQL·Vercel REST를 흉내 낸다.
 * vercelEnvs: 목록 응답 항목, vercelValues: id → 상세 응답(기본값에 덮어쓴다), builtAt: 손님 화면을 만든 시각(null이면 조회 실패).
 */
function fakeFetch({
  railwayVars = BASE_RAILWAY,
  railwayStatus = 200,
  railwayErrors = null,
  vercelEnvs = [
    STORE_ENV,
    CARD_ENV,
    KAKAO_ENV,
    { id: 'env_prev', key: 'NEXT_PUBLIC_PORTONE_STORE_ID', type: 'encrypted', target: ['preview'] },
  ],
  vercelValues = {},
  vercelListStatus = 200,
  builtAt = BUILT_AT,
} = {}) {
  const calls = [];
  const values = {
    env_prod: envValue(STORE),
    env_prev: envValue(OTHER_STORE),
    env_card: envValue(CARD_KEY),
    env_kakao: envValue(KAKAO_KEY),
    ...vercelValues,
  };
  const impl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === 'https://backboard.railway.com/graphql/v2') {
      if (railwayStatus !== 200) return json({ message: `body with ${JWT}` }, railwayStatus);
      const { query, variables } = JSON.parse(init.body);
      if (railwayErrors) return json({ errors: railwayErrors });
      if (query.includes('projectToken')) {
        return json({ data: { projectToken: { projectId: 'proj-1', environmentId: 'env-1' } } });
      }
      if (query.includes('variables(')) {
        assert.deepEqual(variables, {
          projectId: 'proj-1',
          environmentId: 'env-1',
          serviceId: 'svc-api',
        });
        return json({ data: { variables: railwayVars } });
      }
      throw new Error(`unexpected railway query ${query}`);
    }
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api.vercel.com');
    assert.equal(parsed.searchParams.get('teamId'), 'team_J91VWI0TqcHdcF36T7qVgiT1');
    assert.equal(init.headers?.Authorization, 'Bearer vercel-token');
    if (parsed.pathname === '/v10/projects/prj_ttIlOxV4e2Xb1sf1xhpSXibzph2w/env') {
      if (vercelListStatus !== 200) return json({ error: { message: 'x' } }, vercelListStatus);
      return json({ envs: vercelEnvs });
    }
    if (parsed.pathname.startsWith('/v4/aliases/') && builtAt !== null) {
      return json({ deploymentId: 'dpl_served' });
    }
    if (parsed.pathname === '/v13/deployments/dpl_served') {
      return json({ id: 'dpl_served', createdAt: builtAt });
    }
    const match = /^\/v1\/projects\/prj_ttIlOxV4e2Xb1sf1xhpSXibzph2w\/env\/([^/]+)$/.exec(
      parsed.pathname,
    );
    if (match && values[match[1]]) return json(values[match[1]]);
    return json({ error: { code: 'not_found' } }, 404);
  };
  return { impl, calls };
}

async function runWith(options = {}, env = BASE_ENV) {
  const { impl, calls } = fakeFetch(options);
  let out = '';
  let stepSummary = '';
  const summary = await run({
    env,
    fetchImpl: impl,
    write: (text) => (out += text),
    appendSummary: (text) => (stepSummary += text),
  });
  return { summary, out, calls, stepSummary };
}

function statusLine(out, name) {
  const line = out.split('\n').find((l) => l.startsWith(`${name}:`));
  assert.ok(line, `missing line for ${name}`);
  return line.replace(/\s+/g, ' ');
}

function bodyAfterMasks(out) {
  return out
    .split('\n')
    .filter((line) => !line.startsWith('::add-mask::'))
    .join('\n');
}

function assertNoValues(out) {
  const body = bodyAfterMasks(out);
  for (const value of [
    JWT,
    REFRESH,
    STORE,
    OTHER_STORE,
    WEBHOOK,
    WEBHOOK_TEST,
    CARD_KEY,
    KAKAO_KEY,
    OTHER_VAR_VALUE,
    'short-secret',
  ]) {
    assert.ok(!body.includes(value), 'secret value leaked into output');
  }
  assert.ok(!out.includes(OTHER_VAR_VALUE), 'unchecked variable must not be touched');
}

test('모두 맞으면 전부 PASS, 값은 출력하지 않고 마스킹을 먼저 등록한다', async () => {
  const { summary, out, calls, stepSummary } = await runWith();
  assert.equal(summary.ok, true);
  assert.ok(!stepSummary.includes('::'), 'step summary must not carry mask commands');
  assert.match(stepSummary, /jwt_secret_set:\s+PASS/);
  for (const value of [JWT, REFRESH, STORE, WEBHOOK]) assert.ok(!stepSummary.includes(value));
  for (const name of CHECK_NAMES) assert.equal(summary.checks[name], true, name);
  assertNoValues(out);

  const lines = out.split('\n');
  const firstNonMask = lines.findIndex((line) => !line.startsWith('::add-mask::'));
  const maskLines = lines.slice(0, firstNonMask);
  for (const value of [JWT, REFRESH, STORE, WEBHOOK]) {
    assert.ok(maskLines.includes(`::add-mask::${value}`), 'value must be masked first');
  }
  assert.ok(lines.slice(firstNonMask).every((line) => !line.startsWith('::add-mask::')));

  // preview 전용 항목은 조회하지 않는다.
  assert.ok(!calls.some(({ url }) => url.includes('/env/env_prev')));
  assert.equal(
    statusLine(out, 'portone_store_id_matches_consumer'),
    'portone_store_id_matches_consumer: PASS',
  );
  const json = JSON.parse(lines.filter(Boolean).at(-1));
  assert.deepEqual(json, summary);
});

test('Actions 밖에서는 마스킹 명령(값 포함)을 출력하지 않는다', async () => {
  const { out } = await runWith({}, { ...BASE_ENV, GITHUB_ACTIONS: '' });
  assert.ok(!out.includes('::add-mask::'));
  for (const value of [JWT, REFRESH, STORE, WEBHOOK]) assert.ok(!out.includes(value));
});

test('store ID가 다르면 FAIL, exit 대상', async () => {
  const { summary, out } = await runWith({
    vercelValues: { env_prod: { type: 'encrypted', value: OTHER_STORE, decrypted: true } },
  });
  assert.equal(summary.checks.portone_store_id_matches_consumer, false);
  assert.equal(summary.ok, false);
  assertNoValues(out);
});

test('JWT 두 값이 같거나 짧으면 FAIL', async () => {
  const same = await runWith({ railwayVars: { ...BASE_RAILWAY, JWT_REFRESH_SECRET: JWT } });
  assert.equal(same.summary.checks.jwt_secrets_distinct, false);
  assert.equal(same.summary.ok, false);

  const short = await runWith({ railwayVars: { ...BASE_RAILWAY, JWT_SECRET: 'short-secret' } });
  assert.equal(short.summary.checks.jwt_secret_min_32_bytes, false);
  assert.equal(short.summary.checks.jwt_refresh_secret_min_32_bytes, true);
  assert.equal(short.summary.ok, false);
  assertNoValues(short.out);

  // 32바이트 경계는 UTF-8 바이트 기준이다(한글 11자 = 33바이트).
  const multibyte = evaluate({
    railway: { ...BASE_RAILWAY, JWT_SECRET: '가'.repeat(11), JWT_REFRESH_SECRET: 'x'.repeat(31) },
    vercel: null,
  });
  assert.equal(multibyte.jwt_secret_min_32_bytes.status, 'PASS');
  assert.equal(multibyte.jwt_refresh_secret_min_32_bytes.status, 'FAIL');
});

test('값이 없으면 set FAIL, 파생 점검은 UNKNOWN', async () => {
  const { summary, out } = await runWith({
    railwayVars: { JWT_SECRET: JWT, JWT_REFRESH_SECRET: '  ' },
    vercelEnvs: [],
  });
  assert.equal(summary.checks.jwt_secret_set, true);
  assert.equal(summary.checks.jwt_refresh_secret_set, false);
  assert.equal(summary.checks.jwt_secrets_distinct, null);
  assert.equal(summary.checks.jwt_refresh_secret_min_32_bytes, null);
  assert.equal(summary.checks.portone_store_id_set, false);
  assert.equal(summary.checks.portone_webhook_secret_set, false);
  assert.equal(summary.checks.kakao_app_id_set, false);
  assert.equal(summary.checks.consumer_portone_store_id_set, false);
  assert.equal(summary.checks.portone_store_id_matches_consumer, null);
  assert.equal(summary.ok, false);
  assertNoValues(out);
});

test('GOOGLE_GEMINI_BASE_URL이 있으면(빈 값 포함) FAIL', async () => {
  const present = await runWith({
    railwayVars: { ...BASE_RAILWAY, GOOGLE_GEMINI_BASE_URL: 'https://proxy.example' },
  });
  assert.equal(present.summary.checks.google_gemini_base_url_absent, false);
  assert.ok(!bodyAfterMasks(present.out).includes('proxy.example'));

  const empty = await runWith({ railwayVars: { ...BASE_RAILWAY, GOOGLE_GEMINI_BASE_URL: '' } });
  assert.equal(empty.summary.checks.google_gemini_base_url_absent, false);
});

test('운영 API가 Preview origin을 받거나 기동을 거부할 CORS·프록시 값이면 FAIL', async () => {
  const allowed = await runWith({
    railwayVars: { ...BASE_RAILWAY, CORS_ALLOW_VERCEL_PREVIEWS: 'true', TRUST_PROXY_HOPS: '11' },
  });
  assert.equal(allowed.summary.checks.cors_vercel_previews_not_allowed, false);
  assert.equal(allowed.summary.checks.trust_proxy_hops_valid, false);
  assert.equal(allowed.summary.ok, false);
  assertNoValues(allowed.out);

  const explicit = await runWith({
    railwayVars: { ...BASE_RAILWAY, CORS_ALLOW_VERCEL_PREVIEWS: ' FALSE ', TRUST_PROXY_HOPS: '2' },
  });
  assert.equal(explicit.summary.checks.cors_vercel_previews_not_allowed, true);
  assert.equal(explicit.summary.checks.trust_proxy_hops_valid, true);

  for (const value of [undefined, '', 'false', 'False']) {
    assert.equal(previewOriginStatus(value), 'PASS', String(value));
  }
  for (const value of ['true', 'TRUE', 'yes', '1']) {
    assert.equal(previewOriginStatus(value), 'FAIL', value);
  }
  // 미설정(Railway 기본 2)이거나 API가 2로 읽는 값만 PASS다.
  for (const value of [undefined, '', ' ', '2', ' 2 ', '02']) {
    assert.equal(trustProxyHopsStatus(value), 'PASS', String(value));
  }
  // 형식은 맞아도 2가 아닌 홉 수(0, 1, 3~10)와 API가 기동을 거부하는 값은 FAIL이다.
  for (const value of ['0', '00', '1', '01', '3', '10', '11', 'true', '-1', '1.5', 'loopback']) {
    assert.equal(trustProxyHopsStatus(value), 'FAIL', value);
  }
});

test('형식은 맞지만 2가 아닌 TRUST_PROXY_HOPS(0·1·3 이상)는 FAIL이고 값은 출력하지 않는다', async () => {
  for (const hops of ['0', '1', '3', '10']) {
    const { summary, out } = await runWith({
      railwayVars: { ...BASE_RAILWAY, TRUST_PROXY_HOPS: hops },
    });
    assert.equal(summary.checks.trust_proxy_hops_valid, false, hops);
    assert.equal(summary.ok, false, hops);
    assert.equal(statusLine(out, 'trust_proxy_hops_valid'), 'trust_proxy_hops_valid: FAIL');
    assertNoValues(out);
  }
});

test('sensitive 변수는 비교 불가(UNKNOWN)로 두고 실패로 보지 않는다', async () => {
  const listed = await runWith({
    vercelEnvs: [
      {
        id: 'env_prod',
        key: 'NEXT_PUBLIC_PORTONE_STORE_ID',
        type: 'sensitive',
        target: ['production'],
      },
      CARD_ENV,
    ],
  });
  assert.equal(listed.summary.checks.consumer_portone_store_id_set, true);
  assert.equal(listed.summary.checks.portone_store_id_matches_consumer, null);
  assert.match(
    statusLine(listed.out, 'portone_store_id_matches_consumer'),
    /UNKNOWN - cannot compare \(sensitive\)/,
  );
  assert.equal(listed.summary.ok, true);
  assert.ok(!listed.calls.some(({ url }) => url.includes('/env/env_prod')));

  const detail = await runWith({
    vercelValues: { env_prod: { type: 'sensitive', decrypted: false } },
  });
  assert.equal(detail.summary.checks.portone_store_id_matches_consumer, null);
  assert.equal(detail.summary.ok, true);
});

test('Railway API 오류: 응답 본문을 출력하지 않고 조회 FAIL, 나머지는 UNKNOWN', async () => {
  const http = await runWith({ railwayStatus: 500 });
  assert.equal(http.summary.checks.railway_variables_read, false);
  assert.equal(http.summary.checks.jwt_secret_set, null);
  assert.equal(http.summary.checks.portone_store_id_matches_consumer, null);
  assert.equal(http.summary.checks.consumer_portone_store_id_set, true);
  assert.equal(http.summary.ok, false);
  assert.match(http.out, /error: Railway 환경 확인 HTTP 500/);
  assert.ok(!http.out.includes(JWT));

  const gql = await runWith({ railwayErrors: [{ message: `Not Authorized ${JWT}` }] });
  assert.equal(gql.summary.checks.railway_variables_read, false);
  assert.match(gql.out, /GraphQL 오류 1건/);
  assert.ok(!gql.out.includes(JWT));
});

test('Vercel API 오류: 조회 FAIL, 비교는 UNKNOWN', async () => {
  const { summary, out } = await runWith({ vercelListStatus: 403 });
  assert.equal(summary.checks.vercel_consumer_env_read, false);
  assert.equal(summary.checks.consumer_portone_store_id_set, null);
  assert.equal(summary.checks.portone_store_id_matches_consumer, null);
  assert.equal(summary.checks.railway_variables_read, true);
  assert.equal(summary.ok, false);
  assert.match(out, /error: Vercel consumer 환경 변수 목록 HTTP 403/);
});

test('fetch 예외 메시지도 출력하지 않는다', async () => {
  let out = '';
  const summary = await run({
    env: BASE_ENV,
    fetchImpl: async () => {
      throw new Error(`boom ${JWT}`);
    },
    write: (text) => (out += text),
  });
  assert.equal(summary.ok, false);
  assert.ok(!out.includes(JWT));
});

test('토큰이 없으면 조회 FAIL', async () => {
  const { summary, calls } = await runWith({}, { GITHUB_ACTIONS: 'true' });
  assert.equal(summary.checks.railway_variables_read, false);
  assert.equal(summary.checks.vercel_consumer_env_read, false);
  assert.equal(summary.ok, false);
  assert.equal(calls.length, 0);
});

test('readRailwayVariables는 점검 대상 키만 고른다', async () => {
  const { impl } = fakeFetch();
  const masked = [];
  const picked = await readRailwayVariables({
    token: 't',
    serviceId: 'svc-api',
    fetchImpl: impl,
    mask: (v) => masked.push(v),
  });
  assert.deepEqual(Object.keys(picked).sort(), [
    'JWT_REFRESH_SECRET',
    'JWT_SECRET',
    'KAKAO_APP_ID',
    'PORTONE_STORE_ID',
    'PORTONE_WEBHOOK_SECRET',
  ]);
  assert.ok(!masked.includes(OTHER_VAR_VALUE));
});

test('readConsumerPaymentEnv는 production·브랜치 없는 결제 항목만 본다', async () => {
  const { impl, calls } = fakeFetch({
    vercelEnvs: [
      { id: 'env_prod', key: 'NEXT_PUBLIC_PORTONE_STORE_ID', type: 'plain', target: 'production' },
      {
        id: 'env_branch',
        key: 'NEXT_PUBLIC_PORTONE_STORE_ID',
        type: 'plain',
        target: ['production'],
        gitBranch: 'x',
      },
      { id: 'env_other', key: 'NEXT_PUBLIC_API_URL', type: 'plain', target: ['production'] },
    ],
  });
  const result = await readConsumerPaymentEnv({
    token: 'vercel-token',
    fetchImpl: impl,
    mask: () => {},
  });
  assert.deepEqual(result, {
    variables: {
      NEXT_PUBLIC_PORTONE_STORE_ID: [{ value: STORE, sensitive: false, updatedAt: null }],
      NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY: [],
      NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY: [],
      NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY: [],
    },
    unknownNames: [],
  });
  assert.equal(calls.filter(({ url }) => url.includes('/v1/')).length, 1);
});

test('maskCommands는 여러 줄과 명령 특수문자를 처리한다', () => {
  assert.deepEqual(maskCommands(''), []);
  assert.deepEqual(maskCommands('a%b'), ['::add-mask::a%25b']);
  assert.deepEqual(maskCommands('line1\nline2'), [
    '::add-mask::line1%0Aline2',
    '::add-mask::line1',
    '::add-mask::line2',
  ]);
});

test('summarize: UNKNOWN은 null이고 ok를 깨지 않는다', () => {
  const checks = Object.fromEntries(CHECK_NAMES.map((name) => [name, { status: 'PASS' }]));
  checks.portone_store_id_matches_consumer = { status: 'UNKNOWN' };
  const summary = summarize(checks);
  assert.equal(summary.ok, true);
  assert.equal(summary.checks.portone_store_id_matches_consumer, null);
});

/** 결제수단 키만 바꿔 본 결과. envs는 상점 ID 뒤에 붙는다. */
const runChannels = (envs, values, options = {}) =>
  runWith({
    vercelEnvs: [STORE_ENV, ...envs],
    vercelValues: Object.fromEntries(
      Object.entries(values).map(([id, value]) => [id, envValue(value)]),
    ),
    ...options,
  });

test('결제수단별 채널 키: 있는 수단과 마지막 변경 시각을 값 없이 보인다', async () => {
  const { summary, out, stepSummary } = await runChannels([CARD_ENV], { env_card: CARD_KEY });
  assert.equal(summary.ok, true);
  assert.equal(
    statusLine(out, 'consumer_channel_key_set'),
    'consumer_channel_key_set: PASS - 카드',
  );
  for (const text of [out, stepSummary]) {
    assert.match(text, /^ {2}카드: 있음, 마지막 변경 2027-01-14 10:12 KST$/m);
    assert.match(text, /^ {2}카카오페이: 없음$/m);
    assert.match(text, /^ {2}네이버페이: 없음$/m);
  }
  assertNoValues(out);
});

test('점검하는 이름이 소비자 앱이 읽는 결제 변수와 같다', () => {
  const source = readFileSync(
    new URL('../../apps/consumer/src/lib/portone-config.ts', import.meta.url),
    'utf8',
  );
  const used = [...source.matchAll(/process\.env\.(NEXT_PUBLIC_PORTONE_[A-Z_]+)/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(
    [...new Set(used)].sort(),
    [CONSUMER_STORE_ID_KEY, ...CONSUMER_CHANNEL_KEYS.map(({ key }) => key)].sort(),
  );
});

test('채널 키가 하나도 없거나 빈 값뿐이면 FAIL', async () => {
  assert.equal((await runChannels([], {})).summary.checks.consumer_channel_key_set, false);
  const blank = await runChannels([CARD_ENV], { env_card: '' });
  assert.equal(blank.summary.checks.consumer_channel_key_set, false);
  assert.equal(blank.summary.ok, false);
});

test('채널 키 자리에 다른 값이 들어가거나 공백·따옴표가 섞이면 그 결제수단을 알리고 FAIL', async () => {
  for (const value of [STORE, ` ${CARD_KEY}`, `${CARD_KEY}\n`, `"${CARD_KEY}"`, ' ', 'im_test']) {
    const { summary, out } = await runChannels([CARD_ENV, KAKAO_ENV], {
      env_card: value,
      env_kakao: KAKAO_KEY,
    });
    assert.equal(summary.ok, false);
    assert.equal(
      statusLine(out, 'consumer_channel_key_format'),
      'consumer_channel_key_format: FAIL - 카드',
    );
    assertNoValues(out);
  }
});

test('두 결제수단에 같은 채널 키를 넣으면 FAIL', async () => {
  const { summary, out } = await runChannels([CARD_ENV, KAKAO_ENV], {
    env_card: CARD_KEY,
    env_kakao: CARD_KEY,
  });
  assert.equal(summary.ok, false);
  assert.equal(
    statusLine(out, 'consumer_channel_keys_distinct'),
    'consumer_channel_keys_distinct: FAIL - 카드, 카카오페이',
  );
});

test('앱이 읽지 않는 PORTONE 이름을 알린다', async () => {
  const typo = prodEnv('env_typo', 'NEXT_PUBLIC_PORTONE_CARD_CHANEL_KEY');
  const { summary, out, calls } = await runChannels([typo, KAKAO_ENV], { env_kakao: KAKAO_KEY });
  assert.equal(summary.checks.consumer_payment_env_names_known, null);
  assert.match(
    statusLine(out, 'consumer_payment_env_names_known'),
    /UNKNOWN - 앱이 읽지 않는 이름: NEXT_PUBLIC_PORTONE_CARD_CHANEL_KEY$/,
  );
  assert.match(out, /^ {2}카드: 없음$/m);
  assert.ok(!calls.some(({ url }) => url.includes('/env/env_typo')));
});

test('변수 이름처럼 보이지 않는 이름은 개수만 알리고 그대로 찍지 않는다', async () => {
  const names = ['PORTONE_whsec_DUMMY', 'portone_card_dummy1', 'PORTONE_KEY_7F3A'];
  const strange = names.map((name, index) => prodEnv(`env_strange_${index}`, name));
  const typo = prodEnv('env_typo', 'NEXT_PUBLIC_PORTONE_CARD_KEY');
  const { summary, out } = await runChannels([...strange, typo, KAKAO_ENV], {
    env_kakao: KAKAO_KEY,
  });
  assert.equal(summary.checks.consumer_payment_env_names_known, null);
  assert.match(
    statusLine(out, 'consumer_payment_env_names_known'),
    /이름: NEXT_PUBLIC_PORTONE_CARD_KEY, 모양이 다른 이름 3개\(Vercel에서 확인\)$/,
  );
  for (const name of names) assert.ok(!out.includes(name), name);
});

test('손님 화면을 만든 뒤에 바뀐 키는 아직 들어가지 않았다고 알리고, 배포한 뒤에는 PASS', async () => {
  const card = { ...CARD_ENV, updatedAt: AFTER_BUILD };
  const waiting = await runChannels([card, KAKAO_ENV], {
    env_card: CARD_KEY,
    env_kakao: KAKAO_KEY,
  });
  assert.equal(waiting.summary.ok, true);
  assert.match(
    statusLine(waiting.out, 'consumer_payment_env_deployed'),
    /UNKNOWN - 지금 손님 화면을 만든 뒤에 바뀜\(배포해야 들어간다\): 카드$/,
  );
  const deployed = await runChannels(
    [card, KAKAO_ENV],
    { env_card: CARD_KEY, env_kakao: KAKAO_KEY },
    { builtAt: AFTER_BUILD + 60_000 },
  );
  assert.equal(deployed.summary.checks.consumer_payment_env_deployed, true);
});

test('손님 화면을 만든 시각을 읽지 못하면 그 줄만 UNKNOWN', async () => {
  const { summary, out } = await runWith({ builtAt: null });
  assert.equal(summary.checks.consumer_payment_env_deployed, null);
  assert.equal(summary.checks.consumer_channel_key_set, true);
  assert.equal(summary.ok, true);
  assert.match(out, /^error: 손님 앱 운영 도메인 조회 실패$/m);
});

test('sensitive 채널 키는 있다고만 보고 모양과 겹침은 UNKNOWN', async () => {
  const { summary } = await runChannels([{ ...CARD_ENV, type: 'sensitive' }], {});
  assert.equal(summary.checks.consumer_channel_key_set, true);
  assert.equal(summary.checks.consumer_channel_key_format, null);
  assert.equal(summary.checks.consumer_channel_keys_distinct, null);
  assert.equal(summary.ok, true);
});

test('웹훅 시크릿은 API가 읽을 수 있는 모양이어야 하고 테스트 시크릿과 달라야 한다', async () => {
  const withSecrets = (live, testMode) =>
    runWith({
      railwayVars: {
        ...BASE_RAILWAY,
        PORTONE_WEBHOOK_SECRET: live,
        ...(testMode === undefined ? {} : { PORTONE_WEBHOOK_SECRET_TEST: testMode }),
      },
    });
  const none = await withSecrets(WEBHOOK);
  assert.match(
    statusLine(none.out, 'portone_webhook_secrets_distinct'),
    /PASS - 테스트 시크릿 없음/,
  );
  const both = await withSecrets(WEBHOOK, WEBHOOK_TEST);
  assert.match(
    statusLine(both.out, 'portone_webhook_secrets_distinct'),
    /PASS - 테스트 시크릿 있음/,
  );
  assertNoValues(both.out);
  assert.equal((await withSecrets(`${WEBHOOK}\n`)).summary.ok, true);
  const same = await withSecrets(WEBHOOK, WEBHOOK);
  assert.equal(same.summary.checks.portone_webhook_secrets_distinct, false);
  // 앞머리나 끝의 `=`가 달라도 API는 같은 키로 읽는다.
  for (const alias of [WEBHOOK.slice('whsec_'.length), `${WEBHOOK}==`]) {
    const { summary, out } = await withSecrets(WEBHOOK, alias);
    assert.equal(summary.checks.portone_webhook_secrets_distinct, false);
    assertNoValues(out);
  }
  for (const broken of [
    ` ${WEBHOOK}`,
    `"${WEBHOOK}"`,
    'whsec_',
    'whsec_A',
    WEBHOOK.slice(0, 16),
    'https://api.example.com/x?y',
  ]) {
    const { summary, out } = await withSecrets(broken);
    assert.equal(summary.checks.portone_webhook_secret_format, false, broken);
    assert.match(statusLine(out, 'portone_webhook_secret_format'), /FAIL - 실연동$/);
    assertNoValues(out);
    const testMode = await withSecrets(WEBHOOK, broken);
    assert.match(statusLine(testMode.out, 'portone_webhook_secret_format'), /FAIL - 테스트$/);
    assertNoValues(testMode.out);
  }
});
