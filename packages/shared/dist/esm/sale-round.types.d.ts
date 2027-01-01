import type { RoundDemandSignal, RoundItemDemandSignal } from './benchmark.types.js';
export type SaleRoundStatus = 'DRAFT' | 'SCHEDULED' | 'OPEN' | 'CLOSED' | 'COMPLETED' | 'CANCELLED';
export type SaleRoundCloseReason = 'SCHEDULE_ENDED' | 'CAPACITY' | 'MANUAL';
export type SaleRoundCancellationStatus = 'CANCELLING' | 'LOCAL_FAILED' | 'COMPLETED';
export interface SaleRoundCancellation {
    status: SaleRoundCancellationStatus;
    reason: string;
    failedOrderId: string | null;
    ownerId?: string | null;
    leaseId?: string | null;
    leaseExpiresAt?: string | null;
    updatedAt: string;
    completedAt: string | null;
}
export type SaleRoundItemStatus = 'ACTIVE' | 'HIDDEN' | 'SOLD_OUT' | 'CLOSED';
export type CheckoutReservationStatus = 'HELD' | 'CONSUMED' | 'RELEASED' | 'EXPIRED';
export type ClientOrderRequestId = string;
export type OrderChargeType = 'REDELIVERY_FEE';
export type OrderChargeStatus = 'PENDING' | 'PAID' | 'FAILED' | 'CANCELLED' | 'REFUNDED';
export type OperationIssueType = 'PAYMENT_LOOKUP_FAILED' | 'AUTO_REFUND_FAILED' | 'CUSTOMER_NOTICE_FAILED' | 'REDELIVERY_FAILED' | 'RETENTION_DELETE_FAILED' | 'FINALIZATION_REFUND_FAILED' | 'DELIVERY_PHOTO_RECONCILIATION_REQUIRED' | 'PROVIDER_REVERSAL_DETECTED' | 'SETTLEMENT_RECOVERY_REQUIRED' | 'ORDER_CANCELLATION_STALLED' | 'PAYMENT_CONTEXT_HELD' | 'PAYMENT_CONTEXT_REFUNDED';
export type OperationIssueStatus = 'OPEN' | 'RESOLVED' | 'DISMISSED';
export type OperationIssueSeverity = 'info' | 'warning' | 'critical';
export type OperationIssueActionType = 'RETRY_REFUND' | 'RESEND_SMS';
export interface SaleRoundDeliveryRegion {
    id: string;
    label: string;
    province: string;
    city: string;
    enabled: boolean;
}
export interface SaleRoundSchedule {
    orderOpenAt: string;
    orderCloseAt: string;
    auctionAt: string;
    deliveryStartAt: string;
    deliveryEndAt: string;
    timezone: 'Asia/Seoul';
}
export interface SaleRoundLimits {
    maxDeliveryAddresses: number;
    maxItemQuantity: number;
}
export interface SaleRoundCounters {
    reservedDeliveryAddresses: number;
    reservedItemQuantity: number;
    orderedDeliveryAddresses: number;
    orderedItemQuantity: number;
    heldOrderCount: number;
}
export interface SaleRound {
    id: string;
    storeId: string;
    name: string;
    status: SaleRoundStatus;
    closeReason: SaleRoundCloseReason | null;
    cancellation: SaleRoundCancellation | null;
    schedule: SaleRoundSchedule;
    deliveryRegion: SaleRoundDeliveryRegion;
    limits: SaleRoundLimits;
    counters: SaleRoundCounters;
    carrotLandingUrl: string | null;
    /** 공개 회차에서 판매자가 수요 신호를 켠 경우에만 있다(demand-signals). */
    demand?: RoundDemandSignal;
    cancelledAt: string | null;
    completedAt: string | null;
    createdAt: string;
    updatedAt: string;
}
export interface SaleRoundItem {
    id: string;
    roundId: string;
    storeId: string;
    productId: string;
    productNameSnapshot: string;
    productImageUrlSnapshot: string | null;
    roundPrice: number;
    saleLimitQuantity: number;
    reservedQuantity: number;
    orderedQuantity: number;
    displayOrder: number;
    status: SaleRoundItemStatus;
    /** 공개 회차에서 판매자가 수요 신호를 켠 경우에만 있다(demand-signals). */
    demand?: RoundItemDemandSignal;
    /**
     * 공개 회차 응답에만 있다. 같은 가게·같은 상품이 직전 마감 회차에서 판 회차 가격(card-discount).
     * 직전 마감 회차가 없거나 그 회차에 이 상품이 없으면 키가 없다.
     */
    previousRoundPrice?: number;
    /** 이번 회차 한마디(선택). 손님 상세페이지 "이번 회차에는"에 나간다. 회차 복사 때는 옮기지 않는다. */
    roundNote?: string;
    createdAt: string;
    updatedAt: string;
}
export declare const SALE_ROUND_ITEM_NOTE_MAX_LENGTH = 80;
export interface CheckoutReservationItem {
    roundItemId: string;
    productId: string;
    quantity: number;
    unitPrice: number;
}
export interface CheckoutReservation {
    id: string;
    roundId: string;
    storeId: string;
    userId: string;
    orderId: string | null;
    paymentId: string | null;
    status: CheckoutReservationStatus;
    addressKey: string;
    deliveryAddressCount: 1;
    itemQuantityTotal: number;
    items: CheckoutReservationItem[];
    idempotencyKey: string;
    expiresAt: string;
    consumedAt: string | null;
    releasedAt: string | null;
    createdAt: string;
    updatedAt: string;
}
export interface OrderCharge {
    id: string;
    orderId: string;
    storeId: string;
    userId: string;
    type: OrderChargeType;
    status: OrderChargeStatus;
    amount: number;
    reason: string;
    attemptNumber: number;
    customerResponsible: boolean;
    portonePaymentId: string | null;
    idempotencyKey: string;
    paidAt: string | null;
    failedAt: string | null;
    refundedAt: string | null;
    createdAt: string;
    updatedAt: string;
}
export interface OperationIssueAction {
    actorId: string;
    actionType: OperationIssueActionType;
    performedAt: string;
    status: 'SUCCEEDED' | 'FAILED';
    failureReason?: string;
}
export interface OperationIssue {
    id: string;
    storeId: string;
    orderId: string | null;
    paymentId: string | null;
    type: OperationIssueType;
    status: OperationIssueStatus;
    severity: OperationIssueSeverity;
    title: string;
    message: string;
    idempotencyKey: string;
    latestSnapshot: Record<string, unknown>;
    actions: OperationIssueAction[];
    resolvedAt: string | null;
    createdAt: string;
    updatedAt: string;
}
//# sourceMappingURL=sale-round.types.d.ts.map