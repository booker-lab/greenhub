// 화면 확인 하네스 공통 설정 — 실행기(start.mjs)와 자동 캡처(shots.mjs)가 함께 쓴다.
// dev:local(3000~3003)·로컬 E2E(127.0.0.x:3101~3103)와 겹치지 않는 3200번대를 쓰고, 두 앱을 동시에 띄울 수 있게 가짜 API 포트도 앱마다 나눈다.
// 휴대폰 미리보기(start.mjs --phone)는 여기에 100을 더한 3300번대·4300번대를 쓴다(harnessSlot).
//
// credentials: 로그인 화면에서 이메일·비밀번호 로그인을 켜는 방식
//   'local-runtime' — GREENHUB_LOCAL_RUNTIME=true면 헤더 게이트 없이 허용(셀러 auth.ts)
//   'e2e-header'    — E2E_TEST=true + x-e2e-test-token 헤더가 E2E_TEST_SECRET과 같아야 허용(소비자 auth.ts)
import os from 'node:os';
import path from 'node:path';

export const APPS = {
  seller: { dir: 'apps/seller', port: 3202, apiPort: 4202, credentials: 'local-runtime' },
  consumer: { dir: 'apps/consumer', port: 3201, apiPort: 4201, credentials: 'e2e-header' },
  driver: { dir: 'apps/driver', port: 3203, apiPort: 4203, credentials: 'local-runtime' },
};

/** start.mjs가 기동 정보를 남기고 shots.mjs가 읽는 파일(실행마다 새로 만드는 하네스 전용 비밀값 포함). */
export const RUNTIME_FILE = 'runtime.json';

/** start.mjs가 next dev 메모리 재시작 횟수를 적고 shots.mjs가 화면마다 읽는 파일. */
export const DEV_RESTARTS_FILE = 'dev-restarts.txt';

/**
 * 휴대폰 미리보기를 하나 더 띄울 때만 쓰는 환경 변수. 켜 둔 미리보기를 두고 새 빌드를 확인한다.
 * 400 이상, 100 단위로 준다. 200·300이면 가짜 API가 firebase 에뮬레이터 내부 포트(4400·4500번대)와 부딪힌다.
 */
export const PHONE_PORT_OFFSET_ENV = 'GREENHUB_VISUAL_PHONE_PORT_OFFSET';
/** 휴대폰 미리보기(start.mjs --phone)는 앱·가짜 API 포트에 이 값을 더해 자동 촬영 서버와 동시에 뜬다. */
export const PHONE_PORT_OFFSET = Number(process.env[PHONE_PORT_OFFSET_ENV] || 100);

/** 앱 하나의 실행 자리: 앱 포트·가짜 API 포트·기록 폴더(runtime.json·로그). 휴대폰 미리보기는 모두 따로 쓴다. */
export function harnessSlot(appName, { phone = false } = {}) {
  const { port, apiPort } = APPS[appName];
  const offset = phone ? PHONE_PORT_OFFSET : 0;
  const runName = `${appName}${phone ? '-phone' : ''}${offset > 100 ? `-${offset}` : ''}`;
  return {
    port: port + offset,
    apiPort: apiPort + offset,
    runDir: path.join(os.tmpdir(), 'greenhub-visual', runName),
  };
}
