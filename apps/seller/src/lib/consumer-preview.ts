import { CONSUMER_APP_ORIGIN, PRODUCT_PREVIEW_PATH, PRODUCT_PREVIEW_READY } from '@greenhub/shared';

// 손님 앱의 상품 미리보기 화면(iframe)과 주고받는 약속(packages/shared/src/product-preview.ts)의 판매자 쪽.

/** 내 컴퓨터(127.0.0.1·localhost)와 Tailscale 주소. 화면 확인 도구가 띄운 손님 앱만 이 모양이다. */
const LOCAL_HOST =
  /^(127\.0\.0\.1|localhost|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})$/;

/**
 * 미리보기로 여는 손님 앱의 출처. 운영은 늘 CONSUMER_APP_ORIGIN이고 환경 변수가 필요 없다.
 * NEXT_PUBLIC_CONSUMER_APP_ORIGIN은 화면 확인 도구만 쓴다. 로컬 주소가 아니면 무시한다.
 */
export function resolveConsumerAppOrigin(
  value: string | undefined = process.env.NEXT_PUBLIC_CONSUMER_APP_ORIGIN,
): string {
  try {
    const url = new URL(value?.trim() ?? '');
    if (/^https?:$/.test(url.protocol) && LOCAL_HOST.test(url.hostname)) return url.origin;
  } catch {
    // 비었거나 주소가 아니면 운영 주소를 쓴다.
  }
  return CONSUMER_APP_ORIGIN;
}

export function productPreviewUrl(origin: string): string {
  return `${origin}${PRODUCT_PREVIEW_PATH}`;
}

/** 우리가 연 iframe이 보낸 준비 신호인지. 출처와 보낸 창이 모두 맞아야 한다. */
export function isPreviewReadyMessage(
  event: Pick<MessageEvent, 'data' | 'origin' | 'source'>,
  frame: Window | null | undefined,
  origin: string,
): boolean {
  return (
    Boolean(frame) &&
    event.source === frame &&
    event.origin === origin &&
    (event.data as { type?: unknown } | null)?.type === PRODUCT_PREVIEW_READY
  );
}
