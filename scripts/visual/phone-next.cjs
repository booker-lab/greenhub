// 휴대폰 미리보기(start.mjs --phone)용 next dev 설정 덧입히기 — start.mjs가 NODE_OPTIONS=--require로 주입한다.
// 앱의 next.config.ts는 그대로 두고, Next가 읽은 설정에 두 값만 바꿔 넣는다.
// - distDir: 같은 앱의 자동 촬영 서버와 동시에 뜨게 한다. next dev는 산출물 폴더마다 하나만 뜬다(<distDir>/dev/lock).
//   .next 안이라 git과 webpack 파일 감시에서 빠진다.
// - devIndicators: 화면 구석의 Next 개발 표시("N")를 숨긴다.
// - webpack: 에뮬레이터를 쓰는 앱(셀러)이 고정해 둔 에뮬레이터 주소(127.0.0.1)를 휴대폰이 닿는 주소로 바꿔 읽는다
//   (VISUAL_PHONE_EMULATOR가 있을 때만, phone-source-loader.cjs). 앱 파일은 바꾸지 않는다.
// - images: 올린 사진을 휴대폰 미리보기의 사진 저장소(VISUAL_PHONE_STORAGE, phone-storage.mjs)에서 받아 줄인다.
//   줄인 사진을 디스크에 남기지 않는다.
// - 완성본(VISUAL_PHONE_PROD=1): 산출물 폴더·캐시·빌드 메모리 설정과, http 주소를 막는 검사 값을 바꾼다.
// 산출물 폴더가 바뀌면 Next가 앱 tsconfig.json과 next-env.d.ts를 새 경로로 고치므로 그 두 쓰기도 막는다.
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const PHONE_DIST_DIR = '.next/phone';
/** 완성본(--phone --prod)은 산출물 폴더를 따로 둔다. 개발 서버가 떠 있어도 빌드할 수 있다. */
const PHONE_PROD_DIST_DIR = '.next/phone-prod';
/** 완성본을 켜 둔 채 새로 빌드하는 자리(--build-only). 다음에 띄울 때 start.mjs가 위 폴더와 바꿔 끼운다. */
const PHONE_NEXT_DIST_DIR = '.next/phone-prod-next';

/**
 * NODE_ENV를 보고 http 주소나 에뮬레이터를 막는 앱 파일. 완성본은 NODE_ENV가 production이지만 Tailscale 주소의
 * http 가짜 API와 에뮬레이터를 쓰므로, 이 미리보기에서만 개발 값으로 읽는다.
 */
const RUNTIME_CHECK_FILES =
  /[\\/]apps[\\/][^\\/]+[\\/]src[\\/](?:lib[\\/](?:api-base-url|firebase)|proxy)\.ts$/;

/** 에뮬레이터 주소가 적힌 앱 파일: Firebase 연결과 CSP 허용 주소. */
const EMULATOR_ADDRESS_FILES =
  /[\\/]apps[\\/][^\\/]+[\\/]src[\\/]lib[\\/](?:firebase|content-security-policy)\.ts$/;

/** 사진 주소를 읽어 <img>로 바로 여는 앱 파일: 손님 앱의 주문 상세(배송 완료 사진). */
const DIRECT_PHOTO_FILES =
  /[\\/]apps[\\/]consumer[\\/]src[\\/]app[\\/]mypage[\\/]orders[\\/]\[id\][\\/]_detail\.ts$/;

/** 앱의 webpack 설정 뒤에 에뮬레이터 주소·실행 환경 값·사진 주소를 바꿔 읽는 규칙을 더한다. */
function withPhoneSources(webpack, { emulator, prod, photoOrigin }) {
  // 설정은 글자로 넘긴다. 객체로 넘기면 webpack 캐시가 값이 바뀐 것을 몰라 앞서 빌드한 옛 주소를 꺼내 쓴다.
  const use = (options) => [
    { loader: path.join(__dirname, 'phone-source-loader.cjs'), options: JSON.stringify(options) },
  ];
  return (config, context) => {
    const next = webpack ? webpack(config, context) : config;
    if (emulator) {
      next.module.rules.push({
        test: EMULATOR_ADDRESS_FILES,
        enforce: 'pre',
        use: use({ emulator: JSON.parse(emulator) }),
      });
    }
    if (prod) {
      next.module.rules.push({
        test: RUNTIME_CHECK_FILES,
        enforce: 'pre',
        use: use({ development: true }),
      });
    }
    if (photoOrigin) {
      next.module.rules.push({
        test: DIRECT_PHOTO_FILES,
        enforce: 'pre',
        use: use({ photoOrigin }),
      });
    }
    return next;
  };
}

/** 올린 사진의 주소를 next/image에 허용한다. 진짜 상품 사진일 수 있어 줄인 결과도 디스크에 두지 않는다. */
function phoneImages(images, storage) {
  const { host, port } = JSON.parse(storage);
  return {
    ...images,
    remotePatterns: [
      ...(images?.remotePatterns ?? []),
      { protocol: 'http', hostname: host, port: String(port), pathname: '/v0/b/**' },
    ],
    dangerouslyAllowLocalIP: true,
    maximumDiskCacheSize: 0,
  };
}

/** 완성본 빌드에만 더하는 설정: 상황을 바꾸면 바로 보이게 캐시를 끄고, 다른 작업과 함께 돌아가게 메모리를 아낀다. */
function phoneProdConfig(config) {
  return {
    cacheHandler: path.join(__dirname, 'phone-cache-handler.cjs'),
    cacheMaxMemorySize: 0,
    typescript: { ...config.typescript, ignoreBuildErrors: true },
    experimental: { ...config.experimental, webpackMemoryOptimizations: true, cpus: 2 },
  };
}

const OVERRIDES = [
  [
    /next[\\/]dist[\\/]server[\\/]config-shared\.js$/,
    ({ normalizeConfig }) => ({
      normalizeConfig: async (...args) => {
        const config = await normalizeConfig(...args);
        const prod = process.env.VISUAL_PHONE_PROD === '1';
        const emulator = process.env.VISUAL_PHONE_EMULATOR;
        const storage = process.env.VISUAL_PHONE_STORAGE;
        const photoOrigin = process.env.VISUAL_PHONE_PHOTO_ORIGIN;
        return {
          ...config,
          distDir: prod ? process.env.VISUAL_PHONE_DIST || PHONE_PROD_DIST_DIR : PHONE_DIST_DIR,
          devIndicators: false,
          ...(emulator || prod || photoOrigin
            ? { webpack: withPhoneSources(config.webpack, { emulator, prod, photoOrigin }) }
            : {}),
          ...(storage ? { images: phoneImages(config.images, storage) } : {}),
          ...(prod ? phoneProdConfig(config) : {}),
        };
      },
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

module.exports = {
  EMULATOR_ADDRESS_FILES,
  overrideExports,
  PHONE_DIST_DIR,
  PHONE_NEXT_DIST_DIR,
  PHONE_PROD_DIST_DIR,
  RUNTIME_CHECK_FILES,
  withPhoneSources,
};
