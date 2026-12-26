import {
  isPubliclyVisibleProduct,
  toPublicGroupConfig,
  toPublicGroupSummary,
  toPublicProductDetail,
  toPublicProductSummary,
} from './product-visibility';

describe('public visibility canonical predicate', () => {
  it('isActive true + testOnly not true만 공개한다', () => {
    expect(isPubliclyVisibleProduct({ isActive: true })).toBe(true);
    expect(isPubliclyVisibleProduct({ isActive: true, testOnly: false })).toBe(true);
    expect(isPubliclyVisibleProduct({ isActive: false })).toBe(false);
    expect(isPubliclyVisibleProduct({ isActive: true, testOnly: true })).toBe(false);
    expect(isPubliclyVisibleProduct({})).toBe(false);
    expect(isPubliclyVisibleProduct(null)).toBe(false);
  });
});

describe('public product projection', () => {
  const stored = {
    id: 'p-1',
    storeId: 's-1',
    name: '공개 상품',
    images: ['https://example.com/a.jpg', 'https://example.com/b.jpg'],
    price: 10000,
    category: 'cut_flower',
    saleType: 'normal',
    deliverySize: 'small',
    isActive: true,
    testOnly: false,
    sellerNote: '내부 메모',
    sellerOverride: true,
    content: { headline: '제목', description: '설명', isEditedByUser: true },
    varietyId: 'v-1',
    selection: { colors: ['레드'] },
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-02T00:00:00.000Z',
  };

  it('detail에서 내부 필드를 제거한다', () => {
    const detail = toPublicProductDetail(stored, null);
    expect(detail).not.toHaveProperty('sellerNote');
    expect(detail).not.toHaveProperty('sellerOverride');
    expect(detail).not.toHaveProperty('testOnly');
    expect(detail['content']).toEqual({ headline: '제목', description: '설명' });
    expect(detail['id']).toBe('p-1');
    expect(detail['storeId']).toBe('s-1');
    expect(detail['varietyId']).toBe('v-1');
  });

  it('summary는 allowlist만 반환하고 원문을 spread하지 않는다', () => {
    const summary = toPublicProductSummary(stored, null);
    expect(Object.keys(summary).sort()).toEqual(
      ['category', 'colors', 'id', 'images', 'isActive', 'name', 'price', 'saleType'].sort(),
    );
    expect(summary).not.toHaveProperty('sellerNote');
    expect(summary).not.toHaveProperty('content');
    expect(summary['images']).toEqual(['https://example.com/a.jpg']);
  });

  it('group summary/detail에서 isProcessed를 제거한다', () => {
    const gc = {
      productId: 'p-1',
      minQuantity: 5,
      targetQuantity: 10,
      maxPerPerson: 2,
      recruitDeadline: '2026-09-10T00:00:00.000Z',
      currentQuantity: 3,
      groupDeliveryDate: '2026-09-15T00:00:00.000Z',
      groupDeliveryMethod: 'direct',
      deliveryFeeDiscount: 0,
      isProcessed: true,
    };
    const summary = toPublicGroupSummary(gc);
    expect(summary).not.toHaveProperty('isProcessed');
    expect(summary).toEqual({
      currentQuantity: 3,
      minQuantity: 5,
      targetQuantity: 10,
      recruitDeadline: '2026-09-10T00:00:00.000Z',
    });

    const config = toPublicGroupConfig(gc) as unknown as Record<string, unknown>;
    expect(config).not.toHaveProperty('isProcessed');
    expect(config['productId']).toBe('p-1');
    expect(config['currentQuantity']).toBe(3);
  });

  it('Firestore Timestamp를 ISO로 정규화한다', () => {
    const gc = {
      productId: 'p-1',
      minQuantity: 1,
      targetQuantity: 2,
      maxPerPerson: 1,
      recruitDeadline: { toDate: () => new Date('2026-09-10T00:00:00.000Z') },
      currentQuantity: 0,
      groupDeliveryDate: { toDate: () => new Date('2026-09-15T00:00:00.000Z') },
      groupDeliveryMethod: 'direct',
      deliveryFeeDiscount: 0,
      isProcessed: false,
    };
    const config = toPublicGroupConfig(gc) as unknown as Record<string, unknown>;
    expect(config['recruitDeadline']).toBe('2026-09-10T00:00:00.000Z');
    expect(config['groupDeliveryDate']).toBe('2026-09-15T00:00:00.000Z');
  });
});

describe('public product extras (benchmark compare)', () => {
  const base = {
    id: 'p-x',
    storeId: 's-1',
    name: '추가 정보 상품',
    images: [],
    price: 30000,
    category: 'orchid',
    saleType: 'normal',
    deliverySize: 'medium',
    isActive: true,
  };

  it('추가 정보가 없으면 공개 응답에 키를 만들지 않는다', () => {
    const detail = toPublicProductDetail(base);
    expect(detail).not.toHaveProperty('size');
    expect(detail).not.toHaveProperty('options');
    expect(detail).not.toHaveProperty('notice');
    expect(toPublicProductSummary(base)).not.toHaveProperty('size');
  });

  it('공개 허용 추가 정보만 상세·목록에 옮기고 내부 필드는 옮기지 않는다', () => {
    const stored = {
      ...base,
      listPrice: 39000,
      size: { heightCm: 60, potDiameterCm: 15 },
      light: 'medium',
      placements: ['living'],
      guaranteed: true,
      options: [{ id: 'pot', name: '화분', choices: [{ id: 'basic', label: '기본', priceDelta: 0 }] }],
      notice: { origin: '국내산(경기도 이천)', producer: '디어 오키드' },
      sellerNote: '내부 메모',
    };
    const detail = toPublicProductDetail(stored);
    expect(detail['size']).toEqual(stored.size);
    // 걷어낸 정상가가 저장 문서에 남아 있어도 공개 응답에 옮기지 않는다.
    expect(detail).not.toHaveProperty('listPrice');
    expect(detail['options']).toEqual(stored.options);
    // 상품정보제공고시는 법정 표시라 공개 상세에 그대로 싣는다.
    expect(detail['notice']).toEqual(stored.notice);
    expect(detail).not.toHaveProperty('sellerNote');
    const summary = toPublicProductSummary(stored);
    expect(summary['guaranteed']).toBe(true);
    expect(summary).not.toHaveProperty('sellerNote');
  });
});

describe('고르는 기준(pickCriteria) 공개', () => {
  it('상품 상세 공개 응답에 고르는 기준을 담는다', () => {
    const detail = toPublicProductDetail({
      id: 'p-1',
      storeId: 's-1',
      name: '만천홍 호접란 2대',
      isActive: true,
      pickCriteria: ['꽃대 2대, 곧게 선 것', '진분홍 계열'],
    });
    expect(detail['pickCriteria']).toEqual(['꽃대 2대, 곧게 선 것', '진분홍 계열']);
  });

  it('고르는 기준이 없는 기존 상품은 키가 없다', () => {
    const detail = toPublicProductDetail({ id: 'p-1', storeId: 's-1', name: '기존 상품', isActive: true });
    expect(detail).not.toHaveProperty('pickCriteria');
  });
});

describe('사진 종류(photoByKind) 공개', () => {
  const product = {
    id: 'p-1',
    storeId: 's-1',
    isActive: true,
    images: ['a', 'b'],
    photoByKind: { whole: 'a', closeup: 'b', scale: 'gone' },
  };

  it('상세는 images에 있는 주소만 담는다', () => {
    expect(toPublicProductDetail(product)['photoByKind']).toEqual({ whole: 'a', closeup: 'b' });
  });

  it('목록은 images에 대표 사진만 담으므로 대표 사진의 종류만 담는다', () => {
    expect(toPublicProductSummary(product)).toMatchObject({
      images: ['a'],
      photoByKind: { whole: 'a' },
    });
  });

  it.each([[undefined], [null], [{}], [{ scale: 'gone' }]])(
    '남는 것이 없으면(%j) 칸을 뺀다',
    (photoByKind) => {
      expect(toPublicProductDetail({ ...product, photoByKind })).not.toHaveProperty('photoByKind');
      expect(toPublicProductSummary({ ...product, photoByKind })).not.toHaveProperty('photoByKind');
    },
  );
});
