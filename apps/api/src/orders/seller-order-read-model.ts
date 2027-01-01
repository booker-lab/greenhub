import {
  isOrderAcquisitionSource,
  type OrderCancellationProgress,
  readTagTexts,
} from '@greenhub/shared';
import { isStoppedCancellation } from '../payments/_lib/stalled-cancellation';
import { resolveRedeliveryFeeActions } from './_lib/redelivery-fee-actions';
import { isOrderCancellationInProgress } from './order-cancellation-state';

export type SellerOrderReadView = 'list' | 'detail';

type OrderRecord = Record<string, any>;

const LIST_FIELDS = [
  'id',
  'storeId',
  'orderNumber',
  'productId',
  'productName',
  'quantity',
  'saleType',
  'status',
  'deliveryMethod',
  'deliveryFee',
  'totalAmount',
  'requestedDeliveryDate',
  // 회차 주문 구분(준비 물량 집계에서 회차 주문을 빼고 회차 구매 목록으로 보낸다).
  'roundId',
  'preparedAt',
  'pickupCode',
  'createdAt',
  'updatedAt',
  // 손님 이름은 상세와 같은 주문서 buyerName(주문 때 계정 이름을 복사한 값)을 그대로 쓴다.
  // 전화번호는 목록에 싣지 않는다. 목록 전화 검색은 서버에서 숫자 비교 후 주문만 돌려준다.
  'buyerName',
] as const;

const DETAIL_FIELDS = [
  ...LIST_FIELDS,
  'isMetropolitan',
  'hubId',
  'cancelReason',
  'requestNote',
  // 벤치마킹 비교 기능: 선물 정보(없으면 응답에 키가 없다).
  'gift',
  // 포장 겉면 라벨 문구(없으면 응답에 키가 없다).
  'packageLabel',
  // 배송 완료 시각(배송이 끝나지 않은 주문은 응답에 키가 없다). 도착 사진 주소는 조회 서비스가 붙인다.
  'deliveredAt',
] as const;

const DELIVERY_HOLD_FIELDS = [
  'heldAt',
  'reasonCode',
  'reasonMessage',
  'customerResponsible',
  'redeliveryFee',
  'nextContactAt',
  'nextDeliveryAt',
  'resolvedAt',
] as const;

// 고객 사유 종결 기록. 판매자 본인이 남긴 연락 메모까지 보여 주고 처리자 id는 싣지 않는다.
const CUSTOMER_FAULT_CLOSURE_FIELDS = [
  'reasonCode',
  'heldAt',
  'redeliveryFee',
  'actorRole',
  'memo',
  'closedAt',
] as const;

const PAYMENT_FIELDS = [
  'required',
  'holdAt',
  'status',
  'canPay',
  'paid',
  'requiresRecovery',
] as const;

const ORDER_ITEM_DETAIL_FIELDS = [
  'roundItemId',
  'productId',
  'productName',
  'productImageUrl',
  'unitPrice',
  'quantity',
  'subtotalAmount',
  // 벤치마킹 비교 기능: 고른 옵션 스냅샷
  'selectedOptions',
] as const;

// 목록 카드의 "첫 상품 외 N종" 표시용 — 상품 이름과 수량만 싣는다. 가격·사진은 상세에서만 준다.
const ORDER_ITEM_LIST_FIELDS = ['productName', 'quantity'] as const;

/**
 * 끝나지 않은 취소가 처리 중인지, 멈춰서 사람이 봐야 하는지. 취소가 없거나 끝났으면 undefined.
 * 멈춤은 어드민 "처리할 일"과 같은 판정을 쓴다. 내부 상태 이름·오류 문구·요청자는 싣지 않는다.
 */
function sellerCancellationProgress(
  order: OrderRecord,
  nowMs: number,
): OrderCancellationProgress | undefined {
  if (!isOrderCancellationInProgress(order)) return undefined;
  return isStoppedCancellation(order, nowMs) ? 'stopped' : 'in_progress';
}

export function projectSellerOrder(
  order: OrderRecord,
  view: SellerOrderReadView,
  nowMs: number = Date.now(),
) {
  const projected: OrderRecord = {};
  const fields = view === 'list' ? LIST_FIELDS : DETAIL_FIELDS;

  for (const field of fields) {
    if (order[field] !== undefined) projected[field] = order[field];
  }

  const cancellationProgress = sellerCancellationProgress(order, nowMs);
  if (cancellationProgress) projected['cancellationProgress'] = cancellationProgress;

  const firstItem = Array.isArray(order['orderItems']) ? order['orderItems'][0] : undefined;
  if (projected['productName'] === undefined && typeof firstItem?.['productName'] === 'string') {
    projected['productName'] = firstItem['productName'];
  }

  if (Array.isArray(order['orderItems'])) {
    const itemFields = view === 'list' ? ORDER_ITEM_LIST_FIELDS : ORDER_ITEM_DETAIL_FIELDS;
    projected['orderItems'] = order['orderItems'].map((item: OrderRecord) => {
      const visible = projectFields(item, itemFields);
      // 택 문구에는 사람 이름이 들어갈 수 있어 상세에만 싣는다.
      const tagTexts = view === 'detail' && visible ? readTagTexts(item['tagTexts']) : [];
      return tagTexts.length > 0 ? { ...visible, tagTexts } : visible;
    });
  }

  if (view === 'detail') {
    const deliveryAddress = projectFields(order['deliveryAddress'], [
      'address',
      'addressDetail',
      'zipCode',
    ]);
    if (deliveryAddress) projected['deliveryAddress'] = deliveryAddress;

    const deliveryHold = projectFields(order['deliveryHold'], DELIVERY_HOLD_FIELDS);
    if (deliveryHold) projected['deliveryHold'] = deliveryHold;

    const closure = projectFields(order['customerFaultClosure'], CUSTOMER_FAULT_CLOSURE_FIELDS);
    if (closure) projected['customerFaultClosure'] = closure;

    const payment = projectFields(order['redeliveryPayment'], PAYMENT_FIELDS);
    if (payment) projected['redeliveryPayment'] = payment;

    // 결제가 필요한 보류가 있을 때만 싣는다. 판매자 앱은 이 칸으로 재배송비 버튼을 보인다.
    const feeActions = order['redeliveryPayment']
      ? resolveRedeliveryFeeActions(order, order['redeliveryPayment'], nowMs)
      : null;
    if (feeActions) projected['redeliveryFeeActions'] = feeActions;

    const deliveryPhone = sellerVisiblePhone(order);
    if (deliveryPhone !== undefined) projected['deliveryPhone'] = deliveryPhone;

    // 손님이 온 곳은 값 하나만 싣는다. 유입 기록의 캠페인·도착 주소·시각은 판매자에게 주지 않는다.
    const acquisitionSource = order['acquisition']?.['source'];
    if (isOrderAcquisitionSource(acquisitionSource)) {
      projected['acquisitionSource'] = acquisitionSource;
    }
  }

  return projected;
}

/**
 * 판매자에게 보이는 손님 연락처 — 결제 때 받은 수령 연락처(deliveryPhone)를 우선하고,
 * 없으면 가입 프로필 전화(buyerPhone)로 대체한다. 상세 표시와 목록 전화 검색이 같은 값을 쓴다.
 */
export function sellerVisiblePhone(order: OrderRecord): unknown {
  return order['deliveryPhone'] ?? order['buyerPhone'];
}

export const SELLER_PHONE_SEARCH_MIN_DIGITS = 4;
const SELLER_PHONE_SEARCH_MAX_DIGITS = 20;

/** 전화 검색어에서 숫자만 남긴다. 4~20자리가 아니면 null(검색 거부). */
export function normalizeSellerPhoneSearch(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < SELLER_PHONE_SEARCH_MIN_DIGITS) return null;
  if (digits.length > SELLER_PHONE_SEARCH_MAX_DIGITS) return null;
  return digits;
}

/** 판매자에게 보이는 연락처의 숫자에 검색 숫자가 들어 있으면 true. */
export function matchesSellerPhoneSearch(order: OrderRecord, digits: string): boolean {
  const phone = sellerVisiblePhone(order);
  if (typeof phone !== 'string') return false;
  return phone.replace(/\D/g, '').includes(digits);
}

function projectFields(value: unknown, fields: readonly string[]): OrderRecord | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as OrderRecord;
  const projected: OrderRecord = {};
  for (const field of fields) {
    if (source[field] !== undefined) projected[field] = source[field];
  }
  return Object.keys(projected).length > 0 ? projected : undefined;
}
