import withPWA from '@ducanh2912/next-pwa';
import bundleAnalyzer from '@next/bundle-analyzer';
import type { NextConfig } from 'next';
import { localStorageEmulatorImageConfig } from './src/lib/local-storage-image';

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === 'true',
  openAnalyzer: false,
});

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
];

// 화면 문서가 아닌 응답(API·Next 내부·확장자 있는 정적 파일)의 강제 CSP. 스크립트 출처는 제한하지 않는 지시어만 둔다.
// 화면 문서에는 걸지 않는다. Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어써서, 여기서 문서에
// Content-Security-Policy를 걸면 proxy가 요청 헤더로 넘긴 nonce 정책이 지워지고 Next가 스크립트에 nonce를
// 붙이지 못한다(2026-12-05 Preview /csp-probe 확인, BACKLOG CSP-ENFORCE). 문서의 CSP는 proxy가 nonce와 함께 단다.
const nonDocumentCspHeader = {
  key: 'Content-Security-Policy',
  value: "object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'",
};
// proxy matcher가 문서로 보는 경로(api·_next·확장자 있는 파일 제외)의 여집합이다.
const NON_DOCUMENT_HEADER_SOURCES = [
  '/api/:path*',
  '/_next/:path*',
  '/:path*/:file([^/]*\\.[^/]+)',
];

// 이미지 최적화는 이 환경 Firebase 프로젝트의 Storage 버킷 이미지에만 허용한다.
// 업로드된 사진 URL은 두 버킷 별칭(appspot.com, firebasestorage.app) 중 하나를 쓴다.
function firebaseStorageImagePatterns() {
  const buckets = new Set<string>();
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  if (projectId) {
    buckets.add(`${projectId}.appspot.com`);
    buckets.add(`${projectId}.firebasestorage.app`);
  }
  const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim();
  if (bucket) buckets.add(bucket);
  return [...buckets].map((name) => ({
    protocol: 'https' as const,
    hostname: 'firebasestorage.googleapis.com',
    pathname: `/v0/b/${name}/o/**`,
  }));
}

const localImageConfig = localStorageEmulatorImageConfig();

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // AI 에이전트가 next dev를 띄울 때 Next가 AGENTS.md를 만들거나 고쳐 쓰지 않게 한다.
  agentRules: false,
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      ...NON_DOCUMENT_HEADER_SOURCES.map((source) => ({ source, headers: [nonDocumentCspHeader] })),
    ];
  },
  images: {
    // 로컬 런타임에서만 Storage 에뮬레이터 사진을 더한다(운영·Preview 빌드는 빈 값).
    ...localImageConfig,
    remotePatterns: [...firebaseStorageImagePatterns(), ...(localImageConfig.remotePatterns ?? [])],
  },
};

// next-pwa 기본 precache 제외 규칙에 Pretendard 글자 범위 조각(92개, 약 3MB)을 더한다.
// 조각은 화면 글자에 필요한 것만 받으므로 서비스워커 설치 때 전부 미리 받지 않는다.
const precacheExclude = [
  /\/_next\/static\/.*(?<!\.p)\.woff2/,
  /\.map$/,
  /^manifest.*\.js$/,
  /PretendardVariable\.subset\.\d+\.[0-9a-f]+\.woff2$/,
];

export const pwaOptions = {
  dest: 'public',
  cacheOnFrontEndNav: false,
  aggressiveFrontEndNavCaching: false,
  reloadOnOnline: true,
  cleanupOutdatedCaches: true,
  disable: process.env.NODE_ENV === 'development',
  // 첫 화면('/') 문서에는 루트 layout이 넘긴 판매자 세션(API 토큰·이름·이메일·가게 ID)이 실린다.
  // next-pwa 기본값은 이 문서를 "start-url" 캐시에 남겨(서비스워커 NetworkFirst 규칙 + 화면 이동 때
  // fetch('/') 저장) 로그아웃 뒤에도 기기에 남고 오프라인에서 그대로 돌려준다. 두 값을 모두 꺼야 한다:
  // cacheStartUrl만 끄면 dynamicStartUrl(기본 true)이 같은 규칙과 저장 코드를 계속 넣고,
  // dynamicStartUrl만 끄면 '/' 문서를 precache한다. 이미 남은 캐시는 worker/index.js가 지운다.
  cacheStartUrl: false,
  dynamicStartUrl: false,
  workboxOptions: {
    exclude: precacheExclude,
    runtimeCaching: [
      // Firestore WebChannel — 캐시 불가
      {
        urlPattern: /firestore\.googleapis\.com/,
        handler: 'NetworkOnly',
      },
      // Next.js JS 청크 — 구 캐시로 인한 404 방지
      {
        urlPattern: /\/_next\/static\/chunks\//,
        handler: 'NetworkFirst',
      },
    ],
  },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default withBundleAnalyzer(withPWA(pwaOptions as any)(nextConfig));
