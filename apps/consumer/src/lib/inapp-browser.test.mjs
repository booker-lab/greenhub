import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChromeIntentUrl,
  buildExternalOpenUrl,
  buildKakaoTalkExternalUrl,
  detectInAppBrowser,
  isInAppBarClosed,
  rememberInAppBarClosed,
} from './inapp-browser.ts';

const WEBVIEW =
  'Mozilla/5.0 (Linux; Android 15; SM-S921N Build/AP3A.240905.015.A2; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const detect = (userAgent, standalone = false) => detectInAppBrowser({ userAgent, standalone });

test('안드로이드 앱 안 브라우저를 가른다', () => {
  const cases = {
    webview: WEBVIEW,
    instagram: `${WEBVIEW} Instagram 385.0.0.0 Android (35/15; 480dpi; 1080x2340; samsung; SM-S921N; ko_KR)`,
    facebook: `${WEBVIEW} [FB_IAB/FB4A;FBAV/490.0.0.0;]`,
    // `; wv`가 빠진 이름표도 앱 이름이 있으면 앱 안으로 본다.
    instagramWithoutWv:
      'Mozilla/5.0 (Linux; Android 9; SM-G960N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 Instagram 300.0.0.0 Android',
  };
  for (const [name, ua] of Object.entries(cases)) assert.equal(detect(ua), 'android-inapp', name);
});

test('아이폰 앱 안 브라우저를 가른다', () => {
  const cases = {
    instagram: `${IPHONE} Mobile/22F76 Instagram 385.0.0.0 (iPhone16,1; iOS 18_5; ko_KR; ko; scale=3.00; 1179x2556; 750000000)`,
    instagramWithSafari: `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1 Instagram 385.0.0.0`,
    facebook: `${IPHONE} Mobile/22F76 [FBAN/FBIOS;FBAV/490.0.0.0;FBDV/iPhone16,1]`,
    // 앱 이름을 적지 않는 앱 안 화면은 Safari/ 표시가 없다.
    plainWebView: `${IPHONE} Mobile/15E148`,
  };
  for (const [name, ua] of Object.entries(cases)) assert.equal(detect(ua), 'ios-inapp', name);
});

test('카카오톡 안은 기기와 상관없이 카카오톡으로 가른다', () => {
  assert.equal(detect(`${WEBVIEW} KAKAOTALK/11.4.0 (INAPP)`), 'kakaotalk');
  assert.equal(detect(`${IPHONE} Mobile/15E148 KAKAOTALK/11.4.0 (INAPP)`), 'kakaotalk');
});

test('보통 브라우저·네이버 앱·모르는 이름표는 보통 브라우저로 본다', () => {
  const android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
  const cases = {
    androidChrome: `${android} Chrome/130.0.0.0 Mobile Safari/537.36`,
    samsungInternet: `${android} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`,
    androidEdge: `${android} Chrome/130.0.0.0 Mobile Safari/537.36 EdgA/130.0.0.0`,
    androidFirefox: 'Mozilla/5.0 (Android 15; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0',
    iphoneSafari: `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`,
    iphoneChrome: `${IPHONE} CriOS/130.0.6723.90 Mobile/15E148 Safari/604.1`,
    iphoneFirefox: `${IPHONE} FxiOS/132.0 Mobile/15E148 Safari/605.1.15`,
    naverAndroid: `${WEBVIEW.replace('Chrome/130.0.0.0', 'Chrome/130.0.0.0 Whale/1.0.0.0 Crosswalk/30.130.0.1')} NAVER(inapp; search; 1010; 12.8.1)`,
    naverIphone: `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1 NAVER(inapp; search; 2000; 12.8.1; 16PRO)`,
    naverIphoneWithoutSafari: `${IPHONE} Mobile/15E148 NAVER(inapp; search; 2000; 12.8.1; 16PRO)`,
    windowsChrome:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    macSafari:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
    empty: '',
    unknown: 'something-new/1.0',
  };
  for (const [name, ua] of Object.entries(cases)) assert.equal(detect(ua), 'browser', name);
});

test('홈 화면에 설치한 앱(PWA·TWA)은 보통 브라우저로 본다', () => {
  // 아이폰 홈 화면 앱은 이름표가 앱 안 화면과 같아 설치 여부로만 가를 수 있다.
  assert.equal(detect(`${IPHONE} Mobile/15E148`, true), 'browser');
  assert.equal(
    detect(
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
      true,
    ),
    'browser',
  );
});

const snapshot = (over = {}) => ({
  source: 'carrot',
  campaign: 'open',
  content: 'card1',
  landingUrl: null,
  capturedAt: '2026-12-25T00:00:00.000Z',
  ...over,
});

test('바깥에서 열 주소는 지금 주소에 저장된 온 곳을 붙인다', () => {
  assert.equal(
    buildExternalOpenUrl('https://greenlove.co.kr/login?callbackUrl=%2Fcart#top', snapshot()),
    'https://greenlove.co.kr/login?callbackUrl=%2Fcart&utm_source=carrot&utm_campaign=open&utm_content=card1',
  );
  // 온 곳 값을 정해 두지 않는다. 값 목록은 acquisition.ts가 정한다.
  const url = new URL(
    buildExternalOpenUrl(
      'https://greenlove.co.kr/products/p-1?round=r-1&utm_source=x&utm_campaign=old&utm_content=old',
      snapshot({ source: 'instagram', campaign: null, content: '당근_1' }),
    ),
  );
  assert.equal(url.pathname, '/products/p-1');
  assert.deepEqual(
    [...url.searchParams],
    [
      ['round', 'r-1'],
      ['utm_source', 'instagram'],
      ['utm_content', '당근_1'],
    ],
  );
});

test('온 곳이 없으면 주소를 그대로 두고, 로그인 화면의 지난 오류·만료 안내는 옮기지 않는다', () => {
  assert.equal(
    buildExternalOpenUrl('https://greenlove.co.kr/?utm_source=x', null),
    'https://greenlove.co.kr/?utm_source=x',
  );
  assert.equal(
    buildExternalOpenUrl(
      'https://greenlove.co.kr/login?error=AccessDenied&reason=expired&callbackUrl=%2Fcheckout',
      null,
    ),
    'https://greenlove.co.kr/login?callbackUrl=%2Fcheckout',
  );
});

test('http(s)가 아니거나 계정 정보가 든 주소는 열지 않는다', () => {
  for (const href of [
    'javascript:alert(1)',
    'intent://x/#Intent;end',
    'about:blank',
    'https://user:pw@greenlove.co.kr/',
    'not a url',
  ]) {
    assert.equal(buildExternalOpenUrl(href, snapshot()), null, href);
  }
});

test('다른 출처의 callbackUrl은 값으로만 남고 여는 곳을 바꾸지 못한다', () => {
  const open = buildExternalOpenUrl(
    'https://greenlove.co.kr/login?callbackUrl=https%3A%2F%2Fevil.example%2F%23Intent%3Bpackage%3Devil%3Bend',
    null,
  );
  assert.equal(new URL(open).origin, 'https://greenlove.co.kr');
  const intent = buildChromeIntentUrl(open);
  assert.ok(intent.startsWith('intent://greenlove.co.kr/login?'));
  assert.equal(intent.split('#Intent;').length, 2);
  assert.equal(intent.match(/package=/g).length, 1);
});

test('크롬 intent 주소는 호스트·경로를 모두 적고 못 열 때 돌아올 주소를 싣는다', () => {
  const url = 'https://greenlove.co.kr/login?callbackUrl=%2Fcart&utm_source=carrot';
  assert.equal(
    buildChromeIntentUrl(url),
    `intent://greenlove.co.kr/login?callbackUrl=%2Fcart&utm_source=carrot#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`,
  );
  assert.ok(buildChromeIntentUrl('https://greenlove.co.kr/').startsWith('intent://greenlove.co.kr/#Intent;'));
  assert.ok(buildChromeIntentUrl('http://localhost:3001/').includes('scheme=http;'));
});

test('카카오톡 안에서는 바깥 브라우저로 여는 주소를 만든다', () => {
  const url = 'https://greenlove.co.kr/login?callbackUrl=%2Fcart';
  assert.equal(
    buildKakaoTalkExternalUrl(url),
    `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`,
  );
});

test('안내를 닫으면 그 방문 동안 기억하고, 저장소가 막혀도 던지지 않는다', () => {
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.equal(isInAppBarClosed(storage), false);
  rememberInAppBarClosed(storage);
  assert.equal(isInAppBarClosed(storage), true);

  const denied = {
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('denied');
    },
  };
  assert.equal(isInAppBarClosed(denied), false);
  assert.doesNotThrow(() => rememberInAppBarClosed(denied));
  assert.equal(isInAppBarClosed(null), false);
});
