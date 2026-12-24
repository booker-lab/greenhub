import { describe, expect, it } from 'vitest';
import type { ProductFormData } from './productForm.types';
import { coreProductPayload } from './productPayload';

const CORE: Pick<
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
> = {
  name: '  장미  ',
  images: [],
  photoByKind: {},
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

  it('사진 종류는 올린 사진 것만 싣고, 고르지 않았으면 빈 객체로 보낸다', () => {
    expect(coreProductPayload(CORE).photoByKind).toEqual({});
    expect(
      coreProductPayload({
        ...CORE,
        images: ['b', 'a'],
        photoByKind: { whole: 'a', closeup: 'gone' },
      }),
    ).toMatchObject({ images: ['b', 'a'], photoByKind: { whole: 'a' } });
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
