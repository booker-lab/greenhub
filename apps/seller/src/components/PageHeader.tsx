'use client';

import { ChevronLeft, Home } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Button, ButtonLink } from './Button';
import { canGoBackInApp } from './inAppNavigation';

// 본문과 같은 폭·좌우 여백(14px)으로 제목을 맞춘다. 제목은 26px·800(ui-redesign-plan.md §5.2).
const CONTAINER_WIDTH = {
  xs: 'max-w-[540px]',
  sm: 'max-w-[720px]',
  md: 'max-w-[960px]',
  lg: 'max-w-[1140px]',
  xl: 'max-w-[1320px]',
} as const;

interface PageHeaderProps {
  title: string;
  /** 지정 시 좌측에 뒤로가기 버튼을 렌더. */
  onBack?: () => void;
  /**
   * 지정 시 좌측에 뒤로가기 버튼을 렌더. 바로 앞 기록이 앱 화면이면
   * 이전 화면으로, 주소로 바로 들어왔거나 바로 앞이 다른 사이트면 이 상위 화면으로 보낸다. onBack이 함께 오면 onBack이 우선.
   */
  backHref?: string;
  /** 뒤로 가기 전에 거친다(저장하지 않은 내용이 있는지 묻는 useLeaveGuard의 leave). */
  beforeBack?: (goBack: () => void) => void;
  /** 우측 영역 (액션 버튼·상태 표시 등). */
  right?: ReactNode;
  containerSize?: keyof typeof CONTAINER_WIDTH;
  /** false면 sticky 해제 (기본 true). */
  sticky?: boolean;
}

// 뒤로·홈은 보이는 크기(28px)와 자리를 그대로 두고, 투명한 ::after로 누르는 영역만 사방 9px(1px 테두리 안쪽 기준) 넓혀 44px로 맞춘다.
const ICON_HIT =
  "relative size-7 overflow-visible after:absolute after:-inset-[9px] after:content-['']";

/** 페이지 헤더. 셀러앱 전 페이지가 동일 마크업을 공유. */
export function PageHeader({
  title,
  onBack,
  backHref,
  beforeBack,
  right,
  containerSize = 'sm',
  sticky = true,
}: PageHeaderProps) {
  const pathname = usePathname();
  // 홈 진입점 — 현재 경로가 홈이 아닐 때만 노출. 제목 바로 옆에 둬서 긴 제목과 겹치지 않는다.
  const showHome = pathname !== '/';
  const router = useRouter();
  const handleBack =
    onBack ??
    (backHref
      ? () => {
          // window.history.length는 같은 탭에서 앞서 본 다른 사이트까지 세므로 쓰지 않는다.
          // 바로 앞 기록이 앱 화면이 아니면(새 탭·주소 직접 입력·외부에서 들어옴) router.back()이 앱 밖으로 나가므로 상위 화면으로 바꾼다.
          if (canGoBackInApp()) router.back();
          else router.replace(backHref);
        }
      : undefined);

  return (
    <header
      style={{
        backgroundColor: 'var(--frame)',
        padding: '12px 0',
        ...(sticky ? { position: 'sticky', top: 0, zIndex: 10 } : {}),
      }}
    >
      <div className={`mx-auto px-3.5 ${CONTAINER_WIDTH[containerSize]}`}>
        <div className="flex min-h-11 flex-row flex-nowrap items-center justify-between gap-4">
          <div className="flex min-w-0 flex-row flex-nowrap items-center justify-start gap-3">
            {handleBack && (
              <Button
                variant="ghost"
                size="icon-sm"
                className={ICON_HIT}
                aria-label="뒤로"
                onClick={() => (beforeBack ? beforeBack(handleBack) : handleBack())}
              >
                <ChevronLeft size={20} className="size-5" />
              </Button>
            )}
            {/* 좁은 폭에서는 제목을 낱말 단위로만 줄바꿈한다(띄어쓰기 없는 긴 이름은 넘치지 않게 끊는다). */}
            <h1 className="m-0 min-w-0 text-[26px] leading-[1.25] font-extrabold tracking-[-0.03em] break-keep [overflow-wrap:anywhere]">
              {title}
            </h1>
            {showHome && (
              <ButtonLink
                variant="ghost"
                size="icon-sm"
                className={ICON_HIT}
                aria-label="홈"
                render={<Link href="/" />}
              >
                <Home size={20} className="size-5" />
              </ButtonLink>
            )}
          </div>
          {right}
        </div>
      </div>
    </header>
  );
}
