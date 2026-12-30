'use client';

import { cn } from '@greenhub/ui/lib/utils';
import { useSession } from 'next-auth/react';
import { useEffect, useRef, useState } from 'react';
import { DeliverySheetBoundary, DeliverySheetScreen } from '@/app/board/_components/DeliverySheet';
import {
  InsideListProvider,
  pushInPlace,
  replaceInPlace,
  useInPlaceParams,
} from '@/app/board/_lib/in-place-navigation';
import {
  isPhotoOpen,
  openSheetHref,
  openSheetPhotoHref,
  readOpenOrderId,
} from '@/app/board/_lib/in-place-path';
import { usePendingPhotos } from '@/app/board/[orderId]/photo/pending-photo-client';
import { PhotoCaptureScreen } from '@/app/board/[orderId]/photo/photo-capture';
import { AppButton } from '@/components/app-button';
import { card, text } from '@/components/look';
import { confirmSheetOwner, useDeliverySheet } from '@/lib/delivery-sheet/client';
import { isSheetStopFinished, toSheetOrder } from '@/lib/delivery-sheet/policy';
import { reloadNotice } from './reload-notice';

const RECHECK_MS = 20_000;
/** 로그인을 이만큼 물어도 답이 없으면 신호가 없는 것으로 보고 배송표를 연다. */
const OWNER_TIMEOUT_MS = 3_000;

const LIST_PATH = '/board?tab=delivering';

/** 보던 배송표나 배송 목록을 서버에서 새로 받는다. 신호가 없으면 서비스 워커가 이 화면을 다시 보인다. */
function reloadBoard(withSheet: boolean) {
  const list = new URL(LIST_PATH, window.location.href).href;
  replaceInPlace(withSheet ? openSheetHref(list) : LIST_PATH);
  window.location.reload();
}

/**
 * 신호가 없을 때의 배송표. 먼저 서버에 로그인을 묻고, 묻지 못했을 때만 휴대폰에 받아 둔 배송표를 보인다. 한 번 답이
 * 오면 그 기사의 것만 보인다(로그인이 없거나 다른 기사면 지운다). 그 뒤에 신호가 끊겨도 마지막 답을 따른다.
 * 연결되면 이 화면에서 로그인을 다시 확인해, 찍어 둔 사진이 화면을 옮기지 않아도 올라가게 한다.
 */
export function OfflineSheet() {
  const { data: session, status, update } = useSession();
  // 서버가 알려 준 로그인. 묻는 중에는 'asking', 묻지 못했으면 undefined다.
  const [owner, setOwner] = useState<string | null | undefined | 'asking'>('asking');
  // 방금 물은 답을 받았는가.
  const [connected, setConnected] = useState(false);
  // 휴대폰이 인터넷에 이어져 있는데 이 화면이 나왔으면 신호가 아니라 배송 목록이 열리지 않은 것이다(서버 오류 등).
  const [offline, setOffline] = useState(true);
  const { sheet, status: sheetStatus } = useDeliverySheet(
    session?.user.id,
    owner === 'asking' ? null : owner,
  );
  const savedUserId = session?.user.id ?? sheet?.userId;
  const pending = usePendingPhotos(savedUserId);
  const params = useInPlaceParams();
  const openOrderId = isPhotoOpen(params) ? readOpenOrderId(params) : null;
  const openStop = sheet?.stops.find(
    (stop) => stop.orderId === openOrderId && !isSheetStopFinished(stop.marks),
  );

  const signedIn = Boolean(session?.user);
  const updateRef = useRef(update);
  updateRef.current = update;
  useEffect(() => {
    let active = true;
    const check = () => {
      setOffline(navigator.onLine === false);
      if (document.visibilityState === 'hidden') return;
      void confirmSheetOwner(OWNER_TIMEOUT_MS).then((serverUserId) => {
        if (!active) return;
        setConnected(serverUserId !== undefined);
        setOwner((known) =>
          serverUserId === undefined && known !== 'asking' ? known : serverUserId,
        );
        if (serverUserId && !signedIn && status !== 'loading') void updateRef.current();
      });
    };
    check();
    const timer = setInterval(check, RECHECK_MS);
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [status, signedIn]);

  if (owner === 'asking') {
    return (
      <div data-offline-sheet="" className="p-3.5">
        <p role="status" className={cn(card, text, 'p-[18px]')}>
          확인하고 있어요
        </p>
      </div>
    );
  }

  if (openStop) {
    return (
      <InsideListProvider value={true}>
        <PhotoCaptureScreen
          key={openStop.orderId}
          orderId={openStop.orderId}
          mode="round-direct"
          order={toSheetOrder(openStop)}
          savedUserId={sheet?.userId}
        />
      </InsideListProvider>
    );
  }

  const hasSheet = Boolean(sheet);
  const { message, button } = reloadNotice({ hasSheet, connected, offline });
  const reload = (
    <div className={cn(card, 'flex flex-col gap-3 p-[18px] [word-break:keep-all]')}>
      <p role="status" className={text}>
        {message}
      </p>
      <AppButton tone={connected ? 'brand' : 'soft'} onClick={() => reloadBoard(hasSheet)}>
        {button}
      </AppButton>
    </div>
  );
  // 신호가 없는 동안에는 지금 갈 집이 첫 화면에 다 보이게 안내를 맨 아래에 둔다.
  const reloadFirst = connected || !sheet;
  return (
    // 서버에서 받는 화면으로 가는 하단 메뉴는 여기서 쓸 수 없어 숨긴다(globals.css data-offline-sheet).
    <div data-offline-sheet="">
      <DeliverySheetBoundary fallback={<div className="p-3.5">{reload}</div>}>
        <DeliverySheetScreen
          sheet={sheet}
          status={sheetStatus}
          userId={savedUserId}
          photos={pending.current}
          notice={reloadFirst && reload}
          footer={!reloadFirst && reload}
          onPhoto={(orderId) => pushInPlace(openSheetPhotoHref(window.location.href, orderId))}
          className="bottom-0 pb-[calc(12px+env(safe-area-inset-bottom))]"
        />
      </DeliverySheetBoundary>
    </div>
  );
}
