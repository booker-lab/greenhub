'use client';

import { Button } from '../../../../components/Button';
import type { VarietyPackageDone } from '../_useVarietyPackageImport';

/** 파일로 채운 결과와 되돌리기. 늘 그려 두어야 글이 바뀔 때 스크린리더가 읽는다. */
export function VarietyPackageNotice({
  done,
  undone,
  disabled,
  onUndo,
}: {
  done: VarietyPackageDone | null;
  undone: boolean;
  disabled: boolean;
  onUndo: () => void;
}) {
  const shown = done !== null || undone;
  return (
    <div
      className={
        shown
          ? 'mb-4 flex flex-col items-start gap-3 rounded-[8px] border border-rule px-4 py-3 text-[15px] leading-[22px] text-foreground [overflow-wrap:anywhere] [word-break:keep-all]'
          : 'sr-only'
      }
    >
      <div role="status">
        {done && (
          <>
            <p className="m-0 font-bold">{done.title}을 불러왔어요.</p>
            <p className="m-0">채운 칸: {done.filled.join(', ')}</p>
            {done.note && (
              <p className="m-0 text-[var(--color-text-secondary)]">{done.note}</p>
            )}
            <p className="m-0 text-[var(--color-text-secondary)]">
              아직 저장하지 않았어요. 아래를 확인하고 저장해 주세요.
            </p>
          </>
        )}
        {undone && <p className="m-0">불러오기 전으로 되돌렸어요.</p>}
      </div>
      {done && (
        <Button
          variant="outline-gray"
          className="h-11 rounded-[8px]"
          disabled={disabled}
          onClick={onUndo}
        >
          불러오기 전으로 되돌리기
        </Button>
      )}
    </div>
  );
}
