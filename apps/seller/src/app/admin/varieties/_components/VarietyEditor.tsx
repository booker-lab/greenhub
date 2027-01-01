'use client';

import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
  VARIETY_OCCASION_LABELS,
  type Variety,
  type VarietyOccasion,
} from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { Textarea } from '@greenhub/ui/components/textarea';
import { Button } from '../../../../components/Button';
import { Field, FieldDescription, FieldLabel } from '../../../../components/Field';
import { textLength } from '../../../../lib/textLength';
import { formatVarietyMeta, type VarietyDogamForm } from '../_lib';

interface VarietyEditorProps {
  variety: Variety;
  form: VarietyDogamForm;
  saving: boolean;
  /** 저장 중이 아니어도 저장을 막는다(파일을 읽는 동안). */
  saveDisabled?: boolean;
  error: string | null;
  onIntroChange: (value: string) => void;
  onCareChange: (field: keyof VarietyDogamForm['careGuide'], value: string) => void;
  onToggleOccasion: (occasion: VarietyOccasion) => void;
  onSave: () => void;
}

const CARE_FIELDS: {
  field: keyof VarietyDogamForm['careGuide'];
  id: string;
  label: string;
  placeholder: string;
}[] = [
  {
    field: 'watering',
    id: 'variety-care-watering',
    label: '물 주기',
    placeholder: '예: 겉흙이 마르면 7~10일에 한 번',
  },
  {
    field: 'light',
    id: 'variety-care-light',
    label: '빛',
    placeholder: '예: 커튼 너머 밝은 창가',
  },
  {
    field: 'temperature',
    id: 'variety-care-temperature',
    label: '온도',
    placeholder: '예: 18~25℃',
  },
];

const COUNTER = 'm-0 text-right text-[13px] leading-[18px] text-[var(--color-text-secondary)] tabular-nums';
const CHIP_BASE =
  'min-h-11 cursor-pointer rounded-full px-4 text-[15px] leading-[22px] transition-colors';
const CHIP_SELECTED = 'border border-foreground bg-card font-bold text-foreground';
const CHIP_UNSELECTED =
  'border border-rule bg-frame font-normal text-[var(--color-text-secondary)]';

// 품종 하나의 도감 편집 칸 — 소개, 키우는 법 3칸, 이럴 때 좋아요(목록에서 여러 개 고르기).
// 상한값은 @greenhub/shared 상수를 그대로 쓴다.
export function VarietyEditor({
  variety,
  form,
  saving,
  saveDisabled = false,
  error,
  onIntroChange,
  onCareChange,
  onToggleOccasion,
  onSave,
}: VarietyEditorProps) {
  const selectedOccasions = new Set(form.occasions);
  return (
    <section aria-label={`${variety.name} 품종 도감 편집`} className="flex flex-col gap-4">
      <div className="min-w-0">
        <h2 className="m-0 text-[18px] leading-[26px] font-extrabold text-foreground [word-break:keep-all]">
          {variety.name}
        </h2>
        <p className="m-0 mt-0.5 text-[13px] leading-[18px] text-[var(--color-text-secondary)]">
          {formatVarietyMeta(variety)}
        </p>
      </div>

      {error !== null && (
        <p
          role="alert"
          className="m-0 rounded-[8px] bg-[var(--color-danger-surface)] px-4 py-3 text-[15px] leading-[22px] text-foreground [word-break:keep-all]"
        >
          {error} 입력 내용은 그대로 있으니 다시 시도해 주세요.
        </p>
      )}

      <Field>
        <FieldLabel htmlFor="variety-intro">품종 소개</FieldLabel>
        <FieldDescription>
          고객 상세페이지에 보이는 2~3문장 소개입니다. 비우면 그 구역이 빠집니다.
        </FieldDescription>
        <Textarea
          id="variety-intro"
          autosize
          minRows={3}
          value={form.intro}
          placeholder="예: 진분홍 꽃잎이 꽃대를 따라 줄지어 피는 호접란입니다."
          onChange={(event) => onIntroChange(event.currentTarget.value)}
        />
        <p className={COUNTER}>
          {textLength(form.intro)}/{VARIETY_INTRO_MAX_LENGTH}
        </p>
      </Field>

      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="m-0 mb-1 p-0 text-[16px] leading-[24px] font-extrabold text-foreground">
          키우는 법
        </legend>
        <p className="m-0 text-[13px] leading-[18px] text-[var(--color-text-secondary)] [word-break:keep-all]">
          비운 칸은 고객 상세페이지에서 빠집니다.
        </p>
        {CARE_FIELDS.map(({ field, id, label, placeholder }) => (
          <Field key={field}>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input
              id={id}
              value={form.careGuide[field]}
              placeholder={placeholder}
              onChange={(event) => onCareChange(field, event.currentTarget.value)}
            />
            <p className={COUNTER}>
              {textLength(form.careGuide[field])}/{VARIETY_CARE_TEXT_MAX_LENGTH}
            </p>
          </Field>
        ))}
      </fieldset>

      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="m-0 p-0 text-[16px] leading-[24px] font-extrabold text-foreground">
          이럴 때 좋아요
        </legend>
        <p className="m-0 text-[13px] leading-[18px] text-[var(--color-text-secondary)] [word-break:keep-all]">
          해당하는 상황을 모두 고르세요. 아무것도 고르지 않으면 이 구역이 빠집니다.
        </p>
        <div className="flex flex-wrap gap-2">
          {VARIETY_OCCASIONS.map((occasion) => {
            const selected = selectedOccasions.has(occasion);
            return (
              <button
                key={occasion}
                type="button"
                aria-pressed={selected}
                onClick={() => onToggleOccasion(occasion)}
                className={`${CHIP_BASE} ${selected ? CHIP_SELECTED : CHIP_UNSELECTED}`}
              >
                {VARIETY_OCCASION_LABELS[occasion]}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="flex justify-end">
        <Button
          onClick={onSave}
          disabled={saving || saveDisabled}
          className="h-10 rounded-[8px] px-4 text-[15px] max-[1100px]:h-11 max-sm:w-full"
        >
          {saving ? '저장 중...' : '저장하기'}
        </Button>
      </div>
    </section>
  );
}
