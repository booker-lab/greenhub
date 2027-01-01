'use client';

import { useState } from 'react';
import { Button } from '@/components/Button';
import { useCart } from '@/hooks/useCart';
import {
  currentExternalOpenUrl,
  openInOtherBrowser,
  useInAppBrowser,
} from '@/hooks/useInAppBrowser';
import { copyText } from '@/lib/copy-text';

const SMALL_TEXT = {
  color: 'var(--color-text-secondary)',
  fontSize: 'var(--font-size-sm)',
} as const;

/**
 * 고른 상품은 브라우저마다 따로라 옮겨지지 않는다고 알린다. 결제하러 온 손님은 장바구니가 비어 있어도
 * "바로 구매"로 고른 상품이 있으므로 늘 알린다.
 */
function MoveNote({ browser, forCheckout }: { browser: string; forCheckout: boolean }) {
  const { items } = useCart();
  if (!forCheckout && items.length === 0) return null;
  return (
    <p className="m-0 leading-[1.55]" style={SMALL_TEXT}>
      {browser}에서는 {forCheckout ? '상품을 다시 골라야' : '장바구니에 다시 담아야'} 해요.
    </p>
  );
}

function CopyAddress() {
  const [result, setResult] = useState<{ copied: boolean; url: string } | null>(null);
  return (
    <>
      <Button
        type="button"
        variant="subtle"
        size="compact-sm"
        onClick={async () => {
          const url = currentExternalOpenUrl();
          if (url) setResult({ copied: await copyText(url), url });
        }}
      >
        주소 복사
      </Button>
      <div role="status" className="leading-[1.55]" style={SMALL_TEXT}>
        {result?.copied && '주소를 복사했어요. 브라우저 주소창에 붙여 넣어 주세요.'}
        {result && !result.copied && (
          <>
            복사하지 못했어요. 아래 주소를 길게 눌러 복사해 주세요.
            <span className="block break-all select-all">{result.url}</span>
          </>
        )}
      </div>
    </>
  );
}

/** 안드로이드 앱 안: 카카오 단추 위에 이유와 "크롬에서 열기"를 둔다. 카카오 단추는 그대로라 비밀번호로도 로그인할 수 있다. */
export function InAppLoginCard({ forCheckout = false }: { forCheckout?: boolean }) {
  const kind = useInAppBrowser();
  if (kind !== 'android-inapp') return null;
  return (
    <section
      aria-label="크롬에서 열기 안내"
      className="flex flex-col items-center gap-2 px-4 pt-4 pb-2 text-center"
      style={{ background: 'var(--color-surface-muted)', borderRadius: 'var(--radius)' }}
    >
      <p
        className="m-0 leading-[1.55]"
        style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
      >
        이 앱 안에서는 카카오톡 로그인이 안 될 수 있어요.
      </p>
      <Button type="button" className="w-full" onClick={() => openInOtherBrowser(kind)}>
        크롬에서 열기
      </Button>
      <MoveNote browser="크롬" forCheckout={forCheckout} />
      <p className="m-0 leading-[1.55]" style={SMALL_TEXT}>
        열리지 않으면 오른쪽 위 메뉴에서 ‘외부 브라우저로 열기’를 눌러 주세요.
      </p>
      <CopyAddress />
    </section>
  );
}

/** 아이폰 앱 안·카카오톡 안: 카카오 로그인이 될 수 있어 카카오 단추 아래에 작은 안내만 둔다. */
export function InAppLoginNote({ forCheckout = false }: { forCheckout?: boolean }) {
  const kind = useInAppBrowser();
  if (kind !== 'ios-inapp' && kind !== 'kakaotalk') return null;
  return (
    <section
      aria-label="다른 브라우저로 열기 안내"
      className="flex flex-col items-center text-center"
    >
      <p className="m-0 leading-[1.55]" style={SMALL_TEXT}>
        {kind === 'kakaotalk'
          ? '로그인이 안 되면 다른 브라우저로 열어 주세요.'
          : '로그인이 안 되면 이 앱의 메뉴에서 ‘Safari에서 열기’나 ‘외부 브라우저로 열기’를 눌러 주세요.'}
      </p>
      <MoveNote browser="다른 브라우저" forCheckout={forCheckout} />
      <div className="flex flex-wrap items-center justify-center">
        {kind === 'kakaotalk' && (
          <Button
            type="button"
            variant="subtle"
            size="compact-sm"
            onClick={() => openInOtherBrowser(kind)}
          >
            다른 브라우저로 열기
          </Button>
        )}
        <CopyAddress />
      </div>
    </section>
  );
}
