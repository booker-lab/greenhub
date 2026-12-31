import {
  type CustomerFaultClosureReasonCode,
  type OrderStatus,
  type RedeliveryPaymentActionability,
  type RedeliveryPaymentState,
  readTagTexts,
  type TagText,
} from '@greenhub/shared';
import type { DeliveryHoldReasonCode } from '@/lib/order-delivery-hold-notice';

const MAX_IDENTIFIER_LENGTH = 128;
const UNSAFE_IDENTIFIER_CHARACTERS = '/?#\\';
const ROUND_ORDER_NUMBER_PATTERN = /^\d{8}-\d{6}$/;
const ORDER_STATUSES = new Set<OrderStatus>([
  'PENDING',
  'RECRUITING',
  'CONFIRMED',
  'ACCEPTED',
  'PREPARING',
  'DELIVERING',
  'DELIVERY_HELD',
  'HUB_ARRIVED',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
  'REVIEWED',
  'CLOSED_UNDELIVERED',
]);
// 회차 주문 소비자 직접 취소는 서버가 `orderCloseAt > now`(주문 마감 전)를 함께 요구한다
// (round-order-lifecycle.service `assertRoundOpen`). 회차 주문은 saleType 'normal'이라
// RECRUITING·CONFIRMED가 없고, PREPARING·DELIVERY_HELD는 마감 뒤 준비·배송 단계에서만
// 생기므로 버튼을 노출하면 항상 거절된다. 마감 전에 존재하는 상태만 남긴다.
// 서버가 직접 취소할 수 있는지(`canCancel`)를 주면 그 값이 먼저다.
const ROUND_CANCELLABLE_STATUSES = new Set<OrderStatus>(['PENDING', 'ACCEPTED']);
const DELIVERY_HOLD_REASONS = new Set<string>([
  'WEATHER',
  'ACCESS_UNAVAILABLE',
  'ADDRESS_ISSUE',
  'CUSTOMER_UNREACHABLE',
  'RECEIPT_REFUSED',
  'PRODUCT_DAMAGED',
  'OTHER',
]);
const REDELIVERY_PAYMENT_STATES = new Set<RedeliveryPaymentState>([
  'NOT_REQUIRED',
  'MISSING',
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
  'MISMATCHED',
]);
const REDELIVERY_PAYMENT_RESPONSE_STATES = new Set<RedeliveryPaymentState>([
  'PENDING',
  'PAID',
  'FAILED',
  'REFUNDED',
]);

export interface DetailItem {
  id: string;
  productName: string;
  quantity: number;
  subtotalAmount: number;
}

export interface DeliveryHoldView {
  heldAt: string;
  reasonCode: DeliveryHoldReasonCode;
  reasonMessage: string;
  customerResponsible: boolean;
  redeliveryFee: number | null;
  nextContactAt: string | null;
  nextDeliveryAt: string | null;
  resolvedAt: string | null;
}

/** 고객 사유 종결 기록 중 손님에게 보이는 부분(서버가 판매자 메모·처리자를 빼고 준다). */
export interface CustomerFaultClosureView {
  reasonCode: CustomerFaultClosureReasonCode;
  closedAt: string | null;
}

export interface OrderDetailView {
  id: string;
  orderNumber: string;
  storeId: string;
  status: OrderStatus;
  saleType: 'normal' | 'group';
  deliveryMethod: 'direct' | 'hub' | 'parcel';
  deliveryFee: number;
  totalAmount: number;
  deliveryAddress: { address: string; addressDetail: string } | null;
  requestedDeliveryDate: string | null;
  pickupCode: string | null;
  cancelReason: string | null;
  /** 서버 취소 기록의 진행 상태(`cancellation.status`). 기록이 없거나 모양이 다르면 null. */
  cancellationStatus: string | null;
  isRoundOrder: boolean;
  roundId: string | null;
  items: DetailItem[];
  deliveryHold: DeliveryHoldView | null;
  deliveryPhotoUrl: string | null;
  redeliveryPayment: RedeliveryPaymentActionability;
  canRequestCancellation: boolean;
  /**
   * 회차 주문이 취소할 수 있는 단계인데 주문이 마감돼 손님이 직접 취소할 수 없는지. 화면은 취소 버튼 대신
   * 전화 문의를 보인다. 취소가 이미 진행 중이면 false다.
   */
  cancelClosed: boolean;
  /** 서버가 `canCancel`을 주지 않아(예전 API·회차 읽기 실패) 회차 마감 시각으로 한 번 더 볼 주문인지. */
  cancelNeedsRoundClose: boolean;
  /** 고객 사유 종결(CLOSED_UNDELIVERED) 주문만 있다. 기록이 없거나 모양이 다르면 null. */
  customerFaultClosure: CustomerFaultClosureView | null;
  /**
   * API의 고객 사유 종결 기능 스위치. 서버가 true를 보냈을 때만 true다(없거나 다른 값이면 꺼짐).
   * 꺼져 있으면 종결 전 경고를 보이지 않는다.
   */
  customerFaultClosureEnabled: boolean;
}

export interface RedeliveryPayment {
  paymentId: string;
  amount: number;
  name: string;
  status: Exclude<RedeliveryPaymentState, 'NOT_REQUIRED' | 'MISMATCHED'>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isSafeIdentifier(value: unknown): value is string {
  if (!isNonEmptyString(value) || value.length > MAX_IDENTIFIER_LENGTH || value.trim() !== value) {
    return false;
  }
  return ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || UNSAFE_IDENTIFIER_CHARACTERS.includes(character);
  });
}

function isMoney(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function readNullableIso(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isNonEmptyString(value) || Number.isNaN(new Date(value).getTime())) return undefined;
  return value;
}

function readHttpsUrl(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isNonEmptyString(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function readItems(value: unknown, requireRoundItemId: boolean): DetailItem[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const items: DetailItem[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !isSafeIdentifier(item.productId) ||
      !isNonEmptyString(item.productName) ||
      !isMoney(item.unitPrice) ||
      !isPositiveQuantity(item.quantity) ||
      !isMoney(item.subtotalAmount) ||
      item.unitPrice * item.quantity !== item.subtotalAmount
    ) {
      return null;
    }
    const id = requireRoundItemId ? item.roundItemId : (item.roundItemId ?? item.productId);
    if (!isSafeIdentifier(id)) return null;
    items.push({
      id,
      productName: item.productName.trim(),
      quantity: item.quantity,
      subtotalAmount: item.subtotalAmount,
    });
  }
  return new Set(items.map((item) => item.id)).size === items.length ? items : null;
}

// 서버 `isUnresolved`(redelivery-resume-gate)와 같은 의미: 유효한 시각이면 해제,
// null·빈 문자열·파싱 불가 문자열은 미해제로 읽는다.
function readResolvedAt(value: unknown): string | null {
  if (isNonEmptyString(value)) {
    return Number.isNaN(new Date(value).getTime()) ? null : value;
  }
  if (isRecord(value)) {
    const seconds = value.seconds ?? value._seconds;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
      return new Date(seconds * 1000).toISOString();
    }
  }
  return null;
}

function readDeliveryHold(value: unknown): DeliveryHoldView | null {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.heldAt) ||
    Number.isNaN(new Date(value.heldAt).getTime()) ||
    typeof value.reasonCode !== 'string' ||
    !DELIVERY_HOLD_REASONS.has(value.reasonCode) ||
    !isNonEmptyString(value.reasonMessage) ||
    typeof value.customerResponsible !== 'boolean' ||
    (value.redeliveryFee !== null && !isMoney(value.redeliveryFee))
  ) {
    return null;
  }
  const nextContactAt = readNullableIso(value.nextContactAt);
  const nextDeliveryAt = readNullableIso(value.nextDeliveryAt);
  if (nextContactAt === undefined || nextDeliveryAt === undefined) return null;
  return {
    heldAt: value.heldAt,
    reasonCode: value.reasonCode as DeliveryHoldReasonCode,
    reasonMessage: value.reasonMessage.trim(),
    customerResponsible: value.customerResponsible,
    redeliveryFee: value.redeliveryFee as number | null,
    nextContactAt,
    nextDeliveryAt,
    resolvedAt: readResolvedAt(value.resolvedAt),
  };
}

// 배송 보류 경고는 현재 보류 중이거나 아직 해제되지 않은 보류에만 표시한다.
// 유료 재배송비 결제 후 PREPARING으로 돌아온 주문은 배송 재개(DELIVERING) 전까지
// 서버가 resolvedAt을 비워 두므로 "배송 재개 대기" 안내가 계속 보인다.
export function isDeliveryHoldActive(detail: {
  status: OrderStatus;
  deliveryHold: DeliveryHoldView | null;
}): boolean {
  if (!detail.deliveryHold) return false;
  return detail.status === 'DELIVERY_HELD' || detail.deliveryHold.resolvedAt === null;
}

function readRedeliveryPaymentActionability(
  value: unknown,
  deliveryHold: DeliveryHoldView | null,
): RedeliveryPaymentActionability | null {
  if (value === undefined) {
    return {
      required: false,
      holdAt: null,
      chargeId: null,
      status: 'NOT_REQUIRED',
      canPay: false,
      paid: false,
      requiresRecovery: false,
    };
  }
  if (!isRecord(value) || !REDELIVERY_PAYMENT_STATES.has(value.status as RedeliveryPaymentState)) {
    return null;
  }

  const status = value.status as RedeliveryPaymentState;
  if (
    typeof value.required !== 'boolean' ||
    (value.holdAt !== null && !isNonEmptyString(value.holdAt)) ||
    (value.chargeId !== null && !isSafeIdentifier(value.chargeId)) ||
    typeof value.canPay !== 'boolean' ||
    typeof value.paid !== 'boolean' ||
    typeof value.requiresRecovery !== 'boolean'
  ) {
    return null;
  }

  if (status === 'NOT_REQUIRED') {
    return value.required === false &&
      value.holdAt === null &&
      value.chargeId === null &&
      value.canPay === false &&
      value.paid === false &&
      value.requiresRecovery === false
      ? {
          required: false,
          holdAt: null,
          chargeId: null,
          status,
          canPay: false,
          paid: false,
          requiresRecovery: false,
        }
      : null;
  }

  if (
    value.required !== true ||
    value.paid !== (status === 'PAID') ||
    (['PAID', 'FAILED', 'REFUNDED', 'MISMATCHED'].includes(status) && value.canPay) ||
    (['PENDING', 'PAID'].includes(status) && value.requiresRecovery) ||
    (['FAILED', 'REFUNDED', 'MISMATCHED'].includes(status) && !value.requiresRecovery) ||
    (status === 'MISSING' && value.canPay && value.requiresRecovery) ||
    (value.required &&
      (!deliveryHold ||
        value.holdAt !== deliveryHold.heldAt ||
        deliveryHold.redeliveryFee === null ||
        deliveryHold.redeliveryFee <= 0))
  ) {
    return null;
  }

  return {
    required: true,
    holdAt: value.holdAt as string | null,
    chargeId: value.chargeId as string | null,
    status,
    canPay: value.canPay,
    paid: value.paid,
    requiresRecovery: value.requiresRecovery,
  };
}

function readCustomerFaultClosure(value: unknown): CustomerFaultClosureView | null {
  if (!isRecord(value)) return null;
  if (value.reasonCode !== 'RECEIPT_REFUSED' && value.reasonCode !== 'REDELIVERY_FEE_UNPAID') {
    return null;
  }
  const closedAt = readNullableIso(value.closedAt);
  return { reasonCode: value.reasonCode, closedAt: closedAt ?? null };
}

/**
 * 손님이 직접 취소할 수 있는지. 서버의 `canCancel`을 그대로 따르고, 없으면 주문 상태로 정하되 마감 전에만 참인
 * `canChangeDeliveryInfo`가 false인 결제 완료 주문은 마감된 것으로 본다. 취소가 진행 중인 주문은 다시 요청할 수
 * 있어야 하므로 그 값으로 막지 않는다.
 */
function readRoundCancellation(value: Record<string, unknown>, status: OrderStatus) {
  const cancelling = isRecord(value.cancellation) && typeof value.cancellation.status === 'string';
  const stage = ROUND_CANCELLABLE_STATUSES.has(status);
  const answered = typeof value.canCancel === 'boolean';
  const canRequestCancellation = answered
    ? value.canCancel === true
    : stage && !(status === 'ACCEPTED' && !cancelling && value.canChangeDeliveryInfo === false);
  return {
    canRequestCancellation,
    cancelClosed: stage && !cancelling && !canRequestCancellation,
    cancelNeedsRoundClose:
      !answered && canRequestCancellation && !cancelling && value.canChangeDeliveryInfo !== true,
  };
}

function readAddress(value: unknown) {
  if (!isRecord(value) || !isNonEmptyString(value.address)) return null;
  if (value.addressDetail !== undefined && typeof value.addressDetail !== 'string') return null;
  return { address: value.address.trim(), addressDetail: value.addressDetail?.trim() ?? '' };
}

export function readOrderDetail(value: unknown, requestedOrderId: string): OrderDetailView | null {
  if (
    !isRecord(value) ||
    !isSafeIdentifier(requestedOrderId) ||
    value.id !== requestedOrderId ||
    !isSafeIdentifier(value.storeId) ||
    typeof value.status !== 'string' ||
    !ORDER_STATUSES.has(value.status as OrderStatus) ||
    !['normal', 'group'].includes(String(value.saleType)) ||
    !['direct', 'hub', 'parcel'].includes(String(value.deliveryMethod)) ||
    !isMoney(value.deliveryFee) ||
    !isMoney(value.totalAmount)
  ) {
    return null;
  }

  const status = value.status as OrderStatus;
  const isRoundOrder =
    value.schemaVersion === 2 || (value.roundId !== undefined && value.roundId !== null);
  const items = readItems(value.orderItems, isRoundOrder);
  const address = readAddress(value.deliveryAddress);
  const requestedDeliveryDate = readNullableIso(value.requestedDeliveryDate);
  if (requestedDeliveryDate === undefined) return null;

  if (isRoundOrder) {
    if (
      value.schemaVersion !== 2 ||
      !isSafeIdentifier(value.roundId) ||
      typeof value.orderNumber !== 'string' ||
      !ROUND_ORDER_NUMBER_PATTERN.test(value.orderNumber) ||
      value.saleType !== 'normal' ||
      value.deliveryMethod !== 'direct' ||
      value.deliveryFee !== 0 ||
      !items ||
      !address
    ) {
      return null;
    }
    const itemTotal = items.reduce((sum, item) => sum + item.subtotalAmount, 0);
    if (!Number.isSafeInteger(itemTotal) || itemTotal !== value.totalAmount) return null;
  }

  const deliveryHold = value.deliveryHold == null ? null : readDeliveryHold(value.deliveryHold);
  if (status === 'DELIVERY_HELD' && !deliveryHold) return null;
  const redeliveryPayment = readRedeliveryPaymentActionability(
    value.redeliveryPayment,
    deliveryHold,
  );
  if (!redeliveryPayment) return null;
  const rawPhotoUrl =
    status === 'DELIVERED' || status === 'REVIEWED' ? readHttpsUrl(value.deliveryPhotoUrl) : null;
  if (rawPhotoUrl === undefined) return null;
  return {
    id: requestedOrderId,
    orderNumber:
      typeof value.orderNumber === 'string' && value.orderNumber.length > 0
        ? value.orderNumber
        : requestedOrderId,
    storeId: value.storeId,
    status,
    saleType: value.saleType as 'normal' | 'group',
    deliveryMethod: value.deliveryMethod as 'direct' | 'hub' | 'parcel',
    deliveryFee: value.deliveryFee,
    totalAmount: value.totalAmount,
    deliveryAddress: address,
    requestedDeliveryDate,
    pickupCode: typeof value.pickupCode === 'string' ? value.pickupCode : null,
    cancelReason: typeof value.cancelReason === 'string' ? value.cancelReason : null,
    cancellationStatus:
      isRecord(value.cancellation) && typeof value.cancellation.status === 'string'
        ? value.cancellation.status
        : null,
    isRoundOrder,
    roundId: isRoundOrder ? (value.roundId as string) : null,
    items: items ?? [],
    deliveryHold,
    deliveryPhotoUrl: rawPhotoUrl,
    redeliveryPayment,
    ...(isRoundOrder
      ? readRoundCancellation(value, status)
      : {
          canRequestCancellation:
            typeof value.canCancel === 'boolean' ? value.canCancel : status === 'RECRUITING',
          cancelClosed: false,
          cancelNeedsRoundClose: false,
        }),
    customerFaultClosure:
      status === 'CLOSED_UNDELIVERED' ? readCustomerFaultClosure(value.customerFaultClosure) : null,
    customerFaultClosureEnabled: value.customerFaultClosureEnabled === true,
  };
}

/** 금액은 서버가 정한 값이다. 화면에 보인 금액과 같은지는 결제창을 열기 전에 부른 쪽이 견준다. */
export function readRedeliveryPaymentResponse(
  value: unknown,
  expected: { orderId: string; storeId: string },
): RedeliveryPayment {
  if (
    !isRecord(value) ||
    !isSafeIdentifier(value.id) ||
    value.orderId !== expected.orderId ||
    value.storeId !== expected.storeId ||
    value.type !== 'REDELIVERY_FEE' ||
    !REDELIVERY_PAYMENT_RESPONSE_STATES.has(value.status as RedeliveryPaymentState) ||
    value.customerResponsible !== true ||
    !isMoney(value.amount) ||
    !isNonEmptyString(value.portonePaymentId) ||
    value.portonePaymentId !== `order-charge-${value.id}` ||
    !isRecord(value.portonePaymentParams)
  ) {
    throw new Error('재배송비 결제 응답을 확인할 수 없습니다.');
  }
  const params = value.portonePaymentParams;
  if (
    params.paymentId !== value.portonePaymentId ||
    params.amount !== value.amount ||
    !isNonEmptyString(params.name)
  ) {
    throw new Error('재배송비 결제 정보가 주문과 일치하지 않습니다.');
  }
  return {
    paymentId: params.paymentId,
    amount: value.amount,
    name: params.name.trim(),
    status: value.status as Exclude<RedeliveryPaymentState, 'NOT_REQUIRED' | 'MISMATCHED'>,
  };
}

// ---------------------------------------------------------------------------
// Consumer order detail command / authoritative-read reconciliation contract
//
// Single owner for this screen's `command outcome -> authoritative
// reconciliation -> next actionability` meaning. Cancel/review/redelivery
// payment all consume these helpers; no repository-wide command framework.
// ---------------------------------------------------------------------------

export type CommandCapableReadStatus =
  | 'loading'
  | 'found'
  | 'not-found'
  | 'auth'
  | 'network'
  | 'server';

export function isStaleOrderRead(status: CommandCapableReadStatus): boolean {
  return status === 'network' || status === 'server';
}

export type CommandFailureKind = 'rejected' | 'uncertain';

export function classifyCommandFailure(input: {
  httpStatus?: number | null;
  hasResponse: boolean;
}): CommandFailureKind {
  if (!input.hasResponse) return 'uncertain';
  const httpStatus = input.httpStatus;
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500) {
    return 'rejected';
  }
  return 'uncertain';
}

export function readCommandConfirmation(
  value: unknown,
  expected: { orderId: string; status: OrderStatus },
): boolean {
  return (
    isRecord(value) && value.orderId === expected.orderId && value.status === expected.status
  );
}

export type CommandOutcome =
  | { kind: 'idle' }
  | { kind: 'executing' }
  | { kind: 'reconciling' }
  | { kind: 'done' }
  | { kind: 'reconcile-failed' }
  | { kind: 'rejected'; message: string }
  | { kind: 'uncertain'; message: string };

export const IDLE_COMMAND_OUTCOME: CommandOutcome = { kind: 'idle' };

export function hasAuthoritativeOrderStatus(
  detail: { status: OrderStatus } | null,
  expected: OrderStatus,
): boolean {
  return detail !== null && detail.status === expected;
}

export const CANCEL_NOT_DONE_MESSAGE = '아직 취소되지 않았어요.';
export const REVIEW_NOT_DONE_MESSAGE = '아직 구매 확정이 되지 않았어요. 다시 눌러 주세요.';
export const REDELIVERY_NOT_PAID_MESSAGE =
  '재배송비 결제가 아직 확인되지 않았어요. 결제하셨다면 잠시 뒤 다시 확인해 주세요.';

type OrderCommand = 'cancel' | 'review' | 'redelivery';
type SettledOrderView = Pick<OrderDetailView, 'status' | 'redeliveryPayment'>;

/** 새로 읽은 주문에서 이 요청이 끝난 것을 확인했는지. */
export function isCommandSettled(command: OrderCommand, latest: SettledOrderView): boolean {
  if (command === 'cancel') return latest.status === 'CANCELLED';
  if (command === 'review') return latest.status === 'REVIEWED';
  return latest.redeliveryPayment.paid;
}

/**
 * 결과를 모르던 요청이 '상태 다시 확인'으로 새로 읽은 주문에서 어떻게 됐는지. 바꿀 것이 없으면 null이다.
 * - 끝났으면 done. 취소가 진행 중이면 화면 제목이 그렇게 말하므로 안내만 지운다(idle).
 * - 아직이면 아직이라고 말한다. 취소·구매 확정은 다시 눌러도 되므로 rejected로 두고, 재배송비는 이미 결제했을 수
 *   있어 '상태 다시 확인'을 남긴다(uncertain).
 * - 서버가 접수했다고 답한 요청(reconcile-failed)은 아직 안 보여도 접수 안내를 그대로 둔다.
 */
export function outcomeAfterRecheck(
  command: OrderCommand,
  outcome: CommandOutcome,
  latest: SettledOrderView,
  options: { cancelling: boolean },
): CommandOutcome | null {
  if (outcome.kind !== 'uncertain' && outcome.kind !== 'reconcile-failed') return null;
  if (isCommandSettled(command, latest)) return { kind: 'done' };
  if (command === 'cancel' && options.cancelling) return IDLE_COMMAND_OUTCOME;
  if (outcome.kind === 'reconcile-failed') return null;
  if (command === 'redelivery') return { kind: 'uncertain', message: REDELIVERY_NOT_PAID_MESSAGE };
  return {
    kind: 'rejected',
    message: command === 'cancel' ? CANCEL_NOT_DONE_MESSAGE : REVIEW_NOT_DONE_MESSAGE,
  };
}

/** 벤치마킹 비교 기능(후기·다시 주문·옵션·선물)이 주문 상세에서 읽는 값. 기존 상세 계약과 따로 둔다. */
export interface OrderBenchmarkExtras {
  items: Array<{
    id: string;
    productId: string;
    roundItemId: string | null;
    quantity: number;
    optionLabel: string | null;
    /** 문구 택에 새길 글(화분 순서). 택을 사지 않았으면 칸이 없다. */
    tagTexts?: TagText[];
  }>;
  gift: { recipientName: string; recipientPhone: string; senderName: string; cardMessage: string } | null;
  /** 포장 겉면 라벨 문구(선물이면 보내는 분 이름). 없으면 null */
  packageLabel: string | null;
}

export function readOrderBenchmarkExtras(value: unknown): OrderBenchmarkExtras {
  const order = isRecord(value) ? value : {};
  const items = Array.isArray(order.orderItems) ? order.orderItems.filter(isRecord) : [];
  return {
    items: items
      .filter((item) => isSafeIdentifier(item.productId))
      .map((item) => {
        const options = Array.isArray(item.selectedOptions)
          ? item.selectedOptions
              .filter(isRecord)
              .map(
                (option) =>
                  `${String(option.groupName ?? '')}: ${String(option.choiceLabel ?? '')}${
                    typeof option.text === 'string' && option.text ? ` "${option.text}"` : ''
                  }`,
              )
          : [];
        const roundItemId = isSafeIdentifier(item.roundItemId) ? item.roundItemId : null;
        const tagTexts = readTagTexts(item.tagTexts);
        return {
          id: roundItemId ?? (item.productId as string),
          productId: item.productId as string,
          roundItemId,
          quantity: isPositiveQuantity(item.quantity) ? item.quantity : 1,
          optionLabel: options.length > 0 ? options.join(' · ') : null,
          ...(tagTexts.length > 0 ? { tagTexts } : {}),
        };
      }),
    gift:
      isRecord(order.gift) &&
      typeof order.gift.recipientName === 'string' &&
      typeof order.gift.senderName === 'string'
        ? {
            recipientName: order.gift.recipientName,
            recipientPhone: typeof order.gift.recipientPhone === 'string' ? order.gift.recipientPhone : '',
            senderName: order.gift.senderName,
            cardMessage: typeof order.gift.cardMessage === 'string' ? order.gift.cardMessage : '',
          }
        : null,
    packageLabel: typeof order.packageLabel === 'string' && order.packageLabel ? order.packageLabel : null,
  };
}

/** 손님이 주문할 때 적은 배송 연락처와 요청사항. 적지 않았거나 읽을 수 없으면 null이고 그 줄을 보이지 않는다. */
export function readOrderContact(value: unknown): {
  deliveryPhone: string | null;
  requestNote: string | null;
} {
  const read = (field: string) => {
    const text: unknown = isRecord(value) ? value[field] : null;
    return isNonEmptyString(text) ? text.trim() : null;
  };
  return { deliveryPhone: read('deliveryPhone'), requestNote: read('requestNote') };
}

/** 주문 상세의 큰 사진: 첫 상품의 주문 시점 사진 주소. 없으면 null(난초 선 그림을 보인다). */
export function readOrderPhotoUrl(value: unknown): string | null {
  const items = isRecord(value) && Array.isArray(value.orderItems) ? value.orderItems : [];
  const first: unknown = items[0];
  return isRecord(first) && isNonEmptyString(first.productImageUrl) ? first.productImageUrl : null;
}
