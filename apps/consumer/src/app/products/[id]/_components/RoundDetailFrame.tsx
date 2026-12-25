'use client';

import { ChevronLeft, Home, ShoppingBag } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import SiteHeader from '@/components/SiteHeader';
import { useCart } from '@/hooks/useCart';
import { cartBadgeLabel } from '@/hooks/useVisibleCartCount';
import { readBackNavigationContext, resolveBackAction } from '@/lib/nav-back';

// 회차 상품 상세의 틀(ui-redesign-plan.md §3). 휴대폰은 사진 위에 둥근 버튼을 얹고, PC는 공용 머리와 두 단 배치다.
// 상품·불러오는 중·조회 실패·회차 밖 상품이 모두 이 틀을 쓴다.

const ROUND_BUTTON =
  'relative flex size-11 cursor-pointer items-center justify-center rounded-full border border-solid border-border bg-card p-0 text-foreground pc:hidden';

function TopControls() {
  const router = useRouter();
  const { itemCount } = useCart();
  // 공유 링크를 새 탭으로 열었거나 다른 사이트에서 막 들어왔으면 돌아갈 가게 화면이 없으니 홈으로 보낸다.
  const goBack = () => {
    if (resolveBackAction(readBackNavigationContext(window)) === 'home') router.push('/');
    else router.back();
  };

  return (
    <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex justify-between pc:static [&>*]:pointer-events-auto">
      <button
        type="button"
        onClick={goBack}
        className="flex size-11 cursor-pointer items-center justify-center rounded-full border border-solid border-border bg-card p-0 text-foreground pc:-ml-2 pc:w-auto pc:gap-1 pc:border-transparent pc:bg-transparent pc:px-2"
      >
        <ChevronLeft size={24} strokeWidth={1.9} aria-hidden />
        <span className="sr-only pc:not-sr-only">뒤로</span>
      </button>
      {/* PC에서는 머리의 홈·장바구니를 쓴다. */}
      <div className="flex gap-2 pc:hidden">
        <button
          type="button"
          aria-label="홈으로"
          onClick={() => router.push('/')}
          className={ROUND_BUTTON}
        >
          <Home size={22} strokeWidth={1.9} aria-hidden />
        </button>
        <button
          type="button"
          aria-label="장바구니"
          onClick={() => router.push('/cart')}
          className={ROUND_BUTTON}
        >
          <ShoppingBag size={22} strokeWidth={1.9} aria-hidden />
          {itemCount > 0 && (
            <span
              className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[13px] leading-none text-primary-foreground tabular-nums"
              style={{ fontWeight: 'var(--fw-bold)' }}
            >
              {cartBadgeLabel(itemCount)}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}

export default function RoundDetailFrame({
  children,
  ...attributes
}: {
  children: ReactNode;
  'data-sales-mode'?: string;
  'data-round-state'?: string;
}) {
  return (
    <div data-pc-layout="wide" {...attributes}>
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <div className="relative mx-auto max-w-[1280px] pc:px-14 pc:pb-10">
        <TopControls />
        {children}
      </div>
    </div>
  );
}

/**
 * 사진·요약·구매·설명을 놓는 배치. 휴대폰은 한 줄로 쌓고, PC는 왼쪽에 사진과 설명, 오른쪽에 요약과 구매가 따라온다.
 * PC 폭은 1536×730 첫 화면에 큰 사진 전체와 구매 버튼이 함께 들어오게 정했다(왼쪽 580px, 오른쪽 480px).
 * 구매 구역(purchase)은 PC에서 요약과 한 덩어리라 문서 순서는 요약 바로 뒤이고, 휴대폰에서만 고르는 기준 아래로 내린다.
 */
export function RoundDetailLayout({
  photos,
  summary,
  purchase,
  criteria,
  children,
}: {
  photos: ReactNode;
  summary: ReactNode;
  purchase?: ReactNode;
  criteria?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col pc:grid pc:grid-cols-[minmax(0,1fr)_400px] pc:items-start pc:justify-between pc:gap-x-12 pc:min-[1240px]:grid-cols-[580px_480px]">
      <div className="order-1 pc:col-start-1">{photos}</div>
      <div className="contents pc:sticky pc:top-6 pc:col-start-2 pc:row-span-3 pc:row-start-1 pc:block">
        <div className="order-2 px-5 pc:px-0">{summary}</div>
        {purchase && <div className="order-4 px-5 pc:px-0">{purchase}</div>}
      </div>
      {criteria && <div className="order-3 px-5 pc:col-start-1 pc:px-0">{criteria}</div>}
      <div className="order-5 px-5 pc:col-start-1 pc:px-0">{children}</div>
    </div>
  );
}

const BLOCK = { background: 'var(--color-apricot)', borderRadius: 'var(--radius)' } as const;

/** 불러오는 동안의 자리. 사진·이름·가격이 뜰 자리와 크기가 같고, 아래 사업자 정보가 보였다 밀려나지 않게 화면 높이를 채운다. */
export function RoundDetailSkeleton({ label }: { label: string }) {
  return (
    <RoundDetailFrame>
      <div role="status" aria-label={label} className="min-h-dvh">
        <RoundDetailLayout
          photos={
            <div
              className="aspect-[390/380] pc:aspect-[580/470] pc:rounded-(--photo-radius)"
              style={{ background: 'var(--color-apricot)' }}
            />
          }
          summary={
            <>
              <div className="mt-6 h-[43px] w-3/5 pc:mt-0" style={BLOCK} />
              <div className="mt-2 h-[38px] w-full" style={BLOCK} />
              <div className="mt-6 h-[110px] w-full" style={BLOCK} />
            </>
          }
        />
      </div>
    </RoundDetailFrame>
  );
}

/** 조회 실패처럼 보여 줄 상품이 없을 때의 안내. */
export function RoundDetailNotice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <RoundDetailFrame>
      <div
        role="alert"
        aria-label={label}
        className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-5 pt-20 text-center pc:pt-0"
        style={{ color: 'var(--color-text-secondary)' }}
      >
        {children}
      </div>
    </RoundDetailFrame>
  );
}
