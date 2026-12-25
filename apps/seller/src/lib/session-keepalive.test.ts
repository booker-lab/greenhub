import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 세션 유지의 동작은 공용 packages/shared/src/session-keepalive.test.ts가 확인한다. 여기서는 판매자 앱의 연결만 본다.
describe('판매자 세션 유지 연결', () => {
  it('Providers가 인증 세션 동안 세션 유지를 켜고 refetchInterval은 쓰지 않는다', () => {
    const source = readFileSync(new URL('../app/providers.tsx', import.meta.url), 'utf8');
    expect(source).toMatch(/<SessionKeepAlive \/>/);
    expect(source).toMatch(/startSessionKeepAlive\(/);
    expect(source).toMatch(/status !== 'authenticated'/);
    expect(source).not.toMatch(/refetchInterval=/);
    // SessionProvider의 창 복귀 확인도 실패하면 세션을 지우므로 끈다. 복귀 확인은 세션 유지가 한다.
    expect(source).toMatch(/<SessionProvider session=\{session\} refetchOnWindowFocus=\{false\}>/);
    expect(source).toMatch(/probedAccessToken\(read\.session\.user\)/);
    expect(source).toMatch(/refreshOverdue: refreshOverdueRef\.current/);
    expect(source).toMatch(/isHidden: \(\) => document\.visibilityState === 'hidden'/);
    expect(source).toMatch(/addEventListener\('visibilitychange'/);
    expect(source).toMatch(/removeEventListener\('visibilitychange'/);
    expect(source).toMatch(/if \(document\.visibilityState === 'visible'\) onVisible\(\);/);
    expect(source).toMatch(/return stop;/);
  });

  it('확인이 정상으로 답했는데 세션이 없으면 거절 재확인과 같은 길로 로그아웃시킨다', () => {
    const source = readFileSync(new URL('../app/providers.tsx', import.meta.url), 'utf8');
    // 실패(네트워크 오류·5xx·시간 초과)와 섞이는 getSession()은 쓰지 않는다.
    expect(source).not.toMatch(/getSession\(/);
    expect(source).toMatch(
      /if \(read\.kind === 'empty'\) \{\s*void recheckSession\(updateRef\.current\);/,
    );
    expect(source).toMatch(/onRejected: \(\) => \{\s*void recheckSession\(updateRef\.current\);/);
    expect(source).toMatch(/signOut: \(\) => signOut\(\{ callbackUrl: '\/login' \}\)/);
  });

  it('세션은 갱신할 때가 지났는지를 서버 시각으로 싣는다', () => {
    const authSource = readFileSync(new URL('../auth.ts', import.meta.url), 'utf8');
    expect(authSource).toMatch(
      /if \(isAccessTokenRefreshOverdue\(token\.accessTokenExpires, Date\.now\(\)\)\) \{\s*session\.user\.refreshOverdue = true;/,
    );
  });
});
