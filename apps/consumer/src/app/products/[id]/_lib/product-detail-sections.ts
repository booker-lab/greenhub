import {
  type Product,
  type SaleRoundItem,
  type Variety,
  type VarietyOccasion,
  VARIETY_OCCASION_LABELS,
} from '@greenhub/shared';
import { flowerLookRows, type FlowerLookRow } from '@/lib/dogam-label';

// 상품 상세 새 구성(product-detail-restructure)에서 보여 줄 구역을 고르는 순수 로직.
// 칸이 비면 그 구역만 빼고, 키우는 법은 품종 도감을 먼저 쓰되 도감에 값이 없을 때만 상품 값을 쓴다.

export type CareGuideSource = 'variety' | 'product';

export interface CareGuideRow {
  key: string;
  label: string;
  icon: string;
  text: string;
}

export interface CareGuideSection {
  source: CareGuideSource;
  rows: CareGuideRow[];
}

export interface DetailInfoRow {
  label: string;
  value: string;
}

export interface ResolvedLookSection {
  lookRows: FlowerLookRow[];
  infoRows: DetailInfoRow[];
  hasContent: boolean;
}

export interface ResolvedVarietySection {
  intro: string | null;
  careGuide: CareGuideSection | null;
  occasions: string[];
  hasContent: boolean;
}

export interface ResolvedProductDetailSections {
  pickCriteria: string[];
  roundNote: string | null;
  look: ResolvedLookSection;
  variety: ResolvedVarietySection;
}

interface ProductDetailSectionInput {
  product: Product | null | undefined;
  variety: Variety | null | undefined;
  roundItem?: Pick<SaleRoundItem, 'roundNote'> | null | undefined;
}

const VARIETY_CARE_FIELDS = [
  { key: 'watering', label: '물 주기', icon: '💧' },
  { key: 'light', label: '빛', icon: '☀️' },
  { key: 'temperature', label: '온도', icon: '🌡️' },
] as const;

const PRODUCT_CARE_FIELDS = [
  ...VARIETY_CARE_FIELDS,
  { key: 'repotting', label: '분갈이', icon: '🪴' },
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
  item: Pick<SaleRoundItem, 'roundNote'> | null | undefined,
): string | null {
  return trimmed(item?.roundNote);
}

function careRows(
  guide: Record<string, unknown> | null | undefined,
  fields: readonly { key: string; label: string; icon: string }[],
): CareGuideRow[] {
  if (!guide) return [];
  return fields.flatMap(({ key, label, icon }) => {
    const text = trimmed(guide[key]);
    return text ? [{ key, label, icon, text }] : [];
  });
}

/**
 * 키우는 법(Q1): 품종 도감 `variety.careGuide`에 값이 하나라도 있으면 그것만 쓰고,
 * 도감에 값이 하나도 없을 때만 상품의 기존 `careGuide`를 쓴다. 둘 다 비면 null.
 */
export function resolveCareGuide(
  variety: Pick<Variety, 'careGuide'> | null | undefined,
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
  variety: Pick<Variety, 'occasions'> | null | undefined,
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

function resolveLookSection(
  product: Pick<Product, 'selection' | 'varietyId' | 'colors'> | null | undefined,
  variety: Pick<Variety, 'name' | 'bloomDuration'> | null | undefined,
): ResolvedLookSection {
  const lookRows = flowerLookRows(product as Pick<Product, 'selection'> | null | undefined);
  const infoRows: DetailInfoRow[] = [];
  if (product?.varietyId) {
    const varietyName = trimmed(variety?.name);
    if (varietyName) infoRows.push({ label: '품종', value: varietyName });
    const displayColors = product.selection?.colors ?? product.colors ?? [];
    if (displayColors.length > 0) infoRows.push({ label: '색상', value: displayColors.join(' · ') });
    const bloomDuration = trimmed(variety?.bloomDuration);
    if (bloomDuration) infoRows.push({ label: '추천 관상 기간', value: bloomDuration });
    const bundleUnit = trimmed(product.selection?.bundleUnit);
    if (bundleUnit) infoRows.push({ label: '판매 단위', value: bundleUnit });
    const stemType = trimmed(product.selection?.stemType);
    if (stemType) infoRows.push({ label: '출하 형태', value: stemType });
  }
  return {
    lookRows,
    infoRows,
    hasContent: lookRows.length > 0 || infoRows.length > 0,
  };
}

export function resolveProductDetailSections({
  product,
  variety,
  roundItem,
}: ProductDetailSectionInput): ResolvedProductDetailSections {
  const intro = trimmed(variety?.intro);
  const careGuide = resolveCareGuide(variety, product);
  const occasions = resolveVarietyOccasions(variety);
  const look = resolveLookSection(product, variety);
  return {
    pickCriteria: resolvePickCriteria(product),
    roundNote: resolveRoundNote(roundItem),
    look,
    variety: {
      intro,
      careGuide,
      occasions,
      hasContent: intro !== null || careGuide !== null || occasions.length > 0,
    },
  };
}
