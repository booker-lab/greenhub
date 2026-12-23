// 가짜 로그인 세션 쿠키 — 운영 빌드 촬영(shots.mjs)과 휴대폰 미리보기 로그인 주소(mock-api.mjs)가 함께 쓴다.
// 앱의 jwt 콜백이 로그인 직후 만드는 토큰과 같은 모양을 start.mjs가 만든 AUTH_SECRET으로 암호화한다. 앱은 이후
// 요청마다 가짜 API /auth/session으로 다시 검증한다(revalidateSessionToken). 필드는 세 앱 jwt 콜백의 합집합이다
// (쓰지 않는 필드는 앱이 무시한다).
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** http 주소라 쿠키 이름에 __Secure- 접두사가 붙지 않는다. Auth.js는 쿠키 이름을 암호화 salt로 쓴다. */
export const SESSION_COOKIE = 'authjs.session-token';

/** 세션 쿠키 값. appDir의 앱이 쓰는 next-auth와 같은 설치본으로 만든다(새 의존성 없음). */
export async function forgeSessionValue({ appDir, user, secret, maxAge = 60 * 60 }) {
  const jwtModule = createRequire(path.join(appDir, 'package.json')).resolve('next-auth/jwt');
  const { encode } = await import(pathToFileURL(jwtModule).href);
  return encode({
    token: {
      name: user.name,
      email: user.email,
      sub: user.id,
      id: user.id,
      role: user.role,
      storeId: user.storeId,
      accessToken: 'mock-access-token',
      refreshToken: 'mock-refresh-token',
      accessTokenExpires: Date.now() + 55 * 60 * 1000,
    },
    secret,
    salt: SESSION_COOKIE,
    maxAge,
  });
}
