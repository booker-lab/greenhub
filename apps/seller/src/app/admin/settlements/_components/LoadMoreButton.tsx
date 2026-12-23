'use client';

import { LoadingButton } from '../../../../components/Button';
import { ADMIN_MORE_BUTTON } from '../../_components/adminList';

interface LoadMoreButtonProps {
  loadedCount: number;
  loadingMore: boolean;
  error: string;
  onLoadMore: () => void;
}

/** 판매자 정산 LoadMoreSettlements와 같은 모양. 서버가 같은 조건의 정산이 더 있다고 알린 경우에만 보인다. */
export function LoadMoreButton({
  loadedCount,
  loadingMore,
  error,
  onLoadMore,
}: LoadMoreButtonProps) {
  return (
    <div className="flex flex-col items-center gap-2 py-4">
      <p className="m-0 text-center text-xs break-keep text-muted-foreground">
        {loadedCount}건까지 불러왔습니다. 합계는 조건 전체 기준이고, 계좌 없음·지급 보류와 가게별
        묶음은 불러온 행 기준입니다.
      </p>
      {error && (
        <p role="alert" className="m-0 text-center text-sm text-(--color-danger)">
          {error}
        </p>
      )}
      <LoadingButton
        measured
        variant="secondary"
        className={ADMIN_MORE_BUTTON}
        onClick={onLoadMore}
        loading={loadingMore}
      >
        더 보기
      </LoadingButton>
    </div>
  );
}
