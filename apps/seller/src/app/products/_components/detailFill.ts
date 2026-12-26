import {
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  type Product,
  type ProductPhotoKind,
  resolvePhotoByKind,
  type Variety,
} from '@greenhub/shared';

// 상세페이지에서 채울 수 있는 칸과 채운 정도(product-registration-restructure-plan.md §6 Q89·Q97).
// 상세페이지 화면과 회차 화면이 같은 셈을 쓴다. 회차 화면은 Firestore 문서를 그대로 넘기므로 모양을 믿지 않는다.

/** 사진 5칸 + 크기 + 고르는 기준 + 품종 소개·키우는 법. */
export const DETAIL_SLOT_COUNT = PRODUCT_PHOTO_KINDS.length + 3;

export type DetailFillProduct = Partial<
  Pick<Product, 'images' | 'photoByKind' | 'size' | 'pickCriteria' | 'varietyId'>
>;
export type DetailFillVariety = Pick<Variety, 'intro' | 'careGuide'>;

export interface DetailFill {
  filled: number;
  /** 비었다고 확인한 칸 수. 도감을 읽지 못한 칸은 넣지 않는다. */
  empty: number;
  emptyPhotos: ProductPhotoKind[];
  size: boolean;
  pickCriteria: boolean;
  variety: 'filled' | 'empty' | 'unknown';
}

const hasText = (value: unknown) => typeof value === 'string' && value.trim() !== '';
const isPositive = (value: unknown) => typeof value === 'number' && value > 0;

/** 소개와 키우는 법(한 항목 이상)이 모두 있어야 채운 것으로 본다. 손님 화면에서 두 구역으로 나뉘기 때문이다. */
function varietyFilled(variety: DetailFillVariety): boolean {
  return hasText(variety.intro) && Object.values(variety.careGuide ?? {}).some(hasText);
}

/**
 * 칸마다 채웠는지 센다. 크기는 물병 옆 그림을 그리는 키와 화분 지름이 모두 있어야 채운 것이다.
 * @param variety 고른 품종의 도감. undefined는 아직 모름(불러오지 못함), null은 도감에 없는 품종이다.
 */
export function detailFill(
  product: DetailFillProduct,
  variety: DetailFillVariety | null | undefined,
): DetailFill {
  const photos = resolvePhotoByKind(product.images, product.photoByKind);
  const emptyPhotos = PRODUCT_PHOTO_KINDS.filter((kind) => !photos[kind]);
  const size = isPositive(product.size?.heightCm) && isPositive(product.size?.potDiameterCm);
  const pickCriteria = Array.isArray(product.pickCriteria) && product.pickCriteria.some(hasText);
  const varietyState = !product.varietyId
    ? 'empty'
    : variety === undefined
      ? 'unknown'
      : variety && varietyFilled(variety)
        ? 'filled'
        : 'empty';
  const empty =
    emptyPhotos.length +
    (size ? 0 : 1) +
    (pickCriteria ? 0 : 1) +
    (varietyState === 'empty' ? 1 : 0);
  return {
    filled: DETAIL_SLOT_COUNT - empty - (varietyState === 'unknown' ? 1 : 0),
    empty,
    emptyPhotos,
    size,
    pickCriteria,
    variety: varietyState,
  };
}

/** 빠진 칸 이름을 한 줄로. 빠진 것이 없으면 빈 문자열이다. */
export function emptySlotText(fill: DetailFill): string {
  const photos = fill.emptyPhotos.map((kind) => PRODUCT_PHOTO_KIND_LABELS[kind]).join('·');
  return [
    photos && `${photos} 사진`,
    !fill.size && '크기',
    !fill.pickCriteria && '고르는 기준',
    fill.variety === 'empty' && '품종 소개·키우는 법',
  ]
    .filter(Boolean)
    .join(', ');
}
