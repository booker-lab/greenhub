import {
  execFile as nativeExecFile,
  spawn as nativeSpawn,
  spawnSync as nativeSpawnSync,
} from 'node:child_process';
import { randomUUID as nativeRandomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createConnection, createServer } from 'node:net';
import { dirname, join, posix as posixPath, resolve, win32 as windowsPath } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  acquireRuntimeLease as defaultAcquireRuntimeLease,
  LOCAL_RUNTIME_STACK_PORTS as RUNTIME_LEASE_PORTS,
  LOCAL_RUNTIME_STACK_RESOURCE_KEY as RUNTIME_LEASE_RESOURCE_KEY,
  LOCAL_SHUTDOWN_CONTROL_HOST as RUNTIME_SHUTDOWN_CONTROL_HOST,
  releaseRuntimeLease as defaultReleaseRuntimeLease,
  updateRuntimeLeaseControl as defaultUpdateRuntimeLeaseControl,
} from './runtime-lease.mjs';

export { LocalRuntimeLeaseError } from './runtime-lease.mjs';

const MODULE_DIRECTORY = dirname(fileURLToPath(import.meta.url));

export const REPOSITORY_ROOT = resolve(MODULE_DIRECTORY, '../../..');

export const LOCAL_RUNTIME_CONTRACT = Object.freeze({
  projectId: 'greenhub-local',
  storageBucket: 'greenhub-local.appspot.com',
  ports: Object.freeze({
    api: 3000,
    consumer: 3001,
    sellerAdmin: 3002,
    driver: 3003,
    auth: 9099,
    firestore: 8080,
    storage: 9199,
  }),
  requiredMarkers: Object.freeze({
    GREENHUB_LOCAL_RUNTIME: 'true',
    NEXT_PUBLIC_GREENHUB_LOCAL_RUNTIME: 'true',
    NODE_ENV: 'development',
    GREENHUB_SCHEDULES_ENABLED: 'false',
  }),
});

export const JAVA_RUNTIME_CONTRACT = Object.freeze({
  minimumMajorVersion: 21,
  explicitOverrideKey: 'GREENHUB_JAVA_HOME',
  currentJavaHomeKey: 'JAVA_HOME',
});

export const FIXED_PORTS = Object.freeze([
  LOCAL_RUNTIME_CONTRACT.ports.api,
  LOCAL_RUNTIME_CONTRACT.ports.consumer,
  LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin,
  LOCAL_RUNTIME_CONTRACT.ports.driver,
  LOCAL_RUNTIME_CONTRACT.ports.firestore,
  LOCAL_RUNTIME_CONTRACT.ports.auth,
  LOCAL_RUNTIME_CONTRACT.ports.storage,
]);

export const LOCAL_RUNTIME_STACK_RESOURCE_KEY = RUNTIME_LEASE_RESOURCE_KEY;

export const LOCAL_RUNTIME_STACK_PORTS = RUNTIME_LEASE_PORTS;

export const READINESS_HTTP_TARGETS = Object.freeze([
  Object.freeze({
    name: 'api-health',
    url: `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.api}/health`,
    requiresOkStatus: true,
  }),
  Object.freeze({
    name: 'consumer-login',
    url: `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.consumer}/login`,
    requiresOkStatus: false,
  }),
  Object.freeze({
    name: 'seller-login',
    url: `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin}/login`,
    requiresOkStatus: false,
  }),
  Object.freeze({
    name: 'driver-login',
    url: `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.driver}/login`,
    requiresOkStatus: false,
  }),
]);

export const READINESS_LISTENER_PORTS = Object.freeze([
  LOCAL_RUNTIME_CONTRACT.ports.auth,
  LOCAL_RUNTIME_CONTRACT.ports.firestore,
  LOCAL_RUNTIME_CONTRACT.ports.storage,
]);

export const LOCAL_BROWSER_URLS = Object.freeze([
  `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.consumer}/login`,
  `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin}/login`,
  `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.driver}/login`,
]);

/** `--apps`로 고를 수 있는 앱. 에뮬레이터와 API는 항상 띄운다. */
const LOCAL_APPS = Object.freeze({
  consumer: Object.freeze({ child: 'consumer', target: 'consumer-login', label: 'Consumer' }),
  seller: Object.freeze({ child: 'seller-admin', target: 'seller-login', label: 'Seller/Admin' }),
  driver: Object.freeze({ child: 'driver', target: 'driver-login', label: 'Driver' }),
});

export const LOCAL_APP_NAMES = Object.freeze(Object.keys(LOCAL_APPS));

/** API와 Next 개발 서버를 127.0.0.1에만 열게 하는 사전 로드 파일. */
export const LOOPBACK_LISTEN_PRELOAD = join(MODULE_DIRECTORY, 'loopback-listen.cjs');

const LOCAL_CORS_ORIGINS = [
  `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.consumer}`,
  `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin}`,
  `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.driver}`,
].join(',');

const PRODUCTION_MARKERS = Object.freeze({
  NODE_ENV: 'production',
  VERCEL_ENV: 'production',
  RAILWAY_ENVIRONMENT_NAME: 'production',
});

const LOCAL_ENVIRONMENT_KEYS_TO_REMOVE = new Set([
  'AUTH_SECRET',
  'AUTH_URL',
  'CORS_ORIGIN',
  'CLOUDSDK_CORE_PROJECT',
  'E2E_TEST_SECRET',
  'E2E_TEST',
  'FIREBASE_CONFIG',
  'FIREBASE_SERVICE_ACCOUNT',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'FIREBASE_SERVICE_ACCOUNT_PATH',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_APPLICATION_CREDENTIALS_JSON',
  'GOOGLE_API_KEY',
  'GOOGLE_CLOUD_PROJECT',
  'GREENHUB_JAVA_HOME',
  'JWT_REFRESH_SECRET',
  'JWT_SECRET',
  'NEXTAUTH_SECRET',
  'NEXTAUTH_URL',
  'NEXTAUTH_URL_INTERNAL',
  'RAILWAY_ENVIRONMENT_NAME',
  'ROUND_DIRECT_E2E_DRIVER_EMAILS',
  'ROUND_DIRECT_E2E_ENABLED',
  'ROUND_DIRECT_E2E_PORTONE_FIXTURES_JSON',
  'ROUND_DIRECT_E2E_SHARED_SECRET',
  'VERCEL_ENV',
  'VERCEL_GIT_COMMIT_SHA',
  'VERCEL_PROJECT_PRODUCTION_URL',
  'VERCEL_URL',
]);

const LOCAL_RUNTIME_SAFE_OVERRIDE_KEYS = new Set([
  'AUTH_URL',
  'CORS_ORIGIN',
  'HOSTNAME',
  'NEXTAUTH_URL',
  'NEXT_PUBLIC_API_URL',
  'PORT',
]);

const LOCAL_ENVIRONMENT_KEY_PREFIXES_TO_REMOVE = [
  'ALIGO_',
  'FIREBASE_SERVICE_ACCOUNT_',
  'GEMINI_',
  'KAKAO_',
  'NEXT_PUBLIC_GEMINI_',
  'NEXT_PUBLIC_KAKAO_',
  'NEXT_PUBLIC_PORTONE_',
  'PORTONE_',
];

const LOCAL_RUNTIME_DENY_VALUE_KEYS = Object.freeze([
  'ALIGO_API_KEY',
  'ALIGO_SENDER_KEY',
  'ALIGO_SENDER_PHONE',
  'ALIGO_TEMPLATE_CODES_JSON',
  'ALIGO_USER_ID',
  'E2E_TEST',
  'E2E_TEST_SECRET',
  'FIREBASE_CONFIG',
  'FIREBASE_SERVICE_ACCOUNT',
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'FIREBASE_SERVICE_ACCOUNT_PATH',
  'GEMINI_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GOOGLE_APPLICATION_CREDENTIALS_JSON',
  'GOOGLE_API_KEY',
  'KAKAO_CLIENT_ID',
  'KAKAO_CLIENT_SECRET',
  'NEXT_PUBLIC_PORTONE_CARD_CHANNEL_KEY',
  'NEXT_PUBLIC_PORTONE_KAKAOPAY_CHANNEL_KEY',
  'NEXT_PUBLIC_PORTONE_NAVERPAY_CHANNEL_KEY',
  'NEXT_PUBLIC_PORTONE_STORE_ID',
  'NEXT_PUBLIC_KAKAO_MAP_KEY',
  'NEXTAUTH_SECRET',
  'NEXTAUTH_URL_INTERNAL',
  'PORTONE_V2_SECRET',
  'PORTONE_WEBHOOK_SECRET',
  'ROUND_DIRECT_E2E_DRIVER_EMAILS',
  'ROUND_DIRECT_E2E_ENABLED',
  'ROUND_DIRECT_E2E_PORTONE_FIXTURES_JSON',
  'ROUND_DIRECT_E2E_SHARED_SECRET',
]);

export class LocalRuntimeError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'LocalRuntimeError';
  }
}

export class LocalRuntimeConfigurationError extends LocalRuntimeError {
  constructor(message) {
    super(message);
    this.name = 'LocalRuntimeConfigurationError';
  }
}

export class JavaRuntimeConfigurationError extends LocalRuntimeConfigurationError {
  constructor(message) {
    super(message);
    this.name = 'JavaRuntimeConfigurationError';
  }
}

export class PortCollisionError extends LocalRuntimeError {
  constructor(ports) {
    super(`로컬 runtime 포트가 이미 사용 중입니다: ${ports.join(', ')}`);
    this.name = 'PortCollisionError';
    this.ports = [...ports];
  }
}

export class ChildProcessExitError extends LocalRuntimeError {
  constructor(name, code, signal) {
    const exitDescription = signal ? `signal=${signal}` : `code=${code ?? 'unknown'}`;
    super(`소유 child process가 예기치 않게 종료되었습니다: ${name} (${exitDescription})`);
    this.name = 'ChildProcessExitError';
    this.childName = name;
    this.code = code;
    this.signal = signal;
  }
}

export class ReadinessTimeoutError extends LocalRuntimeError {
  constructor(result, timeoutMs) {
    const failed = result?.failures?.join(', ') || '미확인';
    super(`local runtime readiness timeout (${timeoutMs}ms): ${failed}`);
    this.name = 'ReadinessTimeoutError';
    this.result = result;
    this.timeoutMs = timeoutMs;
  }
}

export class ShutdownRequestedError extends LocalRuntimeError {
  constructor(exitCode, signal) {
    super(`local runtime 종료 요청: ${signal}`);
    this.name = 'ShutdownRequestedError';
    this.exitCode = exitCode;
    this.signal = signal;
  }
}

export const LOCAL_SHUTDOWN_CONTROL_HOST = RUNTIME_SHUTDOWN_CONTROL_HOST;

export const LOCAL_SHUTDOWN_CONTROL_PATH = '/shutdown';

export function isAuthorizedShutdownRequest(
  body,
  { leaseId, token, resourceKey = RUNTIME_LEASE_RESOURCE_KEY } = {},
) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  if (typeof leaseId !== 'string' || !leaseId) return false;
  if (body.leaseId !== leaseId) return false;
  if (body.resourceKey !== undefined && body.resourceKey !== resourceKey) return false;
  if (typeof token === 'string' && token) {
    if (body.token !== token) return false;
  }
  return true;
}

function readShutdownRequestBody(request, { maxBytes = 8192 } = {}) {
  return new Promise((resolveResult, rejectResult) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    request.on('data', (chunk) => {
      if (failed) return;
      size += chunk?.length ?? 0;
      if (size > maxBytes) {
        failed = true;
        rejectResult(new LocalRuntimeError('shutdown request가 너무 큽니다.'));
        request.destroy?.();
        return;
      }
      chunks.push(chunk);
    });
    request.once('end', () => {
      if (failed) return;
      resolveResult(Buffer.concat(chunks).toString('utf8'));
    });
    request.once('error', (error) => {
      if (failed) return;
      failed = true;
      rejectResult(error);
    });
  });
}

export function startLocalShutdownControl({
  expectedLeaseId,
  expectedToken,
  expectedResourceKey = RUNTIME_LEASE_RESOURCE_KEY,
  onValidShutdown,
  logger = console,
  host = LOCAL_SHUTDOWN_CONTROL_HOST,
  port = 0,
  createServerImpl = createHttpServer,
} = {}) {
  if (host !== LOCAL_SHUTDOWN_CONTROL_HOST) {
    throw new LocalRuntimeConfigurationError(
      `shutdown control은 loopback(${LOCAL_SHUTDOWN_CONTROL_HOST})에만 bind할 수 있습니다.`,
    );
  }
  if (typeof expectedLeaseId !== 'string' || !expectedLeaseId) {
    throw new LocalRuntimeConfigurationError('shutdown control에는 leaseId가 필요합니다.');
  }

  const server = createServerImpl((request, response) => {
    void (async () => {
      try {
        if (request.method !== 'POST' || (request.url ?? '').split('?')[0] !== LOCAL_SHUTDOWN_CONTROL_PATH) {
          response.writeHead(404, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'NOT_FOUND' }));
          return;
        }
        let body;
        try {
          const raw = await readShutdownRequestBody(request);
          body = raw ? JSON.parse(raw) : undefined;
        } catch {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'BAD_REQUEST' }));
          return;
        }
        const authorized = isAuthorizedShutdownRequest(body, {
          leaseId: expectedLeaseId,
          token: expectedToken,
          resourceKey: expectedResourceKey,
        });
        if (!authorized) {
          response.writeHead(403, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'LEASE_MISMATCH' }));
          return;
        }
        let alreadyStopping = false;
        try {
          const result = await onValidShutdown?.(body);
          alreadyStopping = result?.alreadyStopping === true;
        } catch (error) {
          logger.error?.(`[local-runtime] explicit shutdown 처리 실패: ${error?.message || error}`);
          response.writeHead(500, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'SHUTDOWN_FAILED' }));
          return;
        }
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: alreadyStopping ? 'ALREADY_STOPPING' : 'SHUTDOWN_ACCEPTED' }));
      } catch (error) {
        try {
          response.writeHead(500, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ status: 'SHUTDOWN_FAILED' }));
        } catch {
          // best effort: response가 이미 종료된 경우 무시한다.
        }
      }
    })();
  });

  return new Promise((resolveResult, rejectResult) => {
    server.once('error', rejectResult);
    server.listen({ port, host, exclusive: true }, () => {
      server.removeListener('error', rejectResult);
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolveResult({
        host,
        port: actualPort,
        server,
        close: () =>
          new Promise((resolveClose) => {
            try {
              // Detached shutdown tests issue back-to-back keep-alive POSTs;
              // destroy idle connections so close() does not wait for the
              // default keep-alive timeout.
              server.closeAllConnections?.();
              server.close(() => resolveClose());
            } catch {
              resolveClose();
            }
          }),
      });
    });
  });
}

function readEnvironmentValue(environment, key) {
  const value = environment?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

function hasEnvironmentKey(environment, key) {
  return Object.keys(environment ?? {}).some(
    (candidate) => candidate.toLowerCase() === key.toLowerCase(),
  );
}

function pathApiForPlatform(platform) {
  return platform === 'win32' ? windowsPath : posixPath;
}

function javaExecutableName(platform) {
  return platform === 'win32' ? 'java.exe' : 'java';
}

function javaHomeFromEnvironment(environment, key) {
  return readEnvironmentValue(environment, key).replace(/^"|"$/g, '');
}

function javaExecutableFromHome(javaHome, platform) {
  return pathApiForPlatform(platform).join(javaHome, 'bin', javaExecutableName(platform));
}

function parseJavaMajorVersion(output) {
  const text = String(output ?? '');
  const propertyMatch = text.match(/(?:^|\r?\n)\s*java\.version\s*=\s*([0-9]+)(?:\.([0-9]+))?/m);
  const versionMatch = text.match(/\bversion\s+"([0-9]+)(?:\.([0-9]+))?/i);
  const openJdkMatch = text.match(/\b(?:openjdk|java)\s+([0-9]+)(?:\.([0-9]+))?/i);
  const match = propertyMatch ?? versionMatch ?? openJdkMatch;
  if (!match) return undefined;

  const first = Number(match[1]);
  const second = match[2] === undefined ? undefined : Number(match[2]);
  if (!Number.isInteger(first)) return undefined;
  return first === 1 && Number.isInteger(second) ? second : first;
}

function parseJavaHome(output) {
  const match = String(output ?? '').match(/^\s*java\.home\s*=\s*(.+?)\s*$/m);
  return match?.[1]?.trim() || undefined;
}

function javaRuntimeErrorMessage() {
  return `Firebase Emulator를 실행하려면 Java ${JAVA_RUNTIME_CONTRACT.minimumMajorVersion}+가 필요합니다. ${JAVA_RUNTIME_CONTRACT.explicitOverrideKey}, ${JAVA_RUNTIME_CONTRACT.currentJavaHomeKey} 또는 PATH에 Java ${JAVA_RUNTIME_CONTRACT.minimumMajorVersion}+를 설정하세요.`;
}

function explicitJavaRuntimeError(javaHome, reason) {
  return `${javaRuntimeErrorMessage()} ${JAVA_RUNTIME_CONTRACT.explicitOverrideKey}=${javaHome} ${reason}`;
}

export function discoverWindowsJavaFallbackHomes(environment = process.env) {
  const pathApi = pathApiForPlatform('win32');
  const roots = [
    readEnvironmentValue(environment, 'ProgramW6432'),
    readEnvironmentValue(environment, 'ProgramFiles'),
    readEnvironmentValue(environment, 'ProgramFiles(x86)'),
  ].filter(Boolean);
  const candidates = roots.flatMap((root) => [
    pathApi.join(root, 'Android', 'Android Studio', 'jbr'),
    pathApi.join(root, 'Android Studio', 'jbr'),
  ]);
  const localAppData = readEnvironmentValue(environment, 'LOCALAPPDATA');
  if (localAppData) {
    candidates.push(pathApi.join(localAppData, 'Programs', 'Android Studio', 'jbr'));
  }
  return [...new Set(candidates)];
}

export function probeJavaExecutable({
  executable,
  environment,
  javaHome,
  source,
  platform = process.platform,
  spawnSyncImpl = nativeSpawnSync,
} = {}) {
  let result;
  try {
    result = spawnSyncImpl(executable, ['-XshowSettings:properties', '-version'], {
      env: environment,
      encoding: 'utf8',
      shell: false,
      windowsHide: platform === 'win32',
    });
  } catch {
    return undefined;
  }

  if (result?.error || result?.status !== 0) return undefined;
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
  const majorVersion = parseJavaMajorVersion(output);
  if (!Number.isInteger(majorVersion)) return undefined;

  return {
    executable,
    javaHome: javaHome || parseJavaHome(output),
    majorVersion,
    source,
  };
}

function probeJavaCandidate(candidate, options) {
  try {
    return options.probeJavaRuntime({
      ...candidate,
      environment: options.baseEnvironment,
      platform: options.platform,
    });
  } catch {
    return undefined;
  }
}

export function resolveJavaRuntime({
  baseEnvironment = process.env,
  platform = process.platform,
  probeJavaRuntime = probeJavaExecutable,
  windowsFallbackHomes,
} = {}) {
  const explicitJavaHome = javaHomeFromEnvironment(
    baseEnvironment,
    JAVA_RUNTIME_CONTRACT.explicitOverrideKey,
  );
  const hasExplicitOverride = hasEnvironmentKey(
    baseEnvironment,
    JAVA_RUNTIME_CONTRACT.explicitOverrideKey,
  );
  if (hasExplicitOverride) {
    if (!explicitJavaHome) {
      throw new JavaRuntimeConfigurationError(
        `${javaRuntimeErrorMessage()} ${JAVA_RUNTIME_CONTRACT.explicitOverrideKey}가 비어 있습니다.`,
      );
    }
    const candidate = {
      executable: javaExecutableFromHome(explicitJavaHome, platform),
      javaHome: explicitJavaHome,
      source: 'explicit-override',
    };
    const result = probeJavaCandidate(candidate, {
      baseEnvironment,
      platform,
      probeJavaRuntime,
    });
    if (!result) {
      throw new JavaRuntimeConfigurationError(
        explicitJavaRuntimeError(explicitJavaHome, '경로가 없거나 실행할 수 없습니다.'),
      );
    }
    if (
      !Number.isInteger(result.majorVersion) ||
      result.majorVersion < JAVA_RUNTIME_CONTRACT.minimumMajorVersion
    ) {
      throw new JavaRuntimeConfigurationError(
        explicitJavaRuntimeError(
          explicitJavaHome,
          `Java ${JAVA_RUNTIME_CONTRACT.minimumMajorVersion}+가 아닌 ${result.majorVersion}입니다.`,
        ),
      );
    }
    return { ...candidate, ...result, source: candidate.source };
  }

  const candidates = [];
  const currentJavaHome = javaHomeFromEnvironment(
    baseEnvironment,
    JAVA_RUNTIME_CONTRACT.currentJavaHomeKey,
  );
  if (currentJavaHome) {
    candidates.push({
      executable: javaExecutableFromHome(currentJavaHome, platform),
      javaHome: currentJavaHome,
      source: 'java-home',
    });
  }
  candidates.push({
    executable: javaExecutableName(platform),
    source: 'path',
  });

  if (platform === 'win32') {
    const fallbackHomes = windowsFallbackHomes ?? discoverWindowsJavaFallbackHomes(baseEnvironment);
    candidates.push(
      ...fallbackHomes.map((javaHome) => ({
        executable: javaExecutableFromHome(javaHome, platform),
        javaHome,
        source: 'windows-jbr-fallback',
      })),
    );
  }

  for (const candidate of candidates) {
    const result = probeJavaCandidate(candidate, {
      baseEnvironment,
      platform,
      probeJavaRuntime,
    });
    if (result?.majorVersion >= JAVA_RUNTIME_CONTRACT.minimumMajorVersion) {
      return { ...candidate, ...result, source: candidate.source };
    }
  }

  throw new JavaRuntimeConfigurationError(javaRuntimeErrorMessage());
}

export function projectJavaRuntime(environment, javaRuntime, platform = process.platform) {
  if (
    !javaRuntime ||
    !Number.isInteger(javaRuntime.majorVersion) ||
    javaRuntime.majorVersion < JAVA_RUNTIME_CONTRACT.minimumMajorVersion
  ) {
    throw new JavaRuntimeConfigurationError(javaRuntimeErrorMessage());
  }

  const projected = {
    ...environment,
    JAVA_HOME: javaRuntime.javaHome || '',
  };
  const javaBin = javaRuntime.javaHome
    ? pathApiForPlatform(platform).join(javaRuntime.javaHome, 'bin')
    : '';
  if (javaBin) {
    const pathKey = Object.hasOwn(projected, 'PATH')
      ? 'PATH'
      : Object.hasOwn(projected, 'Path')
        ? 'Path'
        : 'PATH';
    const inheritedPath = readEnvironmentValue(projected, pathKey);
    projected[pathKey] = [javaBin, inheritedPath]
      .filter(Boolean)
      .join(platform === 'win32' ? ';' : ':');
  }
  return projected;
}

/** 고른 앱을 검사해 정해진 순서로 돌려준다. 모르는 이름이나 빈 목록은 거절한다. */
function selectApps(names = LOCAL_APP_NAMES) {
  const unknown = names.filter((name) => !LOCAL_APP_NAMES.includes(name));
  if (names.length === 0 || unknown.length > 0) {
    throw new LocalRuntimeConfigurationError(
      `${unknown.length > 0 ? `모르는 앱입니다: ${unknown.join(', ')}.` : '띄울 앱이 비어 있습니다.'} --apps에는 ${LOCAL_APP_NAMES.join(', ')}만 쉼표로 적을 수 있습니다.`,
    );
  }
  return LOCAL_APP_NAMES.filter((name) => names.includes(name));
}

/** 이미 있는 NODE_OPTIONS 뒤에 루프백 사전 로드를 붙인다. */
export function loopbackNodeOptions(existing, preload = LOOPBACK_LISTEN_PRELOAD) {
  // NODE_OPTIONS의 큰따옴표 안에서는 역슬래시가 이스케이프라 Windows 경로도 /로 적는다.
  return [existing?.trim(), `--require="${preload.replaceAll('\\', '/')}"`].filter(Boolean).join(' ');
}

function isProductionMarker(key, environment) {
  return readEnvironmentValue(environment, key).toLowerCase() === PRODUCTION_MARKERS[key];
}

export function assertSafeLocalParentEnvironment(environment = process.env) {
  const productionKeys = Object.keys(PRODUCTION_MARKERS).filter((key) =>
    isProductionMarker(key, environment),
  );

  if (productionKeys.length > 0) {
    throw new LocalRuntimeConfigurationError(
      `production marker가 있는 환경에서는 local runtime을 시작할 수 없습니다: ${productionKeys.join(', ')}`,
    );
  }
}

export function isBlockedLocalEnvironmentKey(key) {
  if (LOCAL_ENVIRONMENT_KEYS_TO_REMOVE.has(key)) return true;
  return LOCAL_ENVIRONMENT_KEY_PREFIXES_TO_REMOVE.some((prefix) => key.startsWith(prefix));
}

function fixedLocalEnvironment(overrides = {}) {
  const safeOverrides = Object.fromEntries(
    Object.entries(overrides).filter(([key]) => LOCAL_RUNTIME_SAFE_OVERRIDE_KEYS.has(key)),
  );

  return {
    ...safeOverrides,
    ...LOCAL_RUNTIME_CONTRACT.requiredMarkers,
    AUTH_SECRET: 'greenhub-local-auth-secret',
    CORS_ORIGIN: LOCAL_CORS_ORIGINS,
    FIREBASE_PROJECT_ID: LOCAL_RUNTIME_CONTRACT.projectId,
    FIREBASE_STORAGE_BUCKET: LOCAL_RUNTIME_CONTRACT.storageBucket,
    FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.auth}`,
    FIRESTORE_EMULATOR_HOST: `127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.firestore}`,
    // @google-cloud/storage는 scheme 없는 값 앞에 https를 붙여 에뮬레이터(http) 업로드가 EPROTO로 실패한다.
    // firebase-admin은 이 값이 이미 있으면 FIREBASE_STORAGE_EMULATOR_HOST로 http 주소를 만들지 않으므로 여기서 붙인다.
    STORAGE_EMULATOR_HOST: `http://127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.storage}`,
    FIREBASE_STORAGE_EMULATOR_HOST: `127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.storage}`,
    NEXT_PUBLIC_GREENHUB_LOCAL_RUNTIME: 'true',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'greenhub-local-emulator-key',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'greenhub-local.firebaseapp.com',
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: LOCAL_RUNTIME_CONTRACT.projectId,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: LOCAL_RUNTIME_CONTRACT.storageBucket,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: 'greenhub-local-sender',
    NEXT_PUBLIC_FIREBASE_APP_ID: 'greenhub-local-app',
    NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.auth}`,
    NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: `127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.firestore}`,
    NEXT_PUBLIC_FIREBASE_STORAGE_EMULATOR_HOST: `127.0.0.1:${LOCAL_RUNTIME_CONTRACT.ports.storage}`,
    GREENHUB_LOCAL_PROVIDER_OUTBOUND_POLICY: 'DENY_ALL_EXTERNAL_PROVIDER_DISPATCH',
    JWT_SECRET: 'greenhub-local-jwt-secret',
    JWT_REFRESH_SECRET: 'greenhub-local-jwt-refresh-secret',
  };
}

export function buildRuntimeEnvironment(baseEnvironment = process.env, overrides = {}) {
  assertSafeLocalParentEnvironment(baseEnvironment);

  const sanitized = {};
  for (const [key, value] of Object.entries(baseEnvironment ?? {})) {
    if (!isBlockedLocalEnvironmentKey(key)) sanitized[key] = value;
  }

  const environment = {
    ...sanitized,
    ...fixedLocalEnvironment(overrides),
  };

  for (const key of LOCAL_RUNTIME_DENY_VALUE_KEYS) environment[key] = '';

  return environment;
}

function executableName(binary, platform) {
  if (platform !== 'win32') return binary;
  if (/\.(?:cmd|exe|com)$/i.test(binary)) return binary;
  return `${binary}.cmd`;
}

export function buildChildSpecs({
  baseEnvironment = process.env,
  platform = process.platform,
  repositoryRoot = REPOSITORY_ROOT,
  pnpmCommand,
  firebaseCommand,
  javaRuntime,
  javaRuntimeResolver = resolveJavaRuntime,
  fileExists = existsSync,
  apps,
} = {}) {
  const selectedChildren = selectApps(apps).map((name) => LOCAL_APPS[name].child);
  const resolvedPnpmCommand = pnpmCommand ?? executableName('pnpm', platform);
  const configuredFirebaseCommand = readEnvironmentValue(
    baseEnvironment,
    'GREENHUB_FIREBASE_COMMAND',
  );
  const bundledFirebaseCommand = pathApiForPlatform(platform).join(
    repositoryRoot,
    'scripts',
    'node_modules',
    '.bin',
    platform === 'win32' ? 'firebase.CMD' : 'firebase',
  );
  const resolvedFirebaseCommand =
    firebaseCommand ??
    (configuredFirebaseCommand ||
      (fileExists(bundledFirebaseCommand)
        ? bundledFirebaseCommand
        : executableName('firebase', platform)));
  const selectedJavaRuntime = javaRuntime ?? javaRuntimeResolver({ baseEnvironment, platform });

  // API와 Next 개발 서버는 주소를 정하지 않으면 모든 네트워크 주소로 열린다.
  const serverEnvironment = (overrides) => ({
    ...buildRuntimeEnvironment(baseEnvironment, overrides),
    NODE_OPTIONS: loopbackNodeOptions(readEnvironmentValue(baseEnvironment, 'NODE_OPTIONS')),
  });

  const appEnvironment = (port, nextAuthUrl) =>
    serverEnvironment({
      PORT: String(port),
      NEXT_PUBLIC_API_URL: `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.api}`,
      NEXTAUTH_URL: nextAuthUrl,
      AUTH_URL: nextAuthUrl,
      HOSTNAME: '127.0.0.1',
    });

  const apiEnvironment = serverEnvironment({
    PORT: String(LOCAL_RUNTIME_CONTRACT.ports.api),
    HOSTNAME: '127.0.0.1',
  });

  const firebaseEnvironment = projectJavaRuntime(
    buildRuntimeEnvironment(baseEnvironment, {
      HOSTNAME: '127.0.0.1',
    }),
    selectedJavaRuntime,
    platform,
  );

  return [
    {
      name: 'firebase-emulator-suite',
      command: resolvedFirebaseCommand,
      args: [
        'emulators:start',
        '--only',
        'auth,firestore,storage',
        '--project',
        LOCAL_RUNTIME_CONTRACT.projectId,
      ],
      cwd: repositoryRoot,
      env: firebaseEnvironment,
    },
    {
      name: 'api',
      command: resolvedPnpmCommand,
      args: ['--filter', 'api', 'start:dev'],
      cwd: repositoryRoot,
      env: apiEnvironment,
    },
    {
      name: 'consumer',
      command: resolvedPnpmCommand,
      args: [
        '--filter',
        'consumer',
        'dev',
        '--port',
        String(LOCAL_RUNTIME_CONTRACT.ports.consumer),
      ],
      cwd: repositoryRoot,
      env: appEnvironment(
        LOCAL_RUNTIME_CONTRACT.ports.consumer,
        `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.consumer}`,
      ),
    },
    {
      name: 'seller-admin',
      command: resolvedPnpmCommand,
      args: [
        '--filter',
        'seller',
        'dev',
        '--port',
        String(LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin),
      ],
      cwd: repositoryRoot,
      env: appEnvironment(
        LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin,
        `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.sellerAdmin}`,
      ),
    },
    {
      name: 'driver',
      command: resolvedPnpmCommand,
      args: ['--filter', 'driver', 'dev'],
      cwd: repositoryRoot,
      env: appEnvironment(
        LOCAL_RUNTIME_CONTRACT.ports.driver,
        `http://localhost:${LOCAL_RUNTIME_CONTRACT.ports.driver}`,
      ),
    },
  ].filter(
    ({ name }) =>
      name === 'firebase-emulator-suite' || name === 'api' || selectedChildren.includes(name),
  );
}

export function isPortAvailable(
  port,
  { host = '127.0.0.1', createServerImpl = createServer } = {},
) {
  return new Promise((resolveResult, rejectResult) => {
    const server = createServerImpl();
    let settled = false;

    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };

    server.once('error', (error) => {
      if (error?.code === 'EADDRINUSE') settle(resolveResult, false);
      else settle(rejectResult, error);
    });

    server.listen({ port, host, exclusive: true }, () => {
      server.close((error) => {
        if (error) settle(rejectResult, error);
        else settle(resolveResult, true);
      });
    });
  });
}

export function probePortListening(port, { host = '127.0.0.1', timeoutMs = 1000 } = {}) {
  return new Promise((resolveResult) => {
    const socket = createConnection({ port, host });
    let settled = false;

    const settle = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolveResult(value);
    };

    socket.setTimeout(timeoutMs, () => settle(false));
    socket.once('connect', () => settle(true));
    socket.once('error', () => settle(false));
  });
}

/**
 * 포트를 열 수 있고, `localhost`로 응답하는 다른 프로그램도 없는지 확인한다.
 * Windows에서는 다른 프로그램이 0.0.0.0·::로 쓰는 포트도 127.0.0.1로 열려, 그대로 띄우면
 * `localhost`(::1) 요청이 그 프로그램으로 갈 수 있다.
 */
export async function isLoopbackPortFree(port) {
  const answered = await Promise.all(
    ['127.0.0.1', '::1'].map((host) => probePortListening(port, { host })),
  );
  return !answered.includes(true) && isPortAvailable(port);
}

export async function preflightPorts(ports = FIXED_PORTS, { probe = isLoopbackPortFree } = {}) {
  const results = await Promise.all(
    ports.map(async (port) => ({ port, available: await probe(port) })),
  );
  const collisions = results.filter((result) => !result.available).map((result) => result.port);
  if (collisions.length > 0) throw new PortCollisionError(collisions);
  return results;
}

async function fetchWithTimeout(fetchImpl, url, timeoutMs, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromOutside = () => controller.abort();
  externalSignal?.addEventListener('abort', abortFromOutside, { once: true });
  try {
    return await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromOutside);
  }
}

async function readJsonResponse(response) {
  if (typeof response?.json === 'function') return response.json();
  if (typeof response?.text === 'function') return JSON.parse(await response.text());
  return undefined;
}

async function checkHttpReadiness(
  target,
  { fetchImpl = fetch, requestTimeoutMs = 2000, signal } = {},
) {
  try {
    const response = await fetchWithTimeout(fetchImpl, target.url, requestTimeoutMs, signal);
    if (response.status !== 200) {
      return { name: target.name, ok: false, reason: `HTTP ${response.status}` };
    }

    if (target.requiresOkStatus) {
      const body = await readJsonResponse(response);
      if (body?.status !== 'ok') {
        return { name: target.name, ok: false, reason: 'status=ok 아님' };
      }
    }

    return { name: target.name, ok: true };
  } catch (error) {
    return {
      name: target.name,
      ok: false,
      reason: error?.name === 'AbortError' ? 'timeout' : error?.message || '연결 실패',
    };
  }
}

export async function checkReadinessOnce({
  listenerPorts = READINESS_LISTENER_PORTS,
  httpTargets = READINESS_HTTP_TARGETS,
  portProbe = probePortListening,
  fetchImpl = fetch,
  requestTimeoutMs = 2000,
  signal,
} = {}) {
  const listenerResults = await Promise.all(
    listenerPorts.map(async (port) => {
      try {
        return { port, ok: await portProbe(port) };
      } catch (error) {
        return { port, ok: false, reason: error?.message || '연결 실패' };
      }
    }),
  );
  const httpResults = await Promise.all(
    httpTargets.map((target) =>
      checkHttpReadiness(target, { fetchImpl, requestTimeoutMs, signal }),
    ),
  );
  const failures = [
    ...listenerResults.filter((result) => !result.ok).map((result) => `port:${result.port}`),
    ...httpResults
      .filter((result) => !result.ok)
      .map((result) => `${result.name}:${result.reason}`),
  ];

  return {
    ready: failures.length === 0,
    listeners: listenerResults,
    http: httpResults,
    failures,
  };
}

export async function waitForReadiness({
  timeoutMs = 120_000,
  pollIntervalMs = 250,
  signal,
  ...options
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastResult;

  while (Date.now() <= deadline) {
    if (signal?.aborted) throw new LocalRuntimeError('readiness probe가 중단되었습니다.');
    lastResult = await checkReadinessOnce({ ...options, signal });
    if (lastResult.ready) return lastResult;
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    await new Promise((resolveResult) => {
      const timer = setTimeout(resolveResult, Math.min(pollIntervalMs, remainingMs));
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          resolveResult();
        },
        { once: true },
      );
    });
  }

  throw new ReadinessTimeoutError(lastResult, timeoutMs);
}

function executeFile(execFileImpl, command, args) {
  return new Promise((resolveResult, rejectResult) => {
    execFileImpl(command, args, { windowsHide: true }, (error) => {
      if (error) rejectResult(error);
      else resolveResult();
    });
  });
}

function childHasExited(child) {
  return child?.exitCode !== null && child?.exitCode !== undefined;
}

function waitForChildExit(child, timeoutMs) {
  if (childHasExited(child)) return Promise.resolve(true);
  if (typeof child?.once !== 'function') return Promise.resolve(false);

  return new Promise((resolveResult) => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolveResult(value);
    };
    child.once('exit', () => settle(true));
    setTimeout(() => settle(childHasExited(child)), timeoutMs);
  });
}

export async function terminateOwnedProcessTree(
  child,
  {
    platform = process.platform,
    execFileImpl = nativeExecFile,
    signalProcess = process.kill,
    gracePeriodMs = 3000,
  } = {},
) {
  if (!child?.pid) return;

  if (platform === 'win32') {
    try {
      await executeFile(execFileImpl, 'taskkill.exe', ['/PID', String(child.pid), '/T', '/F']);
    } catch {
      // 이미 종료된 owned process에 대한 idempotent cleanup은 성공으로 취급한다.
    }
    return;
  }

  try {
    signalProcess(-child.pid, 'SIGTERM');
  } catch (error) {
    if (error?.code !== 'ESRCH') {
      try {
        child.kill?.('SIGTERM');
      } catch {
        // 아래의 강제 종료 단계에서 최종 정리를 시도한다.
      }
    }
  }

  if (await waitForChildExit(child, gracePeriodMs)) return;

  try {
    signalProcess(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error?.code !== 'ESRCH') {
      try {
        child.kill?.('SIGKILL');
      } catch {
        // cleanup은 호출자 finally에서 계속된다.
      }
    }
  }
}

export function openLocalBrowserUrls(
  urls = LOCAL_BROWSER_URLS,
  { platform = process.platform, spawnImpl = nativeSpawn } = {},
) {
  for (const url of urls) {
    let command;
    let args;
    if (platform === 'win32') {
      command = 'cmd.exe';
      args = ['/c', 'start', '', url];
    } else if (platform === 'darwin') {
      command = 'open';
      args = [url];
    } else {
      command = 'xdg-open';
      args = [url];
    }

    try {
      const browserProcess = spawnImpl(command, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      browserProcess?.once?.('error', () => {});
      browserProcess?.unref?.();
    } catch {
      // 브라우저 열기는 선택 기능이며 runtime readiness를 거짓으로 만들지 않는다.
    }
  }
}

export function createLocalRuntime({
  baseEnvironment = process.env,
  platform = process.platform,
  repositoryRoot = REPOSITORY_ROOT,
  spawnImpl = nativeSpawn,
  terminateProcessTree = terminateOwnedProcessTree,
  childSpecsFactory = buildChildSpecs,
  readinessOptions = {},
  logger = console,
  pnpmCommand,
  firebaseCommand,
  javaRuntime,
  javaRuntimeResolver = resolveJavaRuntime,
  apps,
} = {}) {
  const selectedApps = selectApps(apps);
  const skippedTargets = LOCAL_APP_NAMES.filter((name) => !selectedApps.includes(name)).map(
    (name) => LOCAL_APPS[name].target,
  );
  const children = new Map();
  let cleanupPromise;
  let lifecycleResult;
  let resolveLifecycle;
  let ready = false;
  let stopping = false;
  const abortController = new AbortController();

  const lifecyclePromise = new Promise((resolveResult) => {
    resolveLifecycle = resolveResult;
  });

  const fail = (error) => {
    if (lifecycleResult || stopping) return;
    lifecycleResult = { kind: 'failure', error };
    resolveLifecycle(lifecycleResult);
    abortController.abort();
  };

  const requestStop = (exitCode, signal) => {
    if (lifecycleResult) return;
    stopping = true;
    lifecycleResult = { kind: 'stop', exitCode, signal };
    resolveLifecycle(lifecycleResult);
    abortController.abort();
  };

  const start = () => {
    if (children.size > 0)
      throw new LocalRuntimeError('local runtime은 한 번만 시작할 수 있습니다.');
    if (stopping) throw new ShutdownRequestedError(130, '시작 전 종료 요청');

    const specs = childSpecsFactory({
      baseEnvironment,
      platform,
      repositoryRoot,
      pnpmCommand,
      firebaseCommand,
      javaRuntime,
      javaRuntimeResolver,
      apps: selectedApps,
    });

    for (const spec of specs) {
      let child;
      try {
        child = spawnImpl(spec.command, spec.args, {
          cwd: spec.cwd,
          env: spec.env,
          stdio: 'inherit',
          windowsHide: true,
          detached: platform !== 'win32',
          shell: platform === 'win32' && /\.cmd$/i.test(spec.command),
        });
      } catch (error) {
        throw new LocalRuntimeError(`owned child process 시작 실패: ${spec.name}`, {
          cause: error,
        });
      }
      children.set(spec.name, { spec, child });
      child?.once?.('error', (error) => {
        fail(
          new LocalRuntimeError(`owned child process 시작 실패: ${spec.name}`, { cause: error }),
        );
      });
      child?.once?.('exit', (code, signal) => {
        if (!stopping) fail(new ChildProcessExitError(spec.name, code, signal));
      });
    }

    return children;
  };

  const waitUntilReady = async () => {
    const readinessPromise = waitForReadiness({
      httpTargets: READINESS_HTTP_TARGETS.filter(({ name }) => !skippedTargets.includes(name)),
      ...readinessOptions,
      signal: abortController.signal,
    });
    readinessPromise.catch(() => {});
    const lifecycleFailurePromise = lifecyclePromise.then((result) => {
      if (result.kind === 'failure') throw result.error;
      throw new ShutdownRequestedError(result.exitCode, result.signal);
    });
    return Promise.race([readinessPromise, lifecycleFailurePromise]).then(
      (result) => {
        ready = true;
        return result;
      },
      (error) => {
        if (lifecycleResult?.kind === 'failure') throw lifecycleResult.error;
        throw error;
      },
    );
  };

  const waitForTermination = () => lifecyclePromise;

  const cleanup = () => {
    if (cleanupPromise) return cleanupPromise;
    stopping = true;
    abortController.abort();
    cleanupPromise = Promise.allSettled(
      [...children.values()].map(({ child }) =>
        Promise.resolve().then(() => terminateProcessTree(child, { platform })),
      ),
    ).then((results) => {
      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length > 0) {
        logger.error?.(`owned process cleanup 중 ${failures.length}건의 오류가 발생했습니다.`);
      }
      return results;
    });
    return cleanupPromise;
  };

  return {
    start,
    waitUntilReady,
    waitForTermination,
    requestStop,
    cleanup,
    isReady: () => ready,
    isStopping: () => stopping,
    children,
    apps: selectedApps,
  };
}

export function parseLauncherOptions(argv = [], environment = process.env) {
  const explicitlyOpen = argv.includes('--open-browser');
  const explicitlyClosed = argv.includes('--no-browser');
  const appArguments = argv.filter((argument) => /^--apps(?:=|$)/.test(argument));
  return {
    apps: selectApps(
      appArguments.length === 0
        ? undefined
        : appArguments.flatMap((argument) =>
            argument
              .slice('--apps='.length)
              .split(',')
              .map((name) => name.trim())
              .filter(Boolean),
          ),
    ),
    openBrowser: explicitlyClosed
      ? false
      : explicitlyOpen || readEnvironmentValue(environment, 'GREENHUB_OPEN_BROWSER') === 'true',
  };
}

export async function runLocalRuntime({
  baseEnvironment = process.env,
  openBrowser = false,
  openBrowserImpl = openLocalBrowserUrls,
  signalSource = process,
  logger = console,
  portAvailabilityProbe = isLoopbackPortFree,
  // Test-isolation override only. Normal `dev:local` runs omit this so the
  // checkout-independent shared lease namespace is used. Passing different
  // values per checkout bypasses cross-worktree mutual exclusion by design.
  // The lease directory is NEVER derived from repositoryRoot/checkoutPath/cwd.
  leaseDirectory,
  leaseOptions = {},
  acquireRuntimeLeaseImpl = defaultAcquireRuntimeLease,
  releaseRuntimeLeaseImpl = defaultReleaseRuntimeLease,
  startShutdownControlImpl = startLocalShutdownControl,
  updateLeaseControlImpl = defaultUpdateRuntimeLeaseControl,
  generateControlToken = nativeRandomUUID,
  controlListenPort = 0,
  ...runtimeOptions
} = {}) {
  const runtime = createLocalRuntime({ ...runtimeOptions, baseEnvironment, logger });
  // Single idempotent shutdown path. Console SIGINT/SIGTERM handlers and the
  // detached explicit shutdown control request MUST converge here so cleanup
  // and lease release run exactly once via runtime.requestStop + cleanup.
  const requestShutdown = (exitCode, reason) => runtime.requestStop(exitCode, reason);
  const signalHandlers = {
    SIGINT: () => requestShutdown(130, 'SIGINT'),
    SIGTERM: () => requestShutdown(143, 'SIGTERM'),
  };

  for (const [signal, handler] of Object.entries(signalHandlers)) {
    signalSource.on(signal, handler);
  }

  let runtimeLease = null;
  let shutdownControl = null;
  const closeShutdownControl = async () => {
    if (!shutdownControl) return;
    const control = shutdownControl;
    shutdownControl = null;
    try {
      await control.close();
    } catch {
      // best effort: control server close는 shutdown 결과를 바꾸지 않는다.
    }
  };
  const releaseOwnLease = async () => {
    if (!runtimeLease) return { released: false, reason: 'no-lease' };
    const handle = runtimeLease;
    runtimeLease = null;
    try {
      return await releaseRuntimeLeaseImpl(handle);
    } catch (error) {
      logger.error?.(`[local-runtime] lease 해제 실패: ${error?.message || error}`);
      return { released: false, reason: 'release-error' };
    }
  };

  try {
    assertSafeLocalParentEnvironment(baseEnvironment);
    runtimeLease = await acquireRuntimeLeaseImpl({
      repositoryRoot: runtimeOptions.repositoryRoot ?? REPOSITORY_ROOT,
      ports: runtimeOptions.ports ?? FIXED_PORTS,
      ...leaseOptions,
      ...(leaseDirectory === undefined ? {} : { directory: leaseDirectory }),
    });

    const controlToken = generateControlToken();
    try {
      shutdownControl = await startShutdownControlImpl({
        expectedLeaseId: runtimeLease.leaseId,
        expectedToken: controlToken,
        expectedResourceKey: runtimeLease.resourceKey,
        onValidShutdown: () => {
          const alreadyStopping = runtime.isStopping();
          if (!alreadyStopping) {
            logger.log?.('[local-runtime] explicit shutdown requested (detached control).');
          }
          requestShutdown(0, 'explicit-shutdown');
          return { alreadyStopping };
        },
        logger,
        host: LOCAL_SHUTDOWN_CONTROL_HOST,
        port: controlListenPort,
      });
    } catch (error) {
      await releaseOwnLease();
      throw error;
    }

    try {
      const controlUpdate = await updateLeaseControlImpl(
        runtimeLease,
        {
          host: LOCAL_SHUTDOWN_CONTROL_HOST,
          port: shutdownControl.port,
          token: controlToken,
        },
      );
      if (!controlUpdate?.updated) {
        // File-backed canonical leases MUST persist control metadata so the
        // detached stop command can discover the endpoint. Synthetic test
        // leases (mocked acquire with a non-existent leasePath) have no file
        // to persist to; keep the in-memory control server running so existing
        // unit contracts (preflight/spawn/readiness) stay unchanged.
        if (controlUpdate?.reason === 'not-found' || controlUpdate?.reason === 'invalid-handle') {
          logger.log?.(
            `[local-runtime] shutdown control listening on ${LOCAL_SHUTDOWN_CONTROL_HOST}:${shutdownControl.port} (lease persistence skipped: ${controlUpdate?.reason})`,
          );
        } else {
          throw new LocalRuntimeError(
            `shutdown control metadata를 lease에 연결하지 못했습니다: ${controlUpdate?.reason || 'unknown'}`,
          );
        }
      } else {
        runtimeLease = {
          ...runtimeLease,
          control: {
            host: LOCAL_SHUTDOWN_CONTROL_HOST,
            port: shutdownControl.port,
            token: controlToken,
          },
        };
        logger.log?.(
          `[local-runtime] shutdown control listening on ${LOCAL_SHUTDOWN_CONTROL_HOST}:${shutdownControl.port}`,
        );
      }
    } catch (error) {
      await closeShutdownControl();
      await releaseOwnLease();
      throw error;
    }

    try {
      await preflightPorts(runtimeOptions.ports ?? FIXED_PORTS, {
        probe: portAvailabilityProbe,
      });
    } catch (error) {
      await closeShutdownControl();
      await releaseOwnLease();
      throw error;
    }

    if (runtime.isStopping()) {
      await closeShutdownControl();
      await releaseOwnLease();
      throw new ShutdownRequestedError(130, 'preflight 중 종료 요청');
    }

    runtime.start();
    await runtime.waitUntilReady();
    const appLabels = runtime.apps.map((name) => LOCAL_APPS[name].label);
    logger.log?.(`[local-runtime] READY: ${['emulator', 'API', ...appLabels].join(', ')}`);

    if (openBrowser) {
      const selectedTargets = runtime.apps.map((name) => LOCAL_APPS[name].target);
      await openBrowserImpl(
        READINESS_HTTP_TARGETS.filter(({ name }) => selectedTargets.includes(name)).map(
          ({ url }) => url,
        ),
      );
    }

    const termination = await runtime.waitForTermination();
    if (termination.kind === 'failure') throw termination.error;
    return termination.exitCode ?? 0;
  } catch (error) {
    await runtime.cleanup();
    await closeShutdownControl();
    await releaseOwnLease();
    if (error instanceof ShutdownRequestedError) {
      logger.log?.(`[local-runtime] ${error.signal}에 따라 종료했습니다.`);
      return error.exitCode;
    }
    throw error;
  } finally {
    for (const [signal, handler] of Object.entries(signalHandlers)) {
      signalSource.removeListener(signal, handler);
    }
    await runtime.cleanup();
    await closeShutdownControl();
    await releaseOwnLease();
  }
}

export async function main(argv = process.argv.slice(2), environment = process.env) {
  try {
    const launcherOptions = parseLauncherOptions(argv, environment);
    return await runLocalRuntime({
      apps: launcherOptions.apps,
      baseEnvironment: environment,
      openBrowser: launcherOptions.openBrowser,
    });
  } catch (error) {
    console.error(`[local-runtime] 실행 실패: ${error?.message || error}`);
    return 1;
  }
}

const invokedFile = process.argv[1] ? resolve(process.argv[1]) : '';
const moduleFile = resolve(fileURLToPath(import.meta.url));
if (invokedFile === moduleFile) {
  const exitCode = await main();
  process.exitCode = exitCode;
}
