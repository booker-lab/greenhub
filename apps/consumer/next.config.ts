import type { NextConfig } from "next";
import withPWA from "@ducanh2912/next-pwa";
import bundleAnalyzer from "@next/bundle-analyzer";
// worker/service-worker-cache.test.mjs가 이 설정을 Node require로 직접 읽어 .ts 확장자가 있어야 찾는다.
// @ts-expect-error TS5097: tsconfig에 allowImportingTsExtensions가 없다.
import { localStorageEmulatorImageConfig } from "./src/lib/local-storage-image.ts";
// @ts-expect-error TS5097: 위와 같다.
import { sellerAppOrigin } from "./src/lib/seller-app-origin.ts";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
  openAnalyzer: false,
});

const frameOptionsHeader = { key: 'X-Frame-Options', value: 'SAMEORIGIN' };
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
];

// 강제 CSP. 스크립트·스타일·연결 출처는 제한하지 않는 지시어만 둔다. 모바일 결제는 결제사로
// 폼을 제출하며 이동하므로 form-action은 두지 않는다.
const baseCspHeader = {
  key: 'Content-Security-Policy',
  value: "object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
};
// 상품 상세 미리보기(src/app/preview/product)만 판매자 앱이 iframe으로 연다. X-Frame-Options는 다른 출처 하나를 허용할 수
// 없으므로 이 경로에서만 빼고, 대신 frame-ancestors로 판매자 앱 하나만 허용한다. 로그인·결제를 비롯한 나머지 경로는 그대로다.
const previewCspHeader = {
  key: 'Content-Security-Policy',
  value: `object-src 'none'; base-uri 'self'; frame-ancestors ${sellerAppOrigin}`,
};
// 위 강제 CSP는 proxy가 nonce를 다는 동적 화면(src/proxy.ts matcher: /login, /cart, /mypage·/checkout·/order 아래)을
// 뺀 모든 경로에 건다. Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어쓰는데, Next는 요청의
// content-security-policy를 report-only보다 먼저 읽는다. 그래서 동적 화면에 이 헤더(script-src 없음)를 걸면 proxy가
// 넘긴 nonce 정책이 가려져 스크립트에 nonce가 하나도 붙지 않았다(2026-12-05 운영 /login 21개 중 0개, BACKLOG CSP-ENFORCE).
// 동적 화면은 nonce 정책을 Report-Only로 관찰한 뒤 강제로 바꾼다(2026-12-05 사용자 결정). 관찰 동안 그 화면의
// object-src·base-uri는 Report-Only로만 보고, 다른 사이트 안에 넣는 것은 X-Frame-Options가 계속 막는다.
// 미리보기 경로는 위 previewCspHeader를 따로 단다.
export const BASE_CSP_HEADER_SOURCE = '/((?!(?:login|cart|preview/product)$|(?:mypage|checkout|order)(?:/|$)).*)';
const FRAME_OPTIONS_HEADER_SOURCE = '/((?!preview/product$).*)';

// 이미지 최적화는 이 환경 Firebase 프로젝트의 Storage 버킷 이미지에만 허용한다.
// 판매자 앱이 올린 상품 사진 URL은 두 버킷 별칭(appspot.com, firebasestorage.app) 중 하나를 쓴다.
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
      { source: BASE_CSP_HEADER_SOURCE, headers: [baseCspHeader] },
      { source: FRAME_OPTIONS_HEADER_SOURCE, headers: [frameOptionsHeader] },
      { source: '/preview/product', headers: [previewCspHeader] },
    ];
  },
  images: {
    // 로컬 런타임에서만 Storage 에뮬레이터 사진을 더한다(운영·Preview 빌드는 빈 값).
    ...localImageConfig,
    remotePatterns: [...firebaseStorageImagePatterns(), ...(localImageConfig.remotePatterns ?? [])],
  },
};

// 서비스워커가 API 응답(주소·전화·이름·주문, 알림)과 세션(accessToken)을 Cache Storage에
// 남기거나 다른 사용자에게 돌려주지 않도록 API·인증·배송 사진 요청은 NetworkOnly로 고정한다.
// runtimeCaching 함수는 sw.js로 직렬화되므로 외부 변수를 참조하지 않고, API origin은 빌드 시 RegExp로 굳힌다.
// 이전 버전이 남긴 캐시는 worker/index.js가 새 서비스워커 활성화 때 지운다.
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveApiOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000').origin;
  } catch {
    return 'http://localhost:3000';
  }
}

const apiOriginPattern = new RegExp(`^${escapeRegExp(resolveApiOrigin())}/`);

export const networkOnlyRuntimeCaching = [
  // 판매자 앱 안에 뜨는 미리보기는 헤더(frame-ancestors)와 화면이 늘 최신이어야 한다
  {
    urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
      sameOrigin && url.pathname === '/preview/product',
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'preview-network-only' },
  },
  // 소비자 API 도메인 전체(/auth/me, 주소록, 주문, 알림 등)
  {
    urlPattern: apiOriginPattern,
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'consumer-api-network-only' },
  },
  // Bearer 토큰을 실은 요청은 도메인 설정과 무관하게 캐시하지 않는다
  {
    urlPattern: ({ request }: { request: Request }) => request.headers.has('Authorization'),
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'authorized-network-only' },
  },
  // 같은 출처 /api/*(NextAuth 세션 등) — 기본 "apis" NetworkFirst 규칙을 대체한다
  {
    urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
      sameOrigin && url.pathname.startsWith('/api/'),
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'apis' },
  },
  // 배송 사진(서명 URL, Storage deliveryPhotos 경로)
  {
    urlPattern: ({ url }: { url: URL }) =>
      url.searchParams.has('X-Goog-Signature') || url.pathname.includes('deliveryPhotos'),
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'delivery-photo-network-only' },
  },
];

// 서비스워커를 설치할 때 앱 코드·스타일·글꼴(/_next/static)을 미리 받지 않는다. 열지 않은 화면의 코드까지 압축해도
// 약 900KB라, 처음 들어온 손님의 느린 연결에서 상품 사진·글꼴과 자리를 다툰다. 이 파일들은 주소에 내용 해시가 있어
// 브라우저 캐시에 오래 남고, 화면이 쓴 것은 next-pwa 기본 runtimeCaching이 받은 뒤 보관한다.
// 규칙은 주소가 아니라 산출물 이름(static/…)과 맞춰 본다.
export const precacheExclude = [/^static\//, /\.map$/, /^manifest.*\.js$/];

export default withBundleAnalyzer(withPWA({
  dest: "public",
  cacheOnFrontEndNav: false,
  aggressiveFrontEndNavCaching: false,
  // 연결이 돌아와도 화면을 새로 열지 않는다. 쓰던 후기·배송지와 열린 결제창이 사라지지 않게 하고, 연결 상태는 OfflineNotice가 알린다.
  reloadOnOnline: false,
  disable: process.env.NODE_ENV === "development",
  // 위 NetworkOnly 규칙을 앞에 두고, 정적 자산 등 나머지 기본 규칙은 그대로 유지한다
  extendDefaultRuntimeCaching: true,
  // 공유 미리보기 그림은 카카오톡·검색엔진이 읽는 파일이라 설치 때 받아 둘 필요가 없다.
  // 글꼴은 화면이 /_next/static의 것을 쓰고, 라이선스 전문은 화면이 읽지 않는다.
  publicExcludes: ["!noprecache/**/*", "!og-default.png", "!fonts/**/*"],
  workboxOptions: {
    exclude: precacheExclude,
    runtimeCaching: networkOnlyRuntimeCaching,
  },
})(nextConfig));
