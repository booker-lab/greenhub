// Driver-facing order projection. Single owner for what a driver may see of an
// order; both the driver endpoints and the generic order read reuse it so the
// stage-based masking of customer contact data cannot diverge.
// 배정 전 주문의 손님 이름·주소·좌표 최소화(동 단위)도 여기서만 정한다(projectCustomerLocation).

export type DriverOrderView = 'list' | 'detail';
// 주문 문서 밖에서 읽어 함께 싣는 값. 회차 배송 시작 시각은 노출 판정이 확인한 회차 문서에서,
// 수거 판매점은 노출 판정이 읽은 판매점 문서(stores/{storeId})에서 온다.
export type DriverOrderProjectionContext = {
  roundDeliveryStartAt?: string | null;
  pickupStore?: Record<string, unknown> | null;
};
type DriverOrderItem = { productName: string; quantity: number };
export type DriverOrderReadModel = Record<string, unknown> & {
  redeliveryPayment: {
    required: boolean;
    holdAt: string | null;
    chargeId: string | null;
    status: string;
    canPay: boolean;
    paid: boolean;
    requiresRecovery: boolean;
  };
};

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null;
}

export function projectDriverOrder(
  order: Record<string, any>,
  driverId: string,
  view: DriverOrderView,
  context: DriverOrderProjectionContext = {},
): DriverOrderReadModel {
  const isAssignedToRequester = order['driverId'] === driverId;
  const projected: DriverOrderReadModel = {
    id: order['id'],
    status: order['status'],
    // 요청한 기사 본인에게 배정됐는지만 싣는다(배정된 기사 ID는 싣지 않는다).
    assignedToMe: isAssignedToRequester,
    deliveryMethod: order['deliveryMethod'],
    ...projectCustomerLocation(order, isAssignedToRequester),
    hubName: order['hubName'],
    hubAddress: order['hubAddress'],
    productName: order['productName'],
    quantity: order['quantity'],
    preparedAt: order['preparedAt'],
    updatedAt: order['updatedAt'],
    redeliveryPayment: projectRedeliveryPayment(order['redeliveryPayment']),
  };
  // 지도 검색용 기본 주소(동·호수 없는 deliveryAddress.address)도 번지까지 드러내므로 본인 배정 주문에만 싣는다.
  const deliveryAddress = isAssignedToRequester
    ? projectDeliveryAddress(order['deliveryAddress'])
    : undefined;

  // 기사가 상품마다 챙길 개수를 보도록 상품 이름·수량만 싣는다(가격·상품 ID 등은 싣지 않는다).
  const items = projectItems(order['orderItems']);
  if (items) projected['items'] = items;

  // 회차 주문의 배송일 표시용. 회차 일정은 손님·기사 정보가 아니고 같은 회차 주문에 모두 같다.
  if (typeof context.roundDeliveryStartAt === 'string') {
    projected['deliveryDate'] = context.roundDeliveryStartAt;
  }

  // 수거 장소는 수거 전(PREPARING) 주문에만 싣는다. 판매점 이름·주소는 손님 정보가 아니다.
  if (order['status'] === 'PREPARING' && isRecord(context.pickupStore)) {
    const pickupStoreName = nonEmptyTrimmed(context.pickupStore['name']);
    const pickupAddress = nonEmptyTrimmed(context.pickupStore['address']);
    if (pickupStoreName) projected['pickupStoreName'] = pickupStoreName;
    if (pickupAddress) projected['pickupAddress'] = pickupAddress;
  }

  // 한 번에 수거가 주문별 상태 변경 경로(/stores/:storeId/orders/:orderId/status)에 쓴다.
  projected['storeId'] = order['storeId'];

  if (view === 'list') {
    // 지도 검색용 기본 주소(동·호수 없는 deliveryAddress.address)는 전체 주소를 이미 싣는 행에만 싣는다.
    if (deliveryAddress && projected['address'] != null) {
      projected['deliveryAddress'] = deliveryAddress;
    }
    return projected;
  }

  projected['schemaVersion'] = order['schemaVersion'];
  projected['roundId'] = order['roundId'];

  if (deliveryAddress) projected['deliveryAddress'] = deliveryAddress;

  // 요청사항에는 받는 분 정보가 들어갈 수 있어 배정된 기사에게만 보인다.
  if (isAssignedToRequester && typeof order['requestNote'] === 'string') {
    projected['requestNote'] = order['requestNote'];
  }

  // 가장 최근 보류의 표시(heldAt)만 싣는다(사유·연락처 등은 싣지 않는다). 기사 앱이 배송 사진을 찍을 때
  // 이 값을 함께 보내, 촬영 뒤 새 보류가 생긴 재배송을 예전 사진으로 완료하지 않게 한다(delivery-photos).
  // 보류는 재개 뒤에도 문서에 남으므로 배송 중 주문에도 싣는다. 보류 이력이 없으면 null이다.
  projected['deliveryHoldAt'] = projectDeliveryHoldAt(order['deliveryHold']);

  if (order['status'] === 'DELIVERY_HELD') {
    const deliveryHold = projectDeliveryHold(order['deliveryHold']);
    if (deliveryHold) projected['deliveryHold'] = deliveryHold;
  }

  if (
    isAssignedToRequester &&
    (order['status'] === 'PREPARING' ||
      (order['status'] === 'DELIVERING' && order['deliveryMethod'] === 'hub'))
  ) {
    projected['sellerPhone'] = order['sellerPhone'];
  }
  // 고객 전화는 본인 배정 직배송 주문의 배송 중·보류(재배송 연락) 단계에서만 노출한다.
  // 값은 결제 때 받은 수령 연락처(deliveryPhone)를 우선하고, 없으면 가입 프로필 전화로 대체한다.
  if (
    isAssignedToRequester &&
    (order['status'] === 'DELIVERING' || order['status'] === 'DELIVERY_HELD') &&
    order['deliveryMethod'] !== 'hub'
  ) {
    projected['buyerPhone'] = order['deliveryPhone'] ?? order['buyerPhone'];
  }

  return projected;
}

/**
 * 손님 이름·배송지·좌표. 본인 배정 주문은 지금과 같이 그대로 싣는다.
 * 배정 전 주문(아직 아무도 맡지 않은 수거 대기 주문)은 2026-12-02 사용자 결정("배정 전에는 동 단위 주소만
 * 보이게")에 따라 받는 분 이름을 싣지 않고, 주소는 동 단위 지역(driverOrderDeliveryArea)으로, 좌표는 소수 둘째
 * 자리로 줄여 싣는다. 값이 없으면 칸을 싣지 않는다.
 */
function projectCustomerLocation(
  order: Record<string, any>,
  isAssignedToRequester: boolean,
): Record<string, unknown> {
  if (isAssignedToRequester) {
    return {
      buyerName: order['buyerName'],
      address: order['address'] ?? deliveryAddressValue(order['deliveryAddress']),
      lat: order['lat'],
      lng: order['lng'],
    };
  }
  const location: Record<string, unknown> = {};
  const area = driverOrderDeliveryArea(order);
  if (area) location['address'] = area;
  const lat = coarseCoordinate(order['lat']);
  const lng = coarseCoordinate(order['lng']);
  if (lat !== undefined) location['lat'] = lat;
  if (lng !== undefined) location['lng'] = lng;
  return location;
}

// 다음 우편번호 서비스·운영 자료에 나오는 시도 이름. 한 줄에 한 시도의 줄임·흔한·정식 표기를 둔다.
const SIDO_NAMES: ReadonlySet<string> = new Set(
  [
    '서울 서울시 서울특별시',
    '부산 부산시 부산광역시',
    '대구 대구시 대구광역시',
    '인천 인천시 인천광역시',
    '광주 광주광역시',
    '대전 대전시 대전광역시',
    '울산 울산시 울산광역시',
    '세종 세종시 세종특별자치시',
    '경기 경기도',
    '강원 강원도 강원특별자치도',
    '충북 충청북도',
    '충남 충청남도',
    '전북 전라북도 전북특별자치도',
    '전남 전라남도',
    '경북 경상북도',
    '경남 경상남도',
    '제주 제주도 제주특별자치도',
  ].flatMap((names) => names.split(' ')),
);
// 시·군·구(숫자 없는 한글 낱말). 구가 있는 시("성남시 분당구")는 두 낱말이다.
const SIGUNGU_PATTERN = /^[가-힣]{1,10}(?:시|군|구)$/;
// 읍·면·동(숫자 없는 한글 낱말)과 법정동 "N가"(예: 을지로2가). 숫자만 붙은 건물 동("101동")은 받지 않는다.
const EUP_MYEON_DONG_PATTERN = /^(?:[가-힣]{1,10}(?:읍|면|동)|[가-힣]{1,10}\d{1,2}가)$/;
const MAX_SIGUNGU_TOKENS = 2;

/**
 * 배정 전 주문에 싣는 동 단위 지역. 주문에는 구조화된 행정구역(시도·시군구·법정동) 칸이 없고, 배송지는 다음
 * 우편번호 서비스의 기본 주소(도로명이면 "경기 이천시 중리천로 115"처럼 동이 없고, 지번이면 "경기 이천시 증포동
 * 403")나 직접 입력한 문자열 하나뿐이다. 그래서 기본 주소 앞에서부터 시도 → 시군구(최대 2개) → 읍·면·동(최대 1개)
 * 순서로 행정구역 낱말만 받고, 처음으로 행정구역이 아닌 낱말(도로명·번지·건물·리 등)을 만나면 멈춘다. 시도나 시군구로
 * 시작하지 않으면 지역을 싣지 않는다(지어내지 않는다). 상세 주소(addressDetail)는 읽지 않는다.
 * 기본 주소가 없는 이전 주문은 합친 주소(address)의 앞부분을 같은 규칙으로 읽는다.
 */
function driverOrderDeliveryArea(order: Record<string, any>): string | undefined {
  const base =
    nonEmptyTrimmed(deliveryAddressValue(order['deliveryAddress'])) ??
    nonEmptyTrimmed(order['address']);
  if (!base) return undefined;
  const tokens = base.split(/\s+/);
  const area: string[] = [];
  let index = 0;
  if (SIDO_NAMES.has(tokens[index])) area.push(tokens[index++]);
  for (
    let count = 0;
    count < MAX_SIGUNGU_TOKENS && index < tokens.length && SIGUNGU_PATTERN.test(tokens[index]);
    count++
  ) {
    area.push(tokens[index++]);
  }
  if (area.length === 0) return undefined;
  if (index < tokens.length && EUP_MYEON_DONG_PATTERN.test(tokens[index])) area.push(tokens[index]);
  return area.join(' ');
}

// 소수 둘째 자리(위도 약 1.1km·경도 약 0.9km 칸)로 반올림해 집이 아니라 동네 위치만 남긴다.
function coarseCoordinate(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.round(value * 100) / 100;
}

function nonEmptyTrimmed(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function projectRedeliveryPayment(payment: unknown): DriverOrderReadModel['redeliveryPayment'] {
  if (!isRecord(payment)) {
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
  return {
    required: payment['required'],
    holdAt: payment['holdAt'],
    chargeId: payment['chargeId'],
    status: payment['status'],
    canPay: payment['canPay'],
    paid: payment['paid'],
    requiresRecovery: payment['requiresRecovery'],
  };
}

// 하나라도 형식이 어긋나면 통째로 빼서, 앱이 기존 "첫 상품 · 총 N개" 표기로 대신하게 한다.
function projectItems(value: unknown): DriverOrderItem[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const items: DriverOrderItem[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item['productName'] !== 'string' ||
      item['productName'].trim().length === 0 ||
      !Number.isInteger(item['quantity']) ||
      item['quantity'] <= 0
    ) {
      return undefined;
    }
    items.push({ productName: item['productName'], quantity: item['quantity'] });
  }
  return items;
}

function projectDeliveryAddress(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  return { address: value['address'] };
}

function deliveryAddressValue(value: unknown): unknown {
  return isRecord(value) ? value['address'] : undefined;
}

function projectDeliveryHoldAt(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return nonEmptyTrimmed(value['heldAt']) === undefined ? null : (value['heldAt'] as string);
}

function projectDeliveryHold(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  return {
    reasonCode: value['reasonCode'],
    reasonMessage: value['reasonMessage'],
    customerResponsible: value['customerResponsible'],
    redeliveryFee: value['redeliveryFee'],
    nextContactAt: value['nextContactAt'],
    nextDeliveryAt: value['nextDeliveryAt'],
  };
}

// ── 오늘 완료 내역(GET /driver/completed-today) ──────────────────────────────

export type DriverCompletedOrderStatus = 'DELIVERED' | 'REVIEWED' | 'CANCELLED';
export type DriverCompletedOrder = {
  id: string;
  status: DriverCompletedOrderStatus;
  deliveredAt: string;
  address: string;
  deliveryAddress?: { address: string; addressDetail?: string };
  productName: string;
  quantity: number;
  items?: DriverOrderItem[];
  hasPhoto: boolean;
};

/**
 * 회차 직배송 완료 사진의 photoId. 사진은 회차 직배송 주문에만 deliveryPhotoIds로 연결되고
 * 서명 URL로만 읽는다(이전 주문의 deliveryPhotoUrl 다운로드 주소는 쓰지 않는다).
 * 회차 직배송 판정은 배송 사진 업로드 경로(StorageService)와 같은 주문 필드 기준이다.
 */
export function driverCompletedOrderPhotoId(order: Record<string, unknown>): string | null {
  const isRoundDirect =
    order['schemaVersion'] === 2 &&
    typeof order['roundId'] === 'string' &&
    order['roundId'].length > 0 &&
    order['deliveryMethod'] === 'direct';
  if (!isRoundDirect || !Array.isArray(order['deliveryPhotoIds'])) return null;
  const photoId = order['deliveryPhotoIds'].find(
    (value: unknown): value is string => typeof value === 'string' && value.length > 0,
  );
  return photoId ?? null;
}

/**
 * 기사가 오늘 끝낸 배송을 다시 볼 때 쓰는 허용 목록 투영. 손님 이름·연락처·요청사항, 손님·판매점 ID,
 * 좌표, 결제 정보와 사진 주소는 싣지 않는다. 배송 완료 시각은 호출하는 쪽이 오늘 판정에 쓴 값을 넘긴다.
 */
export function projectDriverCompletedOrder(
  order: Record<string, any>,
  deliveredAt: string,
): DriverCompletedOrder {
  const deliveryAddress = projectCompletedDeliveryAddress(order['deliveryAddress']);
  const address =
    typeof order['address'] === 'string' ? order['address'] : (deliveryAddress?.address ?? '');
  const projected: DriverCompletedOrder = {
    id: order['id'],
    status: order['status'],
    deliveredAt,
    address,
    productName: typeof order['productName'] === 'string' ? order['productName'] : '',
    quantity: typeof order['quantity'] === 'number' ? order['quantity'] : 0,
    hasPhoto: driverCompletedOrderPhotoId(order) !== null,
  };
  if (deliveryAddress) projected.deliveryAddress = deliveryAddress;
  const items = projectItems(order['orderItems']);
  if (items) projected.items = items;
  return projected;
}

// 기본 주소와 동·호수만 싣는다(우편번호 등 그 밖의 필드는 싣지 않는다).
function projectCompletedDeliveryAddress(
  value: unknown,
): DriverCompletedOrder['deliveryAddress'] | undefined {
  const base = projectDeliveryAddress(value);
  if (!base || typeof base['address'] !== 'string') return undefined;
  const projected: NonNullable<DriverCompletedOrder['deliveryAddress']> = {
    address: base['address'],
  };
  const addressDetail = isRecord(value) ? nonEmptyTrimmed(value['addressDetail']) : undefined;
  if (addressDetail) projected.addressDetail = addressDetail;
  return projected;
}
