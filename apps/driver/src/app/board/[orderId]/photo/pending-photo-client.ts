'use client';

/**
 * 사진 업로드 대기열의 브라우저 연결: IndexedDB 저장소·실행기 하나·화면 갱신 알림·화면용 훅.
 *
 * - 휴대폰 저장소를 쓸 수 없으면(IndexedDB 없음·차단·가득 참) 새 사진은 앱 메모리에만 두고 같은 실행기로
 *   보낸다. 화면은 앱을 닫지 말라고 알린다(isPendingPhotoMemoryOnly).
 * - Service Worker·Background Sync는 쓰지 않는다(iOS에 SyncManager가 없고, 토큰을 SW·IDB에 두지 않는다).
 *   실행은 앱이 열려 있는 동안 PendingPhotoUploader가 맡고, 토큰은 실행마다 getSession()으로 새로 받는다.
 */

import { isSafeApiPathSegment } from '@greenhub/shared';
import { toast } from '@greenhub/ui/components/toast';
import { getSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { TOAST_WARNING } from '@/components/app-toaster';
import { apiFetch, apiRead } from '@/lib/api';
import { markSheetPhoto } from '@/lib/delivery-sheet/browser';
import { probedAccessToken, requestSessionRecheck } from '@/lib/session-refresh';
import { rememberCompletedOrder } from '../../_lib/recent-completion';
import { finishAttachedPhotoDelivery } from './attached-photo-finish';
import {
  keepKnownPendingPhotos,
  PENDING_PHOTO_BACKOFF_MS,
  PENDING_PHOTO_MESSAGES,
  type PendingPhotoEntry,
  type PendingPhotoSummary,
  pendingPhotoKey,
  toPendingPhotoSummary,
} from './pending-photo-policy';
import {
  createPendingPhotoRunner,
  type PendingPhotoLockManager,
  type PendingPhotoOrderRead,
  type PendingPhotoRunner,
  type PendingPhotoRunResult,
} from './pending-photo-runner';
import {
  createFallbackPendingPhotoStore,
  createIndexedDbPendingPhotoStore,
  type FallbackPendingPhotoStore,
  type PendingPhotoAddResult,
  pendingPhotoEntryKey,
} from './pending-photo-store';
import {
  deliveryCompletedMessage,
  deliveryPhotoFailedMessage,
  type PhotoOrderSummary,
} from './photo-order-summary';
import {
  readDriverOrderHoldAt,
  readDriverOrderStatus,
  readDriverOrderStoreId,
} from './photo-upload-policy';

const CHANNEL_NAME = 'greenhub-driver-pending-photos';

type Listener = () => void;
type CompletedListener = (orderId: string) => void;

const changeListeners = new Set<Listener>();
const kickListeners = new Set<Listener>();
const completedListeners = new Set<CompletedListener>();

let storeSingleton: FallbackPendingPhotoStore | null | undefined;
let runnerSingleton: PendingPhotoRunner | undefined;
let channel: BroadcastChannel | null | undefined;

// 알림에 쓸 "어느 집". 주소는 휴대폰에 저장하지 않고 이 탭의 메모리에만 둔다(앱을 다시 켜면 주소 없이 알린다).
const summaryByOrderId = new Map<string, PhotoOrderSummary>();

function emit(listeners: Set<Listener>) {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // 화면 갱신 실패는 대기열 동작에 영향을 주지 않는다.
    }
  }
}

function broadcastChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);
    if (channel) channel.onmessage = () => emit(changeListeners);
  } catch {
    channel = null;
  }
  return channel;
}

/** 다른 탭에도 항목이 바뀌었다고 알린다(내용은 싣지 않는다). */
function notifyChanged() {
  emit(changeListeners);
  try {
    broadcastChannel()?.postMessage('changed');
  } catch {
    // 알리지 못해도 다른 탭은 화면 복귀 때 다시 읽는다.
  }
}

/** 이 탭의 대기열 저장소(IndexedDB, 못 쓰면 메모리). 서버 렌더에서는 null. */
export function getPendingPhotoStore(): FallbackPendingPhotoStore | null {
  if (storeSingleton !== undefined) return storeSingleton;
  if (typeof window === 'undefined') return null;
  let factory: IDBFactory | undefined;
  try {
    factory = window.indexedDB;
  } catch {
    // 접근 자체가 SecurityError를 던지는 환경(저장소 차단).
  }
  storeSingleton = createFallbackPendingPhotoStore(
    factory ? createIndexedDbPendingPhotoStore(factory) : null,
  );
  return storeSingleton;
}

async function readOrderForQueue(orderId: string, token: string): Promise<PendingPhotoOrderRead> {
  try {
    const response = await apiRead(`/driver/orders/${encodeURIComponent(orderId)}`, token);
    if (response.status === 404) return { kind: 'absent' };
    if (response.status === 403) return { kind: 'authority' };
    if (response.status === 401) return { kind: 'unauthorized' };
    if (!response.ok) return { kind: 'unknown' };
    const payload: unknown = await response.json();
    const storeId = readDriverOrderStoreId(payload, orderId);
    return isSafeApiPathSegment(storeId)
      ? {
          kind: 'ok',
          storeId,
          status: readDriverOrderStatus(payload, orderId),
          holdAt: readDriverOrderHoldAt(payload, orderId),
        }
      : { kind: 'unknown' };
  } catch {
    return { kind: 'unknown' };
  }
}

function browserLocks(): PendingPhotoLockManager | null {
  try {
    const locks = (navigator as Navigator & { locks?: PendingPhotoLockManager }).locks;
    return locks && typeof locks.request === 'function' ? locks : null;
  } catch {
    return null;
  }
}

function onCompleted(entry: PendingPhotoEntry) {
  // 기사는 이미 다른 배송지를 보고 있을 수 있으므로 아는 만큼 어느 집인지 함께 알린다.
  const summary = summaryByOrderId.get(entry.orderId);
  summaryByOrderId.delete(entry.orderId);
  toast.add({
    description: summary ? deliveryCompletedMessage(summary) : PENDING_PHOTO_MESSAGES.COMPLETED,
  });
  // 완료 직후 상세(404)가 "배송을 마친 주문이에요"로 안내하도록 같은 기억을 남긴다(R-01).
  rememberCompletedOrder({ orderId: entry.orderId, userId: entry.userId });
  for (const listener of [...completedListeners]) {
    try {
      listener(entry.orderId);
    } catch {
      // 화면 이동 실패는 무시한다.
    }
  }
}

/** 멈춘 사진은 기사가 다시 찍거나 확인해야 한다. 다른 화면을 보고 있어도 알린다. */
function onFailed(entry: PendingPhotoEntry) {
  toast.add({
    type: TOAST_WARNING,
    description: deliveryPhotoFailedMessage(summaryByOrderId.get(entry.orderId) ?? null),
  });
}

/** 브라우저 실행기 하나. 서버 렌더에서는 null. */
export function getPendingPhotoRunner(): PendingPhotoRunner | null {
  if (runnerSingleton !== undefined) return runnerSingleton;
  const store = getPendingPhotoStore();
  if (!store) return null;
  runnerSingleton = createPendingPhotoRunner({
    store,
    getSession: async () => {
      // 실행마다 새로 받는다. 토큰은 저장소에 두지 않는다.
      const session = await getSession({ broadcast: false });
      const user = session?.user;
      // 갱신 응답을 잃어 옛 토큰을 받았으면 앱의 세션 유지가 유예 안에 다시 확인한다(동시에 청해도 하나로 묶인다).
      if (probedAccessToken(user) === null) requestSessionRecheck();
      if (!user?.id || !user.accessToken || user.tokenError) return null;
      return { userId: user.id, accessToken: user.accessToken };
    },
    post: (path, token, init) => apiFetch(path, token, init),
    readOrder: readOrderForQueue,
    finishAttached: finishAttachedPhotoDelivery,
    now: () => Date.now(),
    random: () => Math.random(),
    isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    locks: browserLocks(),
    onUploaded: (entry) => markSheetPhoto(entry, 'uploaded'),
    onCompleted,
    onFailed,
    onChanged: notifyChanged,
  });
  return runnerSingleton;
}

/**
 * 이 주문의 사진이 대기열에 없을 때만 넣고 실행기를 깨운다. 이미 있으면(다른 탭이 먼저 저장) 그 사진을 그대로 두고
 * 'exists'. 휴대폰에 저장하지 못하면 앱 메모리에 두고, 넣지 못했으면 'failed'.
 * summary는 완료·실패 알림에 쓸 "어느 집"이고 저장하지 않는다.
 */
export async function enqueuePendingPhoto(
  entry: PendingPhotoEntry,
  summary: PhotoOrderSummary | null,
): Promise<PendingPhotoAddResult> {
  const store = getPendingPhotoStore();
  if (!store) return 'failed';
  const saved = await store.add(entry);
  if (saved === 'failed') return 'failed';
  if (summary) summaryByOrderId.set(entry.orderId, summary);
  if (saved === 'added') markSheetPhoto(entry, 'taken');
  notifyChanged();
  emit(kickListeners);
  return saved;
}

/** 이 사진이 휴대폰에 저장되지 못하고 앱 메모리에만 있는가. */
export function isPendingPhotoMemoryOnly(userId: string, orderId: string): boolean {
  return getPendingPhotoStore()?.isMemoryOnly(pendingPhotoKey(userId, orderId)) ?? false;
}

/** 이 주문의 사진을 지금 올린다(사진 화면·상세의 "지금 올리기"). 자동 실행과 같은 함수·잠금을 쓴다. */
export async function runPendingPhotoNow(orderId: string): Promise<PendingPhotoRunResult> {
  const runner = getPendingPhotoRunner();
  if (!runner) return 'none';
  const result = await runner.runOrder(orderId, { manual: true });
  // 간격을 당겼거나 다시 기다리게 됐으면 자동 실행이 새 시각으로 다시 잡는다.
  emit(kickListeners);
  return result;
}

/**
 * 화면의 주문(상세·목록)이 보류·수거 대기로 보일 때 부른다. 실행기가 주문을 서버에서 다시 읽어 정말 그러면
 * 대기 중인 예전 사진을 멈춘다. 보내는 중이면(이 탭·다른 탭) 건드리지 않는다. 저장소를 쓸 수 없으면 아무것도 하지 않는다.
 */
export async function failStalePendingPhoto(
  userId: string,
  orderId: string,
): Promise<PendingPhotoRunResult> {
  const runner = getPendingPhotoRunner();
  if (!runner) return 'none';
  return runner.failStalePhoto(userId, orderId);
}

/** 로그인한 사용자의 모든 사진을 지금 올린다(목록 안내의 "지금 올리기"). */
export async function runAllPendingPhotosNow(): Promise<void> {
  const runner = getPendingPhotoRunner();
  if (!runner) return;
  await runner.runAll({ manual: true });
  emit(kickListeners);
}

/** 기사가 확인한 멈춘(failed) 사진을 지운다. 화면에 보인 그 사진만 지우고, 그 사이 바뀐 사진은 그대로 둔다. */
export async function dismissPendingPhoto(photo: PendingPhotoSummary): Promise<void> {
  const store = getPendingPhotoStore();
  if (!store || photo.state !== 'failed') return;
  markSheetPhoto(photo, 'discarded');
  if (await store.delete(pendingPhotoEntryKey(photo), photo.idempotencyKey)) notifyChanged();
}

/** 로그아웃: 이 기기의 대기열을 모두 지운다. */
export async function clearPendingPhotoQueue(): Promise<void> {
  const store = getPendingPhotoStore();
  if (!store) return;
  summaryByOrderId.clear();
  await store.clear();
  notifyChanged();
}

export function subscribePendingPhotoChanges(listener: Listener): () => void {
  broadcastChannel();
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

/** 새 항목·"지금 올리기" 뒤 실행기를 깨우는 신호(PendingPhotoUploader가 듣는다). */
export function subscribePendingPhotoKick(listener: Listener): () => void {
  kickListeners.add(listener);
  return () => kickListeners.delete(listener);
}

/** 대기열이 사진을 올려 완료로 수렴했을 때(주문 ID). */
export function subscribePendingPhotoCompleted(listener: CompletedListener): () => void {
  completedListeners.add(listener);
  return () => completedListeners.delete(listener);
}

export type PendingPhotosView = {
  /** 저장소를 쓸 수 있고 한 번 이상 읽었는가. false면 대기열 없이 예전 동작이다. */
  ready: boolean;
  /** 보일 항목. 이번에 읽지 못한 것은 전에 읽은 상태로 채운다. */
  entries: PendingPhotoSummary[];
  /** 이번에 정말 읽은 항목만. 사진이 아직 대기열에 있다는 근거로 쓴다. */
  current: PendingPhotoSummary[];
};

/**
 * 사용자 한 명의 대기열 항목(사진 바이트 없이). 사용자 ID가 없으면 빈 목록.
 * 항목이 바뀌면(이 탭·다른 탭) 다시 읽는다. 보내는 중 표시가 끝나는 시각에도 다시 그린다.
 */
export function usePendingPhotos(userId: string | null | undefined): PendingPhotosView {
  const [view, setView] = useState<PendingPhotosView>({ ready: false, entries: [], current: [] });
  useEffect(() => {
    const store = getPendingPhotoStore();
    if (!store || !userId) {
      setView({ ready: false, entries: [], current: [] });
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 마지막으로 읽은 휴대폰 저장 항목. 읽기에 실패하면 올라간 것으로 보지 않고 이 상태를 그대로 보인다.
    let saved: PendingPhotoSummary[] = [];
    const load = () => {
      void store.list().then(({ entries, unread }) => {
        if (!active) return;
        const mine = entries.filter((entry) => entry.userId === userId).map(toPendingPhotoSummary);
        if (!unread) {
          saved = mine.filter((entry) => !store.isMemoryOnly(pendingPhotoEntryKey(entry)));
        }
        const shown = unread ? keepKnownPendingPhotos(saved, mine) : mine;
        setView((view) => ({ ready: view.ready || !unread, entries: shown, current: mine }));
        // 보내는 중 표시가 끝나면(닫힌 탭의 흔적) "대기"로 다시 그린다. 읽지 못했으면 잠시 뒤 다시 읽는다.
        clearTimeout(timer);
        const wakeAt = shown
          .filter((entry) => entry.state === 'sending')
          .map((entry) => entry.leaseUntil - Date.now());
        if (unread) wakeAt.push(PENDING_PHOTO_BACKOFF_MS[0]);
        if (wakeAt.length > 0) timer = setTimeout(load, Math.max(1_000, Math.min(...wakeAt)));
      });
    };
    load();
    const unsubscribe = subscribePendingPhotoChanges(load);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [userId]);
  return view;
}

/** 이 기기 대기열의 사진 수(모든 사용자). 로그아웃 확인 문구에 쓴다. 아직 읽지 못했거나 읽기에 실패하면 null. */
export function usePendingPhotoCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    const store = getPendingPhotoStore();
    if (!store) return;
    let active = true;
    const load = () => {
      store.list().then(
        ({ entries, unread }) => {
          if (active) setCount(unread ? null : entries.length);
        },
        () => {
          if (active) setCount(null);
        },
      );
    };
    load();
    const unsubscribe = subscribePendingPhotoChanges(load);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return count;
}
