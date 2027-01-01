import {
  defaultNoticeOrigin,
  LIGHT_LEVELS,
  type LightLevel,
  PLACEMENTS,
  PRODUCT_NOTICE_FIELDS,
  resolvePhotoByKind,
} from '@greenhub/shared';
import { sanitizePickCriteria } from './pickCriteria';
import type { GroupConfigForm, ProductFormData } from './productForm.types';
import type { OptionChoiceForm, OptionGroupForm, ProductExtrasForm } from './productExtras';
import type { SelectionForm } from './TouchSelector';

/** 입력이 멈춘 뒤 이만큼 지나면 신규 등록 폼을 임시저장한다. */
export const DRAFT_AUTOSAVE_DELAY_MS = 800;

/** 임시저장에 넣는 값. 한 화면 폼이라 단계 표시는 없다. */
export function draftSnapshot(form: ProductFormData): string {
  return JSON.stringify(form);
}

export type DraftAutoSaveAction = 'save' | 'clear' | 'none';

/**
 * 자동 임시저장 effect가 할 일.
 * - 신규 등록에서만 동작하고, 수정 모드는 아무것도 하지 않는다.
 * - 처음 상태라도 이번 방문에 폼을 바꾼 적이 있으면 남아 있던 임시저장을 지운다.
 * - 처음 상태이고 바꾼 적도 없으면 저장본을 건드리지 않는다(복원 직후 같은 커밋에서 지우지 않도록).
 */
export function draftAutoSaveAction({
  mode,
  form,
  pristine,
  changedThisVisit,
}: {
  mode: 'create' | 'edit';
  form: ProductFormData;
  pristine: ProductFormData;
  changedThisVisit: boolean;
}): DraftAutoSaveAction {
  if (mode !== 'create') return 'none';
  if (JSON.stringify(form) !== JSON.stringify(pristine)) return 'save';
  return changedThisVisit ? 'clear' : 'none';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string, fallback: string): string {
  const value = source[key];
  return typeof value === 'string' ? value : fallback;
}

const CATEGORY_VALUES = ['cut_flower', 'orchid', 'foliage'] as const;
const DELIVERY_SIZE_VALUES = ['small', 'medium', 'large'] as const;
const STEM_VALUES = ['외대', '쌍대', '가지', '3대'] as const;
const FRAGRANCE_VALUES = ['none', 'light', 'strong'] as const;
const BLOOM_VALUES = ['bud', 'half', 'full'] as const;
const CARE_LEVEL_VALUES = ['easy', 'normal', 'hard'] as const;

function oneOf<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function readSelection(value: unknown, base: SelectionForm): SelectionForm {
  if (!isRecord(value)) return base;
  const colors = Array.isArray(value.colors)
    ? value.colors.filter((color): color is string => typeof color === 'string')
    : base.colors;
  return {
    colors,
    stemType: oneOf(STEM_VALUES, value.stemType, base.stemType),
    fragrance: oneOf(FRAGRANCE_VALUES, value.fragrance, base.fragrance),
    bloomCondition: oneOf(BLOOM_VALUES, value.bloomCondition, base.bloomCondition),
    careLevel: oneOf(CARE_LEVEL_VALUES, value.careLevel, base.careLevel),
    bundleUnit: readString(value, 'bundleUnit', base.bundleUnit),
  };
}

function readGroupConfig(value: unknown, base: GroupConfigForm): GroupConfigForm {
  if (!isRecord(value)) return base;
  return {
    minQuantity: readString(value, 'minQuantity', base.minQuantity),
    targetQuantity: readString(value, 'targetQuantity', base.targetQuantity),
    maxPerPerson: readString(value, 'maxPerPerson', base.maxPerPerson),
    recruitDeadline: readString(value, 'recruitDeadline', base.recruitDeadline),
    groupDeliveryDate: readString(value, 'groupDeliveryDate', base.groupDeliveryDate),
    groupDeliveryMethod: oneOf(['direct', 'parcel'] as const, value.groupDeliveryMethod, base.groupDeliveryMethod),
  };
}

function readOptionChoices(value: unknown): OptionChoiceForm[] | null {
  if (!Array.isArray(value)) return null;
  const choices: OptionChoiceForm[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) return null;
    if (
      typeof raw.id !== 'string' ||
      typeof raw.label !== 'string' ||
      typeof raw.priceDelta !== 'string'
    ) {
      return null;
    }
    choices.push({
      id: raw.id,
      label: raw.label,
      priceDelta: raw.priceDelta,
      stockId: typeof raw.stockId === 'string' ? raw.stockId : '',
      asksTagText: raw.asksTagText === true,
    });
  }
  return choices;
}

function readOptionGroups(value: unknown): OptionGroupForm[] | null {
  if (!Array.isArray(value)) return null;
  const groups: OptionGroupForm[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) return null;
    if (typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
    const choices = readOptionChoices(raw.choices);
    if (!choices) return null;
    groups.push({ id: raw.id, name: raw.name, choices });
  }
  return groups;
}

/** 예전 화면이 원산지 칸에 저절로 채우던 값. 판매자가 적은 값이 아니라 지금 기본값으로 바꿔 읽는다. */
const PREVIOUS_AUTO_ORIGIN = '국내산(경기도 이천)';

function readExtras(value: unknown, base: ProductExtrasForm, category: string): ProductExtrasForm {
  if (!isRecord(value)) return base;
  const light: '' | LightLevel = LIGHT_LEVELS.includes(value.light as LightLevel)
    ? (value.light as LightLevel)
    : base.light;
  const placements = Array.isArray(value.placements)
    ? PLACEMENTS.filter((placement) => (value.placements as unknown[]).includes(placement))
    : base.placements;
  const options = readOptionGroups(value.options) ?? base.options;
  const notice = { ...base.notice };
  if (isRecord(value.notice)) {
    for (const field of PRODUCT_NOTICE_FIELDS) {
      const next = value.notice[field.key];
      if (typeof next === 'string') notice[field.key] = next;
    }
    if (notice.origin === PREVIOUS_AUTO_ORIGIN) notice.origin = defaultNoticeOrigin(category);
  }
  return {
    heightCm: readString(value, 'heightCm', base.heightCm),
    widthCm: readString(value, 'widthCm', base.widthCm),
    potDiameterCm: readString(value, 'potDiameterCm', base.potDiameterCm),
    bloomCount: readString(value, 'bloomCount', base.bloomCount),
    light,
    placements,
    options,
    // 임시저장은 새 상품에만 있어 저장된 값이 없다.
    savedTagChoiceIds: [],
    guaranteed: typeof value.guaranteed === 'boolean' ? value.guaranteed : base.guaranteed,
    aliases: readString(value, 'aliases', base.aliases),
    notice,
  };
}

function readMarketRef(value: unknown, base: ProductFormData['marketRef']): ProductFormData['marketRef'] {
  if (!isRecord(value)) return base;
  return {
    flowerGubn: readString(value, 'flowerGubn', base.flowerGubn) as ProductFormData['marketRef']['flowerGubn'],
    pumName: readString(value, 'pumName', base.pumName),
    goodName: readString(value, 'goodName', base.goodName),
    grade: readString(value, 'grade', base.grade),
    unitsPerItem: readString(value, 'unitsPerItem', base.unitsPerItem),
  };
}

/**
 * localStorage 임시저장 값을 현재 한 화면 폼 모양으로 읽는다.
 * 예전 5단계 마법사 때 저장한 값(`_step`, `content`, `sellerNote`, `sellerOverride`, `extras.careGuide` 등)이
 * 섞여 있어도 아는 칸만 골라 읽고 모르는 칸은 버린다. 읽을 수 없으면 null.
 */
export function restoreProductDraft(raw: string | null, base: ProductFormData): ProductFormData | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const images = Array.isArray(parsed.images)
    ? parsed.images.filter((image): image is string => typeof image === 'string')
    : base.images;
  const category = oneOf(CATEGORY_VALUES, parsed.category, base.category as (typeof CATEGORY_VALUES)[number]);
  return {
    name: readString(parsed, 'name', base.name),
    category,
    deliverySize: oneOf(
      DELIVERY_SIZE_VALUES,
      parsed.deliverySize,
      base.deliverySize as (typeof DELIVERY_SIZE_VALUES)[number],
    ),
    price: readString(parsed, 'price', base.price),
    saleType: oneOf(['normal', 'group'] as const, parsed.saleType, base.saleType),
    groupConfig: readGroupConfig(parsed.groupConfig, base.groupConfig),
    images,
    photoByKind: resolvePhotoByKind(images, parsed.photoByKind),
    varietyId: readString(parsed, 'varietyId', base.varietyId),
    selection: readSelection(parsed.selection, base.selection),
    pickCriteria: sanitizePickCriteria(parsed.pickCriteria),
    extras: readExtras(parsed.extras, base.extras, category),
    marketRef: readMarketRef(parsed.marketRef, base.marketRef),
  };
}
