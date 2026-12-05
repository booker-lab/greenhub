// 기사 화면의 주소 나누기. 주문의 address는 기본 주소(deliveryAddress.address)에 상세 주소(동·호수)를 붙인 값이다
// (API driver-order-read-model: address = deliveryAddress.address + addressDetail). 문 앞에서는 동·호수가 가장 중요하므로
// 화면은 상세 주소를 크게, 기본 주소를 작게 쓴다. 두 값이 맞지 않으면 나누지 않는다(지어내지 않는다).
export type AddressParts = { base: string; detail: string | null };

/** 배정 전 주문에서 받는 분 자리에 쓰는 안내. */
export const PRE_ASSIGNMENT_NOTE = '상세 주소·받는 분은 배정 후 공개';
/** 거점 픽업은 손님 주소가 없어(거점 주소는 처음부터 공개) 받는 분만 가린다고 쓴다. */
export const PRE_ASSIGNMENT_HUB_NOTE = '받는 분은 배정 후 공개';

/** 배정 전 주문의 받는 분 자리 안내. 거점 픽업은 가리는 것이 받는 분뿐이다. */
export function preAssignmentNote(order: { deliveryMethod?: unknown }): string {
  return order.deliveryMethod === 'hub' ? PRE_ASSIGNMENT_HUB_NOTE : PRE_ASSIGNMENT_NOTE;
}

/**
 * 아직 아무도 맡지 않은(배정 전) 주문인지. API는 이 주문에 받는 분 이름·기본 주소·상세 주소를 싣지 않고
 * address에 동 단위 지역만 싣는다(driver-order-read-model, 2026-12-02 사용자 결정). 배정 여부가 없는
 * 이전 API 응답은 배정 전으로 단정하지 않는다.
 */
export function isPreAssignmentOrder(order: { assignedToMe?: unknown }): boolean {
  return order.assignedToMe === false;
}

export function splitDeliveryAddress(
  full: string | null | undefined,
  base: string | null | undefined,
): AddressParts | null {
  const whole = full?.trim();
  if (!whole) return null;
  const head = base?.trim();
  if (!head || head === whole || !whole.startsWith(head)) return { base: whole, detail: null };
  const detail = whole.slice(head.length).trim();
  return detail ? { base: head, detail } : { base: whole, detail: null };
}
