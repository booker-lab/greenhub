'use client';

/**
 * 배송표 저장소의 브라우저 연결: 저장소 하나·바뀜 알림·이 휴대폰에서 한 일의 표시.
 * 배송표가 고장 나도 배송 화면은 그대로 돌아야 하므로 여기서 모든 예외를 삼킨다. 손님 정보가 섞일 수 있어 기록도 남기지 않는다.
 */
import { DELIVERY_SHEET_ENABLED } from './offline-path';
import { normalizeSheetMemo } from './policy';
import {
  createDeliverySheetStore,
  createIndexedDbSheetDb,
  type DeliverySheetStore,
  type SheetHoldStep,
  type SheetPhotoStep,
  type SheetResumeStep,
} from './store';

const CHANNEL_NAME = 'greenhub-driver-delivery-sheet';
const listeners = new Set<() => void>();
let channel: BroadcastChannel | null | undefined;
let store: DeliverySheetStore | null | undefined;

function emit() {
  for (const listener of [...listeners]) listener();
}

function broadcast(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);
    if (channel) channel.onmessage = emit;
  } catch {
    channel = null;
  }
  return channel;
}

/** 이 탭과 다른 탭에 바뀌었다고만 알린다(내용은 싣지 않는다). */
export function notifySheetChanged() {
  emit();
  broadcast()?.postMessage('changed');
}

export function subscribeSheet(listener: () => void): () => void {
  broadcast();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 저장소. 서버 렌더와 저장소·암호화를 쓸 수 없는 휴대폰에서는 null. */
export function getSheetStore(): DeliverySheetStore | null {
  if (store !== undefined) return store;
  if (typeof window === 'undefined') return null;
  try {
    store =
      window.indexedDB && window.crypto?.subtle
        ? createDeliverySheetStore(createIndexedDbSheetDb(window.indexedDB))
        : null;
  } catch {
    store = null;
  }
  return store;
}

/** 배송표를 바꾼다. 실패는 false로만 알린다. */
export async function changeSheet(
  work: (sheet: DeliverySheetStore) => Promise<unknown>,
): Promise<boolean> {
  const sheet = getSheetStore();
  if (!sheet) return false;
  try {
    const done = (await work(sheet)) !== false;
    notifySheetChanged();
    return done;
  } catch {
    return false;
  }
}

const mark = (work: (sheet: DeliverySheetStore) => Promise<unknown>): void => {
  if (DELIVERY_SHEET_ENABLED) void changeSheet(work);
};

/** 찍은 사진을 대기열에 넣었다(taken)·올라간 것을 봤다(uploaded)·버린다(discarded). at은 찍은 때다. */
export const markSheetPhoto = (
  photo: { userId: string; orderId: string; capturedAt?: number; createdAt: number },
  step: SheetPhotoStep,
) =>
  mark((sheet) =>
    sheet.photo(photo.userId, photo.orderId, step, photo.capturedAt || photo.createdAt),
  );

/** 보류를 눌렀다(sent)·받아들여졌다(saved)·거절됐다(rejected). at은 누른 때다. */
export const markSheetHold = (userId: string, orderId: string, step: SheetHoldStep, at: number) =>
  mark((sheet) => sheet.hold(userId, orderId, step, at));

/** 보류한 주문의 배송 재개를 눌렀다·받아들여졌다·거절됐다. at은 누른 때다. */
export const markSheetResume = (
  userId: string,
  orderId: string,
  step: SheetResumeStep,
  at: number,
) => mark((sheet) => sheet.resume(userId, orderId, step, at));

export const saveSheetMemo = (userId: string, orderId: string, memo: string) =>
  changeSheet((sheet) => sheet.setMemo(userId, orderId, normalizeSheetMemo(memo)));

/** 로그아웃: 모두 지운다. */
export const clearDeliverySheet = () => changeSheet((sheet) => sheet.clear());
