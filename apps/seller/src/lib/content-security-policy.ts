/**
 * 판매자 앱 Content-Security-Policy 정책(강제, 2026-12-05 BACKLOG CSP-ENFORCE).
 *
 * proxy가 요청마다 nonce를 만들어 이 정책을 화면 문서 응답의 `Content-Security-Policy`로 보낸다.
 * 위반은 막히고 `/api/csp-report`로도 보고된다. 문서가 아닌 응답(API·정적 파일)은 next.config.ts의
 * 강제 CSP(object-src·base-uri·frame-ancestors·form-action)를 받는다.
 *
 * 지시어 공통 틀은 packages/shared/src/content-security-policy.ts가 만들고, 이 파일은
 * 이 앱이 실제로 불러오는 출처 목록과 frame-src·form-action 차이만 정한다.
 * - API: NEXT_PUBLIC_API_URL(lib/api-base-url.ts와 같은 값)
 * - Firebase: lib/firebase.ts(Firestore 구독, Auth 커스텀 토큰 로그인·토큰 갱신, Storage 업로드)
 * - 이미지: 상품·배너·로고 사진(Firebase Storage 다운로드 URL, GCS URL)
 * - 로컬 개발(NODE_ENV=development): Firebase 에뮬레이터(lib/firebase.ts의 고정 주소)
 * - 프레임: Firebase Auth 인증 iframe(NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN)과 상세페이지 화면의 손님 앱 미리보기만.
 */

import {
  type AppContentSecurityPolicy,
  buildContentSecurityPolicy as buildPolicy,
  COLOR_SCHEME_SCRIPT_CSP_HASH,
  type ContentSecurityPolicyInput,
} from '@greenhub/shared';

import { resolveConsumerAppOrigin } from './consumer-preview';

export { CSP_REPORT_PATH, createCspNonce } from '@greenhub/shared';

const IMAGE_ORIGINS = ['https://firebasestorage.googleapis.com', 'https://storage.googleapis.com'];

const CONNECT_ORIGINS = [
  'https://firestore.googleapis.com',
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://firebasestorage.googleapis.com',
];

// lib/firebase.ts의 로컬 에뮬레이터(Firestore·Auth·Storage). 개발 모드에서만 허용한다.
const DEVELOPMENT_CONNECT_ORIGINS = [
  'http://127.0.0.1:8080',
  'http://127.0.0.1:9099',
  'http://127.0.0.1:9199',
];

const SELLER_POLICY: AppContentSecurityPolicy = {
  imageOrigins: IMAGE_ORIGINS,
  connectOrigins: CONNECT_ORIGINS,
  developmentConnectOrigins: DEVELOPMENT_CONNECT_ORIGINS,
  formActionSelf: true,
  // 루트 layout <head>의 화면 모드 인라인 스크립트(다크 모드 D5-b, @greenhub/shared color-scheme.ts).
  inlineScriptHashes: [COLOR_SCHEME_SCRIPT_CSP_HASH],
};

/**
 * Firebase Auth가 띄우는 인증 iframe(`https://<authDomain>/__/auth/iframe`)의 출처. 운영 주문 화면에서
 * frame-src 위반으로 보고됐다(2026-12-05). 호스트 이름 모양이 아니면 넣지 않는다(지어내지 않는다).
 */
export function firebaseAuthFrameOrigin(authDomain: string | undefined): string | null {
  const host = authDomain?.trim().toLowerCase();
  if (!host || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  return `https://${host}`;
}

export function buildContentSecurityPolicy(
  input: ContentSecurityPolicyInput & { firebaseAuthDomain?: string; consumerAppOrigin?: string },
): string {
  const { firebaseAuthDomain, consumerAppOrigin, ...policyInput } = input;
  const authFrameOrigin = firebaseAuthFrameOrigin(firebaseAuthDomain);
  return buildPolicy(
    {
      ...SELLER_POLICY,
      frameOrigins: [
        ...(authFrameOrigin ? [authFrameOrigin] : []),
        resolveConsumerAppOrigin(consumerAppOrigin),
      ],
    },
    policyInput,
  );
}
