import { describe, expect, it } from 'vitest';
import {
  PRODUCT_NOTICE_DEFAULT_CERTIFICATION,
  PRODUCT_NOTICE_FIELDS,
  PRODUCT_PHOTO_KIND_LABELS,
  PRODUCT_PHOTO_KINDS,
  defaultNoticeOrigin,
  optionStockRemaining,
  resolvePhotoByKind,
  resolveProductNotice,
} from './benchmark.types.js';

const fallback = { itemName: '호접란 빅립', category: 'orchid', producer: '디어 오키드', csPhone: '010-0000-0000' };

describe('상품정보제공고시 공통 계약', () => {
  it('기타 재화 고시 항목 다섯 개를 정해진 순서로 둔다', () => {
    expect(PRODUCT_NOTICE_FIELDS.map((field) => field.label)).toEqual([
      '품명',
      '원산지',
      '생산자',
      '인증·허가 사항',
      '소비자 상담 전화',
    ]);
  });

  it('값이 없으면 상품·매장·사업자 정보와 고정 기본값으로 채운다', () => {
    expect(resolveProductNotice(undefined, fallback)).toEqual({
      itemName: '호접란 빅립',
      origin: '국내 재배',
      producer: '디어 오키드',
      certification: PRODUCT_NOTICE_DEFAULT_CERTIFICATION,
      csPhone: '010-0000-0000',
    });
  });

  it('원산지 기본값은 식물 분류에만 있고, 식물로 가를 수 없으면 비워 둔다', () => {
    for (const category of ['cut_flower', 'orchid', 'foliage']) {
      expect(defaultNoticeOrigin(category)).toBe('국내 재배');
    }
    expect(defaultNoticeOrigin('supplies')).toBe('');
    expect(defaultNoticeOrigin(undefined)).toBe('');
    expect(resolveProductNotice(undefined, { ...fallback, category: 'supplies' }).origin).toBe('');
    expect(resolveProductNotice({ origin: '중국' }, { ...fallback, category: 'supplies' }).origin).toBe('중국');
  });

  it('판매자가 쓴 값은 앞뒤 공백만 걷고 그대로 쓰며, 공백뿐인 칸은 기본값으로 본다', () => {
    const resolved = resolveProductNotice({ origin: ' 국내산(경기도 여주) ', producer: '   ' }, fallback);
    expect(resolved.origin).toBe('국내산(경기도 여주)');
    expect(resolved.producer).toBe('디어 오키드');
  });
});

describe('옵션 재고 남은 수량', () => {
  it('넣은 수량에서 결제 중·결제 완료 수량을 뺀다', () => {
    expect(optionStockRemaining({ stockQuantity: 10, reservedQuantity: 2, orderedQuantity: 3 })).toBe(5);
  });

  it('숫자가 아닌 값은 0으로 보고 음수는 0으로 둔다', () => {
    expect(optionStockRemaining({ stockQuantity: 4 })).toBe(4);
    expect(optionStockRemaining({ stockQuantity: '4', reservedQuantity: 1 })).toBe(0);
    expect(optionStockRemaining({ stockQuantity: 1, orderedQuantity: 3 })).toBe(0);
  });
});

describe('상품 사진 종류', () => {
  it('다섯 종류를 정해진 순서와 이름으로 둔다', () => {
    expect(PRODUCT_PHOTO_KINDS.map((kind) => PRODUCT_PHOTO_KIND_LABELS[kind])).toEqual([
      '전체',
      '꽃 가까이',
      '크기 비교',
      '포장한 모습',
      '집에 둔 모습',
    ]);
  });

  it('images에 있는 주소만 남기고 없는 주소·모르는 종류·문자열이 아닌 값은 버린다', () => {
    const stored = { whole: 'a', closeup: 'gone', scale: 1, back: 'b', placed: 'b' };
    expect(resolvePhotoByKind(['a', 'b', 1], stored)).toEqual({ whole: 'a', placed: 'b' });
    expect(stored.closeup).toBe('gone');
  });

  it('값이 없거나 모양이 다르면 빈 객체다', () => {
    for (const value of [undefined, null, 'a', ['a'], {}]) {
      expect(resolvePhotoByKind(['a'], value)).toEqual({});
    }
    expect(resolvePhotoByKind(undefined, { whole: 'a' })).toEqual({});
  });
});
