import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
} from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  hasVarietyDogamEdits,
  buildVarietyDogamPayload,
  createVarietyDogamForm,
  describeVarietyDogamValidationError,
  formatVarietyDogamStatus,
  formatVarietyMeta,
  hasVarietyDogam,
  normalizeVarietyOccasions,
  toggleVarietyOccasion,
  validateVarietyDogam,
} from './_lib';

describe('품종 도감 편집 칸 초기값', () => {
  it('도감 칸이 없는 기존 품종은 빈칸으로 시작한다', () => {
    expect(createVarietyDogamForm({ name: '만천홍' } as never)).toEqual({
      intro: '',
      careGuide: { watering: '', light: '', temperature: '' },
      occasions: [],
    });
    expect(createVarietyDogamForm(null)).toEqual({
      intro: '',
      careGuide: { watering: '', light: '', temperature: '' },
      occasions: [],
    });
  });

  it('저장된 도감 값을 그대로 옮기고, 목록 밖·겹친 쓰임새는 떨어낸다', () => {
    expect(
      createVarietyDogamForm({
        intro: '진분홍 호접란',
        careGuide: { watering: '7~10일에 한 번', light: '밝은 창가' },
        occasions: ['parents', 'wedding', 'celebration', 'parents'] as never,
      }),
    ).toEqual({
      intro: '진분홍 호접란',
      careGuide: { watering: '7~10일에 한 번', light: '밝은 창가', temperature: '' },
      occasions: ['celebration', 'parents'],
    });
  });
});

describe('저장 payload 만들기', () => {
  it('입력 앞뒤 공백을 정리하고 키우는 법 세 칸을 항상 함께 보낸다', () => {
    const payload = buildVarietyDogamPayload({
      intro: '  진분홍 꽃잎이 피는 호접란입니다.  ',
      careGuide: {
        watering: ' 7~10일에 한 번 ',
        light: '   ',
        temperature: '18~25℃',
      },
      occasions: ['parents', 'celebration'],
    });
    expect(payload).toEqual({
      intro: '진분홍 꽃잎이 피는 호접란입니다.',
      careGuide: { watering: '7~10일에 한 번', light: '', temperature: '18~25℃' },
      occasions: ['celebration', 'parents'],
    });
  });

  it('빈 칸은 빈 문자열로, 지운 쓰임새는 빈 배열로 보낸다(기존 값을 지운다)', () => {
    const payload = buildVarietyDogamPayload({
      intro: '   ',
      careGuide: { watering: '', light: '', temperature: '  ' },
      occasions: [],
    });
    expect(payload).toEqual({
      intro: '',
      careGuide: { watering: '', light: '', temperature: '' },
      occasions: [],
    });
  });
});

describe('입력 검증', () => {
  it('상한 길이 안이면 통과하고 정리한 payload를 돌려준다', () => {
    const result = validateVarietyDogam({
      intro: ` ${'가'.repeat(VARIETY_INTRO_MAX_LENGTH)} `,
      careGuide: {
        watering: '가'.repeat(VARIETY_CARE_TEXT_MAX_LENGTH),
        light: ` ${'나'.repeat(VARIETY_CARE_TEXT_MAX_LENGTH)} `,
        temperature: '',
      },
      occasions: ['parents'],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.intro).toHaveLength(VARIETY_INTRO_MAX_LENGTH);
      expect(result.payload.careGuide.watering).toHaveLength(VARIETY_CARE_TEXT_MAX_LENGTH);
    }
  });

  it('소개는 이모지를 한 글자로 세어 한글 299자+🌹는 통과하고 301자는 막는다', () => {
    const ok = validateVarietyDogam({
      intro: `${'가'.repeat(VARIETY_INTRO_MAX_LENGTH - 1)}🌹`,
      careGuide: { watering: '', light: '', temperature: '' },
      occasions: [],
    });
    expect(ok.ok).toBe(true);

    const tooLong = validateVarietyDogam({
      intro: `${'가'.repeat(VARIETY_INTRO_MAX_LENGTH)}🌹`,
      careGuide: { watering: '', light: '', temperature: '' },
      occasions: [],
    });
    expect(tooLong).toEqual({
      ok: false,
      error: { field: 'intro', maxLength: VARIETY_INTRO_MAX_LENGTH },
    });
  });

  it.each(['watering', 'light', 'temperature'] as const)(
    '키우는 법 %s는 이모지를 한 글자로 세어 119자+🌹는 통과하고 121자는 막는다',
    (field) => {
      const ok = validateVarietyDogam({
        intro: '',
        careGuide: {
          watering: '',
          light: '',
          temperature: '',
          [field]: `${'가'.repeat(VARIETY_CARE_TEXT_MAX_LENGTH - 1)}🌹`,
        },
        occasions: [],
      });
      expect(ok.ok).toBe(true);

      const tooLong = validateVarietyDogam({
        intro: '',
        careGuide: {
          watering: '',
          light: '',
          temperature: '',
          [field]: `${'가'.repeat(VARIETY_CARE_TEXT_MAX_LENGTH)}🌹`,
        },
        occasions: [],
      });
      expect(tooLong).toEqual({
        ok: false,
        error: { field, maxLength: VARIETY_CARE_TEXT_MAX_LENGTH },
      });
    },
  );

  it('소개가 상한을 넘으면 소개 칸 오류를 돌려준다', () => {
    const result = validateVarietyDogam({
      intro: '가'.repeat(VARIETY_INTRO_MAX_LENGTH + 1),
      careGuide: { watering: '', light: '', temperature: '' },
      occasions: [],
    });
    expect(result).toEqual({
      ok: false,
      error: { field: 'intro', maxLength: VARIETY_INTRO_MAX_LENGTH },
    });
    if (!result.ok) {
      expect(describeVarietyDogamValidationError(result.error)).toContain(
        `${VARIETY_INTRO_MAX_LENGTH}자까지`,
      );
    }
  });

  it.each([
    ['watering', '물 주기'],
    ['light', '빛'],
    ['temperature', '온도'],
  ] as const)('키우는 법 %s가 상한을 넘으면 그 칸 오류를 돌려준다', (field, label) => {
    const result = validateVarietyDogam({
      intro: '',
      careGuide: {
        watering: '',
        light: '',
        temperature: '',
        [field]: '가'.repeat(VARIETY_CARE_TEXT_MAX_LENGTH + 1),
      },
      occasions: [],
    });
    expect(result).toEqual({
      ok: false,
      error: { field, maxLength: VARIETY_CARE_TEXT_MAX_LENGTH },
    });
    if (!result.ok) {
      expect(describeVarietyDogamValidationError(result.error)).toContain(label);
    }
  });
});

describe('쓰임새 고르기', () => {
  it('정해진 목록 순서로 정리하고 모르는 값은 뺀다', () => {
    expect(normalizeVarietyOccasions(['housewarming', 'unknown', 'celebration'])).toEqual([
      'celebration',
      'housewarming',
    ]);
    expect(normalizeVarietyOccasions([...VARIETY_OCCASIONS].reverse())).toEqual([
      ...VARIETY_OCCASIONS,
    ]);
  });

  it('하나를 켜고 끄며, 꺼도 나머지 순서는 목록 순서를 지킨다', () => {
    const added = toggleVarietyOccasion(['parents'], 'celebration');
    expect(added).toEqual(['celebration', 'parents']);
    const replaced = toggleVarietyOccasion(['parents', 'holiday'], 'celebration');
    expect(replaced).toEqual(['celebration', 'parents', 'holiday']);
    expect(toggleVarietyOccasion(added, 'parents')).toEqual(['celebration']);
    expect(toggleVarietyOccasion([], 'interior')).toEqual(['interior']);
  });
});

describe('목록 표시', () => {
  it('분류와 하위 분류를 한 줄로 쓴다', () => {
    expect(formatVarietyMeta({ category: 'orchid', subCategory: '  phalaenopsis ' })).toBe(
      '난 · phalaenopsis',
    );
    expect(formatVarietyMeta({ category: 'foliage', subCategory: '' })).toBe('관엽');
  });

  it('도감 글이 하나라도 있으면 작성됨, 공백뿐이면 미작성이다', () => {
    expect(hasVarietyDogam({})).toBe(false);
    expect(hasVarietyDogam({ intro: '   ', careGuide: { watering: ' ' }, occasions: [] })).toBe(
      false,
    );
    expect(formatVarietyDogamStatus({ intro: '소개' })).toBe('도감 작성됨');
    expect(formatVarietyDogamStatus({ occasions: ['parents'] })).toBe('도감 작성됨');
    expect(formatVarietyDogamStatus({ careGuide: { temperature: '18~25℃' } })).toBe('도감 작성됨');
    expect(formatVarietyDogamStatus({})).toBe('도감 미작성');
  });
});

describe('저장하지 않은 도감 글', () => {
  it('한 칸이라도 저장된 내용과 다르면 알아채고, 되돌리면 없다고 본다', () => {
    const saved = createVarietyDogamForm({ intro: '소개', occasions: ['gift'] as never });
    expect(hasVarietyDogamEdits(null, null)).toBe(false);
    expect(hasVarietyDogamEdits({ ...saved }, saved)).toBe(false);
    expect(hasVarietyDogamEdits({ ...saved, intro: '소개 고침' }, saved)).toBe(true);
    expect(
      hasVarietyDogamEdits({ ...saved, careGuide: { ...saved.careGuide, light: '창가' } }, saved),
    ).toBe(true);
  });
});
