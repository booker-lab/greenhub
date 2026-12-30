'use client';

import { Loader } from '@greenhub/ui/components/loader';
import type { ReactNode } from 'react';
import { Button } from './Button';

// ① 외형 유지(UI 교체 P4): Mantine Loader sm(22px, 주색)·Group(가운데·py 80)·Stack(gap md 16px)·Text와 같은 값.

/** 로딩 스피너. fullPage=true면 화면 전체 중앙 정렬. */
export function LoadingState({ fullPage = false }: { fullPage?: boolean }) {
  if (fullPage) {
    return (
      <div
        style={{
          minHeight: '100vh',
          backgroundColor: 'var(--frame)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Loader size="sm" />
      </div>
    );
  }
  return (
    <div className="flex flex-row flex-wrap items-center justify-center gap-4 py-20">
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
    <div
      className="flex flex-col items-center justify-center gap-4 py-20"
      style={{ color: 'var(--color-text-secondary)' }}
    >
      {icon}
      <p className="m-0 p-0 font-normal" style={{ fontSize: 'var(--font-size-sm)' }}>
        {text}
      </p>
      {action}
    </div>
  );
}

/** 목록을 아직 한 번도 받지 못했는데 조회가 실패했는지. 이때 빈 목록은 "없음"이나 0건이 아니라 모르는 것이다. */
export function isUnread(error: string | null, hasLoaded: boolean): boolean {
  return Boolean(error) && !hasLoaded;
}

/** 목록을 읽지 못했을 때의 안내와 다시 시도 버튼. */
export function ReadFailedState({
  text,
  onRetry,
  retryLabel = '다시 시도',
}: {
  text: string;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <div role="alert">
      <EmptyState
        text={text}
        action={
          <Button className="h-11" variant="outline-gray" onClick={onRetry}>
            {retryLabel}
          </Button>
        }
      />
    </div>
  );
}
