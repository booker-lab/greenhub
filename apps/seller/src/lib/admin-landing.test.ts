import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  isAdminPath,
  isPureAdmin,
  kakaoCallbackUrl,
  postLoginPath,
  SELLER_HOME_PATH,
  shouldContinueAfterLogin,
} from './admin-landing';

describe('순수 관리자 판정과 로그인 뒤 경로', () => {
  it('가게 없는 관리자만 순수 관리자다', () => {
    expect(isPureAdmin({ role: 'admin' })).toBe(true);
    expect(isPureAdmin({ role: 'admin', storeId: null })).toBe(true);
    expect(isPureAdmin({ role: 'admin', storeId: 'store-1' })).toBe(false);
    expect(isPureAdmin({ role: 'seller' })).toBe(false);
    expect(isPureAdmin(null)).toBe(false);
  });

  it('순수 관리자는 관리자 콘솔로, 겸직·판매자는 "오늘"로', () => {
    expect(postLoginPath({ role: 'admin' })).toBe('/admin/stores');
    expect(postLoginPath({ role: 'admin', storeId: 'store-1' })).toBe('/');
    expect(postLoginPath({ role: 'seller', storeId: 'store-1' })).toBe('/');
    expect(postLoginPath(undefined)).toBe('/');
  });

  it('/admin과 그 아래만 관리자 경로다', () => {
    expect(isAdminPath('/admin')).toBe(true);
    expect(isAdminPath('/admin/stores')).toBe(true);
    expect(isAdminPath('/administrator')).toBe(false);
    expect(isAdminPath('/orders')).toBe(false);
  });

  it('돌아갈 경로가 있으면 역할에 맞을 때만 쓴다', () => {
    const seller = { role: 'seller', storeId: 'store-1' };
    const pureAdmin = { role: 'admin' };
    const dual = { role: 'admin', storeId: 'store-1' };

    expect(postLoginPath(seller, '/orders/abc?tab=memo')).toBe('/orders/abc?tab=memo');
    // 판매자가 관리자 경로를 돌아갈 곳으로 가져도 판매자 홈으로 간다.
    expect(postLoginPath(seller, '/admin/stores')).toBe('/');
    expect(postLoginPath(seller, '/admin')).toBe('/');
    expect(postLoginPath({ role: 'seller' }, '/admin/stores')).toBe('/');
    expect(postLoginPath(undefined, '/admin/stores')).toBe('/');

    // 순수 관리자는 관리자 경로만 받고 그 밖에는 관리자 콘솔로 간다.
    expect(postLoginPath(pureAdmin, '/admin/partner-inquiries?page=2')).toBe(
      '/admin/partner-inquiries?page=2',
    );
    expect(postLoginPath(pureAdmin, '/orders/abc')).toBe('/admin/stores');

    // 겸직 계정은 판매자·관리자 경로 모두 그대로 쓴다.
    expect(postLoginPath(dual, '/orders/abc')).toBe('/orders/abc');
    expect(postLoginPath(dual, '/admin/stores')).toBe('/admin/stores');

    // 검증을 통과하지 못한 값은 버리고 기본 경로로 간다.
    for (const bad of ['//evil.example', 'https://evil.example', '/login', '/api/auth/signout']) {
      expect(postLoginPath(seller, bad)).toBe('/');
      expect(postLoginPath(pureAdmin, bad)).toBe('/admin/stores');
    }
    expect(postLoginPath(seller, null)).toBe('/');
  });

  it('카카오 로그인은 돌아갈 경로가 있으면 로그인 화면을 거쳐 역할을 확인한다', () => {
    expect(kakaoCallbackUrl('/orders/abc?tab=memo')).toBe(
      '/login?callbackUrl=%2Forders%2Fabc%3Ftab%3Dmemo&postLogin=1',
    );
    expect(kakaoCallbackUrl('/admin/stores')).toBe(
      '/login?callbackUrl=%2Fadmin%2Fstores&postLogin=1',
    );
    expect(kakaoCallbackUrl(null)).toBe('/');
    expect(kakaoCallbackUrl('//evil.example')).toBe('/');
    expect(kakaoCallbackUrl('/login')).toBe('/');
  });
});

describe('로그인 화면이 열자마자 세션을 확인할지', () => {
  it('카카오에서 돌아온 표시(postLogin=1)가 있을 때만 확인한다', () => {
    expect(shouldContinueAfterLogin('1')).toBe(true);
  });

  it('로그아웃·계정 정지로 열린 로그인 화면(표시 없음·다른 값)에서는 세션을 조회하지 않는다', () => {
    expect(shouldContinueAfterLogin(undefined)).toBe(false);
    expect(shouldContinueAfterLogin('')).toBe(false);
    expect(shouldContinueAfterLogin('true')).toBe(false);
    expect(shouldContinueAfterLogin(['1'])).toBe(false);
  });
});

describe('첫 화면은 "오늘"이다(work-app-convenience-plan.md Q60)', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

  it('설치한 앱도 "오늘"로 열고, 이미 설치한 앱과 같은 앱으로 남는다', () => {
    const manifest = JSON.parse(read('../../public/manifest.json'));
    expect(manifest.start_url).toBe(SELLER_HOME_PATH);
    // id가 없으면 브라우저가 start_url을 앱 신분으로 쓴다. 옛 start_url을 id로 남겨야 다른 앱이 되지 않는다.
    expect(manifest.id).toBe('/orders');
  });

  it('가게를 등록한 뒤에도 "오늘"로 간다', () => {
    expect(read('../app/onboarding/page.tsx')).toMatch(
      /window\.location\.assign\(SELLER_HOME_PATH\)/,
    );
  });
});
