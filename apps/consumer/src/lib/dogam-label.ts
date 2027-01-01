import type { Product } from '@greenhub/shared';
import { LIGHT_LABELS, PLACEMENT_LABELS } from '@greenhub/shared';

// 도감 라벨(design-direction.md §4.1): 상품 데이터에 이미 있는 값으로 만든 한 줄.
// 개화 상태 · 꽃대 종류 · 향 · 관리 난이도 · 높이 · 화분 지름 · 송이 수 · 빛 · 놓을 곳 순서이고 빈 칸은 건너뛴다.
// 한국어 표기는 상품 상세(ProductInfo.tsx)와 같은 표를 쓴다.

export const FRAGRANCE_LABEL: Record<string, string> = {
  none: '없음',
  light: '은은함',
  strong: '진함',
};
export const BLOOM_LABEL: Record<string, string> = {
  bud: '봉오리 상태',
  half: '반쯤 핀 상태',
  full: '활짝 핀 상태',
};
export const CARE_LABEL: Record<string, string> = {
  easy: '쉬움',
  normal: '보통',
  hard: '어려움',
};

type DogamSource = Pick<Product, 'selection' | 'size' | 'light' | 'placements'>;

type DogamKey =
  | 'bloom'
  | 'stem'
  | 'fragrance'
  | 'care'
  | 'height'
  | 'pot'
  | 'count'
  | 'light'
  | 'places';

const LABEL_ORDER: DogamKey[] = [
  'bloom',
  'stem',
  'fragrance',
  'care',
  'height',
  'pot',
  'count',
  'light',
  'places',
];
// 좁은 회차 타일은 개화 상태·높이·관리를 먼저 보인다(높이·관리가 보여야 한다, 2026-11-26 사용자 결정).
const TILE_ORDER: DogamKey[] = [
  'bloom',
  'height',
  'care',
  'stem',
  'fragrance',
  'pot',
  'count',
  'light',
  'places',
];
const TILE_PART_LIMIT = 3;

/** 속성별 글자. 값이 없는 속성은 키가 없거나 비어 있다. */
function dogamValues(product: DogamSource): Partial<Record<DogamKey, string>> {
  const values: Partial<Record<DogamKey, string>> = {};
  const { selection, size, light } = product;
  if (selection?.bloomCondition) {
    values.bloom = BLOOM_LABEL[selection.bloomCondition] ?? selection.bloomCondition;
  }
  if (selection?.stemType) values.stem = selection.stemType;
  if (selection?.fragrance) {
    values.fragrance = `향 ${FRAGRANCE_LABEL[selection.fragrance] ?? selection.fragrance}`;
  }
  if (selection?.careLevel) {
    values.care = `관리 ${CARE_LABEL[selection.careLevel] ?? selection.careLevel}`;
  }
  if (size?.heightCm) values.height = `높이 약 ${size.heightCm}cm`;
  if (size?.potDiameterCm) values.pot = `화분 지름 ${size.potDiameterCm}cm`;
  if (size?.bloomCount) values.count = `약 ${size.bloomCount}송이`;
  if (light) values.light = LIGHT_LABELS[light];
  values.places = (product.placements ?? [])
    .map((place) => PLACEMENT_LABELS[place])
    .filter(Boolean)
    .join(', ');
  return values;
}

function orderedParts(product: DogamSource | undefined | null, order: DogamKey[]): string[] {
  if (!product) return [];
  const values = dogamValues(product);
  return order.flatMap((key) => values[key] || []);
}

export function dogamLabelParts(product: DogamSource | undefined | null): string[] {
  return orderedParts(product, LABEL_ORDER);
}

/** "봉오리 상태 · 쌍대 · 높이 약 60cm". 값이 하나도 없으면 빈 문자열. */
export function dogamLabel(product: DogamSource | undefined | null): string {
  return dogamLabelParts(product).join(' · ');
}

/**
 * 회차 타일용 짧은 라벨. "반쯤 핀 상태 · 높이 약 55cm · 관리 쉬움"처럼 최대 3개다.
 * 셋 중 빈 값이 있으면 꽃대 → 향 → 화분 지름 → 송이 수 → 빛 → 놓을 곳 순서로 뒤를 채운다.
 */
export function dogamTileLabel(product: DogamSource | undefined | null): string {
  return orderedParts(product, TILE_ORDER).slice(0, TILE_PART_LIMIT).join(' · ');
}

export interface FlowerLookRow {
  label: string;
  value: string;
}

function lookValue(labels: Record<string, string>, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key) return null;
  return labels[key] ?? key;
}

/**
 * 상품 상세 "이 꽃의 모습" 표의 줄(design-direction.md §4.3): 개화 상태 → 향기 → 관리 난이도.
 * 값이 없는 줄은 빼고, 하나도 없으면 빈 배열이다(상자를 그리지 않는다).
 */
export function flowerLookRows(
  product: Pick<Product, 'selection'> | undefined | null,
): FlowerLookRow[] {
  const selection = product?.selection;
  if (!selection) return [];
  const candidates: [string, string | null][] = [
    ['개화 상태', lookValue(BLOOM_LABEL, selection.bloomCondition)],
    ['향기', lookValue(FRAGRANCE_LABEL, selection.fragrance)],
    ['관리 난이도', lookValue(CARE_LABEL, selection.careLevel)],
  ];
  return candidates.flatMap(([label, value]) => (value ? [{ label, value }] : []));
}
