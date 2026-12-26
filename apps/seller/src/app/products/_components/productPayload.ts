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

/** 상세페이지 화면(`/products/[id]/detail-page`)만 고치는 칸. 꽃대(`selection.stemType`)도 그 화면이 고친다. */
const DETAIL_PAGE_FIELDS = ['images', 'photoByKind', 'size', 'pickCriteria'] as const;

/**
 * 상품 수정 화면의 저장 본문. 상세페이지 화면이 고치는 칸을 빼서 덮어쓰지 않는다.
 * `selection`은 서버가 통째로 바꾸므로 꽃대만 저장 직전에 읽은 값(savedStemType)으로 채운다.
 */
export function editProductPayload(
  body: Record<string, unknown>,
  savedStemType: ProductFormData['selection']['stemType'],
): Record<string, unknown> {
  const next = { ...body };
  for (const field of DETAIL_PAGE_FIELDS) delete next[field];
  next.selection = { ...(body.selection as ProductFormData['selection']), stemType: savedStemType };
  return next;
}
