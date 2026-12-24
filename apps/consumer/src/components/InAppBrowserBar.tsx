'use client';

import { X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { openInOtherBrowser, useInAppBrowser } from '@/hooks/useInAppBrowser';
import { isInAppBarClosed, rememberInAppBarClosed } from '@/lib/inapp-browser';

/**
 * 안드로이드 앱 안에서 처음 연 화면(홈·상품 상세) 맨 위의 얇은 띠. 비회원 장바구니는 이 브라우저에만 저장돼
 * 크롬으로 옮겨지지 않으므로, 담기 전에 크롬에서 열게 한다. 닫으면 이번 방문 동안 다시 보이지 않는다.
 *
 * 화면 위에 띄우지 않고 본문을 띠 높이만큼 내린다. 새 홈과 상품 상세에는 고정 머리글이 없다.
 */
export default function InAppBrowserBar() {
  const kind = useInAppBrowser();
  const [closed, setClosed] = useState(false);
  const [tried, setTried] = useState(false);

  if (kind !== 'android-inapp' || closed || isInAppBarClosed()) return null;

  return (
    <section
      aria-label="크롬에서 열기 안내"
      className="py-1 ps-4 pe-1"
      style={{
        background: 'var(--color-surface-muted)',
        color: 'var(--color-text)',
        fontSize: 'var(--font-size-sm)',
      }}
    >
      <div className="flex items-center gap-1">
        <p className="m-0 min-w-0 flex-1 leading-[1.4]">크롬에서 열면 로그인이 쉬워요</p>
        <Button
          type="button"
          variant="subtle"
          size="compact-sm"
          onClick={() => {
            setTried(true);
            openInOtherBrowser(kind);
          }}
        >
          크롬에서 열기
        </Button>
        <button
          type="button"
          aria-label="안내 닫기"
          onClick={() => {
            rememberInAppBarClosed();
            setClosed(true);
          }}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-primary focus-visible:outline-solid"
          style={{ color: 'var(--color-text-secondary)' }}
        >
          <X size={20} strokeWidth={2} aria-hidden />
        </button>
      </div>
      {/* 누른 뒤에도 이 화면이 남아 있으면 열리지 않은 것이다. */}
      <div role="status">
        {tried && (
          <p className="m-0 pe-3 pb-2 leading-[1.4]">
            열리지 않으면 오른쪽 위 메뉴에서 ‘외부 브라우저로 열기’를 눌러 주세요.
          </p>
        )}
      </div>
    </section>
  );
}
