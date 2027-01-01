'use client';

import { Input } from '@greenhub/ui/components/input';
import { ErrorState } from '../../../components/StateViews';

interface Props {
  value: string;
  onChange: (next: string) => void;
  serverSearching: boolean;
  serverSearchError: boolean;
  /** 실패한 전화번호·주소 검색을 다시 한다. */
  onRetry: () => void;
}

// 검색 칸의 브라우저 기본 지우기·장식 버튼을 숨긴다.
const NO_SEARCH_BUTTONS =
  '[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none [&::-webkit-search-results-button]:appearance-none [&::-webkit-search-results-decoration]:appearance-none';

/** 주문 목록 통합 검색 한 칸 — 손님 이름·전화·주소·주문번호 */
export function OrderSearchInput({
  value,
  onChange,
  serverSearching,
  serverSearchError,
  onRetry,
}: Props) {
  return (
    <div>
      <Input
        type="search"
        aria-label="주문 검색"
        placeholder="이름·전화·주소·주문번호 검색"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={`h-11 rounded-[14px] bg-card ${NO_SEARCH_BUTTONS}`}
      />
      {serverSearching && (
        <p aria-live="polite" className="m-0 mt-1 text-sm text-muted-foreground">
          전화번호와 주소로 찾는 중이에요…
        </p>
      )}
      {serverSearchError && (
        <div className="mt-2">
          <ErrorState
            text="연결이 안 돼 전화번호와 주소로는 아직 못 찾았어요."
            onRetry={onRetry}
            retryLabel="다시 찾기"
          />
        </div>
      )}
    </div>
  );
}
