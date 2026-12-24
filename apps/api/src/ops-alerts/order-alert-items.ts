// 상품 줄은 이만큼까지만 싣는다(나머지는 "외 N개").
const ORDER_ALERT_MAX_ITEMS = 10;

/**
 * 운영 알림에 싣는 주문의 상품명·수량 줄.
 * 회차 주문은 orderItems, 옛 단일 상품 주문(공동구매 포함)은 productName·quantity를 쓴다.
 * 옵션(selectedOptions)은 손님이 고른 값이 섞일 수 있어 싣지 않는다.
 */
export function orderAlertItemLines(
  order: Record<string, any>,
  maxItems = ORDER_ALERT_MAX_ITEMS,
): string[] {
  const source: Array<Record<string, any>> =
    Array.isArray(order['orderItems']) && order['orderItems'].length > 0
      ? order['orderItems']
      : [{ productName: order['productName'], quantity: order['quantity'] }];
  const lines = source.slice(0, maxItems).map((item) => {
    const name =
      typeof item['productName'] === 'string' && item['productName'].trim()
        ? item['productName'].trim()
        : '상품';
    return `· ${name} × ${typeof item['quantity'] === 'number' ? item['quantity'] : 1}`;
  });
  if (source.length > maxItems) lines.push(`· 외 ${source.length - maxItems}개`);
  return lines;
}
