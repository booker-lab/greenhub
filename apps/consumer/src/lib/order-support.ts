/**
 * 주문 상세 "문의하기"의 카카오톡 상담·주문번호 복사(소비자 감사 빠진 기능 4순위, 2026-11-07 사용자 승인 우선순위).
 *
 * 전화 문의만 있어 카카오톡으로 물으려면 주문번호를 손으로 옮겨 적어야 했다. 공식 카카오톡 채널 상담 창을 열고,
 * 주문번호를 한 번에 복사해 첫 메시지에 붙일 수 있게 한다. 채널 주소는 공개 사업자 정보(`publicBusinessInfo.ts`)가 정본이다.
 */

export const ORDER_NUMBER_COPIED_MESSAGE = '주문번호를 복사했어요. 상담 창에 붙여 넣어 주세요.';
// 복사 권한이 없거나 브라우저가 막으면 번호를 직접 보고 적게 한다(번호는 바로 위에 보인다).
export const ORDER_NUMBER_COPY_FAILED_MESSAGE =
  '복사하지 못했어요. 위 주문번호를 직접 적어 주세요.';

/** 카카오톡 채널 홈 주소(`https://pf.kakao.com/_xxxx`)에서 1:1 상담 창 주소를 만든다. */
export function kakaoChannelChatUrl(channelUrl: string): string {
  return `${channelUrl.replace(/\/+$/, '')}/chat`;
}

/** 상담 첫 메시지에 붙일 글. 주문번호만 두면 상담원이 바로 찾을 수 있다. */
export function orderSupportClipboardText(orderNumber: string): string {
  return `주문번호 ${orderNumber}`;
}

interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

/** 주문번호를 복사하고 화면에 보일 결과 문구를 돌려준다. 실패해도 던지지 않는다. */
export async function copyOrderNumber(
  clipboard: ClipboardLike | undefined,
  orderNumber: string,
): Promise<string> {
  if (!clipboard) return ORDER_NUMBER_COPY_FAILED_MESSAGE;
  try {
    await clipboard.writeText(orderSupportClipboardText(orderNumber));
    return ORDER_NUMBER_COPIED_MESSAGE;
  } catch {
    return ORDER_NUMBER_COPY_FAILED_MESSAGE;
  }
}

// 배송 완료 주문의 하자 반품 안내(빠진 기능 3순위, 2026-12-05 사용자 결정 "추천안대로": 앱 안 신청 화면 대신
// 카카오톡 사진 접수 + 판매자 앱 기존 배송 후 환불로 처리). 기간 문구는 결제·상품 화면 법정 고지와 같다.
export const ORDER_DEFECT_NOTICE_TITLE = '상품에 문제가 있나요?';
export const ORDER_DEFECT_NOTICE_BODY =
  '상품 불량·오배송·배송 중 파손은 받은 날부터 3개월(그 사실을 안 날부터 30일) 이내에 판매자 부담으로 교환·반품할 수 있어요. 상품 사진과 주문번호를 카카오톡으로 보내 주세요.';
