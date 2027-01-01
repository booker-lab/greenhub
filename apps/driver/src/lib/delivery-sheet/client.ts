'use client';

/** 배송표의 화면용 훅: 받아 둔 배송표 읽기, 배송 목록을 읽은 뒤 베끼기, 로그인 확인. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { apiRead } from '@/lib/api';
import {
  changeSheet,
  clearDeliverySheet,
  getSheetStore,
  notifySheetChanged,
  subscribeSheet,
} from './browser';
import { DELIVERY_SHEET_ENABLED, OFFLINE_SHEET_PATH } from './offline-path';
import {
  type DeliverySheet,
  isSheetExpired,
  SHEET_MAX_AGE_MS,
  type SheetListOrder,
  sheetForLogins,
} from './policy';
import type { SheetTicket } from './store';
import { confirmLogin, receiveSheetList } from './sync';

/** 번호를 이만큼 기다려도 받지 못하면(저장소가 멈춤) 화면은 그대로 서버를 읽고, 그 답은 배송표에 베끼지 않는다. */
const BEGIN_TIMEOUT_MS = 500;

/** 배송 목록을 요청하기 전에 받는 번호. 그 답으로 배송표를 베낄 때 함께 넘긴다. 받지 못하면 null. */
export function beginSheetCopy(): Promise<SheetTicket | null> {
  const sheet = DELIVERY_SHEET_ENABLED ? getSheetStore() : null;
  if (!sheet) return Promise.resolve(null);
  return Promise.race([
    sheet.begin().catch(() => null),
    new Promise<null>((resolve) => setTimeout(resolve, BEGIN_TIMEOUT_MS, null)),
  ]);
}

/**
 * 서버가 알려 준 지금 로그인. 기사 ID, 로그인 없음(null), 확인하지 못함(undefined)이다. 화면 세션(useSession)은 신호가
 * 없을 때도 비로그인으로 바뀌므로, 배송표를 지울지는 이 값으로만 정한다.
 */
async function readServerUserId(timeoutMs = 15_000): Promise<string | null | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { signal } = controller;
    const response = await fetch('/api/auth/session', { cache: 'no-store', signal });
    if (!response.ok) return undefined;
    const session = (await response.json()) as {
      user?: { id?: unknown; tokenError?: unknown };
    } | null;
    // tokenError는 로그인이 끝난 세션이다(앱도 이 값을 보면 로그아웃시킨다).
    const userId = session?.user?.tokenError ? null : session?.user?.id;
    return typeof userId === 'string' ? userId : null;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** 서버에 지금 로그인을 묻고, 배송표의 기사와 다르면 지운다. 확인하지 못했으면(undefined) 그대로 둔다. */
export async function confirmSheetOwner(timeoutMs?: number): Promise<string | null | undefined> {
  let answer: ReturnType<typeof readServerUserId> | undefined;
  const ask = () => {
    answer ??= readServerUserId(timeoutMs);
    return answer;
  };
  // 저장소가 멈췄어도 로그인은 알려 준다.
  if (await beginSheetCopy()) await changeSheet((sheet) => confirmLogin(sheet, ask));
  return ask();
}

/**
 * 앱을 열거나 돌아올 때, 지울 때가 된 배송표를 지운다. 배송표를 끈 판에서는 남아 있는 것을 지운다. userId는 화면의
 * 로그인이다. 지울 것이 없고 서버가 마지막으로 알려 준 로그인과 같으면 다시 묻지 않는다.
 */
export async function tidyDeliverySheet(userId: string | null): Promise<void> {
  try {
    const sheet = getSheetStore();
    if (!sheet) return;
    // 묻기 전에 12시간이 지난 것부터 지운다.
    const empty = await sheet.isEmpty();
    if (!DELIVERY_SHEET_ENABLED) {
      if (!empty) await clearDeliverySheet();
    } else if (!empty || (await sheet.login()) !== userId) await confirmSheetOwner();
  } catch {
    // 지우지 못한 것은 다음에 읽을 때 먼저 지운다.
  }
}

export type DeliverySheetState = {
  status: 'loading' | 'unavailable' | 'ready';
  /** 없으면 null: 받지 않았거나 지웠거나, 이 로그인의 것이 아니다. */
  sheet: DeliverySheet | null;
};

/**
 * 받아 둔 배송표. logins는 화면의 로그인과 서버가 확인한 로그인이다(sheetForLogins). 하나라도 배송표의 기사와 다르면
 * 그리는 순간부터 돌려주지 않는다. 켜 둔 화면도 12시간이 되는 시각에, 다른 앱에서 돌아오면 바로 지운다.
 */
export function useDeliverySheet(...logins: (string | null | undefined)[]): DeliverySheetState {
  const [state, setState] = useState<DeliverySheetState>({ status: 'loading', sheet: null });
  useEffect(() => {
    const store = DELIVERY_SHEET_ENABLED ? getSheetStore() : null;
    if (!store) {
      setState({ status: 'unavailable', sheet: null });
      return;
    }
    let active = true;
    let sequence = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      sequence += 1;
      const current = sequence;
      store.read().then(
        (sheet) => {
          if (!active || current !== sequence) return;
          setState({ status: 'ready', sheet });
          clearTimeout(timer);
          if (sheet) timer = setTimeout(load, sheet.receivedAt + SHEET_MAX_AGE_MS - Date.now());
        },
        () => {
          if (active && current === sequence) setState({ status: 'unavailable', sheet: null });
        },
      );
    };
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      // 저장소를 다시 읽는 동안에도 시간이 지난 배송표를 보이지 않는다.
      flushSync(() =>
        setState((view) =>
          view.sheet && isSheetExpired(view.sheet.receivedAt, Date.now())
            ? { ...view, sheet: null }
            : view,
        ),
      );
      load();
    };
    load();
    const unsubscribe = subscribeSheet(load);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);
  return { status: state.status, sheet: sheetForLogins(state.sheet, logins) };
}

/** 신호가 없을 때 대신 보일 화면이 이 휴대폰에 있는가. 서비스 워커가 처음 설치될 때 받는다. */
async function isOfflineScreenReady(): Promise<boolean> {
  try {
    return Boolean(
      navigator.serviceWorker?.controller &&
        (await window.caches.match(OFFLINE_SHEET_PATH, { ignoreSearch: true })),
    );
  } catch {
    return false;
  }
}

async function readDetail(orderId: string, token: string): Promise<unknown> {
  try {
    const response = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export type DeliverySheetSync = {
  /** failed: 새로 베껴야 하는데 베끼지 못했다. */
  status: 'idle' | 'busy' | 'settled' | 'failed';
  /** 신호 없이 여는 화면까지 받아 두었는가. */
  offlineReady: boolean;
  /** 배송 목록을 새로 읽었다. ticket은 요청하기 전에 beginSheetCopy로 받은 번호, orders는 그 응답 전부다. */
  receive: (ticket: SheetTicket | null, orders: readonly SheetListOrder[]) => void;
  /** "다시 받기": 목록을 다시 읽고, 읽으면 사본과 같아도 새로 베낀다. */
  retry: () => void;
};

export function useDeliverySheetSync(args: {
  userId: string | undefined;
  token: string | undefined;
  /** 배송 목록을 읽는 중인가. */
  reading: boolean;
  reload: () => void;
}): DeliverySheetSync {
  const { reading } = args;
  const argsRef = useRef(args);
  argsRef.current = args;
  const [status, setStatus] = useState<DeliverySheetSync['status']>('idle');
  const [offlineReady, setOfflineReady] = useState(false);
  const [forced, setForced] = useState(false);
  const forcedRef = useRef(false);
  const runRef = useRef(0);

  const receive = useCallback<DeliverySheetSync['receive']>((ticket, orders) => {
    const { userId } = argsRef.current;
    const store = DELIVERY_SHEET_ENABLED ? getSheetStore() : null;
    if (!userId || !store) return;
    runRef.current += 1;
    const run = runRef.current;
    const isCurrent = () => run === runRef.current && argsRef.current.userId === userId;
    const force = forcedRef.current;
    forcedRef.current = false;
    setForced(false);
    setStatus('busy');
    receiveSheetList({
      store,
      userId,
      ticket,
      orders,
      force,
      readServerUserId,
      readDetail: (orderId) => readDetail(orderId, argsRef.current.token ?? ''),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      isCurrent,
      onChanged: notifySheetChanged,
    })
      .catch(() => false)
      .then((copied) => {
        if (isCurrent()) setStatus(copied ? 'settled' : 'failed');
      });
  }, []);

  const retry = useCallback(() => {
    forcedRef.current = true;
    setForced(true);
    argsRef.current.reload();
  }, []);

  // 앱을 처음 설치한 날에는 서비스 워커가 아직 받는 중일 수 있다. 받을 때까지 확인한다.
  const waiting = status !== 'idle' && !offlineReady;
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    const check = () => {
      void isOfflineScreenReady().then((ready) => {
        if (active && ready) setOfflineReady(true);
      });
    };
    check();
    const timer = setInterval(check, 3_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [waiting]);

  return { status: forced && reading ? 'busy' : status, offlineReady, receive, retry };
}
