import {
  PRODUCT_PHOTO_KINDS,
  type ProductExtras,
  type ProductPhotoKind,
  resolvePhotoByKind,
} from '@greenhub/shared';

export type PhotoByKind = NonNullable<ProductExtras['photoByKind']>;

/**
 * 저장 본문에 넣을 사진 종류. 보낼 필요가 없으면 빈 객체라 본문에 칸이 생기지 않는다.
 * 서버는 모르는 칸을 400으로 거절하므로, 이 칸을 모르는 서버에서도 종류를 쓰지 않는 상품은 저장되게 한다.
 * - 고른 종류가 있으면 보낸다.
 * - 고른 종류가 없으면 저장된 칸이 있던 상품만 빈 객체를 보내 지운다.
 */
export function photoByKindBody(
  images: string[],
  photoByKind: PhotoByKind,
  hasStoredPhotoByKind: boolean,
): { photoByKind?: PhotoByKind } {
  const resolved = resolvePhotoByKind(images, photoByKind);
  return Object.keys(resolved).length > 0 || hasStoredPhotoByKind ? { photoByKind: resolved } : {};
}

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
