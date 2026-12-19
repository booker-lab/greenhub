import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import {
  VARIETY_CARE_TEXT_MAX_LENGTH,
  VARIETY_INTRO_MAX_LENGTH,
  VARIETY_OCCASIONS,
  type VarietyOccasion,
} from '@greenhub/shared';

// 품종 도감 칸(상품 등록·상세페이지 개편 T1). 모두 선택이라 도감 글이 없는 기존 품종과 호환된다.

export class VarietyCareGuideDto {
  @IsOptional()
  @IsString()
  @MaxLength(VARIETY_CARE_TEXT_MAX_LENGTH)
  watering?: string;

  @IsOptional()
  @IsString()
  @MaxLength(VARIETY_CARE_TEXT_MAX_LENGTH)
  light?: string;

  @IsOptional()
  @IsString()
  @MaxLength(VARIETY_CARE_TEXT_MAX_LENGTH)
  temperature?: string;
}

/** Create/UpdateVarietyDto가 상속한다. */
export class VarietyDogamDto {
  @IsOptional()
  @IsString()
  @MaxLength(VARIETY_INTRO_MAX_LENGTH)
  intro?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => VarietyCareGuideDto)
  careGuide?: VarietyCareGuideDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(VARIETY_OCCASIONS.length)
  @ArrayUnique()
  @IsEnum(VARIETY_OCCASIONS, { each: true })
  occasions?: VarietyOccasion[];
}
