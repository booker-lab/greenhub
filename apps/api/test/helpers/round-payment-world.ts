// 회차 주문의 결제·취소·재배송비를 실제 서비스끼리 이어 보는 시험 세계.
// 외부(PortOne·알림·텔레그램)만 가짜이고 Firestore는 OCC 하네스를 쓴다.
import { OperationIssueWriterService } from '../../src/operations/operation-issue-writer.service';
import { OperationsService } from '../../src/operations/operations.service';
import { OrderCapacityService } from '../../src/orders/order-capacity.service';
import { OrderChargesService } from '../../src/orders/order-charges.service';
import { resolveRedeliveryPaymentActionability } from '../../src/orders/redelivery-resume-gate';
import { PostDeliveryRefundService } from '../../src/orders/post-delivery-refund.service';
import { RoundOrderCreateService } from '../../src/orders/round-order-create.service';
import { RoundOrderLifecycleService } from '../../src/orders/round-order-lifecycle.service';
import { RoundWriteQueueService } from '../../src/orders/round-write-queue.service';
import { OrderChargePaymentService } from '../../src/payments/order-charge-payment.service';
import { PaymentFinalizationService } from '../../src/payments/payment-finalization.service';
import { PaymentRefundService } from '../../src/payments/payment-refund.service';
import { PaymentsService } from '../../src/payments/payments.service';
import { assertCancellationSucceeded, PortoneError } from '../../src/payments/portone.client';
import { SettlementsService } from '../../src/settlements/settlements.service';
import { createOccFirestore } from './firestore-occ-fake';

type Data = Record<string, any>;

export const ROUND_PRICE = 30000;
export const REDELIVERY_FEE = 5000;
// PortOne은 같은 멱등 키의 끝난 요청에 이 시간 동안 앞선 응답을 그대로 돌려준다.
const IDEMPOTENT_REPLY_MS = 3 * 60 * 60 * 1000;
export const HELD_AT = '2027-01-26T00:00:00.000Z';

export function customerFaultHold(heldAt: string, overrides: Data = {}): Data {
  return {
    heldAt,
    reasonCode: 'CUSTOMER_UNREACHABLE',
    reasonMessage: '연락이 닿지 않음',
    customerResponsible: true,
    redeliveryFee: REDELIVERY_FEE,
    nextContactAt: null,
    nextDeliveryAt: null,
    resolvedAt: null,
    ...overrides,
  };
}

/** @param options.config 결제 상점·채널 판정이 읽는 설정. 없으면 비운영이라 판정하지 않는다. */
export function createRoundPaymentWorld(options: { config?: Record<string, string> } = {}) {
  const config = { get: (key: string) => options.config?.[key] } as never;
  const occ = createOccFirestore();
  occ.seed('stores/s', { id: 's', salesMode: 'round_direct', ownerId: 'seller' });
  occ.seed('users/u', { id: 'u', name: '고객' });
  occ.seed('products/p', { id: 'p', storeId: 's' });
  occ.seed('saleRounds/r', {
    id: 'r',
    storeId: 's',
    status: 'OPEN',
    closeReason: null,
    cancellation: null,
    schedule: {
      orderOpenAt: '2026-01-01T00:00:00.000Z',
      orderCloseAt: '2099-01-01T00:00:00.000Z',
      timezone: 'Asia/Seoul',
    },
    deliveryRegion: { city: '이천시' },
    limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
    counters: {
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
      orderedDeliveryAddresses: 0,
      orderedItemQuantity: 0,
      heldOrderCount: 0,
    },
  });
  occ.seed('saleRoundItems/i', {
    id: 'i',
    roundId: 'r',
    storeId: 's',
    productId: 'p',
    productNameSnapshot: '난',
    productImageUrlSnapshot: null,
    roundPrice: ROUND_PRICE,
    saleLimitQuantity: 10,
    reservedQuantity: 0,
    orderedQuantity: 0,
    displayOrder: 0,
    status: 'ACTIVE',
  });

  // PortOne 쪽 결제 상태. 없으면 404 PAYMENT_NOT_FOUND다.
  const provider = new Map<string, string>();
  const amounts = new Map<string, number>();
  // 결제 ID별 PortOne 응답의 상점·통화·채널. 정하지 않으면 우리 상점의 LIVE 원화 결제다.
  const contexts = new Map<string, Data>();
  // 다음 새 취소 요청들의 cancellation.status. 비어 있으면 SUCCEEDED다. 같은 키의 재요청은 새 요청이 아니다.
  const cancellationStatuses: string[] = [];
  const cancellationReplies = new Map<string, { status: string; at: number }>();
  const portone = {
    getPayment: jest.fn(async (id: string) => {
      const status = provider.get(id);
      if (!status) throw new PortoneError(404, 'PAYMENT_NOT_FOUND', '없는 결제');
      return {
        id,
        status,
        amount: { total: amounts.get(id) ?? ROUND_PRICE },
        method: { type: 'CARD' },
        transactionId: `tx-${id}`,
        storeId: 'portone-store',
        currency: 'KRW',
        channel: { type: 'LIVE' },
        ...contexts.get(id),
      };
    }),
    refund: jest.fn(async (id: string, ...rest: unknown[]) => {
      const replyKey = `${id}:${String(rest[2])}`;
      const reply = cancellationReplies.get(replyKey);
      const replayed = reply && Date.now() - reply.at < IDEMPOTENT_REPLY_MS;
      const status = replayed ? reply.status : (cancellationStatuses.shift() ?? 'SUCCEEDED');
      if (!replayed) {
        cancellationReplies.set(replyKey, { status, at: Date.now() });
        if (status === 'SUCCEEDED') provider.set(id, 'CANCELLED');
      }
      assertCancellationSucceeded({ cancellation: { status } });
    }),
  };

  const firestore = occ.firestore as never;
  const opsAlerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const issueWriter = new OperationIssueWriterService(firestore, opsAlerts as never);
  const retention = { saveRecord: jest.fn().mockResolvedValue({}) } as never;
  const notifications = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  // 실제 알림 서비스처럼 이미 보낸 멱등 키로는 다시 보내지 않는다. 시험은 실제로 보낸 것만 본다.
  const sentKeys = new Set<unknown>();
  const deliver = {
    sendToUser: async (...args: unknown[]) => {
      const key = args[4];
      if (key && sentKeys.has(key)) return;
      await notifications.sendToUser(...args);
      sentKeys.add(key);
    },
  };
  // 실제로는 응답 뒤에 보내지만, 시험은 보낸 결과를 바로 보려고 끝날 때까지 기다린다.
  const notices = { dispatch: (_orderId: string, _label: string, task: () => Promise<void>) => task() };
  const capacity = new OrderCapacityService(firestore);
  // 실제 앱처럼 주문 만들기·결제 확정·취소가 같은 줄을 쓴다.
  const queue = new RoundWriteQueueService();
  const refunds = new PaymentRefundService(firestore, portone as never, issueWriter, retention);
  const chargePayments = new OrderChargePaymentService(
    firestore,
    portone as never,
    issueWriter,
    opsAlerts as never,
    config,
  );
  const payments = new PaymentsService(
    firestore,
    portone as never,
    new PaymentFinalizationService(
      firestore,
      portone as never,
      deliver as never,
      { log: jest.fn() } as never,
      capacity,
      issueWriter,
      retention,
      refunds,
      undefined,
      notices as never,
      queue,
      config,
    ),
    refunds,
    chargePayments,
    issueWriter,
  );
  const settlements = new SettlementsService(
    firestore,
    { get: () => undefined } as never,
    issueWriter,
  );
  const lifecycle = new RoundOrderLifecycleService(
    firestore,
    payments,
    settlements,
    capacity,
    undefined,
    deliver as never,
    notices as never,
    issueWriter,
    queue,
  );
  const create = new RoundOrderCreateService(firestore, capacity, retention, undefined, queue);
  const charges = new OrderChargesService(firestore, issueWriter);
  const postDeliveryRefunds = new PostDeliveryRefundService(
    firestore,
    payments,
    settlements,
    deliver as never,
  );
  const operations = new OperationsService(
    firestore,
    payments,
    deliver as never,
    issueWriter,
    lifecycle,
    postDeliveryRefunds,
  );

  const order = (orderId: string) => occ.getData(`orders/${orderId}`) as Data;
  const patchOrder = (orderId: string, patch: Data) =>
    occ.seed(`orders/${orderId}`, { ...order(orderId), ...patch });

  /** 같은 상품을 또 주문할 때는 `sameItemAgain`으로 같은 상품 확인을 건너뛴다(확인 칸이 없는 예전 앱과 같다). */
  async function placeOrder(
    attempt = 'attempt-0001',
    options: { sameItemAgain?: boolean; userId?: string; roundItemId?: string } = {},
  ): Promise<string> {
    const created = (await create.create('s', options.userId ?? 'u', {
      productId: 'p',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      deliveryAddress: { address: '경기도 이천시 중리천로 1', addressDetail: '1', zipCode: '1' },
      deliveryPhone: '010-1234-5678',
      roundId: 'r',
      roundItems: [{ roundItemId: options.roundItemId ?? 'i', quantity: 1 }],
      clientOrderRequestId: attempt,
      ...(options.sameItemAgain ? {} : { acknowledgedOrders: [] }),
    })) as Data;
    return created['orderId'] as string;
  }

  const webhook = (type: string, paymentId: string) =>
    payments.handleWebhook({ type, data: { paymentId, storeId: 'portone-store' } });

  /** 결제까지 끝난 주문. 접수 알림은 지워 이후 알림만 세게 한다. */
  async function placePaidOrder(): Promise<string> {
    const orderId = await placeOrder();
    provider.set(orderId, 'PAID');
    await webhook('Transaction.Paid', orderId);
    notifications.sendToUser.mockClear();
    return orderId;
  }

  /** 고객 책임으로 보류돼 재배송비를 기다리는 주문. */
  async function placeHeldOrder(): Promise<string> {
    const orderId = await placePaidOrder();
    patchOrder(orderId, { status: 'DELIVERY_HELD', deliveryHold: customerFaultHold(HELD_AT) });
    const round = occ.getData('saleRounds/r') as Data;
    occ.seed('saleRounds/r', { ...round, counters: { ...round['counters'], heldOrderCount: 1 } });
    return orderId;
  }

  /** 손님이 재배송비 결제 버튼을 누를 때 서버가 하는 일. */
  async function requestRedeliveryFee(orderId: string): Promise<Data> {
    const charge = (await charges.createRedeliveryFeeCharge({
      storeId: 's',
      orderId,
      requesterId: 'u',
      idempotencyKey: `redelivery:${orderId}:first`,
    })) as Data;
    amounts.set(charge['portonePaymentId'], REDELIVERY_FEE);
    return charge;
  }

  const redeliveryPayment = (orderId: string) => {
    const current = { ...order(orderId), id: orderId } as Data;
    const charge = occ.getData(`orderCharges/${current['redeliveryChargeId']}`);
    return resolveRedeliveryPaymentActionability({
      order: current,
      chargeExists: charge !== undefined,
      charge,
    });
  };

  const issues = (type?: string) =>
    occ
      .listData('operationIssues/')
      .filter((issue) => !type || issue['type'] === type) as Data[];

  return {
    occ,
    firestore,
    provider,
    amounts,
    contexts,
    cancellationStatuses,
    portone,
    payments,
    chargePayments,
    capacity,
    queue,
    settlements,
    lifecycle,
    charges,
    postDeliveryRefunds,
    operations,
    issueWriter,
    opsAlerts,
    notifications,
    order,
    patchOrder,
    placeOrder,
    placePaidOrder,
    placeHeldOrder,
    requestRedeliveryFee,
    redeliveryPayment,
    webhook,
    issues,
  };
}

export type RoundPaymentWorld = ReturnType<typeof createRoundPaymentWorld>;
