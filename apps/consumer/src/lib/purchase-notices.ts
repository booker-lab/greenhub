// 상품 화면과 결제 화면이 같은 글로 보여 주는 구매 전 고지. 약관 제8조·제9조와 내용이 같아야 한다
// (docs/specs/legal/consumer-legal-documents.md).

/** 추위·더위로 꽃이 상할 수 있으면 배송을 미룬다(docs/discussions/DISCUSS_mvp_sales_focus.md §11의 안전 원칙). */
export const WEATHER_DELAY_NOTICE =
  '추위나 더위로 호접란이 상할 수 있거나 안전한 배송이 어려운 기상 상황에는 배송이 연기될 수 있습니다. 판매자 책임으로 재배송비 없이 새 배송 일정을 안내합니다.';

export const REDELIVERY_FEE_NOTICE =
  '부재·주소 오류·수령 거부로 다시 배송하면 재배송비 10,000원이 들어요. 이보다 더 받지는 않아요.';

export const REFUND_DEADLINE_NOTICE =
  '환불은 취소를 요청한 날(상품을 돌려받으면 돌려받은 날)부터 3영업일 이내에 해 드려요. 늦어지면 법에서 정한 지연배상금을 드려요.';

export const MINOR_CANCEL_NOTICE =
  '미성년자가 법정대리인 동의 없이 산 것은 본인이나 법정대리인이 취소할 수 있어요.';
