// 휴대폰 미리보기(start.mjs --phone)용 next dev 설정 덧입히기 — start.mjs가 NODE_OPTIONS=--require로 주입한다.
// 앱의 next.config.ts는 그대로 두고, Next가 읽은 설정에 두 값만 바꿔 넣는다.
// - distDir: 같은 앱의 자동 촬영 서버와 동시에 뜨게 한다. next dev는 산출물 폴더마다 하나만 뜬다(<distDir>/dev/lock).
//   .next 안이라 git과 webpack 파일 감시에서 빠진다.
// - devIndicators: 화면 구석의 Next 개발 표시("N")를 숨긴다.
// 산출물 폴더가 바뀌면 Next가 앱 tsconfig.json과 next-env.d.ts를 새 경로로 고치므로 그 두 쓰기도 막는다.
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const PHONE_DIST_DIR = '.next/phone';

const OVERRIDES = [
  [
    /next[\\/]dist[\\/]server[\\/]config-shared\.js$/,
    ({ normalizeConfig }) => ({
      normalizeConfig: async (...args) => ({
        ...(await normalizeConfig(...args)),
        distDir: PHONE_DIST_DIR,
        devIndicators: false,
      }),
    }),
  ],
  [
    /next[\\/]dist[\\/]lib[\\/]typescript[\\/]writeConfigurationDefaults\.js$/,
    () => ({ writeConfigurationDefaults: async () => {} }),
  ],
  [
    /next[\\/]dist[\\/]lib[\\/]typescript[\\/]writeAppTypeDeclarations\.js$/,
    ({ writeAppTypeDeclarations }) => ({
      // 새 worktree처럼 next-env.d.ts가 아직 없을 때만 만들게 둔다.
      writeAppTypeDeclarations: async (options) => {
        if (fs.existsSync(path.join(options.baseDir, 'next-env.d.ts'))) return;
        await writeAppTypeDeclarations(options);
      },
    }),
  ],
];

/** 모듈 내보내기 중 일부만 바꾼 사본. Next는 고칠 수 없는 getter로 내보내므로 원본을 고치지 않고 사본을 준다. */
function overrideExports(filename, exported) {
  const found = OVERRIDES.find(([pattern]) => pattern.test(filename));
  if (!found) return exported;
  const replaced = found[1](exported);
  const copy = {};
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(exported))) {
    Object.defineProperty(
      copy,
      key,
      key in replaced
        ? { value: replaced[key], enumerable: true, configurable: true }
        : { ...descriptor, configurable: true },
    );
  }
  return copy;
}

const load = Module._load;
const copies = new Map();
Module._load = function phoneLoad(request, parent, isMain) {
  const exported = load.call(this, request, parent, isMain);
  if (!/config-shared|writeConfigurationDefaults|writeAppTypeDeclarations/.test(request)) {
    return exported;
  }
  const filename = Module._resolveFilename(request, parent, isMain);
  if (!copies.has(filename)) copies.set(filename, overrideExports(filename, exported));
  return copies.get(filename);
};

module.exports = { overrideExports, PHONE_DIST_DIR };
