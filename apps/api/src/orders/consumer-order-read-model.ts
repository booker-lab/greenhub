import { readTagTexts } from '@greenhub/shared';

type OrderRecord = Record<string, any>;

/**
 * 손님 주문 응답(상세·목록)에 싣는 칸. 판매자·기사 응답처럼 여기 적은 칸만 나가고, 주문 문서에 새 칸이 생겨도
 * 저절로 실리지 않는다. 손님 앱이 새 칸을 읽으려면 먼저 여기에 더한다.
 */
const ORDER_FIELDS = [
  'id',
  'storeId',
  'orderNumber',
  'schemaVersion',
  'roundId',
  'productId',
  'productName',
  'quantity',
  'saleType',
  'status',
  'deliveryMethod',
  'deliveryFee',
  'totalAmount',
  'requestedDeliveryDate',
  'deliveryPhone',
  'requestNote',
  'packageLabel',
  'pickupCode',
  'cancelReason',
  'createdAt',
  // 재배송 뒤 도착한 주문의 도착일 표시.
  'deliveredAt',
  // 저장된 주소가 아니라 상세 조회가 새로 만든 서명 URL이다(orders-query.service withDeliveryPhotoUrl).
  'deliveryPhotoUrl',
] as const;

const ORDER_ITEM_FIELDS = [
  'roundItemId',
  'productId',
  'productName',
  'productImageUrl',
  'unitPrice',
  'quantity',
  'subtotalAmount',
] as const;

const SELECTED_OPTION_FIELDS = [
  'groupId',
  'groupName',
  'choiceId',
  'choiceLabel',
  'priceDelta',
  'text',
] as const;

/** 객체 칸마다 싣는 하위 칸. 값이 객체가 아니면 칸을 만들지 않는다. */
const NESTED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  deliveryAddress: ['address', 'addressDetail', 'zipCode'],
  gift: ['recipientName', 'recipientPhone', 'senderName', 'cardMessage'],
  deliveryHold: [
    'heldAt',
    'reasonCode',
    'reasonMessage',
    'customerResponsible',
    'redeliveryFee',
    'nextContactAt',
    'nextDeliveryAt',
    'resolvedAt',
  ],
  redeliveryPayment: [
    'required',
    'holdAt',
    'chargeId',
    'status',
    'canPay',
    'paid',
    'requiresRecovery',
  ],
  // 취소가 어디까지 진행됐는지만 알린다. 손님에게 보일 사유는 cancelReason이다.
  cancellation: ['status'],
  customerFaultClosure: ['reasonCode', 'heldAt', 'redeliveryFee', 'closedAt'],
  postDeliveryRefund: ['reasonCode', 'amount', 'requestedAt', 'completedAt'],
};

/**
 * 시간이 지나 닫힌 뒤 늦게 확인된 결제를 환불한 주문의 취소 사유. 저장된 사유(`timeout`)만으로는 돈을 돌려줬다는
 * 것을 알 수 없어 손님 응답에서만 바꿔 싣는다. 손님 앱은 모르는 사유를 그대로 보이므로 문장으로 보낸다.
 */
const LATE_PAYMENT_REFUNDED_REASON =
  '결제가 늦게 확인돼 주문을 받지 못했고 결제한 금액은 모두 환불했어요';

/** 손님 주문 응답. 조회용으로 정리한 주문(normalizeOrder·withRedeliveryPayment 결과)을 받는다. */
export function projectConsumerOrder(order: OrderRecord): OrderRecord {
  const projected = pickFields(order, ORDER_FIELDS);
  if (order['cancelReason'] === 'timeout' && order['latePaymentRefundedAt']) {
    projected['cancelReason'] = LATE_PAYMENT_REFUNDED_REASON;
  }
  for (const [field, nestedFields] of Object.entries(NESTED_FIELDS)) {
    if (isRecord(order[field])) projected[field] = pickFields(order[field], nestedFields);
  }
  // 결제 확인이 멈췄는지(주문·재배송비). 서버가 계산한 참·거짓만 싣고, 없거나 다른 모양이면 칸을 만들지 않는다.
  if (typeof order['paymentOnHold'] === 'boolean') {
    projected['paymentOnHold'] = order['paymentOnHold'];
  }
  const redeliveryOnHold = order['redeliveryPayment']?.['onHold'];
  if (typeof redeliveryOnHold === 'boolean') {
    projected['redeliveryPayment']['onHold'] = redeliveryOnHold;
  }
  if (Array.isArray(order['orderItems'])) {
    projected['orderItems'] = order['orderItems'].filter(isRecord).map((item) => {
      const visible = pickFields(item, ORDER_ITEM_FIELDS);
      if (Array.isArray(item['selectedOptions'])) {
        visible['selectedOptions'] = item['selectedOptions']
          .filter(isRecord)
          .map((option) => pickFields(option, SELECTED_OPTION_FIELDS));
      }
      const tagTexts = readTagTexts(item['tagTexts']);
      if (tagTexts.length > 0) visible['tagTexts'] = tagTexts;
      return visible;
    });
  }
  return projected;
}

function isRecord(value: unknown): value is OrderRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickFields(source: OrderRecord, fields: readonly string[]): OrderRecord {
  const picked: OrderRecord = {};
  for (const field of fields) {
    if (source[field] !== undefined) picked[field] = source[field];
  }
  return picked;
}
