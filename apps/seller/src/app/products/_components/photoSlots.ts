import { PRODUCT_PHOTO_KINDS, type ProductPhotoKind, resolvePhotoByKind } from '@greenhub/shared';
import { PRODUCT_IMAGE_MAX } from './image-batch';
import { assignPhotoKind, type PhotoByKind } from './photoKind';

// 상세페이지 화면의 사진 칸. 저장 모양은 그대로다: images(최대 5장, 첫 번째가 대표)와 photoByKind(칸 → images의 주소).

export interface ProductPhotos {
  images: string[];
  photoByKind: PhotoByKind;
}

/** "전체" 사진이 있으면 대표 사진(images 첫 번째)으로 올린다. 없으면 순서를 그대로 둔다. */
function wholeFirst({ images, photoByKind }: ProductPhotos): ProductPhotos {
  const whole = photoByKind.whole;
  if (!whole || images[0] === whole) return { images, photoByKind };
  return { images: [whole, ...images.filter((url) => url !== whole)], photoByKind };
}

/** 칸을 정하지 않은 사진(올린 순서). */
export function unnamedPhotos({ images, photoByKind }: ProductPhotos): string[] {
  const named = Object.values(resolvePhotoByKind(images, photoByKind));
  return images.filter((url) => !named.includes(url));
}

/** 새 사진을 더 올릴 자리가 있는지. pending은 아직 올리는 중인 새 사진 수다. */
export function hasPhotoRoom({ images }: ProductPhotos, pending = 0): boolean {
  return images.length + pending < PRODUCT_IMAGE_MAX;
}

/** 올린 사진을 칸에 넣는다. 그 칸에 사진이 있었으면 그 사진과 바꾼다. */
export function placePhoto(
  photos: ProductPhotos,
  kind: ProductPhotoKind,
  url: string,
): ProductPhotos {
  const current = resolvePhotoByKind(photos.images, photos.photoByKind)[kind];
  const images = current
    ? photos.images.map((image) => (image === current ? url : image))
    : [...photos.images, url];
  return wholeFirst({ images, photoByKind: { ...photos.photoByKind, [kind]: url } });
}

/** 이름 없는 사진의 칸을 정한다. 그 칸에 있던 사진은 지우지 않고 이름 없는 사진이 된다. */
export function namePhoto(
  photos: ProductPhotos,
  url: string,
  kind: ProductPhotoKind,
): ProductPhotos {
  return wholeFirst({
    images: photos.images,
    photoByKind: assignPhotoKind(photos.photoByKind, url, kind),
  });
}

/** 사진을 다른 칸으로 옮긴다. 옮길 칸에 사진이 있으면 두 사진의 자리를 바꾼다. */
export function movePhoto(
  photos: ProductPhotos,
  from: ProductPhotoKind,
  to: ProductPhotoKind,
): ProductPhotos {
  const byKind = resolvePhotoByKind(photos.images, photos.photoByKind);
  const next: PhotoByKind = {};
  for (const kind of PRODUCT_PHOTO_KINDS) {
    const url = byKind[kind === from ? to : kind === to ? from : kind];
    if (url) next[kind] = url;
  }
  return wholeFirst({ images: photos.images, photoByKind: next });
}

export function removePhoto(photos: ProductPhotos, url: string): ProductPhotos {
  return {
    images: photos.images.filter((image) => image !== url),
    photoByKind: assignPhotoKind(photos.photoByKind, url, ''),
  };
}
