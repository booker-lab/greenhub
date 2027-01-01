import { type ImportedValues, SIZE_KEYS } from './detailPackageImport';
import type { ProductFormData } from './productForm.types';

/**
 * 상품 저장 본문의 핵심 칸.
 * `content`(AI 문구)·`sellerNote`·`sellerOverride`·`extras.careGuide`는 화면에서 다루지 않고
 * 본문에도 넣지 않는다. PATCH(부분 수정)는 보낸 칸만 바꾸므로 저장된 값이 그대로 남는다.
 */
export function coreProductPayload(
  form: Pick<
    ProductFormData,
    | 'name'
    | 'images'
    | 'price'
    | 'category'
    | 'saleType'
    | 'deliverySize'
    | 'varietyId'
    | 'selection'
    | 'pickCriteria'
  >,
): Record<string, unknown> {
  return {
    name: form.name.trim(),
    images: form.images,
    price: Number(form.price),
    category: form.category,
    saleType: form.saleType,
    deliverySize: form.deliverySize,
    varietyId: form.varietyId || undefined,
    selection: form.selection,
    pickCriteria: form.pickCriteria,
  };
}

/** 상세페이지 화면(`/products/[id]/detail-page`)이 고치는 칸의 묶음. 꽃대는 `selection.stemType`이다. */
export interface DetailFields {
  photos: boolean;
  size: boolean;
  stemType: boolean;
  pickCriteria: boolean;
}

export const ALL_DETAIL_FIELDS: DetailFields = {
  photos: true,
  size: true,
  stemType: true,
  pickCriteria: true,
};

/** 상세페이지 파일이 채운 칸이 든 묶음. */
export function filledDetailFields(keys: readonly (keyof ImportedValues)[]): DetailFields {
  return {
    photos: keys.includes('images'),
    size: SIZE_KEYS.some((key) => keys.includes(key)),
    stemType: keys.includes('stemType'),
    pickCriteria: keys.includes('pickCriteria'),
  };
}

/**
 * 상품 수정 화면의 저장 본문. 상세페이지 화면이 고치는 칸은 파일로 채워 화면에 보인 것(shown)만 보내고
 * 나머지는 빼서 덮어쓰지 않는다. `selection`은 서버가 통째로 바꾸므로, 꽃대가 보이지 않으면 저장 직전에
 * 읽은 값(savedStemType)으로 채운다.
 */
export function editProductPayload(
  body: Record<string, unknown>,
  savedStemType: ProductFormData['selection']['stemType'],
  shown: DetailFields,
): Record<string, unknown> {
  const next = { ...body };
  if (!shown.photos) {
    delete next.images;
    delete next.photoByKind;
  }
  if (!shown.size) delete next.size;
  if (!shown.pickCriteria) delete next.pickCriteria;
  if (!shown.stemType) {
    next.selection = {
      ...(body.selection as ProductFormData['selection']),
      stemType: savedStemType,
    };
  }
  return next;
}
