import type { Product } from '@greenhub/shared';
import {
  PRODUCT_PHOTO_KINDS,
  type ProductPhotoKind,
  resolvePhotoByKind,
} from '@/lib/product-photo-kind';

// 상세의 사진 줄과 구역별 사진을 고른다(product-registration-restructure-plan.md §6).

/** 작은 사진 아래에 쓰는 짧은 이름. 판매자 화면의 이름표보다 짧다. */
const THUMB_LABELS: Record<ProductPhotoKind, string> = {
  whole: '전체',
  closeup: '가까이',
  scale: '크기',
  packed: '포장',
  placed: '집에서',
};

export interface DetailPhoto {
  src: string;
  /** 종류를 모르는 사진은 null. */
  label: string | null;
}

export interface DetailPhotos {
  /** 큰 사진과 작은 사진 줄. 종류를 아는 사진이 정해진 순서로 먼저 오고, 나머지는 올린 순서다. */
  slides: DetailPhoto[];
  /** 구역에 넣을 종류별 사진. */
  byKind: Partial<Record<ProductPhotoKind, string>>;
}

export function resolveDetailPhotos(
  product: (Pick<Product, 'images'> & { photoByKind?: unknown }) | null | undefined,
): DetailPhotos {
  const images = [...new Set(product?.images ?? [])];
  const byKind = resolvePhotoByKind(images, product?.photoByKind);
  const labels = new Map<string, string>();
  for (const kind of PRODUCT_PHOTO_KINDS) {
    const src = byKind[kind];
    // 한 사진을 두 종류로 골랐으면 앞 종류의 이름으로 한 번만 보인다.
    if (src && !labels.has(src)) labels.set(src, THUMB_LABELS[kind]);
  }
  return {
    slides: [
      ...[...labels].map(([src, label]) => ({ src, label })),
      ...images.filter((src) => !labels.has(src)).map((src) => ({ src, label: null })),
    ],
    byKind,
  };
}
