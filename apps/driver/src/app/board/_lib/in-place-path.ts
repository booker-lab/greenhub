/**
 * 앱 안에서 바로 여는 주문 상세·촬영 화면의 주소 (DOM 없음, vitest로 검증).
 *
 * 경로와 쿼리는 그대로 두고 해시만 더한다(`/board?tab=delivering#order=ID&photo=1`). 경로나 쿼리를 바꾸면 Next가
 * 그 주소를 다른 서버 화면으로 기억해, 새로고침한 뒤 뒤로 갈 때 서버에 화면을 다시 청하고 주소와 화면이 어긋난다.
 * 해시는 서버와 Next의 화면 구조에 들어가지 않고, 새로고침해도 남아 같은 주문을 다시 연다.
 */
import { isSafeApiPathSegment } from '@greenhub/shared';

const ORDER_PARAM = 'order';
const PHOTO_PARAM = 'photo';

type ReadableParams = Pick<URLSearchParams, 'get'>;

/** 주소의 해시(`#order=ID&photo=1`)를 읽는다. */
export function readInPlaceParams(hash: string): URLSearchParams {
  return new URLSearchParams(hash.replace(/^#/, ''));
}

/** 배송 목록이 앱 안에서 열어 둔 주문. 없거나 주문 ID 형식이 아니면 null. */
export function readOpenOrderId(params: ReadableParams): string | null {
  const orderId = params.get(ORDER_PARAM);
  return isSafeApiPathSegment(orderId) ? orderId : null;
}

/** 주문 상세가 앱 안에서 촬영 화면을 열어 두었는가. */
export function isPhotoOpen(params: ReadableParams): boolean {
  return params.get(PHOTO_PARAM) === '1';
}

function withParams(href: string, change: (params: URLSearchParams) => void): string {
  const url = new URL(href);
  const params = readInPlaceParams(url.hash);
  change(params);
  const hash = params.toString();
  return `${url.pathname}${url.search}${hash ? `#${hash}` : ''}`;
}

/** 지금 목록 주소에서 이 주문을 연 주소. */
export function openOrderHref(currentHref: string, orderId: string): string {
  return withParams(currentHref, (params) => {
    params.set(ORDER_PARAM, orderId);
    params.delete(PHOTO_PARAM);
  });
}

/** 지금 상세 주소에서 촬영 화면을 연 주소. */
export function openPhotoHref(currentHref: string): string {
  return withParams(currentHref, (params) => params.set(PHOTO_PARAM, '1'));
}

/** 지금 주소에서 촬영 화면만 닫은 상세 주소. */
export function closePhotoHref(currentHref: string): string {
  return withParams(currentHref, (params) => params.delete(PHOTO_PARAM));
}
