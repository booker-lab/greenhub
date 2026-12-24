import { resolvePhotoByKind } from '@greenhub/shared';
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
    | 'photoByKind'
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
    // 고른 종류가 없으면 빈 객체를 보내 저장된 지정을 지운다.
    photoByKind: resolvePhotoByKind(form.images, form.photoByKind),
    price: Number(form.price),
    category: form.category,
    saleType: form.saleType,
    deliverySize: form.deliverySize,
    varietyId: form.varietyId || undefined,
    selection: form.selection,
    pickCriteria: form.pickCriteria,
  };
}
