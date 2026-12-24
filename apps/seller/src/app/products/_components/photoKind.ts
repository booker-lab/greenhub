import { PRODUCT_PHOTO_KINDS, type ProductExtras, type ProductPhotoKind } from '@greenhub/shared';

export type PhotoByKind = NonNullable<ProductExtras['photoByKind']>;

/** 이 사진에 고른 종류. 고르지 않았으면 빈 문자열이다. */
export function photoKindOf(photoByKind: PhotoByKind, url: string): ProductPhotoKind | '' {
  return PRODUCT_PHOTO_KINDS.find((kind) => photoByKind[kind] === url) ?? '';
}

/** 사진의 종류를 바꾼다. 다른 사진이 쓰던 종류면 이 사진으로 옮겨 오고, 빈 문자열이면 지운다. */
export function assignPhotoKind(
  photoByKind: PhotoByKind,
  url: string,
  kind: ProductPhotoKind | '',
): PhotoByKind {
  const next: PhotoByKind = {};
  for (const key of PRODUCT_PHOTO_KINDS) {
    const current = photoByKind[key];
    if (current !== undefined && current !== url) next[key] = current;
  }
  if (kind) next[kind] = url;
  return next;
}
