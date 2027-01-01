import {
  type DetailPackageVariety,
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
  type Variety,
  type VarietyOccasion,
} from '@greenhub/shared';
import { isSameFlowerName } from '../../../lib/detail-package-file';
import { holdsUnsavedText, type ImportUndo } from '../../../lib/import-undo';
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

/** 상세페이지 파일이 바꾸는 도감 칸. 되돌릴 때도 같은 모양으로 그 앞의 값을 담는다. */
export type VarietyDogamPatch = Partial<
  Pick<VarietyDogamForm, 'intro' | 'occasions'> & VarietyDogamForm['careGuide']
>;

export type VarietyDogamUndo = ImportUndo<Required<VarietyDogamPatch>>;

/** 파일에서 도감에 넣을 값. 파일에 없는 칸은 결과에도 없다. */
export function varietyDogamPatch(variety: DetailPackageVariety): VarietyDogamPatch {
  const patch: VarietyDogamPatch = { ...variety.careGuide };
  if (variety.intro !== undefined) patch.intro = variety.intro;
  if (variety.occasions) patch.occasions = normalizeVarietyOccasions(variety.occasions);
  return patch;
}

/** 편집 칸에 값을 넣는다. 값에 없는 칸은 그대로다. */
export function withVarietyDogamPatch(
  form: VarietyDogamForm,
  { intro, occasions, ...care }: VarietyDogamPatch,
): VarietyDogamForm {
  return {
    intro: intro ?? form.intro,
    careGuide: { ...form.careGuide, ...care },
    occasions: occasions ?? form.occasions,
  };
}

/** 같은 칸들의 이 글에서의 값. 되돌릴 때 withVarietyDogamPatch에 그대로 넣는다. */
export function varietyDogamNow(
  form: VarietyDogamForm,
  patch: VarietyDogamPatch,
): VarietyDogamPatch {
  const now: Required<VarietyDogamPatch> = {
    intro: form.intro,
    ...form.careGuide,
    occasions: form.occasions,
  };
  return Object.fromEntries(
    Object.keys(patch).map((key) => [key, now[key as keyof VarietyDogamPatch]]),
  );
}

/** 채운 칸의 화면 이름. 화면에 보이는 순서다. */
export function varietyDogamPatchLabels(patch: VarietyDogamPatch): string[] {
  return [
    ...(patch.intro !== undefined ? ['품종 소개'] : []),
    ...CARE_FIELDS.filter((field) => patch[field] !== undefined).map(
      (field) => CARE_FIELD_LABEL[field],
    ),
    ...(patch.occasions !== undefined ? ['이럴 때 좋아요'] : []),
  ];
}

/** 파일의 품종과 이름이 같은 품종들. 하나일 때만 스스로 고른다. */
export function varietiesNamed<T extends Pick<Variety, 'name'>>(
  varieties: readonly T[],
  name: string,
): T[] {
  return varieties.filter((variety) => isSameFlowerName(variety?.name, name));
}

/** 저장하지 않은 도감 글이 있는지. 두 값 모두 createVarietyDogamForm이 만든 모양이라 그대로 비교한다. */
export function hasVarietyDogamEdits(
  form: VarietyDogamForm | null,
  saved: VarietyDogamForm | null,
): boolean {
  return JSON.stringify(form) !== JSON.stringify(saved);
}

/**
 * 늦게 온 저장 결과를 지금 화면에 넣는다. 기준(untouched)과 같은 칸은 저장된 값이 되고,
 * 그사이 사람이 고친 칸은 저장하지 않은 글로 남는다.
 */
export function withSavedVarietyDogam(
  form: VarietyDogamForm,
  untouched: VarietyDogamForm,
  saved: VarietyDogamForm,
): VarietyDogamForm {
  const keep = <T>(now: T, before: T, next: T): T =>
    JSON.stringify(now) === JSON.stringify(before) ? next : now;
  const care = (field: (typeof CARE_FIELDS)[number]) =>
    keep(form.careGuide[field], untouched.careGuide[field], saved.careGuide[field]);
  return {
    intro: keep(form.intro, untouched.intro, saved.intro),
    careGuide: {
      watering: care('watering'),
      light: care('light'),
      temperature: care('temperature'),
    },
    occasions: keep(form.occasions, untouched.occasions, saved.occasions),
  };
}

/** 저장하지 않은 글이 있는지. 불러오기가 덮어 되돌리기로만 살릴 수 있는 글도 센다. */
export function hasUnsavedVarietyDogam(
  form: VarietyDogamForm | null,
  saved: VarietyDogamForm | null,
  undo: VarietyDogamUndo | null,
): boolean {
  return (
    hasVarietyDogamEdits(form, saved) ||
    (saved !== null && holdsUnsavedText(undo, (before) => varietyDogamNow(saved, before)))
  );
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
