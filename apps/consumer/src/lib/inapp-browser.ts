import type { OrderAcquisitionSnapshot } from '@greenhub/shared';

/**
 * 다른 앱(인스타그램 등) 안에서 열린 화면인지 가르고, 바깥 브라우저로 여는 주소를 만든다(2026-12-25 사용자 결정 Q114).
 *
 * 안드로이드 앱 안 브라우저는 다른 앱을 부르는 주소를 처리하지 못해, 카카오 로그인 화면에 "카카오톡으로 로그인"이
 * 나오지 않고 비밀번호 칸만 나온다. 이름표(User-Agent) 비교로 확인했고 실제 휴대폰에서는 확인하지 못했다.
 */
export type InAppBrowserKind = 'android-inapp' | 'ios-inapp' | 'kakaotalk' | 'browser';

export interface InAppBrowserInput {
  userAgent: string;
  /** 홈 화면에 설치한 앱(PWA·TWA)으로 열렸는지. */
  standalone: boolean;
}

// 네이버 앱은 앱 안에서도 다른 앱을 부를 수 있어 보통 브라우저로 본다. 이름표에 `; wv`가 있어 먼저 뺀다.
const KNOWN_BROWSER = /NAVER\(|SamsungBrowser\/|EdgA\/|OPR\/|Firefox\/|FxiOS\/|CriOS\/|EdgiOS\//;
const KNOWN_APP = /Instagram|FBAN|FBAV|FB_IAB|Barcelona|KAKAOSTORY|(?:^|\s)Line\//;

/** 모르는 것은 보통 브라우저로 본다. */
export function detectInAppBrowser({ userAgent, standalone }: InAppBrowserInput): InAppBrowserKind {
  const android = /Android/.test(userAgent);
  const ios = /iPhone|iPad|iPod/.test(userAgent);
  if (standalone || (!android && !ios)) return 'browser';
  if (/KAKAOTALK/i.test(userAgent)) return 'kakaotalk';
  if (KNOWN_BROWSER.test(userAgent)) return 'browser';
  if (android) {
    return /; wv\)/.test(userAgent) || KNOWN_APP.test(userAgent) ? 'android-inapp' : 'browser';
  }
  // 아이폰의 브라우저는 모두 이름표에 Safari/가 있다. 앱 안 화면(WKWebView)의 기본 이름표에는 없다.
  return !/Safari\//.test(userAgent) || KNOWN_APP.test(userAgent) ? 'ios-inapp' : 'browser';
}

/**
 * 바깥 브라우저에서 열 주소. 지금 주소(href)에 저장된 온 곳을 붙인다. 온 곳은 탭 저장소에만 있어 옮겨지지 않기 때문이다.
 * http(s)가 아니면 null이다. callbackUrl은 값 그대로 두며, 새로 열린 로그인 화면이 다시 같은 출처로 좁힌다.
 */
export function buildExternalOpenUrl(
  href: string,
  acquisition: OrderAcquisitionSnapshot | null,
): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    return null;
  }
  url.hash = '';
  // 이 브라우저에서 났던 로그인 실패·만료 안내가 새 브라우저의 첫 화면에 나오지 않게 한다.
  if (url.pathname === '/login') {
    url.searchParams.delete('error');
    url.searchParams.delete('reason');
  }
  if (acquisition) {
    const tags = {
      utm_source: acquisition.source,
      utm_campaign: acquisition.campaign,
      utm_content: acquisition.content,
    };
    for (const [key, value] of Object.entries(tags)) {
      url.searchParams.delete(key);
      if (value) url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

/**
 * 안드로이드 크롬으로 여는 주소. 인스타그램은 호스트·경로를 뺀 `intent:`를 오류로 처리하므로 모두 적는다.
 * url은 buildExternalOpenUrl의 결과(해시 없음)여야 한다.
 */
export function buildChromeIntentUrl(url: string): string {
  const { protocol, host, pathname, search } = new URL(url);
  return [
    `intent://${host}${pathname}${search}#Intent`,
    `scheme=${protocol.slice(0, -1)}`,
    'package=com.android.chrome',
    `S.browser_fallback_url=${encodeURIComponent(url)}`,
    'end',
  ].join(';');
}

/** 카카오톡 안에서 기기의 기본 브라우저로 여는 주소. */
export function buildKakaoTalkExternalUrl(url: string): string {
  return `kakaotalk://web/openExternal?url=${encodeURIComponent(url)}`;
}

const BAR_CLOSED_STORAGE_KEY = 'greenhub_inapp_bar_closed';

type BarStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** 첫 화면 띠를 이번 방문(탭)에서 닫았는지. */
export function isInAppBarClosed(storage: BarStorage | null = browserSessionStorage()): boolean {
  try {
    return storage?.getItem(BAR_CLOSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberInAppBarClosed(storage: BarStorage | null = browserSessionStorage()): void {
  try {
    storage?.setItem(BAR_CLOSED_STORAGE_KEY, '1');
  } catch {
    // 저장소가 막혀도 지금 화면에서는 닫힌다.
  }
}

function browserSessionStorage(): BarStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
