'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ConfirmModal } from './ConfirmModal';

/** 누르면 이 탭에서 앱의 다른 화면으로 가는 링크면 그 주소를, 아니면 null을 돌려준다. */
export function inAppLinkTarget(
  event: Pick<
    MouseEvent,
    'target' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented'
  >,
  current: string,
): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!anchor || (anchor.target && anchor.target !== '_self')) return null;
  const next = new URL(anchor.href, current);
  const here = new URL(current);
  if (next.origin !== here.origin) return null;
  if (next.pathname === here.pathname && next.search === here.search) return null;
  return `${next.pathname}${next.search}${next.hash}`;
}

/**
 * 저장하지 않고 나가려 할 때 알린다. 임시저장이 없는 화면에서 쓴다.
 * - 새로고침·탭 닫기: 브라우저 경고(회차 폼과 같다).
 * - 앱 안의 링크(메뉴·머리글): 나갈지 묻는 창.
 * - 화면이 직접 이동하는 버튼(뒤로 등): leave로 감싼다.
 * 브라우저의 뒤로 가기는 Next 라우터가 먼저 화면을 바꾸므로 막지 못한다.
 */
export function useLeaveGuard(unsaved: boolean): {
  leave: (action: () => void) => void;
  dialog: ReactNode;
  /** 나갈지 묻는 창이 떠 있는지. 늦게 끝난 일이 leave를 불러 창의 할 일을 바꾸지 않게 볼 때 쓴다. */
  asking: boolean;
} {
  const router = useRouter();
  const [pending, setPending] = useState<(() => void) | null>(null);
  // 지금 떠 있는 창이 물은 일. 이미 답한 창의 버튼이 늦게 불려도 그 일을 하지 않는다.
  const current = useRef(pending);
  current.current = pending;
  const answer = (confirmed: boolean) => {
    if (pending === null || current.current !== pending) return;
    current.current = null;
    setPending(null);
    if (confirmed) pending();
  };

  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    // 링크의 자기 처리(Next 이동)보다 먼저 받으려고 문서에서 잡는다.
    const onClick = (event: MouseEvent) => {
      const href = inAppLinkTarget(event, window.location.href);
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      setPending(() => () => router.push(href));
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [unsaved, router]);

  return {
    asking: pending !== null,
    leave: (action) => {
      if (unsaved) setPending(() => action);
      else action();
    },
    dialog: (
      <ConfirmModal
        opened={pending !== null}
        title="저장하지 않고 나갈까요?"
        message="바꾼 내용이 아직 저장되지 않았어요. 나가면 사라져요."
        confirmLabel="나가기"
        cancelLabel="계속 고치기"
        onConfirm={() => answer(true)}
        onClose={() => answer(false)}
      />
    ),
  };
}
