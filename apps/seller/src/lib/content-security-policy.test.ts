import { describe, expect, it } from 'vitest';
import { buildContentSecurityPolicy, firebaseAuthFrameOrigin } from './content-security-policy';

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(';').map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

const production = directives(
  buildContentSecurityPolicy({
    nonce: 'abc123==',
    nodeEnv: 'production',
    apiUrl: 'https://api.example.test/v1',
  }),
);

describe('판매자 앱 CSP 정책', () => {
  it('스크립트는 요청 nonce·화면 모드 스크립트 해시와 strict-dynamic으로만 허용하고 운영에서는 eval을 넣지 않는다', () => {
    expect(production.get('script-src')).toEqual([
      "'self'",
      "'nonce-abc123=='",
      "'sha256-vetTXFXcSiwJzoxthExAUb93WNz5Evs5Oe67fhsMztk='",
      "'strict-dynamic'",
    ]);
    expect(production.get('default-src')).toEqual(["'self'"]);
  });

  it('개발 모드에서만 unsafe-eval과 Firebase 에뮬레이터 연결을 허용한다', () => {
    const development = directives(
      buildContentSecurityPolicy({ nonce: 'n', nodeEnv: 'development', apiUrl: undefined }),
    );
    expect(development.get('script-src')).toContain("'unsafe-eval'");
    expect(development.get('connect-src')).toEqual(
      expect.arrayContaining([
        'http://localhost:3000',
        'http://127.0.0.1:8080',
        'http://127.0.0.1:9099',
        'http://127.0.0.1:9199',
      ]),
    );
    expect(production.get('connect-src')).not.toContain('http://127.0.0.1:8080');
  });

  it('연결은 자기 출처, API origin, 쓰는 Firebase 엔드포인트만 허용한다', () => {
    expect(production.get('connect-src')).toEqual([
      "'self'",
      'https://api.example.test',
      'https://firestore.googleapis.com',
      'https://identitytoolkit.googleapis.com',
      'https://securetoken.googleapis.com',
      'https://firebasestorage.googleapis.com',
    ]);
  });

  it('이미지·스타일·글꼴·워커·매니페스트·프레임 지시어를 둔다', () => {
    expect(production.get('img-src')).toEqual([
      "'self'",
      'data:',
      'blob:',
      'https://firebasestorage.googleapis.com',
      'https://storage.googleapis.com',
    ]);
    expect(production.get('style-src')).toEqual(["'self'", "'unsafe-inline'"]);
    expect(production.get('font-src')).toEqual(["'self'", 'data:']);
    expect(production.get('worker-src')).toEqual(["'self'", 'blob:']);
    expect(production.get('manifest-src')).toEqual(["'self'"]);
    expect(production.get('frame-src')).toEqual(['https://greenlove.co.kr']);
    expect(production.get('object-src')).toEqual(["'none'"]);
    expect(production.get('base-uri')).toEqual(["'self'"]);
    expect(production.get('frame-ancestors')).toEqual(["'self'"]);
    expect(production.get('form-action')).toEqual(["'self'"]);
  });

  it('위반 보고를 /api/csp-report로 보낸다', () => {
    expect(production.get('report-uri')).toEqual(['/api/csp-report']);
    expect(production.has('report-to')).toBe(false);
  });
});

describe('판매자 앱 CSP 프레임 출처', () => {
  // 운영 주문 화면에서 Firebase Auth 인증 iframe이 frame-src 위반으로 보고됐다(2026-12-05 BACKLOG CSP-ENFORCE).
  it('Firebase 인증 도메인과 손님 앱 미리보기 출처의 iframe만 허용한다', () => {
    const withAuth = directives(
      buildContentSecurityPolicy({
        nonce: 'n',
        nodeEnv: 'production',
        apiUrl: 'https://api.example.test',
        firebaseAuthDomain: 'green-e4fe3.firebaseapp.com',
      }),
    );
    expect(withAuth.get('frame-src')).toEqual([
      'https://green-e4fe3.firebaseapp.com',
      'https://greenlove.co.kr',
    ]);
  });

  it('손님 앱 출처는 화면 확인 도구의 로컬 주소로만 바뀐다', () => {
    const frameSrc = (consumerAppOrigin: string) =>
      directives(
        buildContentSecurityPolicy({ nonce: 'n', nodeEnv: 'development', consumerAppOrigin }),
      ).get('frame-src');
    expect(frameSrc('http://127.0.0.1:3201')).toEqual(['http://127.0.0.1:3201']);
    expect(frameSrc('https://evil.test')).toEqual(['https://greenlove.co.kr']);
  });

  it('호스트 이름 모양이 아닌 값은 넣지 않는다', () => {
    for (const value of [
      undefined,
      '',
      '  ',
      'https://evil.test',
      'a b.test',
      'localhost',
      "x.test'; script-src *",
    ]) {
      expect(firebaseAuthFrameOrigin(value)).toBeNull();
    }
    expect(firebaseAuthFrameOrigin(' Green-E4FE3.firebaseapp.com ')).toBe(
      'https://green-e4fe3.firebaseapp.com',
    );
  });
});
