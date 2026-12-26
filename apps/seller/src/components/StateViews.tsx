'use client';

import { Loader } from '@greenhub/ui/components/loader';
import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';

/** 로딩 스피너. fullPage=true면 화면 전체 중앙 정렬. */
export function LoadingState({ fullPage = false }: { fullPage?: boolean }) {
  return (
    <div
      className={
        fullPage
          ? 'flex min-h-dvh items-center justify-center bg-frame'
          : 'flex items-center justify-center py-20'
      }
    >
      <Loader size="sm" />
    </div>
  );
}

/** 빈 목록 안내 (아이콘 + 문구 + 선택 액션). */
export function EmptyState({
  icon,
  text,
  action,
}: {
  icon?: ReactNode;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-4 py-16 text-center text-muted-foreground">
      {icon}
      <p className="m-0 p-0 text-base break-keep">{text}</p>
      {action}
    </div>
  );
}

/** 문제 안내 상자(ui-redesign-plan.md §5.1). 색과 함께 아이콘과 글자를 둔다. */
export function ProblemBox({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-(--problem-box) px-4 py-3 text-sm text-(--problem-box-on)">
      <CircleAlert className="size-5 shrink-0 text-(--color-danger)" aria-hidden />
      <div className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">{children}</div>
      {action}
    </div>
  );
}

/** 목록을 아직 한 번도 받지 못했는데 조회가 실패했는지. 이때 빈 목록은 "없음"이나 0건이 아니라 모르는 것이다. */
export function isUnread(error: string | null, hasLoaded: boolean): boolean {
  return Boolean(error) && !hasLoaded;
}

/** 불러오지 못했을 때. 다시 시도 버튼은 onRetry가 있을 때만 그린다. */
export function ErrorState({
  text,
  onRetry,
  retrying = false,
  retryLabel = '다시 시도',
}: {
  text: ReactNode;
  onRetry?: () => void;
  retrying?: boolean;
  retryLabel?: string;
}) {
  return (
    <div role="alert">
      <ProblemBox
        action={
          onRetry && (
            <Button variant="outline-gray" className="h-11" onClick={onRetry} disabled={retrying}>
              {retrying ? '불러오는 중' : retryLabel}
            </Button>
          )
        }
      >
        {text}
      </ProblemBox>
    </div>
  );
}
