import type { ReactNode } from 'react';

// 상태 칩(ui-redesign-plan.md §5.1). 색만으로 알리지 않도록 늘 글자를 넣는다.
//   paid=결제 완료·지급 대기, prep=준비 중·회차 마감 전, go=배송 중, done=끝난 상태, problem=배송 보류·회수 필요
export type ChipTone = 'paid' | 'prep' | 'go' | 'done' | 'problem';

const TONE: Record<ChipTone, string> = {
  paid: 'bg-(--chip-paid) text-(--chip-paid-on)',
  prep: 'bg-(--chip-prep) text-(--chip-prep-on)',
  go: 'bg-(--chip-go) text-(--chip-go-on)',
  done: 'bg-(--chip-done) text-(--chip-done-on)',
  problem: 'bg-(--chip-problem) text-(--chip-problem-on)',
};

export function StatusChip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex w-fit shrink-0 items-center rounded-[9px] px-[9px] py-1 text-xs font-bold whitespace-nowrap ${TONE[tone]}`}
    >
      {children}
    </span>
  );
}
