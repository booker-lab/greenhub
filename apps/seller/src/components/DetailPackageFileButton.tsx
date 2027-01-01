'use client';

import { useRef } from 'react';
import { DETAIL_PACKAGE_ACCEPT } from '../lib/detail-package-file';
import { Button } from './Button';

/** 상세페이지 파일 하나를 고르는 버튼. 상품 화면과 품종 도감 화면이 함께 쓴다. */
export function DetailPackageFileButton({
  onPick,
  disabled,
  label = '파일 불러오기',
}: {
  onPick: (file: File) => void;
  disabled: boolean;
  /** 읽거나 올리는 동안 보일 말 */
  label?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="plain"
        className="h-11 rounded-[14px]"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {label}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept={DETAIL_PACKAGE_ACCEPT}
        aria-label="상세페이지 파일"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // 같은 파일을 다시 골라도 알 수 있게 칸을 비운다.
          event.target.value = '';
          if (file) onPick(file);
        }}
      />
    </>
  );
}
