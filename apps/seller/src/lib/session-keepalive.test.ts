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
    expect(source).toMatch(
      /probedAccessToken\(\(await getSession\(\{ broadcast: false \}\)\)\?\.user\)/,
    );
    expect(source).toMatch(/refreshOverdue: refreshOverdueRef\.current/);
    expect(source).toMatch(/isHidden: \(\) => document\.visibilityState === 'hidden'/);
    expect(source).toMatch(/addEventListener\('visibilitychange'/);
    expect(source).toMatch(/removeEventListener\('visibilitychange'/);
    expect(source).toMatch(/if \(document\.visibilityState === 'visible'\) onVisible\(\);/);
    expect(source).toMatch(/return stop;/);
  });

  it('세션은 갱신할 때가 지났는지를 서버 시각으로 싣는다', () => {
    const authSource = readFileSync(new URL('../auth.ts', import.meta.url), 'utf8');
    expect(authSource).toMatch(
      /if \(isAccessTokenRefreshOverdue\(token\.accessTokenExpires, Date\.now\(\)\)\) \{\s*session\.user\.refreshOverdue = true;/,
    );
  });
});
