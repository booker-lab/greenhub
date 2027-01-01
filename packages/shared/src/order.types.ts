import type { GiftInfo, SelectedProductOption } from './benchmark.types.js'
import type { CustomerFaultClosureRecord } from './customer-fault-closure.js'
import type { PostDeliveryRefundRecord } from './post-delivery-refund.js'
import type { RedeliveryFeeActions } from './redelivery-fee.js'
import type { ClientOrderRequestId } from './sale-round.types.js'
import type { TagText } from './tag-text.js'

export type OrderStatus =
  | 'PENDING'
  | 'RECRUITING'
  | 'CONFIRMED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'DELIVERING'
  | 'DELIVERY_HELD'
  | 'HUB_ARRIVED'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REVIEWED'
  /**
   * 고객 사유 종결(환불 없음). 고객 책임 보류에서 수령 거부·재배송비 미결제로 판매자가 종결한
   * 회차 직배송 주문이다. 결제 금액은 정산되고 상품은 판매자가 처리한다. 취소(CANCELLED=환불)와
   * 다르며 이 상태에서 다른 상태로 가는 전이는 없다(apps/api/src/orders/customer-fault-closure.service.ts).
   */
  | 'CLOSED_UNDELIVERED'

export type DeliveryMethod = 'direct' | 'hub' | 'parcel'

export type SaleType = 'normal' | 'group'

/** 주문 요청사항(받는 분·토퍼 문구·배송 요청 등 자유 입력) 최대 글자 수 */
export const ORDER_REQUEST_NOTE_MAX_LENGTH = 200

export interface DeliveryAddress {
  address: string
  addressDetail: string
  zipCode: string
}

export interface GroupBuyConsent {
  agreed: true
  agreedAt: string // ISO8601
  userId: string
}

export interface OrderItemSnapshot {
  roundItemId: string | null
  productId: string
  productName: string
  productImageUrl: string | null
  unitPrice: number
  quantity: number
  subtotalAmount: number
  /** 고른 옵션(옵션 시트 기능). unitPrice에 이미 더해져 있다. */
  selectedOptions?: SelectedProductOption[]
  /** 문구 택을 고른 상품의 화분마다 새길 글. 화분 순서이고 개수는 quantity와 같다. */
  tagTexts?: TagText[]
}

/**
 * 손님이 온 곳. 판매자가 복사하는 링크의 `utm_source`에도 이 값을 그대로 쓴다.
 * 값을 더하면 주문 API가 먼저 나가야 한다. 예전 API는 모르는 값의 주문을 400으로 거절한다.
 */
export const ORDER_ACQUISITION_SOURCES = [
  'carrot',
  'instagram',
  'kakao',
  'direct',
  'unknown',
] as const

export type OrderAcquisitionSource = (typeof ORDER_ACQUISITION_SOURCES)[number]

export function isOrderAcquisitionSource(value: unknown): value is OrderAcquisitionSource {
  return (ORDER_ACQUISITION_SOURCES as readonly unknown[]).includes(value)
}

export interface OrderAcquisitionSnapshot {
  source: OrderAcquisitionSource
  campaign: string | null
  content: string | null
  landingUrl: string | null
  capturedAt: string // ISO8601
}

/**
 * 배송 보류 사유 코드. 서버 DTO(apps/api/src/orders/dto/update-status.dto.ts)가 받는 값과 같다.
 * - PRODUCT_DAMAGED(상품 파손): 판매자·기사 책임이고 다시 배송하지 않는다. 기사가 배송 중에만 남긴다.
 * - RECEIPT_REFUSED(수령 거부): 고객 책임(단순 변심과 같음)이고 재배송비를 결제해야 다시 배송한다.
 */
export type DeliveryHoldReasonCode =
  | 'WEATHER'
  | 'ACCESS_UNAVAILABLE'
  | 'ADDRESS_ISSUE'
  | 'CUSTOMER_UNREACHABLE'
  | 'RECEIPT_REFUSED'
  | 'PRODUCT_DAMAGED'
  | 'OTHER'

/**
 * 재배송하지 않는 보류 사유. 이 보류는 주문 취소(전액 환불)로만 끝나고 재배송 준비·배송 재개로
 * 돌아가지 않는다(apps/api/src/orders/orders.helpers.ts deliveryTransitionViolation).
 */
export const NON_REDELIVERABLE_HOLD_REASONS: readonly DeliveryHoldReasonCode[] = [
  'PRODUCT_DAMAGED',
]

/** 재배송하지 않는(취소로만 끝나는) 보류 사유인지 확인한다. 알 수 없는 값은 false다. */
export function isNonRedeliverableHoldReason(reasonCode: unknown): boolean {
  return (
    typeof reasonCode === 'string' &&
    (NON_REDELIVERABLE_HOLD_REASONS as readonly string[]).includes(reasonCode)
  )
}

export interface DeliveryHoldSnapshot {
  heldAt: string // ISO8601
  reasonCode: DeliveryHoldReasonCode
  reasonMessage: string
  customerResponsible: boolean
  redeliveryFee: number | null
  nextContactAt: string | null // ISO8601
  nextDeliveryAt: string | null // ISO8601
  resolvedAt: string | null // ISO8601
}

export type RedeliveryPaymentState =
  | 'NOT_REQUIRED'
  | 'MISSING'
  | 'PENDING'
  | 'PAID'
  | 'FAILED'
  | 'REFUNDED'
  | 'MISMATCHED'

export interface RedeliveryPaymentActionability {
  required: boolean
  holdAt: string | null
  chargeId: string | null
  status: RedeliveryPaymentState
  canPay: boolean
  paid: boolean
  requiresRecovery: boolean
}

export interface MarketingConsentInput {
  agreed: boolean
  channels: Array<'alimtalk' | 'sms'>
  copyVersion: string
  agreedAt?: string // ISO8601
}

/** 끝나지 않은 취소·환불. in_progress = 처리 중, stopped = 멈춰서 확인이 필요함 */
export type OrderCancellationProgress = 'in_progress' | 'stopped'

export interface Order {
  id: string
  orderNumber?: string               // YYYYMMDD-NNNNNN. 신규 발급분만 존재 — 기존 주문은 undefined (폴백 표시)
  schemaVersion?: 1 | 2
  storeId: string
  userId: string
  productId: string
  quantity: number
  saleType: SaleType
  status: OrderStatus
  deliveryMethod: DeliveryMethod
  deliveryFee: number
  deliveryAddress: DeliveryAddress
  isMetropolitan: boolean
  hubId: string | null               // hub 배송 선택 시 거점 ID
  pickupCode: string | null
  totalAmount: number
  requestedDeliveryDate: string | null // ISO8601
  preparedAt: string | null            // ISO8601 — 드라이버 수거 예정 시각 (판매자 설정)
  cancelReason: string | null
  groupBuyConsent: GroupBuyConsent | null
  roundId?: string | null
  roundName?: string | null
  orderItems?: OrderItemSnapshot[]
  acquisition?: OrderAcquisitionSnapshot | null
  acquisitionSource?: OrderAcquisitionSource // 판매자 주문 상세 응답에만 — 온 곳 값 하나(캠페인·도착 주소·시각 없음), 모르면 키가 없다
  deliveryHold?: DeliveryHoldSnapshot | null
  redeliveryPayment?: RedeliveryPaymentActionability
  redeliveryFeeActions?: RedeliveryFeeActions // 판매자 주문 상세에만 — 재배송비 결제가 필요한 보류가 없으면 키가 없다
  deliveryPhone?: string | null
  requestNote?: string | null        // 소비자 요청사항 — 회차 주문만, 없으면 null
  deliveryPhotoIds?: string[]
  deliveredAt?: string               // ISO8601 — 배송 완료 시각. 배송이 끝난 주문만, 없으면 키가 없다
  deliveryPhotoUrl?: string | null   // 주문 상세에만 — 도착 사진의 15분 서명 URL. null은 사진이 있지만 주소를 만들지 못함(판매자 상세)
  gift?: GiftInfo | null
  packageLabel?: string | null       // 포장 겉면 라벨 문구 — 회차 주문만, 선물이면 보내는 분 이름, 없으면 키가 없다
  postDeliveryRefund?: PostDeliveryRefundRecord | null // 배송 후 환불 기록 — 환불한 주문만 존재
  customerFaultClosure?: CustomerFaultClosureRecord | null // 고객 사유 종결 기록 — 종결한 주문만 존재
  cancellationProgress?: OrderCancellationProgress // 판매자 주문 응답에만 — 취소·환불이 끝나지 않은 주문만, 없으면 키가 없다
  createdAt: string // ISO8601
  updatedAt: string // ISO8601
  // Denormalized fields — 드라이버 앱 실시간 표시용
  productName?: string
  buyerName?: string
  address?: string               // deliveryAddress.address + addressDetail 합산
  buyerPhone?: string | null
  sellerPhone?: string | null
  hubName?: string | null        // hub 배송 시 거점명
  hubAddress?: string | null     // hub 배송 시 거점 주소
}

export interface DailyCap {
  id: string // '{storeId}_{YYYY-MM-DD}'
  storeId: string
  date: string // 'YYYY-MM-DD'
  totalCap: number
  usedSlots: number
}

export interface CreateOrderRequest {
  clientOrderRequestId?: ClientOrderRequestId
  productId: string
  quantity: number          // 공동구매: 1 이상 maxPerPerson 이하 — 서비스 레이어에서 검증
  saleType: SaleType
  deliveryMethod: DeliveryMethod
  hubId?: string                 // hub 배송 시 필수
  deliveryAddress: DeliveryAddress
  requestedDeliveryDate?: string // 일반 판매 전용 'YYYY-MM-DD'
  groupBuyConsent?: {
    agreed: true
    agreedAt: string // ISO8601
  }
  roundId?: string
  roundItems?: Array<{
    roundItemId: string
    quantity: number
    /** 옵션 묶음마다 고른 선택지 id */
    optionChoiceIds?: string[]
    /** 문구 택(asksTagText 선택지)을 골랐을 때 화분마다 새길 글. 개수는 quantity와 같아야 한다. */
    tagTexts?: TagText[]
  }>
  gift?: GiftInfo
  /** 포장 겉면 라벨 문구(선택, PACKAGE_LABEL_MAX_LENGTH 이하). 선물이면 보내지 않는다(보내는 분 이름이 라벨이 된다). */
  packageLabel?: string
  deliveryPhone: string
  requestNote?: string           // 선택 — ORDER_REQUEST_NOTE_MAX_LENGTH 이하
  marketingConsent?: MarketingConsentInput
  acquisition?: OrderAcquisitionSnapshot
}

/**
 * 회차 포장 라벨 일괄 출력용 행(판매자 전용, `GET /stores/:storeId/orders/package-labels?roundId=`).
 * 포장 라벨 문구가 있고 결제가 끝난 유효 주문만 담는다. 라벨 인쇄에 필요한 칸만 싣는다(주소·전화 없음).
 */
export interface RoundPackageLabelRow {
  orderId: string
  orderNumber: string | null
  /** 주문서의 주문자 이름(주문 때 계정 이름을 복사한 값) */
  buyerName: string | null
  /** 선물 주문의 받는 분 이름. 선물이 아니면 null */
  recipientName: string | null
  /** 포장 겉면 라벨 문구(PACKAGE_LABEL_MAX_LENGTH 이하) */
  packageLabel: string
  items: Array<{
    productName: string
    quantity: number
    /** 고른 옵션 선택지 이름(예: "화분: 백자") */
    options: string[]
  }>
}

/**
 * 회차 문구 택 목록의 한 줄(판매자 전용, `GET /stores/:storeId/orders/tag-texts?roundId=`).
 * 택은 화분마다 하나라 화분 하나가 한 줄이다. 포장 라벨과 같은 유효 주문만 담고, 출력에 필요한 칸만 싣는다
 * (이름·주소·전화 없음).
 */
export interface RoundTagTextRow {
  orderId: string
  orderNumber: string | null
  productName: string
  /** 이 주문의 화분 전체 가운데 몇 번째인지(1부터, 택 없는 화분도 센다). 받는 집 라벨의 번호와 같다. */
  potNumber: number
  /** 이 주문의 화분 전체 수 */
  potCount: number
  main: string
  /** 작은 줄이 없으면 빈 문자열 */
  sub: string
}

/**
 * 회차 포장 목록 행(판매자 전용, `GET /stores/:storeId/orders/packing-list?roundId=`).
 * 포장 라벨과 같은 주문에 라벨 문구가 없는 주문과 취소가 진행 중인 주문까지 담는다.
 * 전화번호는 싣지 않는다. 필요하면 그 주문의 상세에서 읽는다.
 */
export interface RoundPackingRow {
  orderId: string
  orderNumber: string | null
  status: OrderStatus
  /** 취소·환불이 진행 중(아직 CANCELLED가 아님). 포장하지 않는다. */
  cancelling: boolean
  /** 주문이 들어온 시각(ISO 문자열). 꽃이 모자랄 때 늦게 들어온 순서로 보이는 데 쓴다. */
  createdAt: string | null
  /** 주문서의 주문자 이름 */
  buyerName: string | null
  /** 선물 주문의 받는 분 이름. 선물이 아니면 null */
  recipientName: string | null
  /** 상세주소(동·호수). 비어 있으면 기본 주소. 둘 다 없으면 null */
  addressLabel: string | null
  /** 기본 주소(동·호수 없음). 주소순으로 늘어놓는 데 쓴다. 없으면 null이고, 이 칸이 없던 때의 API는 싣지 않는다 */
  address?: string | null
  /** 포장 겉면 라벨 문구. 없으면 null */
  packageLabel: string | null
  /** 요청사항. 없으면 null */
  requestNote: string | null
  items: Array<{
    roundItemId: string | null
    productId: string | null
    productName: string
    quantity: number
    /** 고른 옵션 선택지 이름(예: "화분: 백자"). package-labels와 같은 모양 */
    options: string[]
    /** 문구 택을 고른 상품의 화분마다 새길 글(화분 순서). 택이 없으면 칸이 없다. */
    tagTexts?: TagText[]
  }>
}
