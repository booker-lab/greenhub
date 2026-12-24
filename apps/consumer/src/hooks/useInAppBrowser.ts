'use client';

import { useSyncExternalStore } from 'react';
import { getAcquisitionSnapshot } from '@/lib/acquisition';
import {
  buildChromeIntentUrl,
  buildExternalOpenUrl,
  buildKakaoTalkExternalUrl,
  detectInAppBrowser,
  type InAppBrowserKind,
} from '@/lib/inapp-browser';

// 이름표는 화면이 떠 있는 동안 바뀌지 않는다.
function subscribe() {
  return () => {};
}

function getSnapshot(): InAppBrowserKind {
  const { standalone } = navigator as Navigator & { standalone?: boolean };
  return detectInAppBrowser({
    userAgent: navigator.userAgent,
    standalone: standalone === true || window.matchMedia('(display-mode: standalone)').matches,
  });
}

// 홈·상품 화면은 미리 만들어 CDN에 두므로 첫 HTML은 모두 보통 브라우저로 그리고, 마운트 뒤에 바꾼다.
function getServerSnapshot(): InAppBrowserKind {
  return 'browser';
}

export function useInAppBrowser(): InAppBrowserKind {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** 지금 화면을 바깥 브라우저에서 열 주소. 누른 때 부른다(그 사이 주소·온 곳이 바뀔 수 있다). */
export function currentExternalOpenUrl(): string | null {
  return buildExternalOpenUrl(window.location.href, getAcquisitionSnapshot());
}

/** 안드로이드 앱 안은 크롬으로, 카카오톡 안은 기본 브라우저로 지금 화면을 연다. */
export function openInOtherBrowser(kind: InAppBrowserKind): void {
  const url = currentExternalOpenUrl();
  if (!url) return;
  window.location.href =
    kind === 'kakaotalk' ? buildKakaoTalkExternalUrl(url) : buildChromeIntentUrl(url);
}
