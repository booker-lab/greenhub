'use client';

import { ChevronLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import SiteHeader from '@/components/SiteHeader';
import { readBackNavigationContext, resolveBackAction } from '@/lib/nav-back';

// 제목 줄이 있는 화면의 틀(ui-redesign-plan.md §3): 장바구니·결제·MY 하위 화면이 함께 쓴다. 휴대폰은 뒤로·가운데 제목·동작
// 한 줄이고, PC는 공용 머리와 왼쪽 큰 제목이다. 회차가 아닌 예전 판매 방식(wide=false)은 PC에서도 휴대폰 배치 그대로다(Q11).

export const TITLE_STYLE = {
  color: 'var(--color-text)',
  fontFamily: 'var(--font-title)',
  fontWeight: 'var(--fw-bold)',
  letterSpacing: '-0.03em',
} as const;

/** 구역 제목 21px 명조. */
export const SECTION_TITLE = 'm-0 text-[21px] leading-[1.4]';

/** 두 단 배치. 휴대폰은 한 줄로 쌓고, PC는 왼쪽 내용·오른쪽 400px 단이다. */
export const TWO_COLUMNS = 'pc:grid pc:grid-cols-[minmax(0,1fr)_400px] pc:items-start pc:gap-x-14';

/**
 * 아래 고정 바. 휴대폰은 화면 아래에 붙고(붙는 높이는 화면이 bottom으로 준다), PC는 오른쪽 단 안에 그대로 놓인다.
 * 큰 글자로 안내까지 뜨면 바가 화면보다 길어져 내용을 다 가린다. 화면의 70%까지만 쓰고 나머지는 바 안에서 넘긴다.
 * 이때 안의 안내가 눌려 글자가 잘리지 않게 높이를 줄이지 않는다(shrink-0).
 * 바를 감싸는 상자가 본문 전체여야 스크롤 내내 붙어 있으므로, 휴대폰에서 중간 상자는 contents로 둔다.
 */
export const PURCHASE_BAR =
  'sticky z-10 -mx-5 flex max-h-[70dvh] flex-col overflow-y-auto [&>*]:shrink-0 bg-[var(--color-bar)] px-5 pt-3.5 [box-shadow:var(--bar-shadow)] pc:static pc:mx-0 pc:max-h-none pc:overflow-visible pc:bg-transparent pc:p-0 pc:[box-shadow:none]';

/** 제목 줄의 뒤로 버튼(44px 화살표). inline이면 PC에서도 화살표와 "뒤로" 글자로 남는다. */
export function BackButton({
  label,
  inline = false,
  overPhoto = false,
  disabled,
  onClick,
}: {
  label: string;
  inline?: boolean;
  /** 휴대폰에서 사진 위에 얹을 때 흰 원을 깐다. */
  overPhoto?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={`flex size-11 cursor-pointer items-center justify-center rounded-full p-0 text-foreground disabled:cursor-not-allowed disabled:opacity-40 ${
        overPhoto
          ? 'border border-solid border-border bg-card pc:border-0 pc:bg-transparent'
          : 'border-0 bg-transparent'
      } ${inline ? 'pc:-ml-2 pc:w-auto pc:gap-1 pc:rounded-lg pc:px-2' : 'pc:hidden'}`}
    >
      <ChevronLeft size={24} strokeWidth={1.9} aria-hidden />
      {inline && <span className="hidden pc:inline">뒤로</span>}
    </button>
  );
}

export default function PageFrame({
  title,
  action,
  back,
  wide = true,
  column = false,
  backDisabled = false,
  children,
}: {
  title: string;
  /** 제목 줄 오른쪽 동작(전체 삭제 등) */
  action?: ReactNode;
  /** 돌아갈 곳이 정해진 화면(MY 하위 화면)의 뒤로 버튼. 없으면 이 틀의 기본 뒤로 버튼을 쓴다. */
  back?: ReactNode;
  wide?: boolean;
  /** PC에서 두 단 대신 읽기 좋은 폭(720px)의 한 단으로 둔다. */
  column?: boolean;
  /** 주문·결제를 처리하는 동안 뒤로 버튼·PC 위쪽 메뉴로 화면을 벗어나지 않게 막는다. 메뉴는 모양을 바꾸지 않는다. */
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
      <div className="hidden pc:block" inert={backDisabled}>
        <SiteHeader />
      </div>
      <div
        className={`mx-auto max-w-[720px] px-5 pc:pb-14 ${
          column ? 'pc:max-w-[832px] pc:px-14' : 'pc:max-w-[1280px] pc:px-14'
        }`}
      >
        {/* 양옆 칸을 같은 폭으로 두어 제목이 가운데에 온다. */}
        <div className="-mx-3 grid min-h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center py-1.5 pc:mx-0 pc:flex pc:flex-wrap pc:justify-between pc:pt-5 pc:pb-7">
          {back ? (
            <div className="pc:w-full">{back}</div>
          ) : (
            <BackButton label="뒤로" onClick={goBack} disabled={backDisabled} />
          )}
          <h1
            className="m-0 text-[21px] leading-[1.3] pc:text-[42px] pc:leading-[1.26]"
            style={TITLE_STYLE}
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
