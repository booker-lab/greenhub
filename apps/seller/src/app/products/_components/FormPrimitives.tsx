'use client';

import type { ReactNode } from 'react';
import { Button, ButtonLabel } from '../../../components/Button';
import { WorkCard } from '../../../components/WorkCard';

// 상품 등록·수정 화면의 카드와 고르기 버튼(ui-redesign-plan.md §5.3).

/** 고른 항목. 색만으로 알리지 않게 굵은 글자와 aria-pressed(부르는 쪽)를 함께 쓴다. */
export const SELECTED_CLASS =
  'border-transparent bg-(--tab-on) font-bold text-(--tab-on-text) hover:bg-(--tab-on)';
/** 아직 고르지 않은 항목. */
export const UNSELECTED_CLASS =
  'border-input bg-transparent font-normal text-foreground hover:bg-(--color-surface-muted)';

export const choiceClass = (selected: boolean) => (selected ? SELECTED_CLASS : UNSELECTED_CLASS);

/** 이름 붙은 입력 한 칸. 카드 안에 여러 개를 쌓는다. */
export function FieldBlock({
  label,
  note,
  children,
}: {
  label: string;
  /** 이름 옆 보조 글자(복수 선택 가능 등). */
  note?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="m-0 mb-1.5 text-sm font-bold">
        {label}
        {note && <span className="font-normal text-muted-foreground"> {note}</span>}
      </p>
      {children}
    </div>
  );
}

/** 제목 붙은 카드. */
export function FieldCard({ label, children }: { label: string; children: ReactNode }) {
  return (
    <WorkCard title={label}>
      <div className="mt-3">{children}</div>
    </WorkCard>
  );
}

/** 단일 선택 버튼 행 (카테고리·배송 사이즈 등 동일 패턴). */
export function ChoiceRow({
  options,
  value,
  onChange,
}: {
  options: readonly { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-row flex-wrap items-center justify-start gap-2">
      {options.map(({ value: v, label }) => (
        <Button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={`h-11 flex-1 rounded-[14px] text-base ${choiceClass(value === v)}`}
          variant="outline-gray"
        >
          <ButtonLabel>{label}</ButtonLabel>
        </Button>
      ))}
    </div>
  );
}
