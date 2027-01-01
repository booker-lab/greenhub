'use client';

import { normalizeTagLine, type TagLine, tagLineProblemMessage } from '@greenhub/shared';
import { Checkbox } from '@greenhub/ui/components/checkbox';
import { FieldLabel } from '@greenhub/ui/components/field';
import { Input } from '@greenhub/ui/components/input';
import { cn } from '@greenhub/ui/lib/utils';
import { useId, useState } from 'react';
import {
  setSameForAll,
  shownTagPots,
  type TagTextInput,
  type TagTextItem,
  tagLineState,
  tagPots,
  writeTagLine,
} from '@/lib/tag-text-fields';
import { TOUCH_CHECKBOX } from '@/lib/touch-target';

// 문구 택(유료 옵션). 고른 화분마다 택에 새길 큰 줄과 작은 줄을 받는다.
// 넘치거나 새길 수 없는 글자는 자르거나 막지 않고 칸 아래에서 알린다. maxLength로 막으면 한글 조합이 끊긴다.
// 칸에서 나올 때 실제로 새겨질 글(정리한 글)로 바꿔 보인다. 적는 중에는 바꾸지 않는다.

function TagLineInput({
  line,
  value,
  onChange,
  showEmpty,
}: {
  line: TagLine;
  value: string;
  onChange: (value: string) => void;
  /** 비어 있다는 안내도 보일지. 적기 전에는 보이지 않는다. */
  showEmpty: boolean;
}) {
  const id = useId();
  const { length, maxLength, problem } = tagLineState(line, value);
  const shown = problem && (problem.kind !== 'empty' || showEmpty) ? problem : null;
  const errorId = shown ? `${id}-error` : undefined;
  const required = line === 'main';
  return (
    <div className="leading-[1.55]">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
        <FieldLabel htmlFor={id} required={required} className="inline-block font-bold">
          {required ? '큰 줄' : '작은 줄 (선택)'}
        </FieldLabel>
        <p
          id={`${id}-count`}
          className="m-0 text-sm tabular-nums"
          style={{
            color: length > maxLength ? 'var(--color-danger)' : 'var(--color-text-secondary)',
          }}
        >
          <span className="sr-only">글자 수 </span>
          {length}/{maxLength}
        </p>
      </div>
      <Input
        id={id}
        required={required}
        autoComplete="off"
        placeholder={required ? '예) 생일 축하해' : '예) 늘 건강하세요'}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onBlur={(event) => {
          const engraved = normalizeTagLine(event.currentTarget.value);
          if (engraved !== value) onChange(engraved);
        }}
        aria-invalid={shown ? true : undefined}
        aria-describedby={[errorId, `${id}-count`].filter(Boolean).join(' ')}
        className="h-[52px] bg-card text-base"
      />
      {shown && (
        <p
          id={errorId}
          className="m-0 mt-1 text-sm leading-[1.45] [overflow-wrap:anywhere]"
          style={{ color: 'var(--color-danger)' }}
        >
          {tagLineProblemMessage(line, shown)}
        </p>
      )}
    </div>
  );
}

export default function TagTextFields({
  items,
  value,
  onChange,
  showProblems,
}: {
  items: readonly TagTextItem[];
  value: TagTextInput;
  onChange: (next: TagTextInput) => void;
  /** 결제를 눌렀는지. 누른 뒤에는 아직 적지 않은 칸도 알린다. */
  showProblems: boolean;
}) {
  const groupId = useId();
  // 한 번 적은 칸. 적었다가 지우면 비었다고 알린다.
  const [edited, setEdited] = useState<readonly string[]>([]);
  const pots = tagPots(items, value);
  return (
    <>
      {pots.length > 1 && (
        <Checkbox
          label="모든 화분에 같은 문구로"
          className={cn(TOUCH_CHECKBOX, '[&_label]:text-base [&_label]:leading-5')}
          checked={value.sameForAll}
          onCheckedChange={(checked) => onChange(setSameForAll(items, value, checked))}
        />
      )}
      {shownTagPots(pots, value).map((pot) => (
        // biome-ignore lint/a11y/useSemanticElements: 칸 이름이 화분마다 같아 묶음 이름으로 가린다. fieldset은 테두리 배치가 다르다.
        <div
          key={pot.key}
          role="group"
          aria-labelledby={`${groupId}-${pot.key}`}
          className="flex flex-col gap-3 p-4"
          style={{ border: 'var(--border)', borderRadius: 'var(--radius)' }}
        >
          <p
            id={`${groupId}-${pot.key}`}
            className="m-0 [overflow-wrap:anywhere]"
            style={{ fontWeight: 'var(--fw-bold)' }}
          >
            {pot.label}
          </p>
          {(['main', 'sub'] as const).map((line) => {
            const field = `${pot.key}:${line}`;
            return (
              <TagLineInput
                key={line}
                line={line}
                value={pot.text[line]}
                showEmpty={showProblems || edited.includes(field)}
                onChange={(next) => {
                  if (!edited.includes(field)) setEdited([...edited, field]);
                  onChange(writeTagLine(value, pot, line, next));
                }}
              />
            );
          })}
        </div>
      ))}
      <p className="m-0 text-sm leading-[1.55]" style={{ color: 'var(--color-text-secondary)' }}>
        적은 그대로 새겨요. 고치려면 주문 마감 전에 취소하고 다시 주문해 주세요.
      </p>
    </>
  );
}
