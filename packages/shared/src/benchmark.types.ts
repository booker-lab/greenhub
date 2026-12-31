// 팔도감 벤치마킹 비교용 기능의 공개 계약. 모든 필드는 선택이라 기존 데이터·응답과 호환된다.
// 기능 토글은 features.ts를 따른다.
import type { Category } from './product.types.js'

// ── 상품 추가 정보 ─────────────────────────────────────────────

/** 크기 정보. 사진만으로 크기를 짐작하기 어려운 문제를 줄인다. */
export interface ProductSize {
  heightCm?: number
  widthCm?: number
  potDiameterCm?: number
  /** 꽃 송이 수(대략) */
  bloomCount?: number
}

export const LIGHT_LEVELS = ['bright', 'medium', 'low'] as const
export type LightLevel = (typeof LIGHT_LEVELS)[number]
export const LIGHT_LABELS: Record<LightLevel, string> = {
  bright: '밝은 곳',
  medium: '반그늘',
  low: '그늘에서도',
}

export const PLACEMENTS = ['living', 'office', 'bedroom', 'store'] as const
export type Placement = (typeof PLACEMENTS)[number]
export const PLACEMENT_LABELS: Record<Placement, string> = {
  living: '거실',
  office: '사무실',
  bedroom: '침실',
  store: '매장·개업',
}

/** 관리 안내 카드. 각 항목은 한두 문장. */
export interface CareGuide {
  watering: string
  light: string
  temperature: string
  repotting: string
}

export interface ProductOptionChoice {
  id: string
  label: string
  /** 회차 가격에 더하는 금액(원). 0 이상. */
  priceDelta: number
  /**
   * 이 선택지가 쓰는 매장 옵션 재고 품목 id(OptionStock, 예: 직접 출력한 화분).
   * 없으면 수량 제한이 없다. 같은 품목을 여러 상품·선택지가 함께 쓸 수 있다.
   */
  stockId?: string
  /** 고르면 화분마다 새길 문구를 받는 선택지인지(문구 택, tag-text.ts). 문구는 결제 화면에서 받는다. */
  asksTagText?: boolean
}

/** 옵션 묶음. 묶음마다 선택지 하나를 고른다. */
export interface ProductOptionGroup {
  id: string
  name: string
  choices: ProductOptionChoice[]
}

export const PRODUCT_OPTION_GROUP_MAX = 3
export const PRODUCT_OPTION_CHOICE_MAX = 6
export const PRODUCT_OPTION_PRICE_DELTA_MAX = 200_000
/**
 * 포장 겉면 라벨 문구 최대 길이(글자). 주문마다 한 장, 무료.
 * 선물이면 보내는 분 이름(GiftInfo.senderName)이 라벨 문구다. 축하 문구는 미리 출력한 토퍼 옵션으로 고른다.
 */
export const PACKAGE_LABEL_MAX_LENGTH = 20

/**
 * 매장 단위 옵션 재고 품목(예: 판매자가 직접 출력한 화분). 회차 상품과 같은 방식으로 센다.
 * - stockQuantity: 지금까지 넣은 수량(판매자가 출력해 더하거나 남은 수량을 맞추면 바뀐다)
 * - reservedQuantity: 결제 중인 주문이 잡은 수량
 * - orderedQuantity: 결제가 끝난 주문이 가져간 수량
 * 남은 수량 = stockQuantity - reservedQuantity - orderedQuantity
 */
export interface OptionStock {
  id: string
  storeId: string
  name: string
  stockQuantity: number
  reservedQuantity: number
  orderedQuantity: number
  remainingQuantity: number
}

export const OPTION_STOCK_NAME_MAX_LENGTH = 30
/** 한 번에 넣거나 맞출 수 있는 최대 수량 */
export const OPTION_STOCK_QUANTITY_MAX = 10_000

/**
 * 상품 옵션 선택지별 남은 수량(공개 조회 GET /products/:productId/option-availability).
 * 재고 품목에 연결된 선택지만 들어 있다. 없는 선택지는 수량 제한이 없다.
 */
export interface ProductOptionAvailability {
  choices: Array<{ choiceId: string; remainingQuantity: number }>
}

/** 저장된 재고 품목의 남은 수량. 값이 숫자가 아니면 0으로 본다(판매 쪽은 서버가 따로 막는다). */
export function optionStockRemaining(stock: {
  stockQuantity?: unknown
  reservedQuantity?: unknown
  orderedQuantity?: unknown
}): number {
  const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  return Math.max(
    0,
    count(stock.stockQuantity) - count(stock.reservedQuantity) - count(stock.orderedQuantity),
  )
}

/**
 * 상품정보제공고시("기타 재화" 품목). 기능 토글과 상관없이 항상 받고 보여준다.
 * 빈 칸은 화면이 기본값으로 채운다(resolveProductNotice).
 */
export interface ProductNotice {
  /** 품명. 비우면 상품 이름 */
  itemName?: string
  origin?: string
  /** 생산자. 비우면 매장명 */
  producer?: string
  /** 인증·허가 사항 */
  certification?: string
  /** 소비자 상담 전화. 비우면 사업자 대표 번호 */
  csPhone?: string
}

/** 고시 항목의 표시 순서·이름·최대 길이(글자). API 검증과 판매자 입력이 같이 쓴다. */
export const PRODUCT_NOTICE_FIELDS = [
  { key: 'itemName', label: '품명', maxLength: 60 },
  { key: 'origin', label: '원산지', maxLength: 40 },
  { key: 'producer', label: '생산자', maxLength: 40 },
  { key: 'certification', label: '인증·허가 사항', maxLength: 100 },
  { key: 'csPhone', label: '소비자 상담 전화', maxLength: 20 },
] as const satisfies ReadonlyArray<{ key: keyof ProductNotice; label: string; maxLength: number }>

/**
 * 분류마다 다른 원산지 기본값. 식물은 "국내 재배"다. 화분·흙 같은 자재 분류를 더할 때는 빈 문자열로 두고
 * 판매자가 적게 한다.
 */
const NOTICE_DEFAULT_ORIGINS: Record<Category, string> = {
  cut_flower: '국내 재배',
  orchid: '국내 재배',
  foliage: '국내 재배',
}

/** 상품 분류에 맞는 원산지 기본값. 분류를 모르면 빈 문자열이다. */
export function defaultNoticeOrigin(category: string | undefined): string {
  return NOTICE_DEFAULT_ORIGINS[category as Category] ?? ''
}

export const PRODUCT_NOTICE_DEFAULT_CERTIFICATION = '해당 없음'

/** 상품·매장·사업자 정보에서 오는 기본값 */
export interface ProductNoticeFallback {
  itemName: string
  /** 원산지 기본값을 정하는 상품 분류 */
  category: string | undefined
  producer: string
  csPhone: string
}

/** 빈 칸(공백만 있는 칸 포함)을 기본값으로 채운 표시용 고시 값. 기본값이 없는 원산지는 빈 문자열로 남는다. */
export function resolveProductNotice(
  notice: ProductNotice | undefined,
  fallback: ProductNoticeFallback,
): Required<ProductNotice> {
  const pick = (value: string | undefined, alt: string) => value?.trim() || alt
  return {
    itemName: pick(notice?.itemName, fallback.itemName),
    origin: pick(notice?.origin, defaultNoticeOrigin(fallback.category)),
    producer: pick(notice?.producer, fallback.producer),
    certification: pick(notice?.certification, PRODUCT_NOTICE_DEFAULT_CERTIFICATION),
    csPhone: pick(notice?.csPhone, fallback.csPhone),
  }
}

/**
 * 상품 사진의 종류. `images`(첫 번째가 대표 사진)는 그대로 두고, 어떤 사진인지만 따로 알려 준다.
 * 상세페이지 개편 D1(docs/specs/api/products.md "사진 종류").
 */
export const PRODUCT_PHOTO_KINDS = ['whole', 'closeup', 'scale', 'packed', 'placed'] as const
export type ProductPhotoKind = (typeof PRODUCT_PHOTO_KINDS)[number]
export const PRODUCT_PHOTO_KIND_LABELS: Record<ProductPhotoKind, string> = {
  whole: '전체',
  closeup: '꽃 가까이',
  scale: '크기 비교',
  packed: '포장한 모습',
  placed: '집에 둔 모습',
}

/**
 * `photoByKind`에서 지금 `images`에 있는 주소만 남긴다. 옛 화면이 `images`만 고치면 `photoByKind`가 낡을 수 있어
 * 읽는 쪽은 저장값 대신 이 결과를 쓴다. 저장 문서를 그대로 넣어도 되고, 남는 것이 없으면 빈 객체다.
 */
export function resolvePhotoByKind(
  images: unknown,
  photoByKind: unknown,
): Partial<Record<ProductPhotoKind, string>> {
  const resolved: Partial<Record<ProductPhotoKind, string>> = {}
  if (!Array.isArray(images) || typeof photoByKind !== 'object' || photoByKind === null) return resolved
  for (const kind of PRODUCT_PHOTO_KINDS) {
    const url = (photoByKind as Record<string, unknown>)[kind]
    if (typeof url === 'string' && images.includes(url)) resolved[kind] = url
  }
  return resolved
}

export interface ProductExtras {
  size?: ProductSize
  light?: LightLevel
  placements?: Placement[]
  careGuide?: CareGuide
  options?: ProductOptionGroup[]
  /** 품질 보장 대상 */
  guaranteed?: boolean
  /** 검색용 다른 이름(학명·별칭) */
  aliases?: string[]
  /** 상품정보제공고시 */
  notice?: ProductNotice
  /**
   * 고르는 기준(상품 등록·상세페이지 개편 T1). 경매에서 이 기준에 맞는 꽃만 골라 온다는 약속으로,
   * 손님 상세페이지 "이렇게 골라 보내드려요"에 그대로 나간다. 기준에 맞는 꽃은 항상 구할 수 있다는 전제다.
   */
  pickCriteria?: string[]
  /** 사진 종류마다 `images`에 있는 주소 하나. 읽을 때는 `resolvePhotoByKind`를 거친다. */
  photoByKind?: Partial<Record<ProductPhotoKind, string>>
}

export const PRODUCT_PICK_CRITERIA_MAX = 8
export const PRODUCT_PICK_CRITERION_MAX_LENGTH = 40

/** 고른 옵션 스냅샷(주문·장바구니) */
export interface SelectedProductOption {
  groupId: string
  groupName: string
  choiceId: string
  choiceLabel: string
  priceDelta: number
  /** 2026-10-30 전 주문의 문구 선택지(라벨·토퍼)에 고객이 쓴 문구. 새 주문은 Order.packageLabel을 쓴다. */
  text?: string
  /** 주문 때 이 선택지가 쓴 옵션 재고 품목 id(ProductOptionChoice.stockId 스냅샷) */
  stockId?: string
}

// ── 판매자 공개 소개 ───────────────────────────────────────────

export interface StoreGuarantee {
  enabled: boolean
  title: string
  terms: string[]
}

export interface StoreProfileExtras {
  /** 한 줄 소개 */
  intro?: string
  /** 재배·매입 환경 소개 */
  story?: string
  /** 지역(예: 경기 이천) */
  region?: string
  /** 운영 시작 연도 */
  sinceYear?: number
  guarantee?: StoreGuarantee
  /** 남은 수량·구매 수를 공개할지(판매자 선택) */
  showDemandSignals?: boolean
}

// ── 후기 ───────────────────────────────────────────────────────

export const REVIEW_TEXT_MAX_LENGTH = 500

/** 후기 하나에 붙일 수 있는 사진 수 */
export const REVIEW_PHOTO_MAX_COUNT = 3
/** 후기 사진 한 장의 최대 크기(바이트). 앱은 JPEG로 줄여 올린다. */
export const REVIEW_PHOTO_MAX_BYTES = 5 * 1024 * 1024
/** 서버가 받는 후기 사진 형식. 위치 정보 등 메타데이터를 지울 수 있는 JPEG만 받는다. */
export const REVIEW_PHOTO_CONTENT_TYPES = ['image/jpeg'] as const
/** 숨길 때 덧붙이는 설명(선택)의 최대 길이 */
export const REVIEW_HIDE_REASON_MAX_LENGTH = 200

/**
 * 후기를 숨길 수 있는 사유. 이 목록에서만 고른다.
 * 불만이나 낮은 별점은 숨김 사유가 아니다.
 */
export const REVIEW_HIDE_REASONS = ['spam', 'abuse', 'privacy', 'off-topic'] as const
export type ReviewHideReason = (typeof REVIEW_HIDE_REASONS)[number]
export const REVIEW_HIDE_REASON_LABELS: Record<ReviewHideReason, string> = {
  spam: '광고·스팸',
  abuse: '욕설·비방',
  privacy: '개인정보 노출',
  'off-topic': '상품과 무관',
}

export interface ReviewPublic {
  id: string
  productId: string
  rating: number
  text: string
  /** 가린 이름(예: 김*린) */
  authorName: string
  createdAt: string
  /** 사진 읽기용 짧은 기간 서명 URL. 사진이 없으면 빈 배열이거나 없다. */
  photoUrls?: string[]
}

/** 후기를 숨기거나 숨김 해제한 사람의 역할 */
export type ReviewModeratorRole = 'seller' | 'admin'

/** 쓴 사람이 자기 주문에서 보는 후기 */
export interface OwnReview extends ReviewPublic {
  /** 판매자·관리자가 숨긴 후기면 true(공개 목록·별점에서 빠진다) */
  hidden: boolean
  /** 숨긴 사유 분류. 숨긴 사람이 쓴 설명은 보내지 않는다. */
  hiddenReasonCode?: ReviewHideReason
}

/** 판매자·관리자가 보는 후기(숨김 상태 포함) */
export interface ManagedReview extends ReviewPublic {
  hidden: boolean
  /** 숨긴 사유 분류·설명·시각·역할. 숨김을 해제하면 비운다(기록은 서버 이력에 남는다). */
  hiddenReasonCode?: ReviewHideReason
  hiddenNote?: string
  hiddenAt?: string
  hiddenByRole?: ReviewModeratorRole
}

/** 관리자 콘솔 숨긴 후기 목록 한 줄 */
export interface AdminHiddenReview extends ManagedReview {
  storeId: string
  storeName: string | null
  productName: string | null
}

export interface HideReviewRequest {
  reasonCode: ReviewHideReason
  /** 선택 설명(관리자·판매자만 본다) */
  note?: string
}

export interface ReviewSummary {
  count: number
  /** 소수 첫째 자리 반올림. 후기가 없으면 0 */
  average: number
}

export interface ProductReviewsResponse {
  summary: ReviewSummary
  items: ReviewPublic[]
}

export interface CreateReviewRequest {
  productId: string
  rating: number
  text: string
}

// ── 선물·요청·문의 ────────────────────────────────────────────

export const GIFT_MESSAGE_MAX_LENGTH = 100

export interface GiftInfo {
  recipientName: string
  /** 받는 분 휴대폰(배송 연락용) */
  recipientPhone: string
  senderName: string
  cardMessage: string
}

export const PRODUCT_REQUEST_MAX_LENGTH = 60

export interface ProductRequestItem {
  id: string
  text: string
  createdAt: string
}

export interface PartnerInquiryRequest {
  farmName: string
  region: string
  contact: string
  message: string
  privacyConsent: true
}

export interface PartnerInquiryItem extends Omit<PartnerInquiryRequest, 'privacyConsent'> {
  id: string
  createdAt: string
  /** 관리자가 "연락함"으로 표시한 시각. 아직 연락하지 않았으면 null. */
  contactedAt: string | null
}

/** 관리자가 입점 문의 처리 상태("연락함")를 바꿀 때 */
export interface PartnerInquiryContactedRequest {
  contacted: boolean
}

export interface RestockSummaryItem {
  productId: string
  productName: string | null
  count: number
}

// ── 공개 회차 수요 신호 ───────────────────────────────────────

/** showDemandSignals가 켜진 스토어의 공개 회차 상품에만 붙는다. */
export interface RoundItemDemandSignal {
  remainingQuantity: number
}

export interface RoundDemandSignal {
  /** 이번 회차에 주문한 배송지 수 */
  buyerCount: number
}
