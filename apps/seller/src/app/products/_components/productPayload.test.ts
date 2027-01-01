import { describe, expect, it } from 'vitest';
import type { ProductFormData } from './productForm.types';
import { coreProductPayload, editProductPayload, filledDetailFields } from './productPayload';

const CORE: Pick<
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
> = {
  name: '  장미  ',
  images: [],
  price: '23000',
  category: 'cut_flower',
  saleType: 'normal',
  deliverySize: 'small',
  varietyId: '',
  selection: {
    colors: ['레드'],
    stemType: '외대',
    fragrance: 'none',
    bloomCondition: 'half',
    careLevel: 'normal',
    bundleUnit: '',
  },
  pickCriteria: ['꽃대가 곧게 뻗은 것'],
};

describe('coreProductPayload', () => {
  it('새 칸인 고르는 기준을 싣고 상품명 공백을 걷는다', () => {
    expect(coreProductPayload(CORE)).toMatchObject({
      name: '장미',
      price: 23000,
      pickCriteria: ['꽃대가 곧게 뻗은 것'],
    });
  });

  it('기존 AI 문구·판매자 메모·관리법 칸을 본문에 넣지 않는다', () => {
    const withLegacy = {
      ...CORE,
      content: { headline: '기존 문구', description: '기존 설명', isEditedByUser: true },
      sellerNote: '기존 메모',
      sellerOverride: true,
      extras: { careGuide: { watering: '기존 관리법' } },
    };
    const payload = coreProductPayload(withLegacy);
    expect(payload).not.toHaveProperty('content');
    expect(payload).not.toHaveProperty('sellerNote');
    expect(payload).not.toHaveProperty('sellerOverride');
    expect(payload).not.toHaveProperty('careGuide');
    expect(JSON.stringify(payload)).not.toContain('기존');
  });
});

describe('editProductPayload', () => {
  it('사진·크기·고르는 기준을 보내지 않고 꽃대는 저장된 값을 지킨다', () => {
    const body = editProductPayload(
      {
        ...coreProductPayload({ ...CORE, images: ['a'] }),
        photoByKind: { whole: 'a' },
        size: { heightCm: 60 },
        notice: {},
      },
      '쌍대',
      filledDetailFields([]),
    );
    expect(Object.keys(body).sort()).toEqual([
      'category',
      'deliverySize',
      'name',
      'notice',
      'price',
      'saleType',
      'selection',
      'varietyId',
    ]);
    expect(body.selection).toEqual({ ...CORE.selection, stemType: '쌍대' });
  });
});
