'use client';

import { LoadingButton } from '../../../components/Button';
import { ADMIN_MORE_BUTTON } from './adminList';

interface LoadMoreFooterProps {
  hasMore: boolean;
  loadingMore: boolean;
  /** 더 보기 실패 메시지. 목록은 그대로 두고 여기서 다시 시도한다. */
  moreError: string | null;
  onLoadMore: () => void;
}

// 관리자 목록 공통 "더 보기" — 서버가 더 있다고 알릴 때만 보인다(주문·기사 탭 공용).
export function LoadMoreFooter({
  hasMore,
  loadingMore,
  moreError,
  onLoadMore,
}: LoadMoreFooterProps) {
  if (!hasMore) return null;
  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      {moreError && (
        <p role="alert" className="m-0 text-sm text-(--color-danger)">
          {moreError}
        </p>
      )}
      <LoadingButton
        measured
        variant="secondary"
        className={ADMIN_MORE_BUTTON}
        onClick={onLoadMore}
        loading={loadingMore}
      >
        {moreError ? '다시 시도' : '더 보기'}
      </LoadingButton>
    </div>
  );
}
