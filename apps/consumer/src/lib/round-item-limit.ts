import type { SaleRoundItem } from '@greenhub/shared';

/** 1인 상한과 상관없이 수량 버튼이 멈추는 값. */
export const MAX_ITEM_QUANTITY = 99;

/**
 * 한 분이 이번 회차에서 이 상품을 살 수 있는 최대 개수. 모르면 null(제한도 문구도 두지 않고 서버가 정한다).
 * 서버의 주문 규칙과 같게 읽는다(apps/api/src/orders/order-capacity.service.ts resolvePerCustomerItemLimit):
 * 회차 상품에 1인 상한이 있으면 그 값, 없으면 판매 수량의 절반(올림)이다.
 */
export function perCustomerItemLimit(
  item: Pick<SaleRoundItem, 'saleLimitQuantity'> & { maxQuantityPerCustomer?: unknown },
): number | null {
  const configured = item.maxQuantityPerCustomer;
  if (configured !== undefined && configured !== null) {
    return typeof configured === 'number' && Number.isSafeInteger(configured) && configured >= 1
      ? configured
      : null;
  }
  const { saleLimitQuantity } = item;
  if (typeof saleLimitQuantity !== 'number' || !Number.isFinite(saleLimitQuantity)) return null;
  return saleLimitQuantity >= 1 ? Math.ceil(saleLimitQuantity / 2) : null;
}

/** 수량 옆에 쓰는 1인 상한. */
export function perCustomerItemLimitLabel(limit: number): string {
  return `한 분당 ${limit}개까지`;
}
