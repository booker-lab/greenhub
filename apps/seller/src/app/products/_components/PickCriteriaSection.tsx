'use client';

import { PRODUCT_PICK_CRITERIA_MAX, PRODUCT_PICK_CRITERION_MAX_LENGTH } from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { useEffect, useId, useState } from 'react';
import { Button, ButtonLabel } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import { FIELD_INPUT, HINT, SUB_BUTTON } from '../../../components/form-parts';
import { textLength } from '../../../lib/textLength';
import { choiceClass, FieldCard } from './FormPrimitives';
import { addPickCriterion, FREQUENT_PICK_CRITERIA, togglePickCriterion } from './pickCriteria';

interface PickCriteriaSectionProps {
  value: string[];
  onChange: (next: string[]) => void;
  /** 초기화를 누를 때마다 바뀌는 값. 바뀌면 직접 쓰기 칸을 비운다. */
  resetToken?: number;
}

/** 상품의 "고르는 기준" 구역. 자주 쓰는 기준 칩을 누르거나 직접 써서 넣는다. */
export function PickCriteriaSection({ value, onChange, resetToken }: PickCriteriaSectionProps) {
  const inputId = useId();
  const [input, setInput] = useState('');
  const trimmed = input.trim();
  const full = value.length >= PRODUCT_PICK_CRITERIA_MAX;
  const duplicate = trimmed.length > 0 && value.includes(trimmed);
  const tooLong = trimmed.length > 0 && textLength(trimmed) > PRODUCT_PICK_CRITERION_MAX_LENGTH;
  const canAdd = trimmed.length > 0 && !full && !duplicate && !tooLong;

  useEffect(() => {
    if (resetToken === undefined) return;
    setInput('');
  }, [resetToken]);

  function addDirect() {
    if (!canAdd) return;
    const next = addPickCriterion(value, input);
    onChange(next);
    setInput('');
  }

  return (
    <FieldCard
      label={`고르는 기준 (최대 ${PRODUCT_PICK_CRITERIA_MAX}개, 하나에 ${PRODUCT_PICK_CRITERION_MAX_LENGTH}자까지)`}
    >
      <div className="flex flex-col gap-3">
        <p className={HINT}>
          경매에서 이 기준에 맞는 꽃만 골라 보내드려요. 고객 상품 상세의 &ldquo;이렇게 골라
          보내드려요&rdquo;에 이대로 보여요.
        </p>

        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-sm font-bold">자주 쓰는 기준</p>
          <div className="flex flex-row flex-wrap items-center justify-start gap-2">
            {FREQUENT_PICK_CRITERIA.map((criterion) => {
              const selected = value.includes(criterion);
              const disabled = !selected && full;
              return (
                <Button
                  key={criterion}
                  type="button"
                  variant="outline-gray"
                  className={`h-11 min-w-fit rounded-[14px] px-3 ${choiceClass(selected)}`}
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => onChange(togglePickCriterion(value, criterion))}
                >
                  <ButtonLabel>{criterion}</ButtonLabel>
                </Button>
              );
            })}
          </div>
        </div>

        <Field>
          <FieldLabel htmlFor={inputId}>직접 쓰기</FieldLabel>
          <div className="flex flex-row flex-nowrap items-center justify-start gap-2">
            <Input
              id={inputId}
              placeholder="예: 꽃대가 곧게 뻗은 것"
              value={input}
              disabled={full}
              onChange={(event) => setInput(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                addDirect();
              }}
              className={`${FIELD_INPUT} flex-1`}
            />
            <Button
              type="button"
              variant="light"
              className={`${SUB_BUTTON} shrink-0`}
              disabled={!canAdd}
              onClick={addDirect}
            >
              <ButtonLabel>넣기</ButtonLabel>
            </Button>
          </div>
        </Field>
        {full && (
          <p className={HINT}>
            기준은 {PRODUCT_PICK_CRITERIA_MAX}개까지 넣을 수 있어요. 하나를 빼고 넣어 주세요.
          </p>
        )}
        {!full && duplicate && <p className={HINT}>이미 넣은 기준이에요.</p>}
        {!full && tooLong && (
          <p className={HINT}>
            기준은 하나에 {PRODUCT_PICK_CRITERION_MAX_LENGTH}자까지 쓸 수 있어요.
          </p>
        )}

        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-sm font-bold">
            넣은 기준 {value.length} / {PRODUCT_PICK_CRITERIA_MAX}
          </p>
          {value.length === 0 ? (
            <p className={HINT}>아직 넣은 기준이 없어요.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {value.map((criterion) => (
                <li
                  key={criterion}
                  className="flex items-center justify-between gap-2 rounded-[14px] bg-frame py-1 pr-1 pl-3.5"
                >
                  <span className="min-w-0 break-keep [overflow-wrap:anywhere]">{criterion}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-11 min-w-11 shrink-0 rounded-[12px] px-3"
                    aria-label={`${criterion} 빼기`}
                    onClick={() => onChange(value.filter((item) => item !== criterion))}
                  >
                    <ButtonLabel>빼기</ButtonLabel>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </FieldCard>
  );
}
