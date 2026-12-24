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

// 시·도 이름은 줄여 쓰기도 한다("서울 강남구 …"). 첫 낱말일 때만 본다.
const SHORT_PROVINCES = new Set(
  '서울 부산 대구 인천 광주 대전 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 제주'.split(' '),
);
const PROVINCE_WORD = /(?:특별시|광역시|특별자치시|도)$/;

/** 첫 낱말이 시·도면 뺀 주소. "경기 이천시 …"와 "경기도 이천시 …"를 같은 지역으로 견줄 때 쓴다. */
export function withoutProvince(address: string): string {
  const words = address.trim().split(/\s+/);
  const hasProvince = SHORT_PROVINCES.has(words[0]) || PROVINCE_WORD.test(words[0]);
  return (hasProvince ? words.slice(1) : words).join(' ');
}

const REGION_WORD = /^[가-힣]+(?:도|시|군|구|읍|면)$/;

/**
 * 동·호수가 없는 주소를 "시·군·읍" 지역과 도로명·번지로 나눈다. 문 앞에서 찾는 값(도로명·번지)을 크게 쓰려는 것이라
 * 글자를 버리거나 바꾸지 않는다. 번지가 없거나(동 단위 지역만 온 배정 전 주문) 지역으로 시작하지 않으면 나누지 않는다(null).
 */
export function splitStreetAddress(address: string): { region: string; street: string } | null {
  const words = address.trim().split(/\s+/);
  let at = SHORT_PROVINCES.has(words[0]) ? 1 : 0;
  while (at < words.length && REGION_WORD.test(words[at])) at += 1;
  const street = words.slice(at).join(' ');
  if (at === 0 || !/\d/.test(street)) return null;
  return { region: words.slice(0, at).join(' '), street };
}

/** 배송지 제목(크게)과 그 위 작은 주소. 동·호수가 있으면 동·호수, 없으면 도로명·번지가 제목이다. */
export function addressHeadline(parts: AddressParts): { title: string; context: string | null } {
  if (parts.detail) return { title: parts.detail, context: parts.base };
  const split = splitStreetAddress(parts.base);
  return split
    ? { title: split.street, context: split.region }
    : { title: parts.base, context: null };
}

/** 배송지 제목 글자 크기(px). 동·호수는 42px이고, 긴 도로명·건물 이름은 첫 화면을 다 차지하지 않게 줄인다. */
export function headlineFontSize(title: string): number {
  if (title.length <= 12) return 42;
  return title.length <= 24 ? 32 : 26;
}
