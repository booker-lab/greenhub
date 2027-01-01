// 화면 확인 하네스용 Firebase 에뮬레이터(Auth·Firestore) — 셀러 상품·준비 화면처럼 브라우저가 Firestore를
// 직접 구독하는 화면을 가짜 데이터로 보기 위해 쓴다.
//
// 앱의 로컬 Firebase 계약(apps/seller/src/lib/firebase.ts)에 맞춰 project greenhub-local,
// 127.0.0.1:8080(Firestore)·9099(Auth)를 쓴다. 이 포트는 dev:local과 같으므로 둘을 동시에 띄울 수 없다.
// 휴대폰 미리보기(--phone)는 Tailscale 주소와 다른 포트를 쓴다(phoneEmulator). 그래서 dev:local·자동 촬영과 함께 뜬다.
// 저장소의 firestore.rules가 그대로 적용된다(운영과 같은 읽기 규칙).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { PHONE_PORT_OFFSET } from './apps.mjs';
import { toFirestoreFields } from '../dev/local/seed-seller-orders.mjs';

export const EMULATOR = {
  projectId: 'greenhub-local',
  storageBucket: 'greenhub-local.appspot.com',
  firestore: { host: '127.0.0.1', port: 8080 },
  auth: { host: '127.0.0.1', port: 9099 },
};

/**
 * 휴대폰 미리보기용 에뮬레이터 자리. 휴대폰 브라우저의 127.0.0.1은 휴대폰 자신이라, 같은 tailnet에서 닿는
 * 주소에 연다. 앱의 고정 주소는 phone-next.cjs가 이 미리보기에서만 바꿔 읽는다.
 */
export function phoneEmulator(host) {
  return {
    ...EMULATOR,
    firestore: { host, port: 8280 + PHONE_PORT_OFFSET },
    auth: { host, port: 9299 + PHONE_PORT_OFFSET },
    // firebase CLI가 아니라 phone-storage.mjs가 연다.
    storage: { host, port: 8399 + PHONE_PORT_OFFSET },
  };
}

const endpoint = ({ host, port }) => `${host}:${port}`;

/** 그 주소에 이미 열린 서버가 있는지 본다(start.mjs의 동시 실행 검사도 쓴다). */
export function portInUse(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

/** Firestore·Auth 에뮬레이터 포트가 비어 있는지 확인한다(dev:local이 떠 있으면 실패). */
export async function assertEmulatorPortsFree(emulator = EMULATOR) {
  for (const target of [emulator.firestore, emulator.auth, emulator.storage].filter(Boolean)) {
    if (await portInUse(target.port, target.host)) {
      throw new Error(
        `${endpoint(target)}가 이미 쓰이고 있습니다. dev:local이나 다른 에뮬레이터를 끄고 다시 실행하세요.`,
      );
    }
  }
}

/**
 * firebase CLI를 찾는다. dev:local(scripts/dev/local/launcher.mjs)과 같은 순서다:
 * GREENHUB_FIREBASE_COMMAND → 저장소 scripts에 설치된 것 → PATH의 firebase.
 * Windows는 셸로 실행하므로 전체 경로는 공백에서 끊기지 않게 따옴표로 싼다.
 */
export function resolveFirebaseCommand({
  root,
  env = process.env,
  platform = process.platform,
  fileExists = fs.existsSync,
}) {
  const windows = platform === 'win32';
  const bundled = path.join(
    root,
    'scripts',
    'node_modules',
    '.bin',
    windows ? 'firebase.CMD' : 'firebase',
  );
  const configured = env.GREENHUB_FIREBASE_COMMAND || (fileExists(bundled) ? bundled : null);
  if (configured) return windows ? `"${configured}"` : configured;
  return windows ? 'firebase.cmd' : 'firebase';
}

/**
 * 저장소 firebase.json과 주소가 다른 에뮬레이터의 설정 폴더를 만든다(저장소 규칙 파일은 그대로 복사해 쓴다).
 * 반환값은 firebase CLI를 실행할 폴더다.
 */
export function writeEmulatorConfig({ root, dir, emulator }) {
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(root, 'firestore.rules'), path.join(dir, 'firestore.rules'));
  fs.writeFileSync(
    path.join(dir, 'firebase.json'),
    JSON.stringify({
      firestore: { rules: 'firestore.rules' },
      emulators: { auth: emulator.auth, firestore: emulator.firestore, ui: { enabled: false } },
    }),
  );
  return dir;
}

/** firebase CLI로 Auth·Firestore 에뮬레이터를 띄운다. 반환값의 stop()으로 프로세스 트리를 끈다. */
export function startEmulators({ root, logFile, cwd = root }) {
  const command = resolveFirebaseCommand({ root });
  const child = spawn(
    command,
    ['emulators:start', '--only', 'auth,firestore', '--project', EMULATOR.projectId],
    {
      cwd,
      // 하네스의 node-guard(NODE_OPTIONS)는 next dev 전용이라 에뮬레이터에는 넘기지 않는다.
      env: { ...process.env, NODE_OPTIONS: '' },
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const log = fs.createWriteStream(logFile, { flags: 'a' });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  return {
    child,
    stop() {
      if (child.exitCode === null) {
        if (process.platform === 'win32')
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        else child.kill('SIGTERM');
      }
      log.end();
    },
  };
}

/** 두 에뮬레이터가 응답할 때까지 기다린다. */
export async function waitForEmulators({ child, emulator = EMULATOR, timeoutMs = 90_000 }) {
  const started = Date.now();
  const ready = async (url) => {
    try {
      return (await fetch(url)).ok;
    } catch {
      return false;
    }
  };
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null)
      throw new Error(`에뮬레이터가 종료됐습니다(code=${child.exitCode}).`);
    if (
      (await ready(`http://${endpoint(emulator.firestore)}/`)) &&
      (await ready(`http://${endpoint(emulator.auth)}/`))
    )
      return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('에뮬레이터 준비 시간 초과');
}

/**
 * fixture의 firestoreSeed({ 컬렉션: { 문서 id: 데이터 } })를 넣는다.
 * 에뮬레이터 전용 owner 토큰으로 rules를 우회한다. 주소가 에뮬레이터 자리(EMULATOR·phoneEmulator)의
 * greenhub-local로 고정이라 운영에 닿지 않는다.
 */
export async function seedFirestore(seed, emulator = EMULATOR) {
  const base = `http://${endpoint(emulator.firestore)}/v1/projects/${emulator.projectId}/databases/(default)/documents`;
  let count = 0;
  for (const [collection, docs] of Object.entries(seed)) {
    for (const [id, data] of Object.entries(docs)) {
      const res = await fetch(`${base}/${collection}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
        body: JSON.stringify(toFirestoreFields(data)),
      });
      if (!res.ok) throw new Error(`시드 실패: ${collection}/${id} → ${res.status}`);
      count += 1;
    }
  }
  return count;
}

/**
 * Auth 에뮬레이터용 커스텀 토큰. 에뮬레이터는 서명을 검사하지 않으므로 서명 없는(alg none) 토큰을 만든다
 * (firebase-admin도 에뮬레이터 모드에서는 같은 형태를 만든다). 실제 Firebase는 이 토큰을 받지 않는다.
 */
export function emulatorCustomToken(uid, claims) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const issuer = 'firebase-auth-emulator@example.com';
  return [
    encode({ alg: 'none', typ: 'JWT' }),
    encode({
      iss: issuer,
      sub: issuer,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: now,
      exp: now + 3600,
      uid,
      claims,
    }),
    '',
  ].join('.');
}
