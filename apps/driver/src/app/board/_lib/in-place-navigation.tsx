'use client';

/**
 * 배송 목록 → 주문 상세 → 촬영 화면을 서버 이동 없이 앱 안에서 여닫는다.
 *
 * 화면을 서버에서 받는 이동(Link·router.push)은 신호가 없으면 Next가 전체 이동으로 바꿔 앱 대신 브라우저 오류
 * 화면이 남는다. 그래서 목록 화면은 떠 있는 채로 주소 기록만 더하고(history.pushState) 이미 받은 화면을 그린다.
 * 무엇이 열렸는지는 주소의 해시로 읽는다(in-place-path.ts). 뒤로 가기로 하나씩 닫힌다.
 *
 * 지도·내 정보처럼 서버에서 받아야 하는 화면은 useAppRouter·AppLink로만 옮겨 간다. 신호가 없으면 이동하지 않고
 * 알려, 보던 목록과 주소가 남는다. 앱의 다른 파일은 next/link와 useRouter를 직접 쓰지 않는다
 * (driver-navigation-contract.test.mjs가 확인한다).
 */

import { isSafeApiPathSegment } from '@greenhub/shared';
import { toast } from '@greenhub/ui/components/toast';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  type ComponentProps,
  createContext,
  type MouseEvent,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { TOAST_WARNING } from '@/components/app-toaster';
import { listHrefFrom, readInPlaceParams } from './in-place-path';

const OFFLINE_NAVIGATION_MESSAGE = '신호가 없어 열지 못했어요. 신호가 잡히면 다시 눌러 주세요.';

const hashListeners = new Set<() => void>();

function notifyHashListeners() {
  for (const listener of hashListeners) listener();
}

function subscribeHash(listener: () => void): () => void {
  // 하단 탭처럼 Next가 주소를 바꾸는 이동은 Navigation API로 안다(없는 브라우저는 뒤로·앞으로만 듣는다).
  // Next는 화면을 반영하는 도중에 주소를 바꾸므로 그 처리가 끝난 뒤에 읽는다.
  const navigation = (window as { navigation?: EventTarget }).navigation;
  const deferred = () => queueMicrotask(listener);
  hashListeners.add(listener);
  window.addEventListener('popstate', listener);
  window.addEventListener('hashchange', listener);
  navigation?.addEventListener('currententrychange', deferred);
  return () => {
    hashListeners.delete(listener);
    window.removeEventListener('popstate', listener);
    window.removeEventListener('hashchange', listener);
    navigation?.removeEventListener('currententrychange', deferred);
  };
}

/** 앱 안에서 무엇을 열어 두었는지(주소의 해시). 서버는 해시를 모르므로 첫 그림은 아무것도 열지 않은 화면이다. */
export function useInPlaceParams(): URLSearchParams {
  const hash = useSyncExternalStore(
    subscribeHash,
    () => window.location.hash,
    () => '',
  );
  return useMemo(() => readInPlaceParams(hash), [hash]);
}

// 우리가 더한 기록이라는 표시. 이 표시가 있으면 바로 앞 기록은 이 앱의 부모 화면이다(새로고침해도 남는다).
// 부를 때마다 새 객체를 넘긴다. Next는 받은 객체에 내부 표시를 써 넣고, 그 표시가 있는 기록은 화면에 반영하지 않는다.
export function pushInPlace(href: string) {
  window.history.pushState({ greenhubInPlace: true }, '', href);
  notifyHashListeners();
}

/** 받아 둔 화면 안에서 주소만 바꾼다(배송 목록의 위쪽 탭 등). 서버에 묻지 않는다. */
export function replaceInPlace(href: string) {
  window.history.replaceState(null, '', href);
  notifyHashListeners();
}

/**
 * 앱 안에서 연 화면을 닫는다. 우리가 더한 기록이면 뒤로 가고, 아니면(해시가 붙은 주소로 바로 연 경우)
 * 주소만 부모 화면으로 바꾼다.
 */
export function closeInPlace(parentHref: string) {
  const state: unknown = window.history.state;
  if (typeof state === 'object' && state !== null && 'greenhubInPlace' in state) {
    window.history.back();
    return;
  }
  replaceInPlace(parentHref);
}

/** 목록 화면이 주는 "이 주문을 앱 안에서 열기". 목록 밖에서는 null이고 링크가 보통대로 이동한다. */
const OpenOrderContext = createContext<((orderId: string) => void) | null>(null);
export const OpenOrderProvider = OpenOrderContext.Provider;

/** 주문 링크의 onClick. 새 탭으로 열기 같은 누름은 링크에 맡긴다. */
export function useOpenOrderClick(): (event: MouseEvent, orderId: string) => void {
  const open = useContext(OpenOrderContext);
  return (event, orderId) => {
    if (!open || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!isSafeApiPathSegment(orderId)) return;
    event.preventDefault();
    open(orderId);
  };
}

/** 상세·촬영 화면이 목록 화면 안에서 열렸는가. 링크·새로고침으로 바로 연 서버 화면이면 false. */
const InsideListContext = createContext(false);
export const InsideListProvider = InsideListContext.Provider;

export function useInsideList(): boolean {
  return useContext(InsideListContext);
}

/** 신호가 없으면 알리고 true. 서버 화면으로 가는 이동은 이때 하지 않는다. */
function blockedOffline(): boolean {
  if (navigator.onLine !== false) return false;
  // 같은 id면 새로 쌓지 않고 떠 있는 알림을 갱신한다. 여러 번 눌러도 하나만 보여 위쪽 탭을 가리지 않는다.
  toast.add({
    id: 'offline-navigation',
    type: TOAST_WARNING,
    description: OFFLINE_NAVIGATION_MESSAGE,
  });
  return true;
}

/** 서버 화면으로 가는 이동. 신호가 없으면 이동하지 않고 알린다. push·replace는 이동했으면 true다. */
export function useAppRouter() {
  const router = useRouter();
  return useMemo(
    () => ({
      back: () => router.back(),
      push: (href: string): boolean => {
        if (blockedOffline()) return false;
        router.push(href);
        return true;
      },
      replace: (href: string): boolean => {
        if (blockedOffline()) return false;
        router.replace(href);
        return true;
      },
    }),
    [router],
  );
}

/** 서버 화면으로 가는 링크. 신호가 없으면 이동하지 않고 알린다. onClick이 앱 안에서 이미 열었으면 그대로 둔다. */
export function AppLink({ onClick, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && blockedOffline()) event.preventDefault();
      }}
    />
  );
}

/**
 * 상세·촬영 화면에서 목록으로 바꿔 보낸다. 목록 안에서 열렸으면 주소만 바꿔 신호가 없어도 돌아간다.
 * 바로 연 화면은 목록을 서버에서 받아야 하므로, 신호가 없으면 화면을 잃지 않게 이동하지 않고 알린다.
 */
export function useGoToList(): (href: string) => void {
  const router = useAppRouter();
  const insideList = useContext(InsideListContext);
  return useCallback(
    (href) => {
      if (insideList) replaceInPlace(listHrefFrom(window.location.href, href));
      else router.replace(href);
    },
    [insideList, router],
  );
}
