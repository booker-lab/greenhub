import type { DeliveryHoldReasonCode, OrderStatus } from './order.types.js';
import type { OperationIssueSeverity, OperationIssueType, SaleRoundCancellationStatus, SaleRoundStatus } from './sale-round.types.js';
/**
 * 어드민 "처리할 일"(`GET /admin/work-queue`)과 주문 검색(`POST /admin/orders/search`) 응답.
 * 둘 다 관리자 전용 읽기 조회다. 전화번호·주소·자유 입력 사유는 어느 줄에도 싣지 않는다.
 */
/** 그 묶음만 읽지 못했다. 0건이 아니므로 화면은 "읽지 못함"으로 보인다. */
export interface AdminWorkQueueUnavailable {
    status: 'unavailable';
}
export interface AdminWorkQueueListSection<Row> {
    status: 'ok';
    count: number;
    /** 먼저 볼 순서로 최대 20줄 */
    items: Row[];
    /** items에 담지 못한 줄이 더 있다 */
    more: boolean;
    /** 한 번에 읽는 상한에 닿았다. 실제 건수는 count보다 많을 수 있다("500건 이상"). */
    capped: boolean;
}
export type AdminWorkQueueList<Row> = AdminWorkQueueListSection<Row> | AdminWorkQueueUnavailable;
/**
 * 무엇이 멈췄는지.
 * - legacy_cancel·round_cancel: 배송 전 취소(예전 방식 주문·회차 주문)
 * - post_delivery_refund: 배송 후 환불
 * - redelivery_charge_refund: 주문 취소는 멈추지 않았는데 재배송비 환불만 멈춤
 */
export type AdminStalledCancellationKind = 'legacy_cancel' | 'round_cancel' | 'post_delivery_refund' | 'redelivery_charge_refund';
export interface AdminStalledCancellationRow {
    kind: AdminStalledCancellationKind;
    orderId: string;
    orderNumber: string | null;
    storeId: string;
    storeName: string | null;
    /** 주문 문서를 읽지 못하면 null */
    orderStatus: OrderStatus | null;
    /** 주문의 `cancellation.status`(REFUND_FAILED·LOCAL_FAILED·REFUNDING·LOCAL_PENDING 등) */
    cancellationStatus: string | null;
    /** 마지막으로 진행이 기록된 시각(ISO). 읽을 수 없으면 null */
    stalledSince: string | null;
}
export interface AdminStalledRoundRow {
    roundId: string;
    roundName: string | null;
    storeId: string;
    storeName: string | null;
    roundStatus: SaleRoundStatus;
    cancellationStatus: SaleRoundCancellationStatus;
    /** 회차 취소를 멈추게 한 주문. 주문과 상관없이 멈췄으면 null */
    failedOrderId: string | null;
    failedOrderNumber: string | null;
    stalledSince: string | null;
}
/** 판매자 `/operations`가 받는 안전한 필드 중 목록에 필요한 것만 담는다. */
export interface AdminOpenIssueRow {
    id: string;
    storeId: string;
    storeName: string | null;
    orderId: string | null;
    type: OperationIssueType;
    severity: OperationIssueSeverity;
    createdAt: string | null;
    updatedAt: string | null;
}
export interface AdminHeldOrderRow {
    orderId: string;
    orderNumber: string | null;
    storeId: string;
    storeName: string | null;
    heldAt: string | null;
    reasonCode: DeliveryHoldReasonCode | null;
    /** 다음 배송 예정. 정하지 않았으면 null */
    nextDeliveryAt: string | null;
    /**
     * 고객 책임 재배송비. 결제를 기다리면 `WAITING`, 결제돼 재배송만 남았으면 `PAID`, 그 밖에는 null.
     * 이 값을 모르는 서버의 응답에는 없다.
     */
    redeliveryFeeState?: 'WAITING' | 'PAID' | null;
}
export interface AdminPayoutTotal {
    count: number;
    netAmount: number;
}
export interface AdminWorkQueuePayouts {
    status: 'ok';
    /** 지급 대기(confirmed) 전체. `GET /admin/settlements/summary`의 payable과 같고 지급 보류를 포함한다. */
    payable: AdminPayoutTotal;
    /**
     * 위 금액 중 지급이 막힌 것(결제사 취소·분쟁 확인, 취소·환불 진행 중). 정산 목록에서 `payoutState`가 `held`인
     * 지급 대기 줄의 합과 같다. 지금 이체할 돈은 payable - held다.
     */
    held: AdminPayoutTotal;
    /** 합계 계산 상한에 닿아 일부만 더했다 */
    capped: boolean;
}
export interface AdminWorkQueueCount {
    status: 'ok';
    count: number;
    capped: boolean;
}
export interface AdminWorkQueue {
    generatedAt: string;
    stalledCancellations: AdminWorkQueueList<AdminStalledCancellationRow>;
    stalledRounds: AdminWorkQueueList<AdminStalledRoundRow>;
    openIssues: AdminWorkQueueList<AdminOpenIssueRow>;
    payouts: AdminWorkQueuePayouts | AdminWorkQueueUnavailable;
    heldOrders: AdminWorkQueueList<AdminHeldOrderRow>;
    pendingDrivers: AdminWorkQueueCount | AdminWorkQueueUnavailable;
}
/** 어드민 주문 목록(`GET /admin/orders`)과 주문 검색이 함께 쓰는 한 줄. */
export interface AdminOrderRow {
    id: string;
    orderNumber: string | null;
    storeId: string;
    storeName: string | null;
    status: OrderStatus;
    totalAmount: number;
    deliveryMethod: string | null;
    createdAt: string | null;
    schemaVersion: number | null;
    roundId: string | null;
    requestNote: string | null;
    buyerName: string | null;
    /** 첫 상품명 + "외 N개" */
    productSummary: string | null;
    cancellationStatus: string | null;
}
export declare const ADMIN_ORDER_SEARCH_QUERY_MAX_LENGTH = 50;
/** 주문번호(끝자리), 주문자 이름(일부), 전화번호(숫자 4자리 이상) 중 하나 */
export interface AdminOrderSearchRequest {
    query: string;
}
export interface AdminOrderSearchResult {
    /** 최신순 최대 50줄 */
    orders: AdminOrderRow[];
    /** 맞는 주문이 더 있다. 검색어를 더 길게 적으면 좁혀진다. */
    moreMatches: boolean;
    /** 일부만 맞는 주문을 찾으려고 훑은 최근 주문 수. 온전한 주문번호는 훑지 않고 찾으므로 0이다. */
    searchedCount: number;
    /** 훑은 주문 중 가장 오래된 주문 시각(ISO). 훑지 않았으면 null */
    oldestSearchedAt: string | null;
    /**
     * 훑은 범위보다 오래된 주문이 남아 있다. 결과가 비었을 때 true면 "더 오래된 주문은 찾지 않음",
     * false면 "없음"이다.
     */
    truncated: boolean;
}
//# sourceMappingURL=admin-work-queue.types.d.ts.map