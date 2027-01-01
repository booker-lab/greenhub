'use client';

import { COLOR_OPTIONS } from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { Button, ButtonLabel } from '../../../components/Button';
import { FIELD_INPUT } from '../../../components/form-parts';
import { WorkCard } from '../../../components/WorkCard';
import { choiceClass, FieldBlock } from './FormPrimitives';

export const STEM_OPTIONS = [
  { value: '외대', label: '외대', desc: '1줄기' },
  { value: '쌍대', label: '쌍대', desc: '2줄기' },
  { value: '가지', label: '가지', desc: '다분지' },
  { value: '3대', label: '3대', desc: '3줄기' },
] as const;

const FRAGRANCE_OPTIONS = [
  { value: 'none', label: '없음' },
  { value: 'light', label: '은은' },
  { value: 'strong', label: '진함' },
] as const;

const BLOOM_OPTIONS = [
  { value: 'bud', label: '봉오리' },
  { value: 'half', label: '반개화' },
  { value: 'full', label: '활짝' },
] as const;

const CARE_OPTIONS = [
  { value: 'easy', label: '쉬움' },
  { value: 'normal', label: '보통' },
  { value: 'hard', label: '어려움' },
] as const;

export interface SelectionForm {
  colors: string[];
  stemType: '외대' | '쌍대' | '가지' | '3대';
  fragrance: 'none' | 'light' | 'strong';
  bloomCondition: 'bud' | 'half' | 'full';
  careLevel: 'easy' | 'normal' | 'hard';
  bundleUnit: string;
}

/** 신규 등록과 수정 모두에서 시작하는 선택 기본값(출하 형태는 외대). */
export function defaultSelection(): SelectionForm {
  return {
    colors: [],
    stemType: '외대',
    fragrance: 'none',
    bloomCondition: 'half',
    careLevel: 'normal',
    bundleUnit: '',
  };
}

/**
 * API 상품 응답의 선택 값을 폼 값으로 읽는다.
 * 예전 상품처럼 `selection`이 없고 `colors`만 있거나 `selection`의 일부 키가 빠져도
 * 신규 등록과 같은 기본값으로 채운다.
 */
export function selectionFromProduct(data: {
  selection?: Partial<SelectionForm> | null;
  colors?: string[] | null;
}): SelectionForm {
  const defaults = defaultSelection();
  if (data.selection != null) return { ...defaults, ...data.selection };
  return { ...defaults, colors: data.colors ?? [] };
}

interface Props {
  value: SelectionForm;
  onChange: (v: SelectionForm) => void;
  availableStemTypes?: string[];
  /** 꽃대는 상세페이지 화면이 고친다. 수정 화면은 파일로 채웠을 때만 보인다. */
  showStemType?: boolean;
}

const GROUP = 'flex flex-row flex-wrap items-center justify-start gap-2';
// 선택 버튼: 한 줄에 똑같이 나누되(flex-1) 글자보다 좁아지지 않게 한다(min-w-fit). 자리가 모자라면 GROUP의
// flex-wrap으로 다음 줄로 내려간다. 한 줄 버튼은 높이를 고정하고(높이 auto면 글자 칸이 대문자 높이로 줄어
// 이모지 위아래가 잘린다), 두 줄인 출하 형태 버튼만 내용 높이에 맞춘다(STEM_BUTTON).
const OPTION_BUTTON = 'h-11 min-w-fit flex-1 rounded-[14px] px-2 text-base';
const STEM_BUTTON = 'h-auto min-h-11 min-w-fit flex-1 rounded-[14px] px-2 py-1.5 text-base';

export default function TouchSelector({
  value,
  onChange,
  availableStemTypes,
  showStemType = true,
}: Props) {
  function set<K extends keyof SelectionForm>(key: K, val: SelectionForm[K]) {
    onChange({ ...value, [key]: val });
  }

  function toggleColor(color: string) {
    const colors = value.colors.includes(color)
      ? value.colors.filter((c) => c !== color)
      : [...value.colors, color];
    set('colors', colors);
  }

  const stemOptions = availableStemTypes
    ? STEM_OPTIONS.filter((o) => availableStemTypes.includes(o.value))
    : STEM_OPTIONS;

  return (
    <WorkCard title="꽃 특징">
      <div className="mt-3 flex flex-col gap-4">
        {showStemType && (
          <FieldBlock label="출하 형태">
            <div className={GROUP}>
              {stemOptions.map(({ value: v, label, desc }) => (
                <Button
                  key={v}
                  type="button"
                  onClick={() => set('stemType', v as SelectionForm['stemType'])}
                  className={`${STEM_BUTTON} ${choiceClass(value.stemType === v)}`}
                  variant="outline-gray"
                  aria-pressed={value.stemType === v}
                >
                  <ButtonLabel>
                    <span className="flex flex-col items-center leading-[1.35]">
                      <span className="font-bold">{label}</span>
                      <span className="text-xs font-normal opacity-80">{desc}</span>
                    </span>
                  </ButtonLabel>
                </Button>
              ))}
            </div>
          </FieldBlock>
        )}

        <FieldBlock label="색상" note="(복수 선택 가능)">
          <div className={GROUP}>
            {COLOR_OPTIONS.map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => toggleColor(color)}
                aria-pressed={value.colors.includes(color)}
                className={`min-h-11 min-w-11 cursor-pointer appearance-none rounded-[14px] border border-solid px-3 text-sm whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${choiceClass(value.colors.includes(color))}`}
              >
                {color}
              </button>
            ))}
          </div>
        </FieldBlock>

        <FieldBlock label="향기">
          <div className={GROUP}>
            {FRAGRANCE_OPTIONS.map(({ value: v, label }) => (
              <Button
                key={v}
                type="button"
                onClick={() => set('fragrance', v as SelectionForm['fragrance'])}
                className={`${OPTION_BUTTON} ${choiceClass(value.fragrance === v)}`}
                variant="outline-gray"
                aria-pressed={value.fragrance === v}
              >
                <ButtonLabel>{label}</ButtonLabel>
              </Button>
            ))}
          </div>
        </FieldBlock>

        <FieldBlock label="개화 상태">
          <div className={GROUP}>
            {BLOOM_OPTIONS.map(({ value: v, label }) => (
              <Button
                key={v}
                type="button"
                onClick={() => set('bloomCondition', v as SelectionForm['bloomCondition'])}
                className={`${OPTION_BUTTON} ${choiceClass(value.bloomCondition === v)}`}
                variant="outline-gray"
                aria-pressed={value.bloomCondition === v}
              >
                <ButtonLabel>{label}</ButtonLabel>
              </Button>
            ))}
          </div>
        </FieldBlock>

        <FieldBlock label="관리 난이도">
          <div className={GROUP}>
            {CARE_OPTIONS.map(({ value: v, label }) => (
              <Button
                key={v}
                type="button"
                onClick={() => set('careLevel', v as SelectionForm['careLevel'])}
                className={`${OPTION_BUTTON} ${choiceClass(value.careLevel === v)}`}
                variant="outline-gray"
                aria-pressed={value.careLevel === v}
              >
                <ButtonLabel>{label}</ButtonLabel>
              </Button>
            ))}
          </div>
        </FieldBlock>

        <FieldBlock label="판매 단위">
          <Input
            aria-label="판매 단위"
            placeholder="예: 1분, 3묶음, 1박스"
            value={value.bundleUnit}
            onChange={(e) => set('bundleUnit', e.target.value)}
            className={FIELD_INPUT}
          />
        </FieldBlock>
      </div>
    </WorkCard>
  );
}
