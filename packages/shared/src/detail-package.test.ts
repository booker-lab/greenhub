import { describe, expect, it } from 'vitest';
import {
  DETAIL_PACKAGE_MAX_BYTES,
  DETAIL_PACKAGE_PHOTO_MAX_BYTES,
  type DetailPackageProblem,
  describeDetailPackageProblem,
  readDetailPackage,
} from './detail-package.js';

type Json = Record<string, unknown>;

const segment = (marker: number, body: number[]) => [
  0xff,
  marker,
  (body.length + 2) >> 8,
  (body.length + 2) & 0xff,
  ...body,
];
const SOF0 = 0xc0;
const frame = (width: number, height: number, marker = SOF0) =>
  segment(marker, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]);
const toBase64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');
/** 그림 자료의 시작(SOS)과 자료 한 바이트, 끝 표지(EOI) */
const SCAN = segment(0xda, [1, 1, 0, 0, 63, 0]);
const EOI = [0xff, 0xd9];
/** 표지만 갖춘 JPEG. before에는 크기 표지 앞에 올 표지를 넣는다. */
const jpeg = (width = 1400, height = 858, before: number[] = []) =>
  toBase64([0xff, 0xd8, ...before, ...frame(width, height), ...SCAN, 1, ...EOI]);
const JPEG = jpeg();
const photo = (kind: string, extra: Json = {}): Json => ({ kind, mime: 'image/jpeg', width: 1400, height: 858, base64: JPEG, ...extra });

const base = (extra: Json = {}): Json => ({
  format: 'greenlove.detail-package',
  version: 1,
  createdAt: '2027-01-11T15:20:00+09:00',
  photos: [photo('whole'), photo('closeup')],
  ...extra,
});

const read = (extra: Json = {}) => readDetailPackage(JSON.stringify(base(extra)));
const value = (extra: Json = {}) => {
  const result = read(extra);
  if (!result.ok) throw new Error(JSON.stringify(result.problem));
  return result.value;
};
const problem = (extra: Json = {}): DetailPackageProblem => {
  const result = read(extra);
  if (result.ok) throw new Error('파일이 통과했다');
  return result.problem;
};

/** base64로 바꾸기 전 크기가 bytes인 JPEG 모양의 글자 */
const jpegOf = (bytes: number) => {
  const head = Buffer.from([0xff, 0xd8, ...frame(1400, 858), ...SCAN]);
  const body = Buffer.alloc(bytes - head.length - EOI.length, 1);
  return Buffer.concat([head, body, Buffer.from(EOI)]).toString('base64');
};

describe('상세페이지 꾸러미 읽기', () => {
  it('모든 칸이 있는 파일을 읽는다', () => {
    const product = {
      name: '리사',
      colors: ['핑크', '화이트'],
      stemType: '쌍대',
      size: { heightCm: 60, potDiameterCm: 10, bloomCount: 14 },
      pickCriteria: ['꽃대가 두 줄기인 화분'],
    };
    const variety = {
      name: '리사',
      intro: '점무늬가 번지는 호접란이에요.',
      careGuide: { watering: '일주일에 한 번', light: '밝은 창가', temperature: '16도 이상' },
      occasions: ['housewarming', 'interior'],
    };
    expect(value({ product, variety, roundNote: '봉오리가 많은 꽃으로 골라 올게요.' })).toEqual({
      createdAt: '2027-01-11T15:20:00+09:00',
      product,
      variety,
      roundNote: '봉오리가 많은 꽃으로 골라 올게요.',
      photos: [
        { kind: 'whole', width: 1400, height: 858, base64: JPEG },
        { kind: 'closeup', width: 1400, height: 858, base64: JPEG },
      ],
      unknownFields: [],
    });
  });

  it('꼭 있어야 하는 칸만 있어도 읽고, 없는 칸은 결과에도 없다', () => {
    expect(value({ photos: [{ kind: 'closeup', base64: JPEG }] })).toEqual({
      createdAt: '2027-01-11T15:20:00+09:00',
      product: {},
      variety: {},
      photos: [{ kind: 'closeup', width: 1400, height: 858, base64: JPEG }],
      unknownFields: [],
    });
  });

  it('약속에 없는 칸은 물리치지 않고 이름을 알린다', () => {
    const result = value({
      memo: 1,
      product: { price: 39000, size: { widthCm: 30 } },
      variety: { careGuide: { repotting: '봄' } },
      photos: [photo('whole', { place: '농장' })],
    });
    expect(result.unknownFields).toEqual([
      'memo',
      'product.price',
      'product.size.widthCm',
      'variety.careGuide.repotting',
      'photos[0].place',
    ]);
    expect(result.product).toEqual({ size: {} });
  });

  it('JSON이 아니거나 다른 파일이면 물리친다', () => {
    expect(readDetailPackage('{"format":')).toEqual({ ok: false, problem: { reason: 'not-json' } });
    for (const text of ['null', '[]', '"글"', '{}']) {
      expect(readDetailPackage(text)).toEqual({ ok: false, problem: { reason: 'not-package' } });
    }
    expect(problem({ format: 'other' })).toEqual({ reason: 'not-package' });
  });

  it('판이 1이 아니면 물리친다', () => {
    for (const version of [2, '1', undefined]) {
      expect(problem({ version })).toEqual({ reason: 'unsupported-version' });
    }
  });

  it('만든 때는 시간대가 있는 시각이어야 한다', () => {
    expect(value({ createdAt: '2027-01-11T06:20:00Z' }).createdAt).toBe('2027-01-11T06:20:00Z');
    expect(read({ createdAt: '2028-02-29T00:30:00+09:00' }).ok).toBe(true);
    expect(problem({ createdAt: undefined })).toEqual({ reason: 'missing', field: 'createdAt' });
    for (const createdAt of ['2027-01-11', '2027-01-11T15:20:00', '2027-99-11T15:20:00Z', 1,
      '2027-02-31T00:00:00Z', '2027-02-29T00:00:00+09:00', '2027-04-31T12:00:00Z']) {
      expect(problem({ createdAt })).toEqual({ reason: 'wrong-type', field: 'createdAt' });
    }
  });

  it('글자 수는 서버와 같게 이모지 하나를 한 글자로 세고, 한도까지만 받는다', () => {
    const limits: [string, number, (text: string) => Json][] = [
      ['product.name', 30, (name) => ({ product: { name } })],
      ['product.pickCriteria', 40, (text) => ({ product: { pickCriteria: [text] } })],
      ['variety.name', 30, (name) => ({ variety: { name } })],
      ['variety.intro', 300, (intro) => ({ variety: { intro } })],
      ['variety.careGuide.watering', 120, (watering) => ({ variety: { careGuide: { watering } } })],
      ['variety.careGuide.light', 120, (light) => ({ variety: { careGuide: { light } } })],
      ['variety.careGuide.temperature', 120, (temperature) => ({ variety: { careGuide: { temperature } } })],
      ['roundNote', 80, (roundNote) => ({ roundNote })],
    ];
    for (const [field, max, build] of limits) {
      expect(read(build(`${'가'.repeat(max - 1)}🌹`)).ok).toBe(true);
      expect(problem(build(`${'가'.repeat(max)}🌹`))).toEqual({ reason: 'too-long', field, max, actual: max + 1 });
      expect(problem(build(''))).toEqual({ reason: 'blank', field });
      expect(problem(build(' \n'))).toEqual({ reason: 'blank', field });
    }
    expect(problem({ product: { name: null } })).toEqual({ reason: 'wrong-type', field: 'product.name' });
    expect(value({ product: { name: ' 리사 ' } }).product.name).toBe('리사');
  });

  it('색은 목록에서 1~3개다', () => {
    const colors = (list: unknown) => ({ product: { colors: list } });
    expect(value(colors(['핑크', '핑크', '무늬'])).product.colors).toEqual(['핑크', '무늬']);
    expect(problem(colors([]))).toEqual({ reason: 'wrong-count', field: 'product.colors', max: 3, actual: 0 });
    expect(problem(colors(['핑크', '화이트', '크림', '골드']))).toMatchObject({ reason: 'wrong-count', actual: 4 });
    expect(problem(colors(['분홍']))).toEqual({ reason: 'not-allowed', field: 'product.colors', value: '분홍' });
    expect(problem(colors('핑크'))).toEqual({ reason: 'wrong-type', field: 'product.colors' });
  });

  it('꽃대는 목록에 있는 값이다', () => {
    expect(value({ product: { stemType: '3대' } }).product.stemType).toBe('3대');
    expect(problem({ product: { stemType: '두대' } })).toEqual({
      reason: 'not-allowed',
      field: 'product.stemType',
      value: '두대',
    });
  });

  it('크기는 범위 안의 정수다', () => {
    for (const [key, max] of [['heightCm', 500], ['potDiameterCm', 200], ['bloomCount', 500]] as const) {
      const size = (number: unknown) => ({ product: { size: { [key]: number } } });
      const field = `product.size.${key}`;
      expect(value(size(1)).product.size).toEqual({ [key]: 1 });
      expect(value(size(max)).product.size).toEqual({ [key]: max });
      for (const wrong of [0, max + 1, 1.5]) {
        expect(problem(size(wrong))).toEqual({ reason: 'out-of-range', field, max });
      }
      expect(problem(size('60'))).toEqual({ reason: 'wrong-type', field });
    }
  });

  it('고르는 기준은 8개까지다', () => {
    const criteria = (count: number) => ({
      product: { pickCriteria: Array.from({ length: count }, (_, index) => `기준 ${index}`) },
    });
    expect(value(criteria(8)).product.pickCriteria).toHaveLength(8);
    expect(problem(criteria(9))).toEqual({ reason: 'wrong-count', field: 'product.pickCriteria', max: 8, actual: 9 });
  });

  it('어울리는 때는 목록에서 겹치지 않게 고른다', () => {
    const occasions = (list: string[]) => ({ variety: { occasions: list } });
    expect(value(occasions(['parents'])).variety.occasions).toEqual(['parents']);
    expect(problem(occasions(['party']))).toMatchObject({ reason: 'not-allowed', value: 'party' });
    expect(problem(occasions(['parents', 'parents']))).toEqual({
      reason: 'duplicate',
      field: 'variety.occasions',
      value: 'parents',
    });
  });

  it('사진은 종류가 겹치지 않는 1~5장이고 전체 사진이 맨 앞이다', () => {
    const kinds = ['whole', 'closeup', 'scale', 'packed', 'placed'];
    expect(value({ photos: kinds.map((kind) => photo(kind)) }).photos).toHaveLength(5);
    expect(problem({ photos: undefined })).toEqual({ reason: 'missing', field: 'photos' });
    expect(problem({ photos: [] })).toEqual({ reason: 'wrong-count', field: 'photos', max: 5, actual: 0 });
    expect(problem({ photos: [...kinds, 'whole'].map((kind) => photo(kind)) })).toMatchObject({ actual: 6 });
    expect(problem({ photos: [photo('closeup'), photo('closeup')] })).toEqual({
      reason: 'duplicate',
      field: 'photos',
      value: 'closeup',
    });
    expect(problem({ photos: [photo('closeup'), photo('whole')] })).toEqual({
      reason: 'whole-not-first',
      field: 'photos[1]',
    });
    expect(problem({ photos: [photo('front')] })).toMatchObject({ reason: 'not-allowed', field: 'photos[0].kind' });
    expect(problem({ photos: [{ kind: 'whole' }] })).toEqual({ reason: 'missing', field: 'photos[0].base64' });
  });

  it('사진은 JPEG 머리로 시작하는 온전한 base64다', () => {
    for (const wrong of [
      { base64: 'iVBORw0KGgo=' },
      { base64: JPEG.slice(0, -1) },
      { base64: `${JPEG.slice(0, 5)} ${JPEG.slice(6)}` },
      { base64: `${JPEG.slice(0, 5)}=${JPEG.slice(6)}` },
      { mime: 'image/png' },
    ]) {
      expect(problem({ photos: [photo('whole'), photo('closeup', wrong)] })).toEqual({
        reason: 'photo-not-jpeg',
        field: 'photos[1]',
      });
    }
  });

  it('사진 한 장은 3MB, 긴 변 2048px까지다', () => {
    expect(read({ photos: [photo('whole', { base64: jpegOf(DETAIL_PACKAGE_PHOTO_MAX_BYTES) })] }).ok).toBe(true);
    expect(problem({ photos: [photo('whole', { base64: jpegOf(DETAIL_PACKAGE_PHOTO_MAX_BYTES + 1) })] })).toEqual({
      reason: 'photo-too-large',
      field: 'photos[0]',
    });
  });

  it('머리만 있고 실제 크기가 적힌 표지가 없으면 JPEG가 아니다', () => {
    const SOI = [0xff, 0xd8];
    for (const bytes of [
      [0xff, 0xd8, 0xff],
      [...SOI, ...segment(0xe0, [1, 2, 3]), 0xff, 0xd9],
      // 화소가 시작된 뒤의 표지는 보지 않는다.
      [...SOI, ...segment(0xda, [1, 2, 3]), ...frame(10, 10)],
      // 허프만 표(C4)·예약(C8)·산술 부호화 조건(CC)은 크기 표지가 아니다.
      ...[0xc4, 0xc8, 0xcc].map((marker) => [...SOI, ...frame(10, 10, marker), 0xff, 0xd9]),
      [...SOI, 0xff, 0xe0, 0, 0, ...frame(10, 10)],
      [...SOI, 1, ...frame(10, 10)],
      [...SOI, ...frame(0, 10), ...SCAN, 1, ...EOI],
    ]) {
      expect(problem({ photos: [{ kind: 'whole', base64: toBase64(bytes) }] })).toEqual({
        reason: 'photo-not-jpeg',
        field: 'photos[0]',
      });
    }
  });

  it('크기 표지 도중이나 그 뒤에서 잘린 사진은 JPEG가 아니다', () => {
    const whole = [0xff, 0xd8, ...frame(10, 10), ...SCAN, 1, 2, 3, ...EOI];
    const photos = (bytes: number[]) => ({ photos: [{ kind: 'whole', base64: toBase64(bytes) }] });
    expect(read(photos(whole)).ok).toBe(true);
    for (let length = 3; length < whole.length; length += 1) {
      expect(problem(photos(whole.slice(0, length)))).toMatchObject({ reason: 'photo-not-jpeg' });
    }
    expect(problem({ photos: [{ kind: 'whole', base64: '/9j/wAALCAABAAE=' }] })).toMatchObject({
      reason: 'photo-not-jpeg',
    });
    // 그림 자료 없이 끝나거나, 크기 표지에 적힌 길이가 성분 수와 맞지 않는 것도 온전하지 않다.
    expect(read(photos([0xff, 0xd8, ...frame(10, 10), ...EOI])).ok).toBe(false);
    expect(read(photos([0xff, 0xd8, ...frame(10, 10), ...SCAN, ...EOI])).ok).toBe(false);
    const short = segment(SOF0, [8, 0, 10, 0, 10, 3, 1, 0x11, 0]);
    expect(read(photos([0xff, 0xd8, ...short, ...SCAN, 1, ...EOI])).ok).toBe(false);
  });

  it('그림 자료의 시작(SOS)은 길이가 성분 수와 맞아야 한다', () => {
    const photos = (scan: number[]) => ({
      photos: [
        { kind: 'whole', base64: toBase64([0xff, 0xd8, ...frame(10, 10), ...scan, 1, 2, 3, 4, ...EOI]) },
      ],
    });
    const scan = (count: number) =>
      segment(0xda, [count, ...Array(count * 2).fill(1), 0, 63, 0]);
    for (const count of [1, 2, 3, 4]) expect(read(photos(scan(count))).ok).toBe(true);
    for (const wrong of [segment(0xda, []), segment(0xda, [1, 1, 0]), segment(0xda, [3, 1, 0, 0, 63, 0]), scan(0), scan(5)]) {
      expect(problem(photos(wrong))).toMatchObject({ reason: 'photo-not-jpeg' });
    }
  });

  it('끝 표지 뒤에는 0으로 된 채움만 받는다', () => {
    const whole = [0xff, 0xd8, ...frame(10, 10), ...SCAN, 1, ...EOI];
    const photos = (bytes: number[]) => ({ photos: [{ kind: 'whole', base64: toBase64(bytes) }] });
    for (const count of [1, 2, 3, 64]) {
      expect(read(photos([...whole, ...Array(count).fill(0)])).ok).toBe(true);
    }
    expect(problem(photos([...whole, 0, 7]))).toMatchObject({ reason: 'photo-not-jpeg' });
  });

  it('앞에 큰 표지(EXIF)나 채움 바이트가 있거나 점진 방식이어도 실제 크기를 읽는다', () => {
    const exif = segment(0xe1, Array.from({ length: 65_000 }, (_, index) => index % 256));
    const before = [...exif, ...exif, 0xff, 0xff];
    const camera = { kind: 'whole', base64: jpeg(2048, 1365, before) };
    expect(value({ photos: [camera] }).photos[0]).toMatchObject({ width: 2048, height: 1365 });
    const progressive = toBase64([
      0xff, 0xd8, ...frame(900, 880, 0xc2), ...segment(0xc4, [0]), ...SCAN, 1, ...SCAN, 1, ...EOI,
    ]);
    expect(value({ photos: [{ kind: 'whole', base64: progressive }] }).photos[0]).toMatchObject({
      width: 900,
      height: 880,
    });
  });

  it('긴 변은 적힌 숫자가 아니라 실제 크기로 재고, 적힌 숫자가 실제와 다르면 물리친다', () => {
    const sized = (base64: string, extra: Json = {}) => ({ photos: [{ kind: 'whole', base64, ...extra }] });
    expect(read(sized(jpeg(2048, 100))).ok).toBe(true);
    for (const base64 of [jpeg(2049, 100), jpeg(100, 2049)]) {
      expect(problem(sized(base64))).toEqual({ reason: 'photo-too-long-edge', field: 'photos[0]' });
      expect(problem(sized(base64, { width: 100, height: 100 }))).toMatchObject({
        reason: 'photo-too-long-edge',
      });
    }
    for (const wrong of [{ width: 1401 }, { height: 857 }, { width: '1400' }, { width: 858, height: 1400 }]) {
      expect(problem(sized(JPEG, wrong))).toEqual({ reason: 'photo-size-mismatch', field: 'photos[0]' });
    }
  });

  it('파일 전체는 UTF-8로 20MB까지다', () => {
    const text = JSON.stringify(base());
    const room = DETAIL_PACKAGE_MAX_BYTES - text.length;
    expect(readDetailPackage(text + ' '.repeat(room)).ok).toBe(true);
    expect(readDetailPackage(text + ' '.repeat(room + 1))).toEqual({
      ok: false,
      problem: { reason: 'file-too-large' },
    });
    // 한글 한 글자는 3바이트다. 글자 수로는 한도 안이지만 크기로는 넘는다.
    const korean = '가'.repeat(Math.ceil(DETAIL_PACKAGE_MAX_BYTES / 3));
    expect(readDetailPackage(JSON.stringify(base({ memo: korean })))).toMatchObject({
      problem: { reason: 'file-too-large' },
    });
  });
});

describe('틀린 이유 문장', () => {
  it('어느 칸이 왜 틀렸는지 화면의 칸 이름으로 말한다', () => {
    const say = describeDetailPackageProblem;
    expect(say({ reason: 'not-json' })).toBe('상세페이지 파일이 아니거나 파일이 잘렸어요.');
    expect(say({ reason: 'too-long', field: 'variety.intro', max: 300, actual: 312 })).toBe(
      "'품종 소개' 칸은 300자까지예요. 파일에는 312자가 있어요.",
    );
    expect(say({ reason: 'photo-not-jpeg', field: 'photos[1]' })).toBe('2번째 사진이 JPEG 사진이 아니에요.');
    expect(say({ reason: 'photo-too-long-edge', field: 'photos[0]' })).toBe(
      '1번째 사진의 긴 변이 2048px보다 길어요.',
    );
    expect(say({ reason: 'photo-size-mismatch', field: 'photos[1]' })).toBe(
      '2번째 사진에 적힌 가로·세로가 실제 사진과 달라요.',
    );
    expect(say({ reason: 'missing', field: 'photos[0].base64' })).toBe("파일에 '1번째 사진의 내용' 칸이 없어요.");
    expect(say({ reason: 'duplicate', field: 'variety.occasions', value: 'parents' })).toBe(
      "'이럴 때 좋아요' 칸에 같은 값이 두 번 있어요: 부모님 선물",
    );
    expect(say({ reason: 'not-allowed', field: 'product.colors', value: '가'.repeat(50) })).toBe(
      `'색상' 칸에 쓸 수 없는 값이 있어요: ${'가'.repeat(20)}…`,
    );
  });
});
