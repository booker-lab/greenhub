'use client';

import { ERROR_TEXT, HINT, SUB_BUTTON } from '@/components/form-parts';
import { LoadingButton } from '../../../components/Button';

interface LoadMoreSettlementsProps {
  loadedCount: number;
  loadingMore: boolean;
  error: string;
  onLoadMore: () => void;
}

/** 서버가 같은 조건의 정산이 더 있다고 알려 준 경우에만 보인다. 불러온 범위와 CSV 범위를 함께 알린다. */
export function LoadMoreSettlements({
  loadedCount,
  loadingMore,
  error,
  onLoadMore,
}: LoadMoreSettlementsProps) {
  return (
    <div className="flex flex-col items-center gap-1.5 py-3">
      <p className={`${HINT} text-center`}>
        {loadedCount}건까지 불러왔습니다. 정산이 더 있으며, CSV에는 불러온 건만 담깁니다.
      </p>
      {error && (
        <p role="alert" className={`${ERROR_TEXT} text-center`}>
          {error}
        </p>
      )}
      <LoadingButton
        measured
        variant="light"
        className={SUB_BUTTON}
        buttonHeight={48}
        onClick={onLoadMore}
        loading={loadingMore}
      >
        더 보기
      </LoadingButton>
    </div>
  );
}
