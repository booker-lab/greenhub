/**
 * 주문 뒤 배송지·연락처 변경(소비자 감사 빠진 기능 6순위, 2026-11-07 사용자 승인).
 *
 * 결제를 마친 회차 주문은 주문 마감 전까지 주문 상세에서 받는 주소·연락처·요청사항을 고칠 수 있다.
 * 서버(`PATCH /stores/:storeId/orders/:orderId/delivery-info`)가 주문자·결제 완료·준비 전·회차 마감 전을
 * 트랜잭션에서 다시 확인하고, 마감 뒤에는 409 `DELIVERY_INFO_CHANGE_CLOSED`로 거절한다. 버튼은 주문 조회
 * 응답의 `canChangeDeliveryInfo`가 true일 때만 보인다. 입력 규칙은 결제 화면과 같다(직접 입력 주소·휴대폰만).
 */
import { ORDER_REQUEST_NOTE_MAX_LENGTH } from '@greenhub/shared';
import {
  ADDRESS_MAX_LENGTH,
  normalizeManualAddress,
  normalizeManualZipCode,
} from '@/lib/checkout-address';
import { isKoreanMobilePhone, ROUND_DELIVERY_PHONE_ERROR } from '@/lib/korean-mobile-phone';

// API `apps/api/src/orders/round-order-delivery-info.service.ts`와 같은 문자열이다.
export const DELIVERY_INFO_CHANGE_CLOSED_CODE = 'DELIVERY_INFO_CHANGE_CLOSED';

export const DELIVERY_INFO_CHANGE_LABEL = '배송지 변경';
export const DELIVERY_INFO_CHANGED_MESSAGE = '배송지를 바꿨어요.';
export const DELIVERY_INFO_CHANGE_CLOSED_MESSAGE =
  '주문이 마감돼 배송지를 바꿀 수 없어요. 고객센터로 문의해 주세요.';
export const DELIVERY_INFO_INVALID_MESSAGE =
  '배송지 정보를 다시 확인해 주세요. 경기도 이천시 주소와 휴대폰 번호만 받을 수 있어요.';
export const DELIVERY_INFO_NOT_ALLOWED_MESSAGE = '이 주문은 배송지를 바꿀 수 없어요.';
export const DELIVERY_INFO_CHANGE_FAILED_MESSAGE =
  '배송지를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
// 요청은 보냈지만 결과를 모를 때(연결 끊김·응답 확인 실패). 주문 정보를 다시 읽어 보여 준다.
export const DELIVERY_INFO_CHANGE_UNCERTAIN_MESSAGE =
  '배송지가 바뀌었는지 아직 확인하지 못했어요. 주문 정보를 다시 확인해 주세요.';

// 서버 `DeliveryAddressDto`의 상세 주소 상한과 같다.
export const ADDRESS_DETAIL_MAX_LENGTH = 100;

export interface DeliveryInfoForm {
  address: string;
  addressDetail: string;
  zipCode: string;
  deliveryPhone: string;
  requestNote: string;
}

export type DeliveryInfoField = keyof DeliveryInfoForm;
export type DeliveryInfoFieldErrors = Partial<Record<DeliveryInfoField, string>>;

export interface DeliveryInfoRequest {
  deliveryAddress: { address: string; addressDetail: string; zipCode: string };
  deliveryPhone: string;
  requestNote: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 주문 조회 응답에서 지금 배송지를 바꿀 수 있는지와 입력칸에 채울 값을 읽는다.
 * 서버가 `canChangeDeliveryInfo: true`를 보내고 주소가 있을 때만 값을 돌려주고, 그 밖은 null이다(버튼을 숨긴다).
 */
export function readEditableDeliveryInfo(order: unknown): DeliveryInfoForm | null {
  if (!isRecord(order) || order.canChangeDeliveryInfo !== true) return null;
  const address = order.deliveryAddress;
  if (!isRecord(address) || typeof address.address !== 'string' || !address.address.trim()) {
    return null;
  }
  return {
    address: address.address,
    addressDetail: text(address.addressDetail),
    zipCode: text(address.zipCode),
    deliveryPhone: text(order.deliveryPhone),
    requestNote: text(order.requestNote),
  };
}

// 결제 화면(`CheckoutForm` isIcheonDeliveryAddress)·서버 배송 지역 확인과 같은 규칙이다.
function isIcheonDeliveryAddress(value: string): boolean {
  return /^(?:(?:경기도|경기)\s+)?이천시(?:\s|$)/.test(value.trim());
}

/** 입력칸마다 고칠 점을 쉬운 말로 돌려준다. 빈 객체면 보낼 수 있다. */
export function validateDeliveryInfoForm(form: DeliveryInfoForm): DeliveryInfoFieldErrors {
  const errors: DeliveryInfoFieldErrors = {};
  const address = form.address.trim();
  if (!address) {
    errors.address = '주소를 적어 주세요.';
  } else if (address.length > ADDRESS_MAX_LENGTH) {
    errors.address = `주소는 ${ADDRESS_MAX_LENGTH}자까지 적을 수 있어요.`;
  } else if (!isIcheonDeliveryAddress(address)) {
    errors.address = '경기도 이천시 주소만 받을 수 있어요.';
  }
  if (form.addressDetail.trim().length > ADDRESS_DETAIL_MAX_LENGTH) {
    errors.addressDetail = `상세 주소는 ${ADDRESS_DETAIL_MAX_LENGTH}자까지 적을 수 있어요.`;
  }
  if (form.zipCode.trim() && !/^\d{5}$/.test(form.zipCode.trim())) {
    errors.zipCode = '우편번호는 숫자 5자리예요. 모르면 비워 두세요.';
  }
  if (!isKoreanMobilePhone(form.deliveryPhone.trim())) {
    errors.deliveryPhone = ROUND_DELIVERY_PHONE_ERROR;
  }
  if (form.requestNote.length > ORDER_REQUEST_NOTE_MAX_LENGTH) {
    errors.requestNote = `요청사항은 ${ORDER_REQUEST_NOTE_MAX_LENGTH}자까지 적을 수 있어요.`;
  }
  return errors;
}

/** 입력 중인 값을 결제 화면과 같은 방식으로 다듬는다(주소 연속 공백, 우편번호 숫자 5자리). */
export function normalizeDeliveryInfoInput(field: DeliveryInfoField, value: string): string {
  if (field === 'address') return normalizeManualAddress(value);
  if (field === 'zipCode') return normalizeManualZipCode(value);
  return value;
}

/** 보낼 본문. 요청사항은 그대로 보내고(빈 값은 지움) 정리는 서버가 한다. */
export function buildDeliveryInfoRequest(form: DeliveryInfoForm): DeliveryInfoRequest {
  return {
    deliveryAddress: {
      address: form.address.replace(/\s+/g, ' ').trim(),
      addressDetail: form.addressDetail.trim(),
      zipCode: form.zipCode.trim(),
    },
    deliveryPhone: form.deliveryPhone.trim(),
    requestNote: form.requestNote,
  };
}

function phoneDigits(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.startsWith('82') ? `0${digits.slice(2)}` : digits;
}

/**
 * 서버 응답이 이 주문에 보낸 값이 저장됐다고 말하는지 확인한다. 휴대폰은 서버가 010-1234-5678 꼴로
 * 맞추므로 숫자만 비교한다. 요청사항은 서버가 정리하므로 모양(문자열·null)만 본다.
 */
export function readDeliveryInfoChangeResponse(
  value: unknown,
  expected: { orderId: string; request: DeliveryInfoRequest },
): boolean {
  if (!isRecord(value) || value.orderId !== expected.orderId) return false;
  const address = value.deliveryAddress;
  const sent = expected.request.deliveryAddress;
  return (
    isRecord(address) &&
    address.address === sent.address &&
    address.addressDetail === sent.addressDetail &&
    address.zipCode === sent.zipCode &&
    typeof value.deliveryPhone === 'string' &&
    phoneDigits(value.deliveryPhone) === phoneDigits(expected.request.deliveryPhone) &&
    (value.requestNote === null || typeof value.requestNote === 'string')
  );
}

/** 주문 마감으로 거절됐는지(409 `DELIVERY_INFO_CHANGE_CLOSED`). */
export function isDeliveryInfoChangeClosedRejection(httpStatus: number, body: unknown): boolean {
  return httpStatus === 409 && isRecord(body) && body.code === DELIVERY_INFO_CHANGE_CLOSED_CODE;
}

/** 거절 응답을 고객 문구로 바꾼다. 서버 원문은 보이지 않는다. */
export function deliveryInfoChangeFailureMessage(httpStatus: number, body: unknown): string {
  if (isDeliveryInfoChangeClosedRejection(httpStatus, body)) {
    return DELIVERY_INFO_CHANGE_CLOSED_MESSAGE;
  }
  if (httpStatus === 400) return DELIVERY_INFO_INVALID_MESSAGE;
  if (httpStatus === 403 || httpStatus === 404) return DELIVERY_INFO_NOT_ALLOWED_MESSAGE;
  return DELIVERY_INFO_CHANGE_FAILED_MESSAGE;
}
