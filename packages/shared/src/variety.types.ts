import type { Category, ColorOption, FragranceLevel, StemType, CareLevel } from './product.types.js'
export type FlowerSize = 'small' | 'medium' | 'large'  // 소륜 / 중륜 / 대륜
export type PlantSize = 'small' | 'medium' | 'large'   // 소형 / 중형 / 대형

export interface Variety {
  id: string
  name: string
  category: Category
  subCategory: string          // "phalaenopsis", "dendrobium" 등
  flowerSize: FlowerSize
  plantSize: PlantSize
  availableStemTypes: StemType[]
  hasFragrance: boolean
  fragranceLevel: FragranceLevel
  bloomDuration: string        // "60~90일"
  careLevel: CareLevel
  typicalColors: ColorOption[]
  notes: string
  /** 품종 도감: 손님 상세페이지 "이런 꽃이에요" 소개(2~3문장). 없으면 그 구역을 뺀다. */
  intro?: string
  /** 품종 도감: 손님 상세페이지 "받으시면 이렇게 키우세요". 같은 품종의 모든 상품이 함께 쓴다. */
  careGuide?: VarietyCareGuide
  /** 품종 도감: 손님 상세페이지 "이럴 때 좋아요". 정해진 목록(VARIETY_OCCASIONS)에서 고른다. */
  occasions?: VarietyOccasion[]
  createdAt: string            // ISO8601
}

// ── 품종 도감(상품 등록·상세페이지 개편 T1, docs/specs/frontend/product-registration-restructure-plan.md) ──

export const VARIETY_INTRO_MAX_LENGTH = 300
export const VARIETY_CARE_TEXT_MAX_LENGTH = 120

/** 품종 도감 키우는 법. 각 항목은 한두 문장이고, 빈 항목은 화면에서 뺀다. */
export interface VarietyCareGuide {
  watering?: string
  light?: string
  temperature?: string
}

export const VARIETY_OCCASIONS = [
  'celebration',
  'parents',
  'interior',
  'condolence',
  'holiday',
  'companion',
  'housewarming',
  'anniversary',
] as const
export type VarietyOccasion = (typeof VARIETY_OCCASIONS)[number]
export const VARIETY_OCCASION_LABELS: Record<VarietyOccasion, string> = {
  celebration: '개업·승진 축하',
  parents: '부모님 선물',
  interior: '거실·현관 장식',
  condolence: '조문·근조',
  holiday: '명절 선물',
  companion: '반려식물',
  housewarming: '집들이',
  anniversary: '생일·기념일',
}
