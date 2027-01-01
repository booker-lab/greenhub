/**
 * 배송 완료 사진 업로드의 순수 판단 모음 (DOM·네트워크 없음, node:test로 검증).
 *
 * - 사진 축소 크기 계산과 JPEG 재인코딩 단계 판단
 * - 업로드 실패 원인 분류 (크기·상태 충돌·권한·없음·네트워크·서버·응답 미확인)
 * - 기사 주문 상세 응답에서 상태·판매자 ID·보류 표시 읽기
 *
 * 서버 계약 (apps/api/src/orders/delivery-photos.service.ts):
 * - photoId = hash(orderId + idempotencyKey). 같은 키·같은 사진 재전송은 멱등 성공이다.
 * - 같은 키에 다른 사진이 이미 저장돼 있으면 409, 다른 키로 이미 사진이 연결돼 있으면 403/409.
 * - "사진 연결됨 + DELIVERING"은 같은 키·같은 사진 재전송 또는
 *   PATCH status=DELIVERED(사진 연결이 전제 조건)로 마무리할 수 있다.
 */

/** 서버 multer 한도 (delivery-photos.controller.ts). */
export const DELIVERY_PHOTO_SERVER_MAX_BYTES = 5 * 1024 * 1024;

/** multipart 경계·필드 여유를 남긴 앱 쪽 목표 크기. */
export const DELIVERY_PHOTO_TARGET_MAX_BYTES = 4 * 1024 * 1024;

export type JpegEncodeStep = { maxEdge: number; quality: number };

/** 긴 변·품질을 단계적으로 낮춘다. 앞 단계 결과가 목표 크기를 넘을 때만 다음 단계로 간다. */
export const JPEG_ENCODE_STEPS: readonly JpegEncodeStep[] = [
  { maxEdge: 2048, quality: 0.8 },
  { maxEdge: 1600, quality: 0.7 },
  { maxEdge: 1280, quality: 0.6 },
];

/**
 * 긴 변이 maxEdge를 넘지 않도록 비율을 유지해 줄인 크기. 확대는 하지 않는다.
 * 원본 크기가 올바르지 않으면 null.
 */
export function computeScaledSize(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } | null {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(maxEdge) ||
    width <= 0 ||
    height <= 0 ||
    maxEdge <= 0
  ) {
    return null;
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** 인코딩 결과 크기를 보고 이 결과를 쓸지, 다음 단계로 더 줄일지, 포기할지. */
export function planNextEncodeStep(
  stepIndex: number,
  encodedSize: number,
): 'accept' | 'retry' | 'give-up' {
  if (encodedSize > 0 && encodedSize <= DELIVERY_PHOTO_TARGET_MAX_BYTES) return 'accept';
  return stepIndex + 1 < JPEG_ENCODE_STEPS.length ? 'retry' : 'give-up';
}

export type PhotoEncodeFailureReason = 'DECODE_FAILED' | 'ENCODE_FAILED' | 'TOO_LARGE';

export function photoEncodeFailureMessage(reason: PhotoEncodeFailureReason): string {
  if (reason === 'DECODE_FAILED') return '사진을 읽을 수 없어요. 다시 선택해 주세요.';
  if (reason === 'TOO_LARGE') return '사진 용량을 줄이지 못했어요. 다시 촬영해 주세요.';
  return 'JPEG 사진을 만들 수 없어요. 다시 시도해 주세요.';
}

export type PhotoUploadFailureKind =
  // 결과 불확실: 서버가 처리했을 수 있다. 같은 키·같은 사진으로만 재시도한다.
  | 'NETWORK'
  | 'SERVER'
  | 'ACK_UNCONFIRMED'
  // 확정 거절: 서버가 이 요청을 처리하지 않았다.
  | 'TOO_LARGE'
  | 'STATE_CONFLICT'
  // 사진을 찍은 뒤 주문이 보류됐다가 다시 배송 중이 됐다(서버 409 DELIVERY_PHOTO_STALE_HOLD).
  // 예전 사진으로 재배송을 완료하지 않는다. 다시 찍어야 한다.
  | 'STALE_HOLD'
  | 'AUTHORITY'
  | 'NOT_FOUND'
  | 'REJECTED';

/** 서버가 촬영 뒤 새 보류를 이유로 사진을 거절할 때 싣는 코드(apps/api delivery-photos.service.ts). */
export const DELIVERY_PHOTO_STALE_HOLD_CODE = 'DELIVERY_PHOTO_STALE_HOLD';

/** 사진 요청의 expectedHoldAt 필드에 "촬영 때 보류 이력 없음"을 싣는 값. */
export const DELIVERY_PHOTO_NO_HOLD = 'none';

export type PhotoUploadFailureInput =
  | { kind: 'network' }
  | { kind: 'ack' }
  | { kind: 'http'; status: number; code: string | null };

export function classifyPhotoUploadFailure(input: PhotoUploadFailureInput): PhotoUploadFailureKind {
  if (input.kind === 'network') return 'NETWORK';
  if (input.kind === 'ack') return 'ACK_UNCONFIRMED';
  const { status, code } = input;
  if (status === 413) return 'TOO_LARGE';
  if (status >= 500 || status === 408 || status === 429) return 'SERVER';
  if (status === 401) return 'AUTHORITY';
  if (code === 'DRIVER_ORDER_AUTHORITY_DENIED') return 'AUTHORITY';
  if (code === 'DRIVER_ORDER_NOT_FOUND' || status === 404) return 'NOT_FOUND';
  if (code === DELIVERY_PHOTO_STALE_HOLD_CODE && status === 409) return 'STALE_HOLD';
  if (code === 'DRIVER_ORDER_STATE_CONFLICT' && (status === 403 || status === 409)) {
    return 'STATE_CONFLICT';
  }
  // 코드 없는 409: 같은 키에 다른 사진 등 저장소 충돌.
  if (status === 409) return 'STATE_CONFLICT';
  // 코드 없는 403은 기존 기사 명령과 같이 권한 쪽으로 닫는다.
  if (status === 403) return 'AUTHORITY';
  return 'REJECTED';
}

/** 배송 사진 업로드 성공 응답(semantic ACK). */
export function isDeliveryPhotoAck(result: unknown, orderId: string): boolean {
  if (typeof result !== 'object' || result === null) return false;
  const ack = result as { orderId?: unknown; photoId?: unknown; status?: unknown };
  return (
    ack.orderId === orderId &&
    typeof ack.photoId === 'string' &&
    ack.photoId.length > 0 &&
    ack.status === 'DELIVERED'
  );
}

/** 기사 주문 상세 응답에서 같은 주문의 상태만 안전하게 읽는다. */
export function readDriverOrderStatus(payload: unknown, orderId: string): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const order = payload as { id?: unknown; status?: unknown };
  if (order.id !== orderId || typeof order.status !== 'string') return null;
  return order.status;
}

/**
 * 촬영 화면을 열었을 때 카메라를 바로 켜는가(Q64). 기사 주문 조회가 배송 중이라고 답한 주문만 켠다.
 * 완료·보류 등으로 바뀌었거나 확인하지 못했으면(null) 켜지 않고 촬영 버튼을 보인다.
 */
export function shouldOpenCameraOnArrival(args: {
  orderStatus: string | null;
  /** 이 주문의 사진이 이 기기 대기열에 있는가. */
  hasPendingPhoto: boolean;
  /** 이 화면에서 카메라를 이미 켰거나 사진을 고르기 시작했는가. */
  alreadyUsed: boolean;
  hidden: boolean;
}): boolean {
  return (
    args.orderStatus === 'DELIVERING' && !args.hasPendingPhoto && !args.alreadyUsed && !args.hidden
  );
}

/**
 * 기사 주문 상세 응답에서 같은 주문의 판매자(store) ID만 읽는다.
 * 사진 화면의 명령 경로(`/stores/:storeId/orders/:orderId/...`)는 주소창 쿼리가 아니라
 * 서버가 돌려준 이 값을 쓴다. 경로에 넣기 전 형식 검사·인코딩은 호출 쪽 apiPathSegment가 맡는다.
 */
export function readDriverOrderStoreId(payload: unknown, orderId: string): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const order = payload as { id?: unknown; storeId?: unknown };
  if (order.id !== orderId || typeof order.storeId !== 'string' || order.storeId.length === 0) {
    return null;
  }
  return order.storeId;
}

/**
 * 기사 주문 상세 응답에서 같은 주문의 가장 최근 보류 표시(deliveryHoldAt)를 읽는다.
 * - 문자열: 그 보류의 heldAt, null: 보류 이력 없음.
 * - undefined: 같은 주문 응답이 아니거나 이 값을 싣지 않는 이전 API라 모른다(사진 요청에 싣지 않는다).
 */
export function readDriverOrderHoldAt(
  payload: unknown,
  orderId: string,
): string | null | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const order = payload as { id?: unknown; deliveryHoldAt?: unknown };
  if (order.id !== orderId) return undefined;
  if (order.deliveryHoldAt === null) return null;
  if (typeof order.deliveryHoldAt === 'string' && order.deliveryHoldAt.length > 0) {
    return order.deliveryHoldAt;
  }
  return undefined;
}

/**
 * 배송 중이 아니라 완료 사진을 받을 수 없는 주문의 까닭. 배송 중이거나 상태를 모르면(아직 읽지 못함·신호 없음)
 * null이고 촬영을 막지 않는다. 상태를 모르고 찍은 사진은 서버가 받을 때 다시 확인한다.
 */
export function photoBlockedMessage(orderStatus: string | null): string | null {
  if (orderStatus === null || orderStatus === 'DELIVERING') return null;
  if (orderStatus === 'DELIVERY_HELD') {
    return '배송이 보류된 주문이라 사진을 올릴 수 없어요. 주문 화면에서 보류 내용을 확인해 주세요.';
  }
  if (orderStatus === 'PREPARING') {
    return '아직 배송을 시작하지 않은 주문이에요. 주문 화면에서 배송을 시작한 뒤 찍어 주세요.';
  }
  return '배송 중인 주문이 아니라 사진을 올릴 수 없어요. 주문 화면에서 상태를 확인해 주세요.';
}

/** 화면이 읽어 둔 보류 표시와 그것을 읽은 때(기기 시각). 아직 모르면 holdAt이 undefined다. */
export type KnownHold = { holdAt: string | null | undefined; readAt: number };

/** 고른 사진 파일을 찍은 때. 파일에 남은 시각을 쓰고, 없거나 미래면 고른 때로 본다. */
export function photoFileCapturedAt(lastModified: unknown, now: number): number {
  return typeof lastModified === 'number' && lastModified > 0 && lastModified <= now
    ? lastModified
    : now;
}

/**
 * 사진을 찍을 때 알던 보류 표시. 그 뒤에 읽은 보류면 보류 전에 찍은 사진일 수 있어 모른다(undefined)고 두고,
 * 대기열 실행기가 보내기 전에 찍은 때와 견준다. 읽은 때까지 보류가 없었으면(null) 그 전에도 없었다.
 */
export function holdKnownAtCapture(args: {
  capturedAt: number;
  known: KnownHold;
}): string | null | undefined {
  const { capturedAt, known } = args;
  return known.holdAt === null || known.readAt <= capturedAt ? known.holdAt : undefined;
}
