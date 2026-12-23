'use client';

import { ChevronLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import SiteHeader from '@/components/SiteHeader';
import { readBackNavigationContext, resolveBackAction } from '@/lib/nav-back';

// 장바구니·결제 화면의 틀(ui-redesign-plan.md §3). 휴대폰은 뒤로·가운데 제목·동작 한 줄이고, PC는 공용 머리와
// 왼쪽 큰 제목이다. 회차가 아닌 예전 판매 방식(wide=false)은 PC에서도 휴대폰 배치 그대로다(Q11).

export const PURCHASE_TITLE_STYLE = {
  color: 'var(--color-text)',
  fontFamily: 'var(--font-title)',
  fontWeight: 'var(--fw-bold)',
  letterSpacing: '-0.03em',
} as const;

/** 구역 제목 21px 명조. */
export const PURCHASE_SECTION_TITLE = 'm-0 text-[21px] leading-[1.4]';

/** 두 단 배치. 휴대폰은 한 줄로 쌓고, PC는 왼쪽 내용·오른쪽 400px 금액 단이다. */
export const PURCHASE_COLUMNS =
  'pc:grid pc:grid-cols-[minmax(0,1fr)_400px] pc:items-start pc:gap-x-14';

/**
 * 아래 고정 바. 휴대폰은 화면 아래에 붙고(붙는 높이는 화면이 bottom으로 준다), PC는 오른쪽 단 안에 그대로 놓인다.
 * 바를 감싸는 상자가 본문 전체여야 스크롤 내내 붙어 있으므로, 휴대폰에서 중간 상자는 contents로 둔다.
 */
export const PURCHASE_BAR =
  'sticky z-10 -mx-5 flex flex-col bg-[var(--color-bar)] px-5 pt-3.5 [box-shadow:var(--bar-shadow)] pc:static pc:mx-0 pc:bg-transparent pc:p-0 pc:[box-shadow:none]';

export default function PurchaseFrame({
  title,
  action,
  wide = true,
  backDisabled = false,
  children,
}: {
  title: string;
  /** 제목 줄 오른쪽 동작(전체 삭제 등) */
  action?: ReactNode;
  wide?: boolean;
  /** 주문·결제를 처리하는 동안 뒤로 버튼으로 화면을 벗어나지 않게 막는다. */
  backDisabled?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  // 공유 링크를 새 탭으로 열었거나 다른 사이트에서 막 들어왔으면 돌아갈 가게 화면이 없으니 홈으로 보낸다.
  const goBack = () => {
    if (resolveBackAction(readBackNavigationContext(window)) === 'home') router.push('/');
    else router.back();
  };

  return (
    <div data-pc-layout={wide ? 'wide' : 'narrow'}>
      <div className="hidden pc:block">
        <SiteHeader />
      </div>
      <div className="mx-auto max-w-[720px] px-5 pc:max-w-[1280px] pc:px-14 pc:pb-14">
        {/* 양옆 칸을 같은 폭으로 두어 제목이 가운데에 온다. */}
        <div className="-mx-3 grid min-h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center py-1.5 pc:mx-0 pc:flex pc:justify-between pc:pt-5 pc:pb-7">
          <button
            type="button"
            onClick={goBack}
            disabled={backDisabled}
            aria-label="뒤로"
            className="flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-foreground disabled:cursor-not-allowed disabled:opacity-40 pc:hidden"
          >
            <ChevronLeft size={24} strokeWidth={1.9} aria-hidden />
          </button>
          <h1
            className="m-0 text-[21px] leading-[1.3] pc:text-[42px] pc:leading-[1.26]"
            style={PURCHASE_TITLE_STYLE}
          >
            {title}
          </h1>
          <div className="flex justify-end">{action}</div>
        </div>
        {children}
      </div>
    </div>
  );
}
