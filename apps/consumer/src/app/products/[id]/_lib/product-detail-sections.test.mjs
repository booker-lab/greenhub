import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceLoader } from '../../../../test-support/load-source.mjs';

// 기능 스위치만 대역으로 바꾸고 나머지는 실제 코드로 읽는다.
const features = new Set();
const load = createSourceLoader({ '@/lib/features': { isFeatureOn: (key) => features.has(key) } });

const {
  resolveCareGuide,
  resolvePickCriteria,
  resolveProductDetailSections,
  resolveRoundNote,
  resolveSize,
  resolveVarietyOccasions,
} = load('@/app/products/[id]/_lib/product-detail-sections');

const fullProduct = {
  id: 'p-1',
  varietyId: 'v-1',
  name: '만천홍',
  pickCriteria: [' 꽃대 2대, 곧게 선 것 ', '', '   ', '진분홍 계열'],
  selection: {
    bloomCondition: 'half',
    fragrance: 'light',
    careLevel: 'easy',
    colors: ['핑크', '로즈'],
    bundleUnit: '1대',
    stemType: '쌍대',
  },
  colors: ['핑크', '로즈'],
  careGuide: {
    watering: '상품 물 주기 글',
    light: '상품 빛 글',
    temperature: '상품 온도 글',
    repotting: '상품 분갈이 글',
  },
  content: { headline: 'AI 헤드라인', description: 'AI 설명' },
};

const fullVariety = {
  id: 'v-1',
  name: '만천홍',
  bloomDuration: '60~90일',
  intro: '진분홍 꽃잎이 풍성한 품종이에요.',
  careGuide: {
    watering: '도감 물 주기 글',
    light: '도감 빛 글',
    temperature: '도감 온도 글',
  },
  occasions: ['parents', 'interior', '알 수 없음', 'parents'],
};

test('고르는 기준은 빈 항목을 빼고 앞뒤 공백을 정리한다', () => {
  assert.deepEqual(resolvePickCriteria(fullProduct), ['꽃대 2대, 곧게 선 것', '진분홍 계열']);
  assert.deepEqual(resolvePickCriteria({}), []);
  assert.deepEqual(resolvePickCriteria(null), []);
  assert.deepEqual(resolvePickCriteria({ pickCriteria: ['  ', null, 3] }), []);
});

test('이번 회차 한마디는 공백만 있으면 빼고 앞뒤 공백을 정리한다', () => {
  assert.equal(resolveRoundNote({ roundNote: '  이번 회차는 넉넉해요  ' }), '이번 회차는 넉넉해요');
  assert.equal(resolveRoundNote({ roundNote: '   ' }), null);
  assert.equal(resolveRoundNote({}), null);
  assert.equal(resolveRoundNote(null), null);
});

test('이럴 때 좋아요는 정해진 표시 이름으로 바꾸고 모르는 값·중복은 뺀다', () => {
  assert.deepEqual(resolveVarietyOccasions(fullVariety), ['부모님 선물', '거실·현관 장식']);
  assert.deepEqual(resolveVarietyOccasions({ occasions: [] }), []);
  assert.deepEqual(resolveVarietyOccasions({}), []);
  assert.deepEqual(resolveVarietyOccasions(null), []);
});

test('키우는 법은 품종 도감을 먼저 쓰고 도감 값이 있으면 상품 값과 섞지 않는다', () => {
  const care = resolveCareGuide(fullVariety, fullProduct);
  assert.equal(care.source, 'variety');
  assert.deepEqual(
    care.rows.map((row) => [row.label, row.text]),
    [
      ['물 주기', '도감 물 주기 글'],
      ['빛', '도감 빛 글'],
      ['온도', '도감 온도 글'],
    ],
  );
  // 도감에 한 칸만 있어도 상품의 나머지 칸·분갈이를 섞지 않는다.
  const partial = resolveCareGuide({ careGuide: { watering: '도감 물 주기 글' } }, fullProduct);
  assert.equal(partial.source, 'variety');
  assert.deepEqual(
    partial.rows.map((row) => row.label),
    ['물 주기'],
  );
});

test('도감 키우는 법이 비었을 때만 상품의 기존 관리법으로 넘어간다', () => {
  const fallback = resolveCareGuide(
    { careGuide: { watering: '   ', light: '', temperature: undefined } },
    fullProduct,
  );
  assert.equal(fallback.source, 'product');
  assert.deepEqual(
    fallback.rows.map((row) => [row.label, row.text]),
    [
      ['물 주기', '상품 물 주기 글'],
      ['빛', '상품 빛 글'],
      ['온도', '상품 온도 글'],
      ['분갈이', '상품 분갈이 글'],
    ],
  );
  assert.equal(resolveCareGuide({ careGuide: {} }, {}), null);
  assert.equal(resolveCareGuide(null, null), null);
});

test('빈 칸은 그 구역만 빼고 AI 문구(content)는 구역 데이터에 넣지 않는다', () => {
  const sections = resolveProductDetailSections({
    product: fullProduct,
    variety: fullVariety,
    roundItem: { roundNote: '  이번 회차는 넉넉해요  ' },
  });

  assert.deepEqual(sections.pickCriteria, ['꽃대 2대, 곧게 선 것', '진분홍 계열']);
  assert.equal(sections.roundNote, '이번 회차는 넉넉해요');
  assert.equal(sections.flower.intro, '진분홍 꽃잎이 풍성한 품종이에요.');
  assert.deepEqual(sections.flower.occasions, ['부모님 선물', '거실·현관 장식']);
  // 품종·색상·판매 단위·출하 형태 줄은 뺀다(Q95).
  assert.deepEqual(sections.flower.rows, [
    { label: '꽃 핀 정도', value: '반쯤 핀 상태' },
    { label: '향기', value: '은은함' },
    { label: '돌보기', value: '쉬움' },
    { label: '관상 기간', value: '60~90일' },
  ]);
  assert.equal(sections.careGuide.source, 'variety');
  assert.equal(JSON.stringify(sections).includes('AI 헤드라인'), false);
  assert.equal(JSON.stringify(sections).includes('AI 설명'), false);
});

test('값이 없는 품종·상품은 해당 구역만 비운다', () => {
  const none = resolveProductDetailSections({
    product: { varietyId: 'v-1' },
    variety: {
      name: '  ',
      bloomDuration: '',
      intro: '   ',
      careGuide: { watering: ' ', light: '', temperature: '' },
      occasions: [],
    },
    roundItem: { roundNote: ' ' },
  });
  assert.deepEqual(none.pickCriteria, []);
  assert.equal(none.roundNote, null);
  assert.deepEqual(none.flower, { intro: null, occasions: [], rows: [] });
  assert.equal(none.careGuide, null);
  assert.deepEqual(none.photos, { slides: [], byKind: {} });
});

test('크기 한 줄은 값이 있는 칸만 두고, 꽃대는 수를 아는 것만 센다', () => {
  features.add('size-info');
  const size = { heightCm: 60, widthCm: 40, potDiameterCm: 12, bloomCount: 14 };
  const full = resolveSize({ size, selection: { stemType: '쌍대' } });
  assert.deepEqual(full.facts, [
    { label: '키', value: '약 60cm' },
    { label: '꽃대', value: '2대' },
    { label: '꽃', value: '약 14송이' },
  ]);
  assert.deepEqual(full.drawing, {
    heightCm: 60,
    potDiameterCm: 12,
    stemCount: 2,
    bloomCount: 14,
  });
  const stem = (stemType) => resolveSize({ selection: { stemType } }).facts;
  assert.deepEqual(stem('외대'), [{ label: '꽃대', value: '1대' }]);
  assert.deepEqual(stem('3대'), [{ label: '꽃대', value: '3대' }]);
  assert.deepEqual(stem('가지'), []);
  // 키가 없으면 그림을 그리지 않고, 잘못된 값은 없는 값이다.
  assert.equal(resolveSize({ size: { potDiameterCm: 12 } }).drawing, null);
  assert.deepEqual(resolveSize({ size: { heightCm: 0, bloomCount: -1 } }).facts, []);
  assert.equal(resolveSize({ size: { heightCm: 60 } }).drawing.potDiameterCm, null);
  features.delete('size-info');
  assert.deepEqual(resolveSize({ size, selection: { stemType: '쌍대' } }), {
    facts: [],
    drawing: null,
  });
});
