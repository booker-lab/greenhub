// 사진 종류 계약(docs/specs/api/products.md의 photoByKind). `@greenhub/shared`에 같은 이름·인자·반환으로 들어오면
// 이 파일을 지우고 import만 바꾼다. 그때까지 상품 타입에 없는 칸이라 여기서만 모양을 정한다.

export const PRODUCT_PHOTO_KINDS = ['whole', 'closeup', 'scale', 'packed', 'placed'] as const;
export type ProductPhotoKind = (typeof PRODUCT_PHOTO_KINDS)[number];

/** `photoByKind`에서 지금 `images`에 있는 주소만 남긴다. 남는 것이 없으면 빈 객체다. */
export function resolvePhotoByKind(
  images: unknown,
  photoByKind: unknown,
): Partial<Record<ProductPhotoKind, string>> {
  const resolved: Partial<Record<ProductPhotoKind, string>> = {};
  if (!Array.isArray(images) || typeof photoByKind !== 'object' || photoByKind === null) {
    return resolved;
  }
  for (const kind of PRODUCT_PHOTO_KINDS) {
    const url = (photoByKind as Record<string, unknown>)[kind];
    if (typeof url === 'string' && images.includes(url)) resolved[kind] = url;
  }
  return resolved;
}
