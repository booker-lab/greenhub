import { describe, expect, it } from 'vitest';
import { DETAIL_SLOT_COUNT, detailFill, emptySlotText } from './detailFill';

const dogam = { intro: '흰 꽃이에요.', careGuide: { watering: '일주일에 한 번' } };
const full = {
  images: ['a', 'b', 'c', 'd', 'e'],
  photoByKind: { whole: 'a', closeup: 'b', scale: 'c', packed: 'd', placed: 'e' },
  size: { heightCm: 60, potDiameterCm: 12 },
  pickCriteria: ['꽃대가 두 줄기인 화분'],
  varietyId: 'v3',
};

describe('상세페이지 칸 세기', () => {
  it('운영처럼 이름 없는 사진 1장뿐인 상품은 여덟 칸이 모두 비었다', () => {
    const fill = detailFill({ images: ['a'], varietyId: 'v3' }, { intro: '', careGuide: {} });
    expect(fill).toMatchObject({ filled: 0, empty: 8 });
    expect(emptySlotText(fill)).toBe(
      '전체·꽃 가까이·크기 비교·포장한 모습·집에 둔 모습 사진, 크기, 고르는 기준, 품종 소개·키우는 법',
    );
  });

  it('다 채우면 8칸이고 남은 칸 글이 없다', () => {
    const fill = detailFill(full, dogam);
    expect(fill).toMatchObject({ filled: DETAIL_SLOT_COUNT, empty: 0 });
    expect(DETAIL_SLOT_COUNT).toBe(8);
    expect(emptySlotText(fill)).toBe('');
  });

  it('images에 없는 주소, 키만 적은 크기, 소개만 있는 도감은 채운 것이 아니다', () => {
    const fill = detailFill(
      { ...full, images: ['a'], size: { heightCm: 60 } },
      { intro: '소개', careGuide: { watering: ' ' } },
    );
    expect(fill).toMatchObject({ filled: 2, size: false, variety: 'empty' });
    expect(fill.emptyPhotos).toEqual(['closeup', 'scale', 'packed', 'placed']);
  });

  it('도감을 읽지 못했으면 비었다고 하지 않고, 품종을 고르지 않았으면 비었다고 센다', () => {
    expect(detailFill(full, undefined)).toMatchObject({ filled: 7, empty: 0, variety: 'unknown' });
    expect(detailFill({ ...full, varietyId: undefined }, undefined)).toMatchObject({
      filled: 7,
      empty: 1,
      variety: 'empty',
    });
    expect(detailFill(full, null).variety).toBe('empty');
  });
});
