'use client';

import { Input } from '@greenhub/ui/components/input';
import type { Ref } from 'react';

interface Props {
  value: string;
  onChange: (next: string) => void;
  phoneSearching: boolean;
  phoneSearchError: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

// 검색 칸의 브라우저 기본 지우기·장식 버튼을 숨긴다.
const NO_SEARCH_BUTTONS =
  '[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none [&::-webkit-search-results-button]:appearance-none [&::-webkit-search-results-decoration]:appearance-none';

/** 주문 목록 통합 검색 한 칸 — 손님 이름·전화·주문번호 */
export function OrderSearchInput({
  value,
  onChange,
  phoneSearching,
  phoneSearchError,
  inputRef,
}: Props) {
  return (
    <div>
      <Input
        ref={inputRef}
        type="search"
        aria-label="주문 검색"
        placeholder="이름·전화·주문번호 검색"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className={`h-11 rounded-[14px] bg-card ${NO_SEARCH_BUTTONS}`}
      />
      {phoneSearching && (
        <p aria-live="polite" className="m-0 mt-1 text-sm text-muted-foreground">
          전화번호로 찾는 중입니다…
        </p>
      )}
      {phoneSearchError && (
        <p className="m-0 mt-1 text-sm text-(--color-danger)">
          전화번호로 찾지 못했습니다. 이름·주문번호가 맞는 주문만 보여 줍니다.
        </p>
      )}
    </div>
  );
}
