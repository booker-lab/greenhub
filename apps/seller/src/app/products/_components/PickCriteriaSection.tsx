'use client';

import {
  PRODUCT_PICK_CRITERIA_MAX,
  PRODUCT_PICK_CRITERION_MAX_LENGTH,
} from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { useEffect, useId, useState } from 'react';
import { textLength } from '../../../lib/textLength';
import { Button, ButtonLabel } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import { FieldCard } from './FormPrimitives';
import {
  addPickCriterion,
  FREQUENT_PICK_CRITERIA,
  togglePickCriterion,
} from './pickCriteria';

// ② 디자인 방향(§3.2): 선택 표시는 흰 바탕 + 검정 1px 테두리 + 굵은 검정 글자(주문 선택 칩과 같은 규칙).
const SELECTED_STYLE = {
  backgroundColor: 'var(--color-bg)',
  borderColor: 'var(--color-text)',
  color: 'var(--color-text)',
  fontWeight: 'var(--fw-bold)',
} as const;

const TEXT = 'm-0 p-0 text-base font-normal';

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
    <FieldCard label={`고르는 기준 (최대 ${PRODUCT_PICK_CRITERIA_MAX}개, 하나에 ${PRODUCT_PICK_CRITERION_MAX_LENGTH}자까지)`}>
      <div className="flex flex-col gap-3">
        <p
          className={TEXT}
          style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
        >
          경매에서 이 기준에 맞는 꽃만 골라 보내드려요. 고객 상품 상세의 &ldquo;이렇게 골라
          보내드려요&rdquo;에 이대로 보여요.
        </p>

        <div className="flex flex-col gap-1.5">
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
          >
            자주 쓰는 기준
          </p>
          <div className="flex flex-row flex-wrap items-center justify-start gap-2">
            {FREQUENT_PICK_CRITERIA.map((criterion) => {
              const selected = value.includes(criterion);
              const disabled = !selected && full;
              return (
                <Button
                  key={criterion}
                  type="button"
                  size="md"
                  variant="outline-gray"
                  className="h-auto min-h-11 min-w-fit px-2.5 py-1"
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => onChange(togglePickCriterion(value, criterion))}
                  style={selected ? SELECTED_STYLE : {}}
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
              size="md"
              className="flex-1 rounded-xl"
            />
            <Button
              type="button"
              variant="outline-green"
              size="md"
              className="shrink-0"
              disabled={!canAdd}
              onClick={addDirect}
            >
              <ButtonLabel>넣기</ButtonLabel>
            </Button>
          </div>
        </Field>
        {full && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            기준은 {PRODUCT_PICK_CRITERIA_MAX}개까지 넣을 수 있어요. 하나를 빼고 넣어 주세요.
          </p>
        )}
        {!full && duplicate && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            이미 넣은 기준이에요.
          </p>
        )}
        {!full && tooLong && (
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
          >
            기준은 하나에 {PRODUCT_PICK_CRITERION_MAX_LENGTH}자까지 쓸 수 있어요.
          </p>
        )}

        <div className="flex flex-col gap-1.5">
          <p
            className={TEXT}
            style={{ fontSize: 'var(--font-size-sm)', fontWeight: 'var(--fw-bold)' }}
          >
            넣은 기준 {value.length} / {PRODUCT_PICK_CRITERIA_MAX}
          </p>
          {value.length === 0 ? (
            <p
              className={TEXT}
              style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}
            >
              아직 넣은 기준이 없어요.
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {value.map((criterion) => (
                <li
                  key={criterion}
                  className="flex flex-row flex-nowrap items-center justify-between gap-2 rounded-lg px-3 py-2"
                  style={{ backgroundColor: 'var(--color-surface-muted)' }}
                >
                  <span className={`${TEXT} break-keep`}>{criterion}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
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
