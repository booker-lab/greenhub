import { createMemoryFirestore } from '../common/testing/memory-firestore';
import { projectConsumerOrder } from './consumer-order-read-model';
import { OrdersQueryService } from './orders-query.service';

const CREATED_AT = '2027-01-17T01:00:00.000Z';
const HELD_AT = '2027-01-26T00:00:00.000Z';
const INTERNAL = 'internal-only';

// 손님 앱이 읽는 칸. 값까지 그대로 나가야 한다.
const visible = {
  id: 'order-1',
  storeId: 'store-1',
  orderNumber: '20270117-000001',
  schemaVersion: 2,
  roundId: 'round-1',
  productId: 'product-1',
  productName: '시험 난',
  quantity: 2,
  saleType: 'normal',
  status: 'CANCELLED',
  deliveryMethod: 'direct',
  deliveryFee: 0,
  totalAmount: 60000,
  requestedDeliveryDate: '2027-01-26',
  deliveryPhone: '010-0000-0000',
  requestNote: '문 앞에 놓아 주세요',
  packageLabel: '축하해요',
  pickupCode: null,
  cancelReason: '배송 후 환불(기타)',
  createdAt: CREATED_AT,
  deliveredAt: HELD_AT,
};
const visibleItem = {
  roundItemId: 'item-1',
  productId: 'product-1',
  productName: '시험 난',
  productImageUrl: 'https://example.invalid/a.jpg',
  unitPrice: 30000,
  quantity: 2,
  subtotalAmount: 60000,
};
const visibleOption = {
  groupId: 'pot',
  groupName: '화분',
  choiceId: 'white',
  choiceLabel: '백자',
  priceDelta: 0,
  text: '문구',
};
const visibleNested = {
  deliveryAddress: { address: '시험로 1', addressDetail: '101호', zipCode: '00000' },
  gift: {
    recipientName: '받는 분',
    recipientPhone: '010-0000-0001',
    senderName: '보내는 분',
    cardMessage: '축하해요',
  },
  deliveryHold: {
    heldAt: HELD_AT,
    reasonCode: 'WEATHER',
    reasonMessage: '눈',
    customerResponsible: false,
    redeliveryFee: null,
    nextContactAt: null,
    nextDeliveryAt: '2027-01-27',
    resolvedAt: HELD_AT,
  },
  cancellation: { status: 'COMPLETED' },
  customerFaultClosure: {
    reasonCode: 'RECEIPT_REFUSED',
    heldAt: HELD_AT,
    redeliveryFee: 5000,
    closedAt: HELD_AT,
  },
  postDeliveryRefund: {
    reasonCode: 'OTHER',
    amount: 60000,
    requestedAt: HELD_AT,
    completedAt: HELD_AT,
  },
};

const internalRecord = { memo: INTERNAL, actorId: INTERNAL, actorRole: INTERNAL };

function storedOrder() {
  return {
    ...visible,
    ...visibleNested,
    orderItems: [
      {
        ...visibleItem,
        selectedOptions: [{ ...visibleOption, stockId: INTERNAL }],
        cost: INTERNAL,
      },
    ],
    cancellation: { ...visibleNested.cancellation, reason: INTERNAL, refundClaim: INTERNAL },
    deliveryHold: { ...visibleNested.deliveryHold, ...internalRecord },
    customerFaultClosure: { ...visibleNested.customerFaultClosure, ...internalRecord },
    postDeliveryRefund: { ...visibleNested.postDeliveryRefund, ...internalRecord },
    userId: 'consumer-1',
    driverId: INTERNAL,
    reservationId: INTERNAL,
    clientOrderPayloadHash: INTERNAL,
    acquisition: { source: 'direct', campaign: INTERNAL },
    finalizationRefund: { providerKey: INTERNAL },
    fieldAddedLater: INTERNAL,
  };
}

function service(order: Record<string, unknown> = storedOrder()) {
  const { firestore } = createMemoryFirestore({ 'orders/order-1': order });
  return new OrdersQueryService(firestore as never);
}

const consumer = { sub: 'consumer-1', role: 'consumer' as const };

describe('손님 주문 응답에 싣는 칸', () => {
  const expected = {
    ...visible,
    ...visibleNested,
    orderItems: [{ ...visibleItem, selectedOptions: [visibleOption] }],
    paymentOnHold: false,
    redeliveryPayment: {
      required: false,
      holdAt: null,
      chargeId: null,
      status: 'NOT_REQUIRED',
      canPay: false,
      paid: false,
      requiresRecovery: false,
    },
  };

  it('목록은 손님 앱이 읽는 칸을 그대로 싣고 그 밖의 칸은 싣지 않는다', async () => {
    const [order] = await service().getMyOrders('consumer-1');

    expect(order).toEqual(expected);
  });

  it('상세는 목록의 칸에 화면용 참·거짓 값만 더한다', async () => {
    const detail = await service().getOrderById('order-1', consumer);

    expect(detail).toMatchObject(expected);
    const extra = Object.keys(detail).filter((key) => !(key in expected));
    expect(extra.every((key) => typeof detail[key] === 'boolean')).toBe(true);
    expect(JSON.stringify(detail)).not.toContain(INTERNAL);
  });

  it('택 문구는 상세와 목록에 화분 순서대로 싣고, 모양이 다르면 칸을 만들지 않는다', async () => {
    const stored = storedOrder();
    const [item] = stored.orderItems;
    const read = async (tagTexts: unknown) => {
      const orders = service({ ...stored, orderItems: [{ ...item, tagTexts }] });
      const detail = await orders.getOrderById('order-1', consumer);
      const [listed] = await orders.getMyOrders('consumer-1');
      return [detail['orderItems'][0], listed['orderItems'][0]];
    };

    for (const shown of await read([
      { main: '축하합니다', sub: '엄마', memo: INTERNAL },
      { main: '사랑해요' },
    ])) {
      expect(shown.tagTexts).toEqual([
        { main: '축하합니다', sub: '엄마' },
        { main: '사랑해요', sub: '' },
      ]);
    }
    for (const shown of await read([{ main: '' }])) expect(shown).not.toHaveProperty('tagTexts');
  });

  it('배송 후 환불 기록은 사유·금액·시각만 싣고 메모와 처리자는 싣지 않는다', async () => {
    const detail = await service().getOrderById('order-1', consumer);
    const [listed] = await service().getMyOrders('consumer-1');

    for (const order of [detail, listed]) {
      expect(order['postDeliveryRefund']).toEqual(visibleNested.postDeliveryRefund);
    }
  });

  it.each([true, false])('결제 확인이 멈췄는지는 참·거짓(%s)이면 그대로 싣는다', (onHold) => {
    expect(
      projectConsumerOrder({ paymentOnHold: onHold, redeliveryPayment: { paid: false, onHold } }),
    ).toEqual({ paymentOnHold: onHold, redeliveryPayment: { paid: false, onHold } });
  });

  it.each([[{ field: INTERNAL }], ['true'], [1], [null], [undefined]])(
    '결제 확인이 멈췄는지가 참·거짓이 아니면(%j) 칸을 만들지 않는다',
    (onHold) => {
      const order = projectConsumerOrder({
        paymentOnHold: onHold,
        redeliveryPayment: { paid: false, onHold },
      });

      expect(order).not.toHaveProperty('paymentOnHold');
      expect(order['redeliveryPayment']).toStrictEqual({ paid: false });
    },
  );

  describe('시간이 지나 닫힌 주문의 취소 사유', () => {
    const REFUNDED = '결제가 늦게 확인돼 주문을 받지 못했고 결제한 금액은 모두 환불했어요';
    const read = async (stored: Record<string, unknown>) => {
      const orders = service({ ...storedOrder(), ...stored });
      const detail = await orders.getOrderById('order-1', consumer);
      const [listed] = await orders.getMyOrders('consumer-1');
      return [detail['cancelReason'], listed['cancelReason']];
    };

    it('늦게 확인된 결제를 환불했으면 상세와 목록에서 환불했다고 알린다', async () => {
      const stored = { cancelReason: 'timeout', latePaymentRefundedAt: HELD_AT };
      await expect(read(stored)).resolves.toEqual([REFUNDED, REFUNDED]);
    });

    it.each([
      ['환불하지 않은 시간 초과', { cancelReason: 'timeout' }],
      ['환불 시각이 빈 시간 초과', { cancelReason: 'timeout', latePaymentRefundedAt: null }],
      ['다른 사유', { cancelReason: '재고 부족', latePaymentRefundedAt: HELD_AT }],
      ['결제 실패', { cancelReason: 'payment_failed' }],
    ])('%s는 저장된 사유를 그대로 싣는다', async (_label, stored) => {
      await expect(read(stored)).resolves.toEqual([stored.cancelReason, stored.cancelReason]);
    });

    it('판매자·관리자 응답과 저장된 값은 바꾸지 않는다', async () => {
      const { firestore } = createMemoryFirestore({
        'orders/order-1': {
          ...storedOrder(),
          cancelReason: 'timeout',
          latePaymentRefundedAt: HELD_AT,
        },
        'stores/store-1': { ownerId: 'seller-1' },
      });
      const orders = new OrdersQueryService(firestore as never);
      await orders.getOrderById('order-1', consumer);

      for (const requester of [
        { sub: 'seller-1', role: 'seller' as const },
        { sub: 'admin-1', role: 'admin' as const },
      ]) {
        const detail = await orders.getOrderById('order-1', requester);
        expect(detail['cancelReason']).toBe('timeout');
      }
      const stored = await firestore.doc('orders/order-1').get();
      expect(stored.data()).toMatchObject({ cancelReason: 'timeout' });
    });
  });

  it('관리자 상세는 배송 후 환불 메모와 처리자를 계속 볼 수 있다', async () => {
    const detail = await service().getOrderById('order-1', { sub: 'admin-1', role: 'admin' });

    expect(detail).toMatchObject({ postDeliveryRefund: internalRecord });
  });

  it('상품 줄이 없는 예전 주문도 상품 줄을 만들어 싣고 없는 칸은 만들지 않는다', async () => {
    const [order] = await service({
      storeId: 'store-1',
      userId: 'consumer-1',
      productId: 'product-1',
      productName: '시험 난',
      quantity: 1,
      totalAmount: 10000,
      status: 'DELIVERED',
      deliveryHold: null,
    }).getMyOrders('consumer-1');

    expect(order['orderItems']).toEqual([
      {
        productId: 'product-1',
        productName: '시험 난',
        productImageUrl: null,
        unitPrice: 10000,
        quantity: 1,
        subtotalAmount: 10000,
      },
    ]);
    expect(order).not.toHaveProperty('gift');
    expect(order).not.toHaveProperty('userId');
    expect(order['deliveryHold'] ?? null).toBeNull();
  });
});
