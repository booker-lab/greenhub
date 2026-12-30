import type { NextConfig } from "next";
import withPWA from "@ducanh2912/next-pwa";
import bundleAnalyzer from "@next/bundle-analyzer";
import { DELIVERY_SHEET_ENABLED, OFFLINE_SHEET_PATH } from "./src/lib/delivery-sheet/offline-path";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
  openAnalyzer: false,
});

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // 카메라는 배송 사진 촬영에 쓰며 자기 출처만 허용한다. 경로별로 나누면 클라이언트 이동 시
  // 처음 문서의 정책이 유지되어 촬영 화면에서 getUserMedia가 막히므로 앱 전체에 같은 정책을 둔다.
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
];

// 화면 문서가 아닌 응답(API·Next 내부·확장자 있는 정적 파일)의 강제 CSP. 스크립트 출처는 제한하지 않는 지시어만 둔다.
// 카카오 로그인은 서버 액션 폼을 제출한 뒤 외부로 리다이렉트하므로 form-action은 두지 않는다.
// 화면 문서에는 걸지 않는다. Vercel은 응답 헤더를 렌더링 함수의 요청 헤더에도 덮어써서, 여기서 문서에
// Content-Security-Policy를 걸면 proxy가 요청 헤더로 넘긴 nonce 정책이 지워지고 Next가 스크립트에 nonce를
// 붙이지 못한다(2026-12-05 판매자 Preview /csp-probe 확인, BACKLOG CSP-ENFORCE). 문서의 CSP는 proxy가 nonce와 함께 단다.
const nonDocumentCspHeader = {
  key: 'Content-Security-Policy',
  value: "object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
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
    remotePatterns: firebaseStorageImagePatterns(),
  },
};

// 서비스워커가 API 응답(주소·전화 등 개인정보, 배송 상태)을 Cache Storage에 남기거나
// 전파가 약할 때 오래된 응답을 최신처럼 돌려주지 않도록 API·인증 요청은 NetworkOnly로 고정한다.
// runtimeCaching 함수는 sw.js로 직렬화되므로 외부 변수를 참조하지 않고, API origin은 빌드 시 RegExp로 굳힌다.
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

/** 로그인 검사 화면의 문서를 이만큼 기다려도 받지 못하면 신호가 없는 것과 같이 배송표를 대신 보인다. */
const DOCUMENT_TIMEOUT_SECONDS = 12;

const apiOriginPattern = new RegExp(`^${escapeRegExp(resolveApiOrigin())}/`);

// 로그인 검사 화면(/board·/map·/profile)의 문서.
// 문서를 받지 못하거나 신호가 약해 오래 오지 않으면 받아 둔 배송표 화면(fallbacks.document)을 대신 보인다.
// 기다리는 시간을 정할 수 있는 규칙이 NetworkFirst뿐이라 이것을 쓰되, 응답은 저장하지 않고(cacheWillUpdate) 저장된
// 것을 찾는 자리에서 늘 그 화면을 준다. self.fallback은 next-pwa가 sw.js에 넣는 함수다.
// 화면 안 이동(RSC)은 아래 규칙대로 기다리는 시간을 정하지 않는다. 끊으면 Next가 보던 화면을 버리고 문서를 새로 연다.
const documentRule = {
  urlPattern: ({
    sameOrigin,
    url,
    request,
  }: {
    sameOrigin: boolean;
    url: URL;
    request: Request;
  }) =>
    sameOrigin &&
    request.mode === 'navigate' &&
    /^\/(?:board|map|profile)(?:\/|$)/.test(url.pathname),
  handler: 'NetworkFirst' as const,
  options: {
    cacheName: 'driver-protected-documents-never-stored',
    networkTimeoutSeconds: DOCUMENT_TIMEOUT_SECONDS,
    plugins: [
      {
        // 서버가 오류 화면(5xx)을 주어도 받지 못한 것과 같이 배송표를 보인다. 화면 이동(document)에만 쓰는 규칙이다.
        fetchDidSucceed: async ({ response }: { response: Response }) => {
          if (response.status >= 500) throw new Error(`document ${response.status}`);
          return response;
        },
        cacheWillUpdate: async () => null,
        cachedResponseWillBeUsed: async ({ request }: { request: Request }) =>
          (self as unknown as { fallback: (request: Request) => Promise<Response> }).fallback(
            request,
          ),
      },
    ],
  },
};

export const networkOnlyRuntimeCaching = [
  // 배송 사진(손님 문 앞 사진)은 15분 서명 URL로 Storage에서 직접 받는다. 이 규칙이 없으면 기본
  // "cross-origin" NetworkFirst 규칙이 응답(불투명 응답 포함)을 1시간 Cache Storage에 남겨 로그아웃·
  // 다른 기사 로그인 뒤에도 기기에 남는다. 다른 출처 전체가 아니라 Storage 호스트(서명 URL의
  // storage.googleapis.com·버킷 하위 도메인, 다운로드 URL의 firebasestorage.googleapis.com)와
  // deliveryPhotos 경로를 가리키는 요청(/_next/image?url=… 포함)만 막는다. 카카오 프로필 사진 등
  // 다른 출처 정적 응답은 기본 규칙 그대로 둔다. worker/index.js가 같은 판정으로 남은 항목을 지운다.
  {
    urlPattern: ({ url }: { url: URL }) =>
      url.hostname === 'storage.googleapis.com' ||
      url.hostname.endsWith('.storage.googleapis.com') ||
      url.hostname === 'firebasestorage.googleapis.com' ||
      url.href.includes('deliveryPhotos'),
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'delivery-photos-network-only' },
  },
  // 드라이버 API 도메인 전체(/driver/orders, 상세, 인증 토큰 교환 등)
  {
    urlPattern: apiOriginPattern,
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'driver-api-network-only' },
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
  // 로그인 검사 화면(/board·/map·/profile)의 문서·RSC 응답에는 루트 layout이 넘긴 세션(API 토큰
  // 포함)이 실린다. 기본 "pages"·"pages-rsc" NetworkFirst 규칙이 이를 기기에 남기지 않게 한다.
  // 화면 문서는 아래 documentRule이 먼저 받는다.
  ...(DELIVERY_SHEET_ENABLED ? [documentRule] : []),
  {
    urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
      sameOrigin && /^\/(?:board|map|profile)(?:\/|$)/.test(url.pathname),
    handler: 'NetworkOnly' as const,
    options: { cacheName: 'driver-protected-pages-network-only' },
  },
];

// next-pwa 기본 precache 제외 규칙에 Pretendard 글자 범위 조각(92개, 약 3MB)을 더한다.
// 조각은 화면 글자에 필요한 것만 받으므로 서비스워커 설치 때 전부 미리 받지 않는다.
const precacheExclude = [
  /\/_next\/static\/.*(?<!\.p)\.woff2/,
  /\.map$/,
  /^manifest.*\.js$/,
  /PretendardVariable\.subset\.\d+\.[0-9a-f]+\.woff2$/,
];

export default withBundleAnalyzer(withPWA({
  dest: "public",
  cacheOnFrontEndNav: false,
  aggressiveFrontEndNavCaching: false,
  // 전파 복구 시 자동 새로고침이 진행 중인 사진 업로드를 끊지 않도록 끈다
  reloadOnOnline: false,
  disable: process.env.NODE_ENV === "development",
  // 위 NetworkOnly 규칙을 앞에 두고, 정적 자산 등 나머지 기본 규칙은 그대로 유지한다
  extendDefaultRuntimeCaching: true,
  // 첫 주소(/)는 /board로 보내기만 한다. 그 응답을 저장하면 신호가 없을 때 배송표 대신 빈 화면이 나온다.
  cacheStartUrl: false,
  dynamicStartUrl: false,
  ...(DELIVERY_SHEET_ENABLED && { fallbacks: { document: OFFLINE_SHEET_PATH } }),
  workboxOptions: {
    exclude: precacheExclude,
    runtimeCaching: networkOnlyRuntimeCaching,
  },
})(nextConfig));
