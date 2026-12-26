import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
  type Variety,
  type VarietyOccasion,
} from '@greenhub/shared';
import { textLength } from '../../../lib/textLength';

// 품종 도감 작성 화면(상품 등록·상세페이지 개편 T2) 순수 로직.
// 저장은 PATCH /varieties/:id에 도감 칸(intro·careGuide·occasions)만 보낸다.
// careGuide는 보낸 객체가 기존 객체를 통째로 대신하므로 세 칸을 항상 함께 보낸다.

export interface VarietyDogamForm {
  intro: string;
  careGuide: {
    watering: string;
    light: string;
    temperature: string;
  };
  occasions: VarietyOccasion[];
}

export type VarietyDogamPayload = VarietyDogamForm;

export type VarietyDogamField =
  | 'intro'
  | 'watering'
  | 'light'
  | 'temperature';

export interface VarietyDogamValidationError {
  field: VarietyDogamField;
  maxLength: number;
}

export type VarietyDogamValidationResult =
  | { ok: true; payload: VarietyDogamPayload }
  | { ok: false; error: VarietyDogamValidationError };

const CARE_FIELDS = ['watering', 'light', 'temperature'] as const;

const CARE_FIELD_LABEL: Record<(typeof CARE_FIELDS)[number], string> = {
  watering: '물 주기',
  light: '빛',
  temperature: '온도',
};

/** 목록에서 받은 품종을 편집 칸 초기값으로 옮긴다. 없는 도감 칸은 빈칸이다. */
export function createVarietyDogamForm(
  variety?: Pick<Variety, 'intro' | 'careGuide' | 'occasions'> | null,
): VarietyDogamForm {
  return {
    intro: variety?.intro ?? '',
    careGuide: {
      watering: variety?.careGuide?.watering ?? '',
      light: variety?.careGuide?.light ?? '',
      temperature: variety?.careGuide?.temperature ?? '',
    },
    occasions: normalizeVarietyOccasions(variety?.occasions),
  };
}

/** 저장하지 않은 도감 글이 있는지. 두 값 모두 createVarietyDogamForm이 만든 모양이라 그대로 비교한다. */
export function hasVarietyDogamEdits(
  form: VarietyDogamForm | null,
  saved: VarietyDogamForm | null,
): boolean {
  return JSON.stringify(form) !== JSON.stringify(saved);
}

/**
 * 표시 순서(VARIETY_OCCASIONS) 기준으로 정리한다.
 * 정해진 목록 밖의 값과 겹친 값은 떨어낸다.
 */
export function normalizeVarietyOccasions(
  occasions: readonly (VarietyOccasion | string)[] | null | undefined,
): VarietyOccasion[] {
  const chosen = new Set<string>(occasions ?? []);
  return VARIETY_OCCASIONS.filter((occasion) => chosen.has(occasion));
}

/** 켜고 끄기 — 결과는 항상 VARIETY_OCCASIONS 순서이고 겹치지 않는다. */
export function toggleVarietyOccasion(
  occasions: readonly (VarietyOccasion | string)[] | null | undefined,
  occasion: VarietyOccasion,
): VarietyOccasion[] {
  const current = normalizeVarietyOccasions(occasions);
  const next = current.includes(occasion)
    ? current.filter((value) => value !== occasion)
    : [...current, occasion];
  return normalizeVarietyOccasions(next);
}

/**
 * 입력 앞뒤 공백을 정리해 저장 payload를 만든다.
 * 빈칸은 빈 문자열로 보낸다(varieties.service.ts는 빈 문자열을 그대로 저장하고, 화면은 빈 칸을 구역 생략으로 읽는다).
 * occasions는 빈 배열로 보내면 기존 선택이 지워진다.
 */
export function buildVarietyDogamPayload(form: VarietyDogamForm): VarietyDogamPayload {
  return {
    intro: form.intro.trim(),
    careGuide: {
      watering: form.careGuide.watering.trim(),
      light: form.careGuide.light.trim(),
      temperature: form.careGuide.temperature.trim(),
    },
    occasions: normalizeVarietyOccasions(form.occasions),
  };
}

/** 공백을 정리한 뒤의 길이로 상한을 검사한다(API MaxLength와 같은 방식으로 센다). */
export function validateVarietyDogam(form: VarietyDogamForm): VarietyDogamValidationResult {
  const payload = buildVarietyDogamPayload(form);
  if (textLength(payload.intro) > VARIETY_INTRO_MAX_LENGTH) {
    return {
      ok: false,
      error: { field: 'intro', maxLength: VARIETY_INTRO_MAX_LENGTH },
    };
  }
  for (const field of CARE_FIELDS) {
    if (textLength(payload.careGuide[field]) > VARIETY_CARE_TEXT_MAX_LENGTH) {
      return {
        ok: false,
        error: { field, maxLength: VARIETY_CARE_TEXT_MAX_LENGTH },
      };
    }
  }
  return { ok: true, payload };
}

export function describeVarietyDogamValidationError(error: VarietyDogamValidationError): string {
  const label = error.field === 'intro' ? '품종 소개' : CARE_FIELD_LABEL[error.field];
  return `${label}는 ${error.maxLength}자까지 쓸 수 있습니다.`;
}

export const VARIETY_CATEGORY_LABEL: Record<Variety['category'], string> = {
  cut_flower: '절화',
  orchid: '난',
  foliage: '관엽',
};

/** 목록 보조 줄 — 분류 · 품종 하위 분류(예: "난 · phalaenopsis"). */
export function formatVarietyMeta(
  variety: Pick<Variety, 'category' | 'subCategory'>,
): string {
  const category = VARIETY_CATEGORY_LABEL[variety.category] ?? variety.category;
  const subCategory = variety.subCategory?.trim();
  return subCategory ? `${category} · ${subCategory}` : category;
}

/** 도감 글이 하나라도 있는지 — 목록의 작성 여부 표시에 쓴다. */
export function hasVarietyDogam(
  variety: Pick<Variety, 'intro' | 'careGuide' | 'occasions'>,
): boolean {
  const payload = buildVarietyDogamPayload(createVarietyDogamForm(variety));
  return (
    payload.intro.length > 0 ||
    payload.careGuide.watering.length > 0 ||
    payload.careGuide.light.length > 0 ||
    payload.careGuide.temperature.length > 0 ||
    payload.occasions.length > 0
  );
}

export function formatVarietyDogamStatus(
  variety: Pick<Variety, 'intro' | 'careGuide' | 'occasions'>,
): string {
  return hasVarietyDogam(variety) ? '도감 작성됨' : '도감 미작성';
}
