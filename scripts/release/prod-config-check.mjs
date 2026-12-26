#!/usr/bin/env node
/**
 * 운영 설정 점검(읽기 전용). `.github/workflows/prod-config-check.yml`이 부른다.
 * 운영 Railway API 서비스와 consumer Vercel production 환경 변수를 읽어 불변식만 판정하고,
 * 값은 어디에도 출력하지 않는다(PASS/FAIL/UNKNOWN과 boolean 요약만 출력).
 *
 *   node scripts/release/prod-config-check.mjs
 *
 * 자격 증명은 환경 변수로만 받는다(production-deploy.mjs와 같은 이름).
 * - RAILWAY_TOKEN: 운영 환경 project token, RAILWAY_API_SERVICE_ID: API 서비스 ID
 * - VERCEL_PRODUCTION_TOKEN: 팀 범위 token
 *
 * 쓰는 API(모두 조회):
 * - Railway GraphQL `projectToken { projectId environmentId }` → `variables(projectId, environmentId, serviceId)`
 * - Vercel `GET /v10/projects/{consumer}/env` → production 대상 결제 항목마다 `GET /v1/projects/{consumer}/env/{id}`
 * - Vercel `GET /v4/aliases/{손님 도메인}` → `GET /v13/deployments/{id}`(지금 손님 화면을 만든 시각)
 *
 * 결제 채널 키는 있는지, 모양이 맞는지, 결제수단끼리 겹치지 않는지, 언제 바뀌었는지, 그 뒤에 손님 앱을 배포했는지만 본다.
 * LIVE 채널인지 TEST 채널인지와 어느 결제사의 키인지는 값만으로 알 수 없어 판정하지 않는다(회차 런북 §4.3).
 *
 * GitHub Actions 안에서는 읽은 비밀값을 다른 출력보다 먼저 `::add-mask::`로 등록한다.
 * GITHUB_STEP_SUMMARY가 있으면 판정 결과(값 없음)만 덧붙인다.
 * FAIL이 하나라도 있으면 exit 1. UNKNOWN(예: sensitive 변수라 비교 불가)은 실패로 보지 않는다.
 */
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { PREVIEW_APPS, VERCEL_API_ORIGIN, VERCEL_TEAM_ID } from '../wait-preview-deploy.mjs';
import { RAILWAY_GRAPHQL_URL, readDomainDeploymentId } from './production-deploy.mjs';

export const PASS = 'PASS';
export const FAIL = 'FAIL';
export const UNKNOWN = 'UNKNOWN';

export const MIN_JWT_SECRET_BYTES = 32;
// PortOne이 발급하는 웹훅 시크릿은 이보다 길다. 더 짧으면 일부만 붙여 넣은 값이다.
const MIN_WEBHOOK_KEY_BYTES = 16;
export const CONSUMER_STORE_ID_KEY = 'NEXT_PUBLIC_PORTONE_STORE_ID';
/** 결제수단별 채널 키. 이름은 소비자 앱 `apps/consumer/src/lib/portone-config.ts`와 같아야 한다. */
export const CONSUMER_CHANNEL_KEYS = Object.freeze([
  { label: '카드', key: 'NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY' },
  { label: '카카오페이', key: 'NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY' },
  { label: '네이버페이', key: 'NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY' },
]);
const CONSUMER_PAYMENT_KEYS = [
  CONSUMER_STORE_ID_KEY,
  ...CONSUMER_CHANNEL_KEYS.map(({ key }) => key),
];
const CHANNEL_KEY_PATTERN =
  /^channel-key-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * 운영 Railway API 앞의 프록시는 엣지와 중계 노드 2홉이다(2026-10-18 운영·스테이징 실측).
 * 미설정이면 API가 이 값을 쓴다(`apps/api/src/config/runtime-config.ts`의 `RAILWAY_TRUST_PROXY_HOPS`와 같아야 한다).
 */
export const EXPECTED_TRUST_PROXY_HOPS = 2;

/** 값을 읽어 판정하는 Railway 변수. 읽는 즉시 마스킹한다. */
export const RAILWAY_CHECKED_KEYS = Object.freeze([
  'JWT_SECRET',
  'JWT_REFRESH_SECRET',
  'PORTONE_STORE_ID',
  'PORTONE_WEBHOOK_SECRET',
  'PORTONE_WEBHOOK_SECRET_TEST',
  'KAKAO_APP_ID',
  'GOOGLE_GEMINI_BASE_URL',
  'CORS_ALLOW_VERCEL_PREVIEWS',
  'TRUST_PROXY_HOPS',
]);

/** 출력 순서이자 점검 목록. */
export const CHECK_NAMES = Object.freeze([
  'railway_variables_read',
  'jwt_secret_set',
  'jwt_refresh_secret_set',
  'jwt_secrets_distinct',
  'jwt_secret_min_32_bytes',
  'jwt_refresh_secret_min_32_bytes',
  'portone_store_id_set',
  'portone_webhook_secret_set',
  'portone_webhook_secret_format',
  'portone_webhook_secrets_distinct',
  'kakao_app_id_set',
  'google_gemini_base_url_absent',
  'cors_vercel_previews_not_allowed',
  'trust_proxy_hops_valid',
  'vercel_consumer_env_read',
  'consumer_portone_store_id_set',
  'portone_store_id_matches_consumer',
  'consumer_channel_key_set',
  'consumer_channel_key_format',
  'consumer_channel_keys_distinct',
  'consumer_payment_env_names_known',
  'consumer_payment_env_deployed',
]);

const REQUEST_TIMEOUT_MS = 15_000;

const CONSUMER = PREVIEW_APPS.find((entry) => entry.app === 'consumer');

/** 응답 본문은 비밀값을 담을 수 있어 오류 메시지에 넣지 않는다. */
class CheckError extends Error {}

function isSet(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * 운영 API는 Preview origin을 받지 않는다. 미설정이거나 false면 PASS, true면 FAIL,
 * 그 밖의 값은 API가 기동을 거부하므로 FAIL(API `common/cors-origin.ts`와 같은 해석).
 */
export function previewOriginStatus(value) {
  if (value === undefined) return PASS;
  const raw = value.trim().toLowerCase();
  return raw === '' || raw === 'false' ? PASS : FAIL;
}

/**
 * 미설정(빈 값 포함)이면 API가 Railway 기본값 2를 쓰므로 PASS, 명시값은 API가 2로 읽을 때만 PASS.
 * 형식이 맞아도 2가 아니면 FAIL이다. 0이면 요청 한도가 클라이언트가 아니라 프록시 주소 하나로 묶이고,
 * 1이면 연결마다 바뀌는 중계 노드 주소로 묶이며, 3 이상이면 엣지가 붙인 값보다 앞쪽(클라이언트가 보낸) 헤더 값까지 믿는다. 형식이 틀리면 API가 기동을 거부한다.
 */
export function trustProxyHopsStatus(value) {
  if (value === undefined) return PASS;
  const raw = value.trim();
  if (raw === '') return PASS;
  return /^\d+$/.test(raw) && Number(raw) === EXPECTED_TRUST_PROXY_HOPS ? PASS : FAIL;
}

function withoutWebhookPrefix(value) {
  return value.startsWith('whsec_') ? value.slice('whsec_'.length) : value;
}

/** API(`portone.client.ts`)가 서명에 쓰는 키. 글자가 달라도 같은 키로 읽힐 수 있어 두 시크릿은 이 값으로 비교한다. */
function webhookKeyBytes(value) {
  return Buffer.from(withoutWebhookPrefix(value), 'base64');
}

/**
 * API(`portone.client.ts`)가 서명 키로 읽을 수 있는 모양인가. API는 값이 `whsec_`로 시작할 때만 앞머리를 떼므로,
 * 앞에 공백이나 따옴표가 붙으면 다른 키가 되어 모든 결제 알림을 거절한다. 일부만 붙여 넣은 짧은 값도 FAIL이다.
 */
export function webhookSecretFormatStatus(value) {
  return /^[A-Za-z0-9+/_-]+={0,2}$/.test(withoutWebhookPrefix(value).trimEnd()) &&
    webhookKeyBytes(value).length >= MIN_WEBHOOK_KEY_BYTES
    ? PASS
    : FAIL;
}

function escapeCommandData(value) {
  return value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/**
 * GitHub Actions 마스킹 명령을 만든다. 여러 줄 값은 줄마다 따로 등록해 일부 줄만 찍혀도 가린다.
 * Actions 밖에서는 명령 자체가 값을 그대로 출력하게 되므로 호출하지 않는다.
 */
export function maskCommands(value) {
  if (typeof value !== 'string' || value === '') return [];
  const parts = new Set([value, ...value.split(/\r?\n/)]);
  return [...parts]
    .filter((part) => part.trim() !== '')
    .map((part) => `::add-mask::${escapeCommandData(part)}`);
}

export function createMasker({ enabled, write }) {
  return (value) => {
    if (!enabled) return;
    for (const line of maskCommands(value)) write(`${line}\n`);
  };
}

async function request(fetchImpl, url, init, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal: controller.signal });
  } catch {
    throw new CheckError(`${label} 요청 실패`);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new CheckError(`${label} HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new CheckError(`${label} 응답이 JSON이 아닙니다.`);
  }
}

async function railwayQuery({ token, query, variables, fetchImpl, label }) {
  const body = await request(
    fetchImpl,
    RAILWAY_GRAPHQL_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Project-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    },
    label,
  );
  if (Array.isArray(body?.errors) && body.errors.length > 0) {
    throw new CheckError(`${label} GraphQL 오류 ${body.errors.length}건`);
  }
  return body?.data;
}

/**
 * Railway API 서비스의 운영 환경 변수 중 점검 대상만 읽는다.
 * project token이 가리키는 프로젝트·환경을 먼저 확인한다(production-deploy.mjs와 같은 방식).
 */
export async function readRailwayVariables({ token, serviceId, fetchImpl = fetch, mask }) {
  const scope = await railwayQuery({
    token,
    fetchImpl,
    label: 'Railway 환경 확인',
    query: 'query { projectToken { projectId environmentId } }',
  });
  const projectId = scope?.projectToken?.projectId;
  const environmentId = scope?.projectToken?.environmentId;
  if (!projectId || !environmentId) {
    throw new CheckError('Railway token에서 프로젝트·환경을 확인하지 못했습니다.');
  }
  const data = await railwayQuery({
    token,
    fetchImpl,
    label: 'Railway 변수 조회',
    query:
      'query ($projectId: String!, $environmentId: String!, $serviceId: String!) { variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) }',
    variables: { projectId, environmentId, serviceId },
  });
  const all = data?.variables;
  if (!all || typeof all !== 'object' || Array.isArray(all)) {
    throw new CheckError('Railway 변수 응답 형식이 올바르지 않습니다.');
  }
  const picked = {};
  for (const key of RAILWAY_CHECKED_KEYS) {
    const value = all[key];
    if (typeof value === 'string') {
      mask(value);
      picked[key] = value;
    } else if (value !== undefined && value !== null) {
      // 문자열이 아닌 값도 존재로 본다. 값 자체는 쓰지 않는다.
      picked[key] = String(value);
      mask(picked[key]);
    }
  }
  return picked;
}

function targetsProduction(env) {
  const target = env?.target;
  if (Array.isArray(target)) return target.includes('production');
  return target === 'production';
}

/**
 * consumer Vercel 프로젝트의 production 결제 변수(상점 ID, 결제수단별 채널 키)를 읽는다.
 * 목록에서 production 대상 항목을 고르고 항목마다 복호화 조회를 한다.
 * sensitive 변수는 값을 돌려주지 않으므로 `sensitive: true`로만 표시한다.
 * 결과: { variables: { [key]: [{ value?: string, sensitive: boolean, updatedAt: number | null }] }, unknownNames: string[] }
 * unknownNames는 앱이 읽지 않는 PORTONE 이름이다(이름을 잘못 적은 키를 찾는다).
 */
export async function readConsumerPaymentEnv({ token, fetchImpl = fetch, mask }) {
  const headers = { Authorization: `Bearer ${token}` };
  const query = new URLSearchParams({ teamId: VERCEL_TEAM_ID });
  const project = encodeURIComponent(CONSUMER.projectId);
  const list = await request(
    fetchImpl,
    `${VERCEL_API_ORIGIN}/v10/projects/${project}/env?${query}`,
    { headers },
    'Vercel consumer 환경 변수 목록',
  );
  const envs = Array.isArray(list) ? list : Array.isArray(list?.envs) ? list.envs : null;
  if (!envs) throw new CheckError('Vercel 환경 변수 목록 형식이 올바르지 않습니다.');

  const production = envs.filter(
    (env) => typeof env?.key === 'string' && targetsProduction(env) && !env.gitBranch,
  );
  const readEntry = async (env) => {
    const updatedAt = Number.isFinite(env.updatedAt) ? env.updatedAt : null;
    if (env.type === 'sensitive') return { sensitive: true, updatedAt };
    if (typeof env.id !== 'string' || env.id === '') {
      throw new CheckError('Vercel 환경 변수 ID가 없습니다.');
    }
    const detail = await request(
      fetchImpl,
      `${VERCEL_API_ORIGIN}/v1/projects/${project}/env/${encodeURIComponent(env.id)}?${query}`,
      { headers },
      'Vercel consumer 환경 변수 조회',
    );
    if (detail?.type === 'sensitive' || detail?.decrypted === false) {
      return { sensitive: true, updatedAt };
    }
    if (typeof detail?.value !== 'string') {
      throw new CheckError('Vercel 환경 변수 값 형식이 올바르지 않습니다.');
    }
    mask(detail.value);
    return { value: detail.value, sensitive: false, updatedAt };
  };
  const variables = {};
  for (const key of CONSUMER_PAYMENT_KEYS) {
    variables[key] = [];
    for (const env of production) {
      if (env.key === key) variables[key].push(await readEntry(env));
    }
  }
  const unknownNames = production
    .map((env) => env.key)
    .filter((key) => /PORTONE/i.test(key) && !CONSUMER_PAYMENT_KEYS.includes(key));
  return { variables, unknownNames: [...new Set(unknownNames)].sort() };
}

/** 지금 손님 도메인이 서비스하는 배포를 만든 시각(ms). 그 뒤에 바뀐 변수는 손님 화면에 아직 없다. */
export async function readConsumerDeployedAt({ token, fetchImpl = fetch }) {
  let deploymentId;
  try {
    deploymentId = await readDomainDeploymentId({ app: 'consumer', token, fetchImpl });
  } catch {
    // 응답 본문이 든 오류라 내용을 옮기지 않는다.
    throw new CheckError('손님 앱 운영 도메인 조회 실패');
  }
  if (!deploymentId) throw new CheckError('손님 앱 운영 도메인에 연결된 배포가 없습니다.');
  const query = new URLSearchParams({ teamId: VERCEL_TEAM_ID });
  const deployment = await request(
    fetchImpl,
    `${VERCEL_API_ORIGIN}/v13/deployments/${encodeURIComponent(deploymentId)}?${query}`,
    { headers: { Authorization: `Bearer ${token}` } },
    '손님 앱 배포 조회',
  );
  if (!Number.isFinite(deployment?.createdAt)) {
    throw new CheckError('손님 앱 배포 시각을 읽지 못했습니다.');
  }
  return deployment.createdAt;
}

function check(status, note) {
  return note ? { status, note } : { status };
}

/** 앱이 보는 것과 같은 기준: 빈 문자열은 없는 것이고, 공백만 든 값은 있는 것으로 읽혀 결제수단이 보인다. */
function isPresent(entry) {
  return entry.sensitive || entry.value !== '';
}

function kst(ms) {
  return new Date(ms).toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 16);
}

function channelEntries(vercel) {
  return CONSUMER_CHANNEL_KEYS.map(({ label, key }) => ({
    label,
    entries: vercel.variables[key].filter(isPresent),
  }));
}

function evaluateChannelKeys({ vercel, deployedAt }) {
  const checks = {};
  const present = channelEntries(vercel).filter(({ entries }) => entries.length > 0);
  const labels = (list) => [...new Set(list.map(({ label }) => label))].join(', ');
  checks.consumer_channel_key_set = present.length > 0 ? check(PASS, labels(present)) : check(FAIL);

  const flat = present.flatMap(({ label, entries }) =>
    entries.map((entry) => ({ label, ...entry })),
  );
  const readable = flat.filter((entry) => !entry.sensitive);
  const hidden = flat.filter((entry) => entry.sensitive);
  const malformed = readable.filter(({ value }) => !CHANNEL_KEY_PATTERN.test(value));
  const shared = readable.filter(({ label, value }) =>
    readable.some((other) => other.label !== label && other.value === value),
  );
  const judge = (bad, enough) => {
    if (bad.length > 0) return check(FAIL, labels(bad));
    if (hidden.length > 0) return check(UNKNOWN, `cannot compare (sensitive): ${labels(hidden)}`);
    return enough ? check(PASS) : check(UNKNOWN, '값 없음');
  };
  checks.consumer_channel_key_format = judge(malformed, readable.length > 0);
  checks.consumer_channel_keys_distinct = judge(shared, readable.length > 0);

  checks.consumer_payment_env_names_known =
    vercel.unknownNames.length > 0
      ? check(UNKNOWN, `앱이 읽지 않는 이름: ${describeUnknownNames(vercel.unknownNames)}`)
      : check(PASS);

  const changed = [
    { label: '상점 ID', entries: vercel.variables[CONSUMER_STORE_ID_KEY] },
    ...CONSUMER_CHANNEL_KEYS.map(({ label, key }) => ({ label, entries: vercel.variables[key] })),
  ].flatMap(({ label, entries }) => entries.map(({ updatedAt }) => ({ label, updatedAt })));
  if (!Number.isFinite(deployedAt) || changed.some(({ updatedAt }) => updatedAt === null)) {
    checks.consumer_payment_env_deployed = check(UNKNOWN, '시각을 읽지 못함');
  } else {
    const waiting = changed.filter(({ updatedAt }) => updatedAt > deployedAt);
    checks.consumer_payment_env_deployed =
      waiting.length > 0
        ? check(UNKNOWN, `지금 손님 화면을 만든 뒤에 바뀜(배포해야 들어간다): ${labels(waiting)}`)
        : check(PASS);
  }
  return checks;
}

/**
 * 이름 칸에 값을 잘못 붙여 넣은 변수도 여기에 올 수 있고 이 기록은 공개된다. 변수 이름처럼 대문자와 밑줄만 쓴 것만
 * 그대로 보이고, 나머지는 개수만 센다.
 */
function describeUnknownNames(names) {
  const plain = names.filter((name) => /^[A-Z_]{1,80}$/.test(name));
  const rest = names.length - plain.length;
  return [...plain, ...(rest > 0 ? [`모양이 다른 이름 ${rest}개(Vercel에서 확인)`] : [])].join(
    ', ',
  );
}

/** 결제수단마다 키가 있는지와 마지막으로 바뀐 때. 값은 내지 않는다. */
export function describeChannelKeys(vercel) {
  if (!vercel) return [];
  return [
    '결제수단별 채널 키(LIVE인지 TEST인지는 값만으로 알 수 없다. 바뀐 때를 본다):',
    ...channelEntries(vercel).map(({ label, entries }) => {
      if (entries.length === 0) return `  ${label}: 없음`;
      const times = entries.map(({ updatedAt }) => updatedAt).filter((time) => time !== null);
      return `  ${label}: 있음, 마지막 변경 ${times.length > 0 ? `${kst(Math.max(...times))} KST` : '모름'}`;
    }),
  ];
}

/**
 * 읽은 값으로 점검 결과를 만든다. 결과에는 값이 들어가지 않는다.
 * railway/vercel이 null이면 해당 조회가 실패한 것이다.
 */
export function evaluate({ railway, vercel, deployedAt = null }) {
  const checks = {};
  const railwayOk = railway !== null && railway !== undefined;
  const vercelOk = vercel !== null && vercel !== undefined;

  checks.railway_variables_read = check(railwayOk ? PASS : FAIL);
  if (railwayOk) {
    const jwt = railway.JWT_SECRET;
    const refresh = railway.JWT_REFRESH_SECRET;
    const jwtSet = isSet(jwt);
    const refreshSet = isSet(refresh);
    checks.jwt_secret_set = check(jwtSet ? PASS : FAIL);
    checks.jwt_refresh_secret_set = check(refreshSet ? PASS : FAIL);
    checks.jwt_secrets_distinct =
      jwtSet && refreshSet ? check(jwt !== refresh ? PASS : FAIL) : check(UNKNOWN, '값 없음');
    checks.jwt_secret_min_32_bytes = jwtSet
      ? check(Buffer.byteLength(jwt, 'utf8') >= MIN_JWT_SECRET_BYTES ? PASS : FAIL)
      : check(UNKNOWN, '값 없음');
    checks.jwt_refresh_secret_min_32_bytes = refreshSet
      ? check(Buffer.byteLength(refresh, 'utf8') >= MIN_JWT_SECRET_BYTES ? PASS : FAIL)
      : check(UNKNOWN, '값 없음');
    checks.portone_store_id_set = check(isSet(railway.PORTONE_STORE_ID) ? PASS : FAIL);
    checks.portone_webhook_secret_set = check(isSet(railway.PORTONE_WEBHOOK_SECRET) ? PASS : FAIL);
    const secret = railway.PORTONE_WEBHOOK_SECRET;
    const testSecret = railway.PORTONE_WEBHOOK_SECRET_TEST;
    const malformedSecrets = [
      ['실연동', secret],
      ['테스트', testSecret],
    ].filter(([, value]) => isSet(value) && webhookSecretFormatStatus(value) === FAIL);
    checks.portone_webhook_secret_format =
      malformedSecrets.length > 0
        ? check(FAIL, malformedSecrets.map(([label]) => label).join(', '))
        : isSet(secret)
          ? check(PASS)
          : check(UNKNOWN, '값 없음');
    // 테스트 시크릿은 선택이다. 있으면 실연동 시크릿과 달라야 한다(PortOne은 모드마다 따로 발급한다).
    checks.portone_webhook_secrets_distinct = !isSet(testSecret)
      ? check(PASS, '테스트 시크릿 없음')
      : isSet(secret) && webhookKeyBytes(secret).equals(webhookKeyBytes(testSecret))
        ? check(FAIL, '실연동과 테스트 시크릿이 같음')
        : check(PASS, '테스트 시크릿 있음');
    // 운영 API는 KAKAO_APP_ID가 없으면 기동을 거부한다(runtime-config PRODUCTION_REQUIRED_KEYS).
    checks.kakao_app_id_set = check(isSet(railway.KAKAO_APP_ID) ? PASS : FAIL);
    checks.google_gemini_base_url_absent = check(
      Object.hasOwn(railway, 'GOOGLE_GEMINI_BASE_URL') ? FAIL : PASS,
    );
    checks.cors_vercel_previews_not_allowed = check(
      previewOriginStatus(railway.CORS_ALLOW_VERCEL_PREVIEWS),
    );
    checks.trust_proxy_hops_valid = check(trustProxyHopsStatus(railway.TRUST_PROXY_HOPS));
  } else {
    for (const name of [
      'jwt_secret_set',
      'jwt_refresh_secret_set',
      'jwt_secrets_distinct',
      'jwt_secret_min_32_bytes',
      'jwt_refresh_secret_min_32_bytes',
      'portone_store_id_set',
      'portone_webhook_secret_set',
      'portone_webhook_secret_format',
      'portone_webhook_secrets_distinct',
      'kakao_app_id_set',
      'google_gemini_base_url_absent',
      'cors_vercel_previews_not_allowed',
      'trust_proxy_hops_valid',
    ]) {
      checks[name] = check(UNKNOWN, 'Railway 조회 실패');
    }
  }

  checks.vercel_consumer_env_read = check(vercelOk ? PASS : FAIL);
  const entries = vercelOk ? vercel.variables[CONSUMER_STORE_ID_KEY] : [];
  const consumerSet =
    vercelOk &&
    entries.length > 0 &&
    entries.every((entry) => entry.sensitive || isSet(entry.value));
  checks.consumer_portone_store_id_set = vercelOk
    ? check(consumerSet ? PASS : FAIL)
    : check(UNKNOWN, 'Vercel 조회 실패');

  const railwayStoreId = railwayOk ? railway.PORTONE_STORE_ID : undefined;
  if (!railwayOk || !vercelOk) {
    checks.portone_store_id_matches_consumer = check(UNKNOWN, '조회 실패');
  } else if (!isSet(railwayStoreId) || !consumerSet) {
    checks.portone_store_id_matches_consumer = check(UNKNOWN, '값 없음');
  } else if (entries.some((entry) => entry.sensitive)) {
    checks.portone_store_id_matches_consumer = check(UNKNOWN, 'cannot compare (sensitive)');
  } else {
    checks.portone_store_id_matches_consumer = check(
      entries.every((entry) => entry.value === railwayStoreId) ? PASS : FAIL,
    );
  }

  if (vercelOk) {
    Object.assign(checks, evaluateChannelKeys({ vercel, deployedAt }));
  } else {
    for (const name of [
      'consumer_channel_key_set',
      'consumer_channel_key_format',
      'consumer_channel_keys_distinct',
      'consumer_payment_env_names_known',
      'consumer_payment_env_deployed',
    ]) {
      checks[name] = check(UNKNOWN, 'Vercel 조회 실패');
    }
  }
  return checks;
}

export function summarize(checks) {
  const booleans = {};
  for (const name of CHECK_NAMES) {
    const status = checks[name]?.status;
    booleans[name] = status === PASS ? true : status === FAIL ? false : null;
  }
  const ok = CHECK_NAMES.every((name) => checks[name]?.status !== FAIL);
  return { ok, checks: booleans };
}

export function formatReport(checks, errors = [], details = []) {
  const width = Math.max(...CHECK_NAMES.map((name) => name.length));
  const lines = CHECK_NAMES.map((name) => {
    const { status, note } = checks[name] ?? { status: UNKNOWN };
    return `${`${name}:`.padEnd(width + 1)} ${status}${note ? ` - ${note}` : ''}`;
  });
  lines.push(...details);
  for (const error of errors) lines.push(`error: ${error}`);
  lines.push(JSON.stringify(summarize(checks)));
  return `${lines.join('\n')}\n`;
}

function errorMessage(error) {
  // 직접 만든 오류만 메시지를 그대로 쓴다. 그 밖의 오류는 종류만 남긴다.
  if (error instanceof CheckError) return error.message;
  return error instanceof Error ? `${error.name}` : '알 수 없는 오류';
}

function defaultAppendSummary(env) {
  const file = env.GITHUB_STEP_SUMMARY;
  return file ? (text) => appendFileSync(file, text) : () => {};
}

export async function run({
  env = process.env,
  fetchImpl = fetch,
  write = (text) => process.stdout.write(text),
  appendSummary = defaultAppendSummary(env),
} = {}) {
  const mask = createMasker({ enabled: env.GITHUB_ACTIONS === 'true', write });
  const errors = [];

  let railway = null;
  const railwayToken = env.RAILWAY_TOKEN?.trim();
  const serviceId = env.RAILWAY_API_SERVICE_ID?.trim();
  if (!railwayToken || !serviceId) {
    errors.push('RAILWAY_TOKEN 또는 RAILWAY_API_SERVICE_ID가 없습니다.');
  } else {
    try {
      railway = await readRailwayVariables({ token: railwayToken, serviceId, fetchImpl, mask });
    } catch (error) {
      errors.push(errorMessage(error));
    }
  }

  let vercel = null;
  let deployedAt = null;
  const vercelToken = env.VERCEL_PRODUCTION_TOKEN?.trim();
  if (!vercelToken) {
    errors.push('VERCEL_PRODUCTION_TOKEN이 없습니다.');
  } else {
    try {
      vercel = await readConsumerPaymentEnv({ token: vercelToken, fetchImpl, mask });
    } catch (error) {
      errors.push(errorMessage(error));
    }
    if (vercel) {
      try {
        deployedAt = await readConsumerDeployedAt({ token: vercelToken, fetchImpl });
      } catch (error) {
        errors.push(errorMessage(error));
      }
    }
  }

  const checks = evaluate({ railway, vercel, deployedAt });
  const report = formatReport(checks, errors, describeChannelKeys(vercel));
  write(report);
  // Step summary에는 마스킹 명령 없이 판정 결과만 남긴다.
  appendSummary(`## 운영 설정 점검\n\n\`\`\`\n${report}\`\`\`\n`);
  return summarize(checks);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const summary = await run();
  process.exit(summary.ok ? 0 : 1);
}
