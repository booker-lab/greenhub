/**
 * 기사 앱 Content-Security-Policy 정책(강제, 2026-12-05 BACKLOG CSP-ENFORCE).
 *
 * proxy가 요청마다 nonce를 만들어 이 정책을 화면 문서 응답의 `Content-Security-Policy`로 보낸다.
 * 위반은 막히고 `/api/csp-report`로도 보고된다. 문서가 아닌 응답(API·정적 파일)은 next.config.ts의
 * 강제 CSP(object-src·base-uri·frame-ancestors)를 받는다.
 *
 * 지시어 공통 틀은 packages/shared/src/content-security-policy.ts가 만들고, 이 파일은
 * 이 앱이 실제로 불러오는 출처 목록과 frame-src·form-action 차이만 정한다.
 * - API: NEXT_PUBLIC_API_URL(lib/api-base-url.ts와 같은 값)
 * - Firebase: lib/firebase.ts(Auth 커스텀 토큰 로그인·토큰 갱신, 거점 사진 Storage 업로드).
 *   Firestore는 쓰지 않는다.
 * - 이미지: 사진 미리보기(blob:), Firebase Storage 다운로드 URL, GCS URL,
 *   카카오 프로필 사진(lib/profile-image.ts의 호스트, https만)
 * - 로컬 개발(NODE_ENV=development): Firebase 에뮬레이터(lib/firebase.ts의 고정 주소)
 * - 프레임: Firebase Auth 인증 iframe(NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN)만. 그 밖에 띄우는 외부 화면은 없다.
 *   카카오맵은 링크로 새 화면에서 연다.
 */

import {
  type AppContentSecurityPolicy,
  buildContentSecurityPolicy as buildPolicy,
  COLOR_SCHEME_SCRIPT_CSP_HASH,
  type ContentSecurityPolicyInput,
} from '@greenhub/shared';
import { KAKAO_PROFILE_IMAGE_HOSTS } from './profile-image';

export { CSP_REPORT_PATH, createCspNonce } from '@greenhub/shared';

const IMAGE_ORIGINS = [
  'https://firebasestorage.googleapis.com',
  'https://storage.googleapis.com',
  ...KAKAO_PROFILE_IMAGE_HOSTS.map((host) => `https://${host}`),
];

const CONNECT_ORIGINS = [
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://firebasestorage.googleapis.com',
];

// lib/firebase.ts의 로컬 에뮬레이터(Auth·Storage). 개발 모드에서만 허용한다.
const DEVELOPMENT_CONNECT_ORIGINS = ['http://127.0.0.1:9099', 'http://127.0.0.1:9199'];

const DRIVER_POLICY: AppContentSecurityPolicy = {
  imageOrigins: IMAGE_ORIGINS,
  connectOrigins: CONNECT_ORIGINS,
  developmentConnectOrigins: DEVELOPMENT_CONNECT_ORIGINS,
  // 카카오 로그인은 서버 액션 폼을 제출한 뒤 외부로 리다이렉트하므로 form-action은 두지 않는다.
  formActionSelf: false,
  // 루트 layout <head>의 화면 모드 인라인 스크립트(다크 모드 D5-b, @greenhub/shared color-scheme.ts).
  inlineScriptHashes: [COLOR_SCHEME_SCRIPT_CSP_HASH],
};

/**
 * Firebase Auth가 띄우는 인증 iframe(`https://<authDomain>/__/auth/iframe`)의 출처. 운영 로그인 화면에서
 * frame-src 위반으로 보고됐다(2026-12-05). 호스트 이름 모양이 아니면 넣지 않는다(지어내지 않는다).
 * 판매자 앱 lib/content-security-policy.ts와 같은 규칙이다.
 */
export function firebaseAuthFrameOrigin(authDomain: string | undefined): string | null {
  const host = authDomain?.trim().toLowerCase();
  if (!host || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  return `https://${host}`;
}

export function buildContentSecurityPolicy(
  input: ContentSecurityPolicyInput & { firebaseAuthDomain?: string },
): string {
  const { firebaseAuthDomain, ...policyInput } = input;
  const authFrameOrigin = firebaseAuthFrameOrigin(firebaseAuthDomain);
  return buildPolicy(
    authFrameOrigin ? { ...DRIVER_POLICY, frameOrigins: [authFrameOrigin] } : DRIVER_POLICY,
    policyInput,
  );
}
