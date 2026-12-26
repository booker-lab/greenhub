/**
 * 재배송비 한 번의 상한(원). 2026-12-25 사용자 결정. 서버 검사와 판매자·기사 보류 창이 같은 값을 쓴다.
 * 새로 매기거나 고칠 때만 적용한다. 상한이 더 높던 때 저장된 재배송비는 그대로 읽고 결제한다.
 */
export const MAX_REDELIVERY_FEE_KRW = 10_000;
/** 새로 매기거나 고칠 수 있는 재배송비인지(1원 이상 상한 이하의 정수). */
export function isChargeableRedeliveryFee(value) {
    return (typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value > 0 &&
        value <= MAX_REDELIVERY_FEE_KRW);
}
/** 판매자가 같은 보류의 결제 요청을 하루(서울 날짜)에 다시 보낼 수 있는 횟수. */
export const REDELIVERY_FEE_REQUEST_DAILY_LIMIT = 3;
//# sourceMappingURL=redelivery-fee.js.map