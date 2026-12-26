import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { OrderCapacityService } from '../orders/order-capacity.service';
import { PaymentFinalizationService } from '../payments/payment-finalization.service';
import { REFUND_NOTICE_REASONS } from './refund-notice-reasons';

// 고객이 요청하지 않은 환불도 고객에게 이유를 알린다. 취소 뒤 안내는 orders/cancel-refund-notice.spec.ts가 본다.

describe('늦은 결제 자동 환불 안내', () => {
  it('회차 한도가 없어 자동 환불한 결제는 고정 사유로 안내하고 접수 알림은 보내지 않는다', async () => {
    const memory = createInMemoryFirestore({
      'stores/store-1': { id: 'store-1', salesMode: 'round_direct', ownerId: 'seller-1' },
      'saleRounds/round-1': {
        id: 'round-1',
        storeId: 'store-1',
        status: 'OPEN',
        schedule: {
          orderOpenAt: '2026-07-14T00:00:00.000+09:00',
          orderCloseAt: '2099-07-20T00:00:00.000+09:00',
          timezone: 'Asia/Seoul',
        },
        deliveryRegion: { city: '이천시', enabled: true },
        limits: { maxDeliveryAddresses: 0, maxItemQuantity: 0 },
        counters: {
          reservedDeliveryAddresses: 0,
          reservedItemQuantity: 0,
          orderedDeliveryAddresses: 0,
          orderedItemQuantity: 0,
          heldOrderCount: 0,
        },
      },
      'saleRoundItems/round-item-1': {
        id: 'round-item-1',
        roundId: 'round-1',
        storeId: 'store-1',
        productId: 'product-1',
        productNameSnapshot: '미니 호접란',
        roundPrice: 50000,
        saleLimitQuantity: 20,
        reservedQuantity: 0,
        orderedQuantity: 0,
        status: 'ACTIVE',
      },
      'orders/order-late-1': {
        id: 'order-late-1',
        storeId: 'store-1',
        userId: 'user-1',
        status: 'CANCELLED',
        cancelReason: 'timeout',
        schemaVersion: 2,
        roundId: 'round-1',
        saleType: 'normal',
        totalAmount: 100000,
        deliveryAddress: { address: '경기도 이천시 중리천로 1', zipCode: '17373' },
        orderItems: [{ roundItemId: 'round-item-1', quantity: 2 }],
      },
    });
    const notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
    const finalization = new PaymentFinalizationService(
      memory.firestore as never,
      { refund: jest.fn().mockResolvedValue(undefined), getPayment: jest.fn() } as never,
      notifications as never,
      { log: jest.fn() } as never,
      new OrderCapacityService(memory.firestore as never),
      { createOrMergeIssue: jest.fn() } as never,
      { saveRecord: jest.fn().mockResolvedValue({}) } as never,
      { refundByOrderId: jest.fn() } as never,
    );
    const paymentData = {
      amount: { total: 100000 },
      status: 'PAID',
      method: { type: 'CARD' },
      transactionId: 'tx-late-1',
    } as never;

    await expect(
      finalization.finalizePaidOrder('order-late-1', paymentData),
    ).resolves.toMatchObject({
      reason: 'late_payment_refunded',
    });

    expect(notifications.sendToUser).toHaveBeenCalledTimes(1);
    expect(notifications.sendToUser).toHaveBeenCalledWith(
      'user-1',
      'ORDER_CANCELLED',
      { orderId: 'order-late-1', reason: REFUND_NOTICE_REASONS.LATE_PAYMENT },
      'order-late-1',
      'refund-notice:LATE_PAYMENT:order-late-1',
    );
  });
});
