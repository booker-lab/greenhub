import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const sharedStub = {
  LIGHT_LABELS: { bright: '밝은 곳', medium: '반그늘', low: '그늘에서도' },
  PLACEMENT_LABELS: { living: '거실', office: '사무실', bedroom: '침실', store: '매장·개업' },
  VARIETY_OCCASION_LABELS: {
    celebration: '개업·승진 축하',
    parents: '부모님 선물',
    interior: '거실·현관 장식',
    condolence: '조문·근조',
    holiday: '명절 선물',
    companion: '반려식물',
    housewarming: '집들이',
    anniversary: '생일·기념일',
  },
};

const transpile = (source, fileName) =>
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName,
  }).outputText;

const dogamSource = await readFile(
  new URL('../../../../lib/dogam-label.ts', import.meta.url),
  'utf8',
);
const sectionsSource = await readFile(new URL('./product-detail-sections.ts', import.meta.url), 'utf8');

const dogamModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  transpile(dogamSource, 'dogam-label.ts'),
)((specifier) => {
  assert.equal(specifier, '@greenhub/shared');
  return sharedStub;
}, dogamModule, dogamModule.exports);

const sectionsModule = { exports: {} };
new Function(
  'require',
  'module',
  'exports',
  transpile(sectionsSource, 'product-detail-sections.ts'),
)(
  (specifier) => {
    if (specifier === '@greenhub/shared') return sharedStub;
    if (specifier === '@/lib/dogam-label') return dogamModule.exports;
    throw new Error(`예상하지 못한 모듈 요청: ${specifier}`);
  },
  sectionsModule,
  sectionsModule.exports,
);

const {
  resolveCareGuide,
  resolvePickCriteria,
  resolveProductDetailSections,
  resolveRoundNote,
  resolveVarietyOccasions,
} = sectionsModule.exports;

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
  const partial = resolveCareGuide(
    { careGuide: { watering: '도감 물 주기 글' } },
    fullProduct,
  );
  assert.equal(partial.source, 'variety');
  assert.deepEqual(partial.rows.map((row) => row.label), ['물 주기']);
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
  assert.deepEqual(sections.look.lookRows, [
    { label: '개화 상태', value: '반개화' },
    { label: '향기', value: '은은함' },
    { label: '관리 난이도', value: '쉬움' },
  ]);
  assert.deepEqual(sections.look.infoRows, [
    { label: '품종', value: '만천홍' },
    { label: '색상', value: '핑크 · 로즈' },
    { label: '추천 관상 기간', value: '60~90일' },
    { label: '판매 단위', value: '1대' },
    { label: '출하 형태', value: '쌍대' },
  ]);
  assert.equal(sections.variety.intro, '진분홍 꽃잎이 풍성한 품종이에요.');
  assert.equal(sections.variety.careGuide.source, 'variety');
  assert.deepEqual(sections.variety.occasions, ['부모님 선물', '거실·현관 장식']);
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
  assert.equal(none.look.lookRows.length, 0);
  assert.equal(none.look.infoRows.length, 0);
  assert.equal(none.look.hasContent, false);
  assert.equal(none.variety.intro, null);
  assert.equal(none.variety.careGuide, null);
  assert.deepEqual(none.variety.occasions, []);
  assert.equal(none.variety.hasContent, false);
});
