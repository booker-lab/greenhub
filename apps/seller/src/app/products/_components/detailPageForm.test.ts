import type { Product } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  type DetailPageForm,
  detailFormFromProduct,
  detailPageBody,
  detailPreviewData,
  isDetailFormDirty,
} from './detailPageForm';

const selection = {
  colors: ['화이트'],
  stemType: '외대',
  fragrance: 'none',
  bloomCondition: 'half',
  bundleUnit: '1분',
} as Product['selection'];
const product: Partial<Product> = {
  name: 'V3',
  price: 45000,
  images: ['a'],
  size: { heightCm: 50, widthCm: 40 },
  selection,
  sellerNote: '메모',
};

function save(edit: (form: DetailPageForm) => DetailPageForm, latest: Partial<Product> = product) {
  const saved = detailFormFromProduct(product);
  const result = detailPageBody(edit(saved), saved, latest);
  if (!result.ok) throw new Error(result.error);
  return result.body;
}

describe('상세페이지 저장 본문', () => {
  it('바꾼 칸만 보낸다', () => {
    expect(save((form) => form)).toEqual({});
    expect(save((form) => ({ ...form, pickCriteria: ['두 줄기'] }))).toEqual({
      pickCriteria: ['두 줄기'],
    });
    expect(save((form) => ({ ...form, photoByKind: { whole: 'a' } }))).toEqual({
      images: ['a'],
      photoByKind: { whole: 'a' },
    });
  });

  it('크기는 이 화면에 없는 폭을 남기고, 지운 칸만 뺀다', () => {
    expect(
      save((form) => ({ ...form, size: { ...form.size, heightCm: '60', bloomCount: '14' } })),
    ).toEqual({ size: { heightCm: 60, widthCm: 40, bloomCount: 14 } });
    expect(save((form) => ({ ...form, size: { ...form.size, heightCm: '' } }))).toEqual({
      size: { widthCm: 40 },
    });
  });

  it('꽃대는 그사이 다른 화면에서 바꾼 색상에 합치고, 없던 관리 난이도를 지어내지 않는다', () => {
    const latest = {
      ...product,
      selection: { ...selection, colors: ['핑크'] },
    } as Partial<Product>;
    expect(save((form) => ({ ...form, stemType: '쌍대' }), latest)).toEqual({
      selection: { ...selection, colors: ['핑크'], stemType: '쌍대' },
    });
  });

  it('선택 값이 없던 예전 상품은 꽃대를 고르기 전까지 보내지 않는다', () => {
    const legacy: Partial<Product> = { images: [], colors: ['레드'] };
    const saved = detailFormFromProduct(legacy);
    expect(saved.stemType).toBe('');
    expect(isDetailFormDirty(saved, saved)).toBe(false);
    expect(detailPageBody({ ...saved, stemType: '3대' }, saved, legacy)).toMatchObject({
      ok: true,
      body: { selection: { colors: ['레드'], stemType: '3대', fragrance: 'none' } },
    });
  });

  it('범위를 벗어난 크기는 보내지 않고 알린다', () => {
    const saved = detailFormFromProduct(product);
    const form = { ...saved, size: { ...saved.size, potDiameterCm: '900' } };
    expect(detailPageBody(form, saved, product)).toEqual({
      ok: false,
      error: '화분 지름은(는) 1~200 사이 숫자로 입력해 주세요.',
    });
  });
});

describe('미리보기에 보내는 값', () => {
  it('저장하지 않은 값과 저장된 나머지를 합치고 판매자 메모는 넣지 않는다', () => {
    const form: DetailPageForm = {
      ...detailFormFromProduct(product),
      size: { heightCm: '60', potDiameterCm: '12', bloomCount: '' },
      stemType: '쌍대',
    };
    const data = detailPreviewData(form, product, null, '디어 오키드');
    expect(data).toMatchObject({
      product: {
        name: 'V3',
        price: 45000,
        size: { heightCm: 60, widthCm: 40, potDiameterCm: 12 },
        selection: { colors: ['화이트'], stemType: '쌍대' },
      },
      variety: null,
      roundNote: null,
      storeName: '디어 오키드',
    });
    expect(JSON.stringify(data)).not.toContain('메모');
  });
});
