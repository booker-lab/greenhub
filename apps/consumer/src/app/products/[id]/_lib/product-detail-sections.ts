import {
  type Product,
  type Variety,
  type VarietyOccasion,
  VARIETY_OCCASION_LABELS,
} from '@greenhub/shared';
import { type FlowerLookRow, flowerLookRows } from '@/lib/dogam-label';
import { isFeatureOn } from '@/lib/features';
import { type DetailPhotos, resolveDetailPhotos } from './detail-photos';
import type { SizeDrawingInput } from './size-drawing';

// 회차 상품 상세에서 보여 줄 구역을 고르는 로직. 화면 부품은 여기서 나온 값만 받아 그린다.
// 칸이 비면 그 구역만 빼고, 키우는 법은 품종 도감을 먼저 쓰되 도감에 값이 없을 때만 상품 값을 쓴다.

export type CareGuideSource = 'variety' | 'product';

export interface CareGuideRow {
  key: string;
  label: string;
  text: string;
}

export interface CareGuideSection {
  source: CareGuideSource;
  rows: CareGuideRow[];
}

export interface SizeSection {
  /** 이름 아래 한 줄. 값이 있는 칸만 있다. */
  facts: Array<{ label: string; value: string }>;
  /** 물병 옆 그림. 키를 모르면 null. */
  drawing: SizeDrawingInput | null;
}

export interface FlowerSection {
  intro: string | null;
  occasions: string[];
  rows: FlowerLookRow[];
}

export interface ResolvedProductDetailSections {
  photos: DetailPhotos;
  pickCriteria: string[];
  roundNote: string | null;
  size: SizeSection;
  flower: FlowerSection;
  careGuide: CareGuideSection | null;
}

/** 구역이 읽는 상품·품종의 칸. 저장 전 값(판매자 미리보기)도 같은 모양으로 넘긴다. */
type DetailProduct = Pick<
  Product,
  'images' | 'photoByKind' | 'pickCriteria' | 'size' | 'selection' | 'careGuide'
>;
type DetailVariety = Partial<
  Pick<Variety, 'intro' | 'careGuide' | 'occasions' | 'bloomDuration'>
>;

interface ProductDetailSectionInput {
  product: DetailProduct | null | undefined;
  variety: DetailVariety | null | undefined;
  roundItem?: { roundNote?: string | null } | null | undefined;
}

const VARIETY_CARE_FIELDS = [
  { key: 'watering', label: '물 주기' },
  { key: 'light', label: '빛' },
  { key: 'temperature', label: '온도' },
] as const;

const PRODUCT_CARE_FIELDS = [
  ...VARIETY_CARE_FIELDS,
  { key: 'repotting', label: '분갈이' },
] as const;

function trimmed(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length > 0 ? text : null;
}

/** 상품 고르는 기준. 빈 항목은 빼고 앞뒤 공백을 정리한다. */
export function resolvePickCriteria(product: Pick<Product, 'pickCriteria'> | null | undefined) {
  const raw = product?.pickCriteria;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const text = trimmed(item);
    return text ? [text] : [];
  });
}

/** 회차 품목 이번 회차 한마디. 비어 있으면 null. */
export function resolveRoundNote(
  item: { roundNote?: string | null } | null | undefined,
): string | null {
  return trimmed(item?.roundNote);
}

function careRows(
  guide: Record<string, unknown> | null | undefined,
  fields: readonly { key: string; label: string }[],
): CareGuideRow[] {
  if (!guide) return [];
  return fields.flatMap(({ key, label }) => {
    const text = trimmed(guide[key]);
    return text ? [{ key, label, text }] : [];
  });
}

/**
 * 키우는 법(Q1): 품종 도감 `variety.careGuide`에 값이 하나라도 있으면 그것만 쓰고,
 * 도감에 값이 하나도 없을 때만 상품의 기존 `careGuide`를 쓴다. 둘 다 비면 null.
 */
export function resolveCareGuide(
  variety: Pick<DetailVariety, 'careGuide'> | null | undefined,
  product: Pick<Product, 'careGuide'> | null | undefined,
): CareGuideSection | null {
  const varietyRows = careRows(
    variety?.careGuide as unknown as Record<string, unknown> | undefined,
    VARIETY_CARE_FIELDS,
  );
  if (varietyRows.length > 0) return { source: 'variety', rows: varietyRows };

  const productRows = careRows(
    product?.careGuide as unknown as Record<string, unknown> | undefined,
    PRODUCT_CARE_FIELDS,
  );
  if (productRows.length > 0) return { source: 'product', rows: productRows };

  return null;
}

/** 품종 도감 "이럴 때 좋아요"를 정해진 표시 이름으로 바꾸고 알 수 없는 값·중복은 뺀다. */
export function resolveVarietyOccasions(
  variety: Pick<DetailVariety, 'occasions'> | null | undefined,
): string[] {
  const raw = Array.isArray(variety?.occasions) ? variety.occasions : [];
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const value of raw) {
    if (typeof value !== 'string') continue;
    const label = VARIETY_OCCASION_LABELS[value as VarietyOccasion];
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
  }
  return labels;
}

const STEM_COUNTS: Partial<Record<string, number>> = { 외대: 1, 쌍대: 2, '3대': 3 };

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** 키·꽃대·꽃 송이와 크기 그림에 쓸 값. 크기 기능(size-info)이 꺼져 있으면 모두 비운다. */
export function resolveSize(
  product: Pick<Product, 'size' | 'selection'> | null | undefined,
): SizeSection {
  if (!product || !isFeatureOn('size-info')) return { facts: [], drawing: null };
  const heightCm = positive(product.size?.heightCm);
  const bloomCount = positive(product.size?.bloomCount);
  // "가지"는 꽃대 수를 알 수 없어 뺀다.
  const stemCount = STEM_COUNTS[product.selection?.stemType ?? ''] ?? null;
  const facts: SizeSection['facts'] = [];
  if (heightCm) facts.push({ label: '키', value: `약 ${heightCm}cm` });
  if (stemCount) facts.push({ label: '꽃대', value: `${stemCount}대` });
  if (bloomCount) facts.push({ label: '꽃', value: `약 ${bloomCount}송이` });
  return {
    facts,
    drawing: heightCm
      ? {
          heightCm,
          potDiameterCm: positive(product.size?.potDiameterCm),
          stemCount,
          bloomCount,
        }
      : null,
  };
}

const FLOWER_ROW_LABELS: Partial<Record<string, string>> = {
  '개화 상태': '꽃 핀 정도',
  '관리 난이도': '돌보기',
};

function resolveFlower(
  product: DetailProduct | null | undefined,
  variety: DetailVariety | null | undefined,
): FlowerSection {
  const rows = flowerLookRows(product).map(({ label, value }) => ({
    label: FLOWER_ROW_LABELS[label] ?? label,
    value,
  }));
  const bloomDuration = trimmed(variety?.bloomDuration);
  if (bloomDuration) rows.push({ label: '관상 기간', value: bloomDuration });
  return {
    intro: trimmed(variety?.intro),
    occasions: resolveVarietyOccasions(variety),
    rows,
  };
}

export function resolveProductDetailSections({
  product,
  variety,
  roundItem,
}: ProductDetailSectionInput): ResolvedProductDetailSections {
  return {
    photos: resolveDetailPhotos(product),
    pickCriteria: resolvePickCriteria(product),
    roundNote: resolveRoundNote(roundItem),
    size: resolveSize(product),
    flower: resolveFlower(product, variety),
    careGuide: resolveCareGuide(variety, product),
  };
}
