import type { AdminWorkQueue } from '@greenhub/shared';
import { Logger } from '@nestjs/common';
import { createQueryFirestore, timestamp } from '../common/testing/query-firestore';
import { OperationsService } from '../operations/operations.service';
import { summarizeAdminSettlements } from './_lib/admin-settlements-query';
import {
  AdminWorkQueueService,
  isStoppedChargeRefund,
} from './admin-work-queue.service';
import { isStoppedCancellation } from '../payments/_lib/stalled-cancellation';

type Row = Record<string, any>;

const NOW = Date.parse('2026-12-24T03:00:00.000Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const PRIVATE_FIELDS = {
  buyerName: '김비밀',
  buyerPhone: '010-9999-8888',
  deliveryPhone: '010-7777-6666',
  deliveryAddress: { address: '비밀시 비밀로 1', addressDetail: '비밀 101호' },
  requestNote: '비밀 요청사항',
  gift: { recipientName: '이비밀', recipientPhone: '010-5555-4444' },
};

function order(fields: Row): Row {
  return {
    storeId: 'store-1',
    orderNumber: '20261224-000001',
    schemaVersion: 2,
    roundId: 'round-1',
    status: 'ACCEPTED',
    ...PRIVATE_FIELDS,
    ...fields,
  };
}

function setup(records: Record<string, Row>) {
  const memory = createQueryFirestore({
    'stores/store-1': { name: '디어 오키드', phone: '031-000-0000' },
    'stores/store-2': { name: '난플렉스' },
    ...records,
  });
  const operations = new OperationsService(memory.firestore as never, {} as never, {} as never);
  const service = new AdminWorkQueueService(memory.firestore as never, operations);
  return { ...memory, read: () => service.getWorkQueue(NOW) };
}

function ok<K extends keyof Omit<AdminWorkQueue, 'generatedAt'>>(queue: AdminWorkQueue, key: K) {
  const section = queue[key];
  if (section.status !== 'ok') throw new Error(`${key} 묶음을 읽지 못했다`);
  return section as Extract<AdminWorkQueue[K], { status: 'ok' }>;
}

describe('멈춘 취소 판정', () => {
  it.each([
    ['환불 실패', { status: 'REFUND_FAILED', updatedAt: ago(0) }, true],
    ['마무리 실패', { status: 'LOCAL_FAILED', updatedAt: ago(0) }, true],
    [
      '환불 중, 소유 기한 뒤 9분',
      { status: 'REFUNDING', refundClaim: { expiresAt: NOW - 9 * 60_000 } },
      false,
    ],
    [
      '환불 중, 소유 기한 뒤 10분',
      { status: 'REFUNDING', refundClaim: { expiresAt: NOW - 10 * 60_000 } },
      true,
    ],
    ['환불 중, 기한 없이 29분', { status: 'REFUNDING', updatedAt: ago(29) }, false],
    ['환불 중, 기한 없이 30분', { status: 'REFUNDING', updatedAt: ago(30) }, true],
    ['마무리 중 29분', { status: 'LOCAL_PENDING', updatedAt: ago(29) }, false],
    ['마무리 중 30분', { status: 'LOCAL_PENDING', updatedAt: ago(30) }, true],
    ['마무리 중, 시각을 읽을 수 없음', { status: 'LOCAL_PENDING' }, true],
    ['취소 완료', { status: 'COMPLETED', updatedAt: ago(90) }, false],
    ['취소 없음', null, false],
  ])('%s → %p', (_name, cancellation, expected) => {
    expect(isStoppedCancellation({ cancellation }, NOW)).toBe(expected);
  });

  it.each([
    ['사람에게 넘김(기한 비움)', 'PAID', { token: 't', expiresAt: null }, true],
    [
      '기한 뒤 9분(다음 10분 작업이 이어받음)',
      'PAID',
      { token: 't', expiresAt: NOW - 9 * 60_000 },
      false,
    ],
    ['기한 뒤 10분', 'PAID', { token: 't', expiresAt: NOW - 10 * 60_000 }, true],
    ['환불 완료', 'REFUNDED', { token: 't', expiresAt: null }, false],
    ['정상 결제', 'PAID', null, false],
  ])('재배송비 환불: %s → %p', (_name, status, refundClaim, expected) => {
    expect(isStoppedChargeRefund({ status, refundClaim }, NOW)).toBe(expected);
  });
});

describe('AdminWorkQueueService', () => {
  it('멈춘 취소·배송 후 환불·재배송비 환불을 오래된 순으로 주고 진행 중인 취소는 뺀다', async () => {
    const { read } = setup({
      'orders/failed': order({ cancellation: { status: 'REFUND_FAILED', updatedAt: ago(5) } }),
      'orders/delivered': order({
        orderNumber: '20261224-000002',
        status: 'DELIVERED',
        postDeliveryRefund: { memo: '비밀 메모' },
        cancellation: { status: 'LOCAL_FAILED', reason: '비밀 사유', updatedAt: ago(50) },
      }),
      'orders/legacy': order({
        orderNumber: undefined,
        schemaVersion: 1,
        roundId: null,
        cancellation: { status: 'REFUNDING', updatedAt: ago(40) },
      }),
      'orders/running': order({ cancellation: { status: 'REFUNDING', updatedAt: ago(1) } }),
      'orders/normal': order({}),
      'orders/charged': order({ orderNumber: '20261224-000003', status: 'CLOSED_UNDELIVERED' }),
      'orderCharges/c-1': {
        orderId: 'charged',
        storeId: 'store-2',
        status: 'PAID',
        refundClaim: { token: 't', expiresAt: null, updatedAt: timestamp(ago(20)) },
      },
      // 이미 주문 취소로 실린 주문의 재배송비는 줄을 늘리지 않는다.
      'orderCharges/c-2': {
        orderId: 'failed',
        storeId: 'store-1',
        status: 'PAID',
        refundClaim: { token: 't', expiresAt: null },
      },
    });

    const section = ok(await read(), 'stalledCancellations');

    expect(section).toMatchObject({ count: 4, more: false, capped: false });
    expect(section.items).toEqual([
      {
        kind: 'post_delivery_refund',
        orderId: 'delivered',
        orderNumber: '20261224-000002',
        storeId: 'store-1',
        storeName: '디어 오키드',
        orderStatus: 'DELIVERED',
        cancellationStatus: 'LOCAL_FAILED',
        stalledSince: ago(50),
      },
      expect.objectContaining({ kind: 'legacy_cancel', orderId: 'legacy', orderNumber: null }),
      {
        kind: 'redelivery_charge_refund',
        orderId: 'charged',
        orderNumber: '20261224-000003',
        storeId: 'store-2',
        storeName: '난플렉스',
        orderStatus: 'CLOSED_UNDELIVERED',
        cancellationStatus: null,
        stalledSince: ago(20),
      },
      expect.objectContaining({ kind: 'round_cancel', orderId: 'failed' }),
    ]);
  });

  it('멈춘 회차 취소와 원인 주문을 주고, 소유 기한이 남은 회차 취소는 뺀다', async () => {
    const round = (cancellation: Row) => ({
      storeId: 'store-1',
      name: '1월 26일 배송 회차',
      status: 'CLOSED',
      cancellation: { reason: '비밀 사유', failedOrderId: null, ...cancellation },
    });
    const { read } = setup({
      'orders/order-9': order({ orderNumber: '20261224-000009' }),
      'saleRounds/failed': round({
        status: 'LOCAL_FAILED',
        failedOrderId: 'order-9',
        updatedAt: ago(3),
      }),
      'saleRounds/expired': round({
        status: 'CANCELLING',
        leaseExpiresAt: ago(1),
        updatedAt: ago(6),
      }),
      'saleRounds/running': round({
        status: 'CANCELLING',
        leaseExpiresAt: ago(-4),
        updatedAt: ago(1),
      }),
      'saleRounds/done': round({ status: 'COMPLETED', updatedAt: ago(9) }),
    });

    const section = ok(await read(), 'stalledRounds');

    expect(section.count).toBe(2);
    expect(section.items).toEqual([
      expect.objectContaining({
        roundId: 'expired',
        cancellationStatus: 'CANCELLING',
        failedOrderId: null,
        failedOrderNumber: null,
      }),
      {
        roundId: 'failed',
        roundName: '1월 26일 배송 회차',
        storeId: 'store-1',
        storeName: '디어 오키드',
        roundStatus: 'CLOSED',
        cancellationStatus: 'LOCAL_FAILED',
        failedOrderId: 'order-9',
        failedOrderNumber: '20261224-000009',
        stalledSince: ago(3),
      },
    ]);
  });

  it('모든 가게의 열린 운영 기록을 긴급 → 주의 → 참고, 같은 중요도는 최근 순으로 준다', async () => {
    const issue = (id: string, severity: string, minutes: number, fields: Row = {}) => ({
      id,
      storeId: 'store-1',
      orderId: 'order-1',
      type: 'AUTO_REFUND_FAILED',
      severity,
      status: 'OPEN',
      title: '제목',
      message: '비밀 본문',
      createdAt: timestamp(ago(minutes)),
      updatedAt: timestamp(ago(minutes)),
      latestSnapshot: { phone: '010-9999-8888' },
      actions: [{ actorId: 'seller-1', failureReason: '비밀 실패' }],
      ...fields,
    });
    const { read } = setup({
      'operationIssues/a': issue('a', 'info', 1),
      'operationIssues/b': issue('b', 'warning', 2),
      'operationIssues/c': issue('c', 'critical', 30, { storeId: 'store-2', orderId: null }),
      'operationIssues/d': issue('d', 'critical', 10),
      'operationIssues/e': issue('e', 'critical', 0, { status: 'RESOLVED' }),
    });

    const section = ok(await read(), 'openIssues');

    expect(section.items.map((item) => item.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(section.items[1]).toEqual({
      id: 'c',
      storeId: 'store-2',
      storeName: '난플렉스',
      orderId: null,
      type: 'AUTO_REFUND_FAILED',
      severity: 'critical',
      createdAt: ago(30),
      updatedAt: ago(30),
    });
  });

  it('열린 기록이 훑기 상한을 넘어도 상한 밖의 긴급 기록을 맨 앞에 준다', async () => {
    const records: Record<string, Row> = {};
    for (let i = 0; i < 500; i += 1) {
      const id = `w-${String(i).padStart(3, '0')}`;
      records[`operationIssues/${id}`] = {
        id,
        storeId: 'store-1',
        severity: 'warning',
        status: 'OPEN',
      };
    }
    records['operationIssues/z'] = {
      id: 'z',
      storeId: 'store-1',
      severity: 'critical',
      status: 'OPEN',
    };

    const section = ok(await setup(records).read(), 'openIssues');

    expect(section).toMatchObject({ count: 501, more: true, capped: true });
    expect(section.items).toHaveLength(20);
    expect(section.items[0].id).toBe('z');
  });

  it('지급 대기는 정산 합계와 같은 값이고, 그중 결제사 취소·분쟁으로 막힌 금액을 따로 준다', async () => {
    const settlement = (status: string, netAmount: number) => ({
      storeId: 'store-1',
      status,
      netAmount,
      platformFee: 1_000,
      totalAmount: netAmount + 1_000,
      settledAt: timestamp(ago(60)),
    });
    const { read, firestore } = setup({
      'settlements/o-1': { ...settlement('confirmed', 30_000), orderId: 'o-1' },
      'settlements/o-2': { ...settlement('confirmed', 45_000), orderId: 'o-2' },
      'settlements/o-3': { ...settlement('pending', 70_000), orderId: 'o-3' },
      'settlements/o-4': { ...settlement('paid', 90_000), orderId: 'o-4' },
      'operationIssues/r-2': { orderId: 'o-2', type: 'PROVIDER_REVERSAL_DETECTED', status: 'OPEN' },
      'operationIssues/r-3': { orderId: 'o-3', type: 'PROVIDER_REVERSAL_DETECTED', status: 'OPEN' },
      'operationIssues/r-1': {
        orderId: 'o-1',
        type: 'PROVIDER_REVERSAL_DETECTED',
        status: 'RESOLVED',
      },
    });

    const payouts = ok(await read(), 'payouts');

    expect(payouts).toEqual({
      status: 'ok',
      payable: { count: 2, netAmount: 75_000 },
      held: { count: 1, netAmount: 45_000 },
      capped: false,
    });
    const summary = await summarizeAdminSettlements(firestore as never, {});
    expect(payouts.payable).toEqual(summary.payable);
    expect(payouts.held).toEqual(summary.held);
  });

  it('배송 보류는 오래된 순으로 시각·사유 코드·다음 배송 예정만 준다', async () => {
    const held = (hold: Row | null) => order({ status: 'DELIVERY_HELD', deliveryHold: hold });
    const { read } = setup({
      'orders/new': held({ heldAt: ago(10), reasonCode: 'WEATHER', nextDeliveryAt: ago(-600) }),
      'orders/old': held({
        heldAt: ago(100),
        reasonCode: '비밀 자유 입력',
        reasonMessage: '비밀 사유',
        nextDeliveryAt: '비밀 일정',
      }),
    });

    const section = ok(await read(), 'heldOrders');

    expect(section.items).toEqual([
      {
        orderId: 'old',
        orderNumber: '20261224-000001',
        storeId: 'store-1',
        storeName: '디어 오키드',
        heldAt: ago(100),
        reasonCode: null,
        nextDeliveryAt: null,
        redeliveryFeeState: null,
      },
      expect.objectContaining({ orderId: 'new', reasonCode: 'WEATHER', nextDeliveryAt: ago(-600) }),
    ]);
  });

  it('기사 승인 대기는 승인 표시가 없는 기사까지 세고 정지·승인·다른 역할은 뺀다', async () => {
    const user = (fields: Row) => ({ role: 'driver', createdAt: timestamp(ago(1)), ...fields });
    const { read } = setup({
      'users/a': user({ driverApproved: false }),
      'users/b': user({}),
      'users/c': user({ driverApproved: true }),
      'users/d': user({ driverApproved: false, suspended: true }),
      'users/e': user({ role: 'consumer' }),
    });

    expect(ok(await read(), 'pendingDrivers')).toEqual({ status: 'ok', count: 2, capped: false });
  });

  it('재배송비를 기다리며 준비 중으로 돌아온 주문도 배송 보류에 넣는다', async () => {
    const hold = {
      heldAt: ago(50),
      reasonCode: 'CUSTOMER_UNREACHABLE',
      customerResponsible: true,
      redeliveryFee: 5000,
      resolvedAt: null,
    };
    const { read } = setup({
      'orders/waiting': order({ status: 'PREPARING', deliveryHold: hold }),
      'orders/resolved': order({
        status: 'PREPARING',
        deliveryHold: { ...hold, resolvedAt: ago(1) },
      }),
      'orders/first': order({ status: 'PREPARING', deliveryHold: null }),
    });
    const section = ok(await read(), 'heldOrders');
    expect(section.count).toBe(1);
    expect(section.items[0]).toMatchObject({
      orderId: 'waiting',
      reasonCode: 'CUSTOMER_UNREACHABLE',
      redeliveryFeeState: 'WAITING',
    });
  });

  it('재배송비가 결제된 보류는 결제됨으로 구분한다', async () => {
    const heldAt = ago(50);
    const { read } = setup({
      'orders/paid': order({
        userId: 'user-1',
        status: 'DELIVERY_HELD',
        deliveryHold: {
          heldAt,
          reasonCode: 'CUSTOMER_UNREACHABLE',
          customerResponsible: true,
          redeliveryFee: 5000,
          resolvedAt: null,
        },
        redeliveryChargeId: 'charge-1',
        redeliveryChargeHoldAt: heldAt,
      }),
      'orderCharges/charge-1': {
        id: 'charge-1',
        orderId: 'paid',
        storeId: 'store-1',
        userId: 'user-1',
        type: 'REDELIVERY_FEE',
        customerResponsible: true,
        holdAt: heldAt,
        amount: 5000,
        portonePaymentId: 'order-charge-charge-1',
        status: 'PAID',
      },
    });

    const section = ok(await read(), 'heldOrders');

    expect(section.items).toEqual([
      expect.objectContaining({ orderId: 'paid', redeliveryFeeState: 'PAID' }),
    ]);
  });

  it('20줄을 넘으면 건수는 그대로 두고 more로 알린다', async () => {
    const records: Record<string, Row> = {};
    for (let i = 0; i < 21; i += 1) {
      records[`orders/o-${i}`] = order({
        status: 'DELIVERY_HELD',
        deliveryHold: { heldAt: ago(i + 1), reasonCode: 'OTHER' },
      });
    }

    const section = ok(await setup(records).read(), 'heldOrders');

    expect(section).toMatchObject({ count: 21, more: true, capped: false });
    expect(section.items).toHaveLength(20);
    expect(section.items[0].orderId).toBe('o-20');
  });

  it.each([
    ['orders:cancellation.status', 'stalledCancellations'],
    ['orderCharges:refundClaim.token', 'stalledCancellations'],
    ['saleRounds:cancellation.status', 'stalledRounds'],
    ['operationIssues:status', 'openIssues'],
    ['settlements:status', 'payouts'],
    ['orders:status', 'heldOrders'],
    ['users:role', 'pendingDrivers'],
  ] as const)('%s 조회가 실패하면 %s만 읽지 못함이고 나머지는 준다', async (target, failed) => {
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { read, fail } = setup({});
    fail(target, new Error('비밀 오류 본문'));

    const { generatedAt, ...sections } = await read();

    expect(generatedAt).toBe(new Date(NOW).toISOString());
    for (const [key, section] of Object.entries(sections)) {
      expect([key, section.status]).toEqual([key, key === failed ? 'unavailable' : 'ok']);
    }
    expect(sections[failed]).toEqual({ status: 'unavailable' });
    expect(JSON.stringify(errorLog.mock.calls)).toContain(`section=${failed}`);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('비밀');
    errorLog.mockRestore();
  });

  it('가게 이름을 읽지 못해도 줄은 준다', async () => {
    const errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { read, fail } = setup({
      'orders/o-1': order({ status: 'DELIVERY_HELD', deliveryHold: { heldAt: ago(1) } }),
    });
    fail('stores/store-1');

    const section = ok(await read(), 'heldOrders');

    expect(section.items).toEqual([expect.objectContaining({ orderId: 'o-1', storeName: null })]);
    errorLog.mockRestore();
  });

  it('이름·전화·주소·메모·자유 입력 사유를 응답에 싣지 않는다', async () => {
    const { read } = setup({
      'orders/a': order({
        status: 'DELIVERY_HELD',
        deliveryHold: { heldAt: ago(1), reasonCode: 'OTHER', reasonMessage: '비밀 사유' },
        cancelReason: '비밀 사유',
        cancellation: { status: 'LOCAL_FAILED', reason: '비밀 사유', updatedAt: ago(1) },
        postDeliveryRefund: { memo: '비밀 메모' },
      }),
      'saleRounds/r': {
        storeId: 'store-1',
        name: '회차',
        status: 'OPEN',
        cancellation: { status: 'LOCAL_FAILED', reason: '비밀 사유', failedOrderId: 'a' },
      },
      'operationIssues/i': {
        id: 'i',
        storeId: 'store-1',
        type: 'REDELIVERY_FAILED',
        severity: 'warning',
        status: 'OPEN',
        message: '비밀 본문',
        resolutionHistory: [{ memo: '비밀 메모' }],
      },
    });

    const queue = await read();

    expect(ok(queue, 'stalledCancellations').count).toBe(1);
    expect(ok(queue, 'stalledRounds').count).toBe(1);
    expect(ok(queue, 'openIssues').count).toBe(1);
    expect(ok(queue, 'heldOrders').count).toBe(1);
    expect(JSON.stringify(queue)).not.toMatch(/비밀|010-|031-/);
  });

  it('할 일이 없을 때 읽기는 묶음마다 한두 번이고, 복합 색인이 필요한 조회가 없다', async () => {
    const { read, queries, documentReads } = setup({});

    await read();

    expect(documentReads()).toBe(8);
    // 정렬이 붙은 조회는 이미 배포된 색인(settlements status+settledAt, users role+createdAt)만 쓴다.
    expect(
      queries
        .filter(({ order: field }) => field !== null)
        .map(({ collection, filters, order: field }) => [collection, filters[0][0], field]),
    ).toEqual(
      expect.arrayContaining([
        ['settlements', 'status', 'settledAt'],
        ['users', 'role', 'createdAt'],
      ]),
    );
    expect(queries.filter(({ order: field }) => field !== null)).toHaveLength(2);
    expect(queries.every(({ filters }) => filters.length === 1)).toBe(true);
  });
});
