import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
} from '@greenhub/shared';
import { UpdateVarietyDto } from './update-variety.dto';

// 품종 도감 칸(상품 등록·상세페이지 개편 T1) 입력 계약.

const dogam = {
  intro: '진분홍 꽃잎이 꽃대를 따라 줄지어 피는 호접란입니다.',
  careGuide: {
    watering: '겉흙이 마르면 7~10일에 한 번',
    light: '커튼 너머 밝은 창가',
    temperature: '18~25℃',
  },
  occasions: ['celebration', 'parents'],
};

const pipeOptions = { whitelist: true, forbidNonWhitelisted: true };

describe('품종 도감 입력 계약', () => {
  it('도감 칸 전체, 일부, 상한 길이를 받는다', async () => {
    expect(await validate(plainToInstance(UpdateVarietyDto, dogam), pipeOptions)).toHaveLength(0);
    expect(await validate(plainToInstance(UpdateVarietyDto, { careGuide: { light: '밝은 곳' } }))).toHaveLength(0);
    expect(
      await validate(
        plainToInstance(UpdateVarietyDto, {
          intro: '가'.repeat(VARIETY_INTRO_MAX_LENGTH),
          occasions: [...VARIETY_OCCASIONS],
        }),
      ),
    ).toHaveLength(0);
  });

  it.each([
    ['너무 긴 소개', { intro: '가'.repeat(VARIETY_INTRO_MAX_LENGTH + 1) }],
    ['너무 긴 키우는 법', { careGuide: { watering: '가'.repeat(VARIETY_CARE_TEXT_MAX_LENGTH + 1) } }],
    ['객체가 아닌 키우는 법', { careGuide: '물 자주' }],
    ['목록에 없는 쓰임새', { occasions: ['wedding'] }],
    ['겹친 쓰임새', { occasions: ['parents', 'parents'] }],
  ])('%s을 거부한다', async (_label, patch) => {
    expect(await validate(plainToInstance(UpdateVarietyDto, patch))).not.toHaveLength(0);
  });

  it('키우는 법 안의 모르는 항목(분갈이 등)은 실제 파이프 옵션에서 거부한다', async () => {
    const errors = await validate(
      plainToInstance(UpdateVarietyDto, { careGuide: { repotting: '2년에 한 번' } }),
      pipeOptions,
    );
    expect(errors.map((error) => error.property)).toContain('careGuide');
  });
});
