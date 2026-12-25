// 취소가 REFUNDING에 멈춘 주문을 10분 작업이 운영 기록으로 한 번만 알리는 계약.
// 실제 PaymentsService·OperationIssueWriterService를 연결하고 Firestore만 in-memory OCC fake를 쓴다.
// PortOne 호출이나 주문·결제·정산 문서 변경은 없다.

import { Logger } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { createRoundPaymentWorld } from '../../test/helpers/round-payment-world';
import { OperationIssueWriterService, operationIssueId } from '../operations/operation-issue-writer.service';
import {
  isStalledRefundingCancellation,
  ORDER_CANCELLATION_STALLED_TYPE,
  stalledCancellationIssueKey,
  stalledCancellationSnapshot,
} from './_lib/stalled-cancellation';
import { PaymentsService } from './payments.service';
import { PostDeliveryRefundService } from '../orders/post-delivery-refund.service';
import { RoundOrderLifecycleService } from '../orders/round-order-lifecycle.service';

type Data = Record<string, any>;
type Occ = ReturnType<typeof createOccFirestore>;

const NOW = Date.parse('2026-12-23T03:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const SECRET_TOKEN = 'raw-refund-token-do-not-store';
const SECRET_PROVIDER_KEY = 'ghr-payment-refund-do-not-store';
const SECRET_PII = {
  buyerName: '홍길동비밀',
  buyerPhone: '010-9876-5432',
  deliveryPhone: '010-1111-2222',
  deliveryAddress: { address: '경기도 이천시 비밀주소 1' },
  requestNote: '문 앞에 비밀 메모',
  cancellationMemo: '손님이 남긴 비밀 취소 메모',
};

function iso(ms: number) {
  return new Date(ms).toISOString();
}

/** Firestore가 돌려주는 Timestamp 모양. */
function firestoreTimestamp(ms: number) {
  return { toMillis: () => ms, toDate: () => new Date(ms) };
}

function makeWorld(occ: Occ = createOccFirestore()) {
  const opsAlerts = { enabled: true, send: jest.fn().mockResolvedValue(true) };
  const issueWriter = new OperationIssueWriterService(occ.firestore as never, opsAlerts as never);
  const portone = { getPayment: jest.fn(), refund: jest.fn() };
  const finalization = {
    resumeFinalizationRefund: jest.fn().mockResolvedValue({ reason: 'ok' }),
    resumeCancelledOrderRefund: jest.fn().mockResolvedValue({ attempted: false, reason: 'skipped' }),
    finalizePaidOrder: jest.fn(),
    cancelPendingOrder: jest.fn(),
  };
  const payments = new PaymentsService(
    occ.firestore as never,
    portone as never,
    finalization as never,
    {} as never,
    { isOrderChargePaymentId: () => false } as never,
    issueWriter,
  );
  return { occ, opsAlerts, issueWriter, portone, finalization, payments };
}

function seedPayment(occ: Occ, orderId: string, status = 'PAID', overrides: Data = {}) {
  occ.seed(`payments/${orderId}`, {
    id: orderId,
    orderId,
    storeId: 'store-1',
    userId: 'user-1',
    status,
    amount: 10000,
    // 환불 claim이 미래면 기존 취소 주문 환불 이어받기 조회에 걸리지 않는다. 원문 저장 금지 검사용 값.
    refundClaim: {
      token: 'payment-token-secret',
      owner: 'payment-refund',
      status: 'UNKNOWN',
      providerKey: SECRET_PROVIDER_KEY,
      expiresAt: NOW + HOUR,
    },
    refundReason: '비밀 환불 사유',
    updatedAt: new Date(NOW - 5 * MINUTE),
    ...overrides,
  });
}

function seedOrder(
  occ: Occ,
  orderId: string,
  order: Data,
  paymentStatus = 'PAID',
  paymentOverrides: Data = {},
) {
  occ.seed(`orders/${orderId}`, {
    id: orderId,
    storeId: 'store-1',
    userId: 'user-1',
    totalAmount: 10000,
    updatedAt: new Date(NOW - 5 * MINUTE),
    ...order,
  });
  seedPayment(occ, orderId, paymentStatus, paymentOverrides);
}

function legacyShape(overrides: Data = {}) {
  return {
    status: 'ACCEPTED',
    schemaVersion: 1,
    ...SECRET_PII,
    cancellation: {
      status: 'REFUNDING',
      reason: '관리자 강제 환불',
      memo: SECRET_PII.cancellationMemo,
      refundClaim: { token: SECRET_TOKEN, expiresAt: NOW - 11 * MINUTE },
      updatedAt: iso(NOW - 5 * MINUTE),
    },
    ...overrides,
  };
}

function roundShape(overrides: Data = {}) {
  return {
    status: 'ACCEPTED',
    schemaVersion: 2,
    roundId: 'round-1',
    ...SECRET_PII,
    cancellation: {
      status: 'REFUNDING',
      reason: '판매자 취소',
      memo: SECRET_PII.cancellationMemo,
      updatedAt: iso(NOW - 31 * MINUTE),
    },
    ...overrides,
  };
}

function postDeliveryShape(overrides: Data = {}) {
  return {
    status: 'DELIVERED',
    schemaVersion: 2,
    roundId: 'round-1',
    ...SECRET_PII,
    postDeliveryRefund: {
      reasonCode: 'QUALITY_DAMAGED',
      memo: '배송 후 환불 비밀 메모',
      actorRole: 'seller',
      actorId: 'seller-1',
      previousStatus: 'DELIVERED',
      amount: 10000,
      requestedAt: iso(NOW - 40 * MINUTE),
      completedAt: null,
    },
    cancellation: {
      status: 'REFUNDING',
      reason: '배송 후 환불(품질 이상)',
      updatedAt: iso(NOW - 31 * MINUTE),
    },
    ...overrides,
  };
}

function issues(occ: Occ): Data[] {
  return occ.listData('operationIssues/');
}

function issueForOrder(occ: Occ, orderId: string): Data | undefined {
  return issues(occ).find((issue) => issue['orderId'] === orderId);
}

describe('멈춘 REFUNDING 취소 판정 순수 함수', () => {
  it.each([
    ['REFUNDING이 아니면', { status: 'REFUND_FAILED' }, false],
    ['cancellation 없음', undefined, false],
    ['claim 만료 + 10분 경계 직전', { status: 'REFUNDING', refundClaim: { expiresAt: NOW - 10 * MINUTE + 1 }, updatedAt: iso(NOW) }, false],
    ['claim 만료 + 10분 경계', { status: 'REFUNDING', refundClaim: { expiresAt: NOW - 10 * MINUTE }, updatedAt: iso(NOW) }, true],
    ['claim 만료 전이라 아직', { status: 'REFUNDING', refundClaim: { expiresAt: NOW - 9 * MINUTE }, updatedAt: iso(NOW - 10 * HOUR) }, false],
    ['claim과 updatedAt이 둘 다 있어도 claim 기준', { status: 'REFUNDING', refundClaim: { expiresAt: NOW - 10 * MINUTE }, updatedAt: '읽을 수 없음' }, true],
    ['claim 없음 + updatedAt 30분 직전', { status: 'REFUNDING', updatedAt: iso(NOW - 30 * MINUTE + 1) }, false],
    ['claim 없음 + updatedAt 30분 경계', { status: 'REFUNDING', updatedAt: iso(NOW - 30 * MINUTE) }, true],
    ['claim 없음 + updatedAt 29분', { status: 'REFUNDING', updatedAt: iso(NOW - 29 * MINUTE) }, false],
    ['expiresAt이 문자열이면 updatedAt 기준', { status: 'REFUNDING', refundClaim: { expiresAt: String(NOW - 10 * HOUR) }, updatedAt: iso(NOW - 31 * MINUTE) }, true],
    ['expiresAt이 NaN이면 updatedAt 기준', { status: 'REFUNDING', refundClaim: { expiresAt: Number.NaN }, updatedAt: iso(NOW - 31 * MINUTE) }, true],
    ['updatedAt을 읽을 수 없으면 멈춘 것으로 본다', { status: 'REFUNDING', updatedAt: 'not-a-date' }, true],
    ['updatedAt이 없어도 멈춘 것으로 본다', { status: 'REFUNDING' }, true],
  ])('%s', (_label, cancellation, expected) => {
    const order = cancellation ? { status: 'ACCEPTED', cancellation } : { status: 'ACCEPTED' };
    expect(isStalledRefundingCancellation(order, NOW)).toBe(expected);
  });

  it('updatedAt이 미래면 아직 30분 지나지 않아 멈춘 것으로 보지 않는다', () => {
    expect(
      isStalledRefundingCancellation(
        { status: 'ACCEPTED', cancellation: { status: 'REFUNDING', updatedAt: iso(NOW + MINUTE) } },
        NOW,
      ),
    ).toBe(false);
  });
});

describe('안내한 방법이 멈춘 취소를 실제로 끝낸다', () => {
  const CHARGE_PATH = 'orderCharges/charge-1';

  function recoveryWorld(order: Data, paymentStatus: string) {
    const occ = createOccFirestore();
    seedOrder(occ, 'order-1', order, paymentStatus);
    occ.seed(CHARGE_PATH, { id: 'charge-1', orderId: 'order-1', status: 'PAID', amount: 3000 });
    const payments = {
      processRefundByOrderId: jest.fn(async () => {
        occ.updateOutsideTransaction('payments/order-1', {
          status: 'CANCELLED',
          refundedAt: new Date(NOW),
        });
        return 'handled';
      }),
      refundOrderChargesByOrderId: jest.fn(async () => {
        occ.updateOutsideTransaction(CHARGE_PATH, { status: 'REFUNDED' });
        return { unsettledCount: 0 };
      }),
    };
    const settlements = { cancelSettlement: jest.fn().mockResolvedValue({}) };
    const round = new RoundOrderLifecycleService(
      occ.firestore as never,
      payments as never,
      settlements as never,
      {} as never,
    );
    const postDelivery = new PostDeliveryRefundService(
      occ.firestore as never,
      payments as never,
      settlements as never,
    );
    return { occ, payments, round, postDelivery };
  }
  const roundRefund = {
    storeId: 'store-1',
    orderId: 'order-1',
    expectedStatus: 'ACCEPTED' as const,
    reason: '관리자 강제 환불',
  };
  const completed = { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } };

  it('회차 취소: 결제가 PAID면 관리자 환불 한 번으로 끝난다', async () => {
    const { occ, payments, round } = recoveryWorld(roundShape(), 'PAID');

    await round.cancelForRound(roundRefund);

    expect(payments.processRefundByOrderId).toHaveBeenCalledTimes(1);
    expect(occ.getData('orders/order-1')).toMatchObject(completed);
    expect(occ.getData(CHARGE_PATH)).toMatchObject({ status: 'REFUNDED' });
  });

  it('회차 취소: 본 결제만 환불된 채 멈췄어도 관리자 환불 한 번으로 재배송비까지 끝나고, 안내도 그렇게 말한다', async () => {
    const { occ, round } = recoveryWorld(roundShape(), 'CANCELLED');

    await round.cancelForRound(roundRefund);

    expect(occ.getData('orders/order-1')).toMatchObject(completed);
    expect(occ.getData(CHARGE_PATH)).toMatchObject({ status: 'REFUNDED' });

    const world = makeWorld();
    seedOrder(world.occ, 'order-1', roundShape(), 'CANCELLED');
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    await world.payments.reconcileCancelledOrderPayments();
    jest.restoreAllMocks();
    const message = String(issues(world.occ)[0]?.['message']);
    expect(message).toContain('PortOne에서 본 결제와 재배송비가 각각 환불됐는지 확인하세요');
    expect(message).toContain('본 결제가 이미 환불됐어도 남은 재배송비를 환불하고 취소를 끝냅니다');
    expect(message).toContain('실패하면 두 번까지 더 누르세요');
    expect(message).not.toContain('누르지 말고');
  });

  it.each(['PAID', 'CANCELLED'])('배송 후 환불: 결제 %s에서 관리자 요청으로 끝난다', async (status) => {
    const { occ, postDelivery } = recoveryWorld(postDeliveryShape(), status);

    await postDelivery.refund({
      storeId: 'store-1',
      orderId: 'order-1',
      actorRole: 'admin',
      actorId: 'admin-1',
      reasonCode: 'QUALITY_DAMAGED',
      memo: '이어서 처리',
    });

    expect(occ.getData('orders/order-1')).toMatchObject(completed);
    expect(occ.getData(CHARGE_PATH)).toMatchObject({ status: 'REFUNDED' });
  });
});

describe('REFUNDING에 멈춘 취소 운영 기록', () => {
  let now = NOW;

  beforeEach(() => {
    now = NOW;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['관리자 환불', legacyShape(), 'legacy_cancel'],
    ['판매자 취소', legacyShape({ status: 'CONFIRMED' }), 'legacy_cancel'],
    ['손님 취소', legacyShape({ status: 'RECRUITING', cancellation: { status: 'REFUNDING', reason: '소비자 취소', refundClaim: { token: SECRET_TOKEN, expiresAt: NOW - 11 * MINUTE }, updatedAt: iso(NOW - 5 * MINUTE) } }), 'legacy_cancel'],
    ['회차 취소', roundShape(), 'round_cancel'],
    ['배송 후 환불', postDeliveryShape(), 'post_delivery_refund'],
  ])('%s가 남긴 모양에서 critical 기록 하나를 남긴다', async (_label, order, path) => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-1', order);

    await world.payments.reconcileCancelledOrderPayments();

    const list = issues(world.occ);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      storeId: 'store-1',
      orderId: 'order-1',
      paymentId: 'order-1',
      type: ORDER_CANCELLATION_STALLED_TYPE,
      severity: 'critical',
      status: 'OPEN',
      latestSnapshot: stalledCancellationSnapshot(order, 'PAID'),
    });
    expect(list[0]?.['latestSnapshot']).toEqual({
      orderStatus: order.status,
      paymentStatus: 'PAID',
      cancellationPath: path,
      failureStage: 'cancellation_stalled',
    });
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
    for (const guide of ['PortOne에서', '관리자 주문 목록', '배송 후 환불', '기술 담당자']) {
      expect(list[0]?.['message']).toContain(guide);
    }
  });

  it('아직 진행 중이면 기록하지 않는다', async () => {
    const world = makeWorld();
    seedOrder(
      world.occ,
      'claim-running',
      legacyShape({
        cancellation: {
          status: 'REFUNDING',
          reason: '관리자 환불',
          refundClaim: { token: SECRET_TOKEN, expiresAt: NOW - 10 * MINUTE + 1 },
          updatedAt: iso(NOW - 10 * HOUR),
        },
      }),
    );
    seedOrder(
      world.occ,
      'updated-recent',
      roundShape({
        cancellation: { status: 'REFUNDING', reason: '판매자 취소', updatedAt: iso(NOW - 30 * MINUTE + 1) },
      }),
    );
    seedOrder(
      world.occ,
      'local-pending-recent',
      roundShape({
        cancellation: { status: 'LOCAL_PENDING', reason: '판매자 취소', updatedAt: iso(NOW - 30 * MINUTE + 1) },
      }),
    );
    seedOrder(
      world.occ,
      'completed',
      roundShape({
        status: 'CANCELLED',
        cancellation: { status: 'COMPLETED', reason: '판매자 취소', updatedAt: iso(NOW - 10 * HOUR) },
      }),
    );

    await world.payments.reconcileCancelledOrderPayments();

    expect(issues(world.occ)).toHaveLength(0);
    expect(world.opsAlerts.send).not.toHaveBeenCalled();
  });

  it.each([
    ['환불이 실패한 취소', 'REFUND_FAILED', 'PAID', 0],
    ['환불 뒤 마무리 전에 멈춘 취소', 'LOCAL_PENDING', 'CANCELLED', 30 * MINUTE],
    ['환불 뒤 마무리에 실패한 취소', 'LOCAL_FAILED', 'CANCELLED', 0],
  ])('%s도 한 번 기록하고 알린다', async (_label, status, paymentStatus, age) => {
    const world = makeWorld();
    seedOrder(
      world.occ,
      'order-1',
      roundShape({ cancellation: { status, reason: '판매자 취소', updatedAt: iso(NOW - age) } }),
      paymentStatus,
    );

    await world.payments.reconcileCancelledOrderPayments();
    await world.payments.reconcileCancelledOrderPayments();

    expect(issues(world.occ)).toEqual([
      expect.objectContaining({
        type: ORDER_CANCELLATION_STALLED_TYPE,
        orderId: 'order-1',
        severity: 'critical',
        title: '주문 취소가 끝나지 않음',
        latestSnapshot: expect.objectContaining({ orderStatus: 'ACCEPTED', paymentStatus }),
      }),
    ]);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
    expect(world.portone.getPayment).not.toHaveBeenCalled();
    expect(world.portone.refund).not.toHaveBeenCalled();
  });

  it('10분 작업을 여러 번 돌려도 기록 하나와 알림 한 번만 남기고 기록을 다시 쓰지 않는다', async () => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-1', roundShape());

    await world.payments.reconcileCancelledOrderPayments();
    const [first] = issues(world.occ);
    expect(first).toBeDefined();
    const issuePath = `operationIssues/${first['id']}`;
    const version = world.occ.getVersion(issuePath);

    for (const offset of [10, 20, 30]) {
      now = NOW + offset * MINUTE;
      await world.payments.reconcileCancelledOrderPayments();
    }

    expect(issues(world.occ)).toHaveLength(1);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
    expect(world.occ.getVersion(issuePath)).toBe(version);
    expect(world.occ.getData(issuePath)?.['updatedAt']).toEqual(first['updatedAt']);
  });

  it('사람이 닫은 기록은 다음 실행에서 다시 열지 않고 건드리지 않는다', async () => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-1', legacyShape());

    await world.payments.reconcileCancelledOrderPayments();
    const [first] = issues(world.occ);
    const issuePath = `operationIssues/${first['id']}`;
    world.occ.updateOutsideTransaction(issuePath, {
      status: 'RESOLVED',
      resolvedAt: new Date(NOW),
      updatedAt: new Date(NOW),
    });
    const closedVersion = world.occ.getVersion(issuePath);

    now = NOW + 10 * MINUTE;
    await world.payments.reconcileCancelledOrderPayments();

    expect(world.occ.getData(issuePath)).toMatchObject({ status: 'RESOLVED' });
    expect(world.occ.getVersion(issuePath)).toBe(closedVersion);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
  });

  it('새 시도가 또 멈추면 새 기록이 생긴다', async () => {
    const world = makeWorld();
    seedOrder(world.occ, 'legacy', legacyShape());
    seedOrder(world.occ, 'round', roundShape());

    await world.payments.reconcileCancelledOrderPayments();
    expect(issues(world.occ)).toHaveLength(2);

    world.occ.updateOutsideTransaction('orders/legacy', {
      cancellation: {
        status: 'REFUNDING',
        reason: '관리자 강제 환불',
        refundClaim: { token: 'second-attempt-token', expiresAt: NOW - 11 * MINUTE },
        updatedAt: iso(NOW - 5 * MINUTE),
      },
    });
    world.occ.updateOutsideTransaction('orders/round', {
      cancellation: {
        status: 'REFUNDING',
        reason: '판매자 취소',
        updatedAt: iso(NOW - 32 * MINUTE),
      },
    });

    now = NOW + 10 * MINUTE;
    await world.payments.reconcileCancelledOrderPayments();

    expect(issues(world.occ)).toHaveLength(4);
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(4);
    expect(new Set(issues(world.occ).map((issue) => issue['idempotencyKey'])).size).toBe(4);
  });

  it.each([
    ['문자열', (ms: number) => iso(ms)],
    ['Timestamp', (ms: number) => firestoreTimestamp(ms)],
  ])('마지막 기록 시각이 %s이어도 다른 시도로 구분한다', async (_label, at) => {
    const world = makeWorld();
    const stop = (ms: number) => ({
      cancellation: { status: 'REFUND_FAILED', reason: '판매자 취소', updatedAt: at(ms) },
    });
    seedOrder(world.occ, 'order-1', roundShape(stop(NOW - 2 * HOUR)));
    await world.payments.reconcileCancelledOrderPayments();
    await world.payments.reconcileCancelledOrderPayments();
    expect(issues(world.occ)).toHaveLength(1);

    world.occ.updateOutsideTransaction('orders/order-1', stop(NOW - HOUR));
    await world.payments.reconcileCancelledOrderPayments();

    expect(issues(world.occ)).toHaveLength(2);
    for (const issue of issues(world.occ)) {
      expect(issue['idempotencyKey']).not.toContain('unknown');
    }
  });

  it('자동 재시도가 또 실패해도 같은 취소면 기록을 새로 만들지 않는다', async () => {
    const world = createRoundPaymentWorld();
    const orderId = await world.placeOrder();
    await world.lifecycle.cancelByConsumer({ storeId: 's', orderId, userId: 'u' });
    world.provider.set(orderId, 'PAID');
    world.portone.refund.mockRejectedValue(new Error('timeout'));

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(world.webhook('Transaction.Paid', orderId)).rejects.toThrow('timeout');
      now += MINUTE;
      await world.payments.reconcileCancelledOrderPayments().catch(() => undefined);
    }

    expect(world.order(orderId)['cancellation']).toMatchObject({
      status: 'REFUND_FAILED',
      autoRefundFailures: 3,
    });
    expect(world.issues(ORDER_CANCELLATION_STALLED_TYPE)).toHaveLength(1);
  });

  describe('취소가 끝난 뒤', () => {
    const completed = {
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED', reason: '판매자 취소', updatedAt: iso(NOW) },
    };

    async function openedIssue(order: Data = roundShape()) {
      const world = makeWorld();
      seedOrder(world.occ, 'order-1', order);
      await world.payments.reconcileCancelledOrderPayments();
      const issuePath = `operationIssues/${issues(world.occ)[0]['id']}`;
      world.opsAlerts.send.mockClear();
      return { world, issuePath };
    }

    it('열린 기록을 까닭과 함께 저절로 닫고 알리지 않는다', async () => {
      const { world, issuePath } = await openedIssue();
      world.occ.updateOutsideTransaction('orders/order-1', completed);

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.occ.getData(issuePath)).toMatchObject({
        status: 'RESOLVED',
        resolvedAt: expect.anything(),
        resolution: { method: 'AUTO', reason: expect.stringContaining('취소가 끝') },
      });
      expect(world.opsAlerts.send).not.toHaveBeenCalled();

      const version = world.occ.getVersion(issuePath);
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.occ.getVersion(issuePath)).toBe(version);
    });

    it('아직 끝나지 않았거나 다른 종류의 기록이면 닫지 않는다', async () => {
      const { world, issuePath } = await openedIssue();
      world.occ.seed('operationIssues/other', {
        id: 'other',
        orderId: 'order-2',
        type: 'AUTO_REFUND_FAILED',
        status: 'OPEN',
      });
      world.occ.seed('orders/order-2', { id: 'order-2', storeId: 'store-1', ...completed });

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.occ.getData(issuePath)).toMatchObject({ status: 'OPEN' });
      expect(world.occ.getData('operationIssues/other')).toMatchObject({ status: 'OPEN' });
    });

    it('정산 취소가 남았으면 닫지 않고, 정산까지 끝나면 닫는다', async () => {
      const { world, issuePath } = await openedIssue(postDeliveryShape());
      world.occ.updateOutsideTransaction('orders/order-1', completed);
      world.occ.seed('settlements/order-1', { id: 'order-1', status: 'pending' });

      await world.payments.reconcileCancelledOrderPayments();
      expect(world.occ.getData(issuePath)).toMatchObject({ status: 'OPEN' });

      world.occ.updateOutsideTransaction('settlements/order-1', { status: 'cancelled' });
      await world.payments.reconcileCancelledOrderPayments();
      expect(world.occ.getData(issuePath)).toMatchObject({ status: 'RESOLVED' });
    });

    it('닫기 직전에 사람이 닫았으면 그 기록을 덮지 않는다', async () => {
      const { world, issuePath } = await openedIssue();
      world.occ.updateOutsideTransaction('orders/order-1', completed);
      const manual = { status: 'RESOLVED', resolution: { method: 'MANUAL', memo: '확인함' } };
      world.occ.setBeforeCommit(() => world.occ.updateOutsideTransaction(issuePath, manual));

      await world.payments.reconcileCancelledOrderPayments();

      expect(world.occ.getData(issuePath)).toMatchObject(manual);
    });
  });

  const finished = {
    status: 'CANCELLED',
    cancellation: { status: 'COMPLETED', reason: '판매자 취소', updatedAt: iso(NOW) },
  };

  it.each([
    ['기록 트랜잭션이 시작되기 직전', 'setBeforeAttempt'],
    ['기록을 커밋하기 직전', 'setBeforeCommit'],
  ] as const)('%s에 취소가 끝나면 기록도 알림도 남기지 않는다', async (_label, hook) => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-1', roundShape());
    const finish = jest.fn(() => world.occ.updateOutsideTransaction('orders/order-1', finished));
    world.occ[hook](finish);

    await world.payments.reconcileCancelledOrderPayments();

    expect(finish).toHaveBeenCalledTimes(1);
    expect(issues(world.occ)).toHaveLength(0);
    expect(world.opsAlerts.send).not.toHaveBeenCalled();
  });

  it('기록 직전에 다른 시도로 바뀌었으면 기록하지 않는다', async () => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-1', legacyShape());
    const restart = jest.fn(() =>
      world.occ.updateOutsideTransaction('orders/order-1', {
        cancellation: {
          status: 'REFUNDING',
          reason: '관리자 강제 환불',
          refundClaim: { token: 'newer-token', expiresAt: NOW - 11 * MINUTE },
          updatedAt: iso(NOW - 5 * MINUTE),
        },
      }),
    );
    world.occ.setBeforeAttempt(restart);

    await world.payments.reconcileCancelledOrderPayments();

    expect(restart).toHaveBeenCalledTimes(1);
    expect(issues(world.occ)).toHaveLength(0);
  });

  it('두 서버가 동시에 실행해도 기록을 한 번만 쓰고 알림도 한 번이다', async () => {
    const world = makeWorld();
    const other = makeWorld(world.occ);
    seedOrder(world.occ, 'order-1', roundShape());

    await Promise.all([
      world.payments.reconcileCancelledOrderPayments(),
      other.payments.reconcileCancelledOrderPayments(),
    ]);

    const [issue] = issues(world.occ);
    expect(world.occ.getVersion(`operationIssues/${String(issue?.['id'])}`)).toBe(1);
    expect(
      world.opsAlerts.send.mock.calls.length + other.opsAlerts.send.mock.calls.length,
    ).toBe(1);
  });

  it('한 건 기록 실패가 나머지 건을 막지 않는다', async () => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-fail', roundShape());
    seedOrder(world.occ, 'order-ok', legacyShape());
    const original = world.issueWriter.createOrMergeIssue.bind(world.issueWriter);
    jest
      .spyOn(world.issueWriter, 'createOrMergeIssue')
      .mockImplementation(async (input, transaction, options) => {
        if (input['orderId'] === 'order-fail') throw new Error('write failed');
        return original(input, transaction, options);
      });

    await expect(world.payments.reconcileCancelledOrderPayments()).resolves.toBeUndefined();

    expect(issueForOrder(world.occ, 'order-ok')).toBeDefined();
    expect(issueForOrder(world.occ, 'order-fail')).toBeUndefined();
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(1);
  });

  it('이미 있는 기록인지 조회하다 한 건이 실패해도 나머지 건은 남긴다', async () => {
    const world = makeWorld();
    const failing = roundShape();
    seedOrder(world.occ, 'order-fail', failing);
    seedOrder(world.occ, 'order-ok', legacyShape());
    const failingPath = `operationIssues/${operationIssueId(
      stalledCancellationIssueKey('order-fail', failing),
    )}`;
    const originalDoc = world.occ.firestore.doc.bind(world.occ.firestore);
    jest.spyOn(world.occ.firestore, 'doc').mockImplementation((path: string) => {
      const ref = originalDoc(path) as Data;
      if (path === failingPath) ref['get'] = () => Promise.reject(new Error('read failed'));
      return ref as never;
    });

    await expect(world.payments.reconcileCancelledOrderPayments()).resolves.toBeUndefined();

    expect(issueForOrder(world.occ, 'order-ok')).toBeDefined();
    expect(issueForOrder(world.occ, 'order-fail')).toBeUndefined();
  });

  it('앞 단계가 실패해도 실행되고 이 단계가 실패해도 앞뒤 단계를 막지 않는다', async () => {
    const world = makeWorld();
    const calls: string[] = [];
    const replace = (name: string, run: () => Promise<void>) => {
      jest.spyOn(world.payments as any, name).mockImplementation(run);
    };

    replace('runResumeFinalizationRefunds', async () => {
      calls.push('finalization');
      throw new Error('finalization failed');
    });
    replace('runResumeCancelledOrderRefunds', async () => {
      calls.push('cancelled');
    });
    replace('runReportStalledCancellations', async () => {
      calls.push('stalled');
    });
    replace('runReconcileCancelledOrderPayments', async () => {
      calls.push('late');
    });

    await expect(world.payments.reconcileCancelledOrderPayments()).rejects.toThrow(
      'finalization failed',
    );
    expect(calls).toEqual(['finalization', 'cancelled', 'stalled', 'late']);

    jest.restoreAllMocks();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    calls.length = 0;
    replace('runResumeFinalizationRefunds', async () => {
      calls.push('finalization');
    });
    replace('runResumeCancelledOrderRefunds', async () => {
      calls.push('cancelled');
    });
    replace('runReportStalledCancellations', async () => {
      calls.push('stalled');
      throw new Error('stalled failed');
    });
    replace('runReconcileCancelledOrderPayments', async () => {
      calls.push('late');
    });

    await expect(world.payments.reconcileCancelledOrderPayments()).rejects.toThrow(
      'stalled failed',
    );
    expect(calls).toEqual(['finalization', 'cancelled', 'stalled', 'late']);
  });

  it('여러 단계가 실패하면 첫 오류를 던지고, 모든 단계의 오류를 메시지 원문 없이 로그로 남긴다', async () => {
    const world = makeWorld();
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest
      .spyOn(world.payments as any, 'runResumeFinalizationRefunds')
      .mockRejectedValue(new Error('첫 오류 010-1234-5678'));
    jest
      .spyOn(world.payments as any, 'runReconcileCancelledOrderPayments')
      .mockRejectedValue(Object.assign(new TypeError('뒤 오류 홍길동'), { code: 14 }));

    await expect(world.payments.reconcileCancelledOrderPayments()).rejects.toThrow('첫 오류');

    expect(logged.mock.calls.map(([line]) => String(line))).toEqual([
      '[LatePaymentScheduler] 단계 실패 stage=확정 환불 이어받기 error=Error',
      '[LatePaymentScheduler] 단계 실패 stage=늦은 결제 확인 error=TypeError code=14',
    ]);
  });

  it('새 단계가 실패해도 늦은 결제 확인 단계는 실행된다', async () => {
    const world = makeWorld();
    seedOrder(
      world.occ,
      'late-order',
      {
        status: 'CANCELLED',
        cancelReason: 'timeout',
        updatedAt: new Date(NOW - 20 * MINUTE),
      },
      'PAID',
    );
    world.portone.getPayment.mockResolvedValue({ status: 'READY' });
    jest
      .spyOn(world.payments as any, 'runReportStalledCancellations')
      .mockRejectedValue(new Error('stalled stage failed'));

    await expect(world.payments.reconcileCancelledOrderPayments()).rejects.toThrow(
      'stalled stage failed',
    );

    expect(world.portone.getPayment).toHaveBeenCalledWith('late-order');
  });

  it('주문·결제·정산 문서를 바꾸지 않고 PortOne에 요청하지 않는다', async () => {
    const world = makeWorld();
    const order = roundShape();
    seedOrder(world.occ, 'order-1', order);
    world.occ.seed('settlements/order-1', {
      id: 'order-1',
      orderId: 'order-1',
      status: 'pending',
      amount: 10000,
      updatedAt: new Date(NOW - HOUR),
    });
    const before = {
      order: structuredClone(world.occ.getData('orders/order-1')),
      payment: structuredClone(world.occ.getData('payments/order-1')),
      settlement: structuredClone(world.occ.getData('settlements/order-1')),
    };

    await world.payments.reconcileCancelledOrderPayments();

    expect(issues(world.occ)).toHaveLength(1);
    expect(world.occ.getData('orders/order-1')).toEqual(before.order);
    expect(world.occ.getData('payments/order-1')).toEqual(before.payment);
    expect(world.occ.getData('settlements/order-1')).toEqual(before.settlement);
    expect(world.portone.getPayment).not.toHaveBeenCalled();
    expect(world.portone.refund).not.toHaveBeenCalled();
    expect(world.finalization.resumeFinalizationRefund).not.toHaveBeenCalled();
    expect(world.finalization.resumeCancelledOrderRefund).not.toHaveBeenCalled();
    expect(world.finalization.finalizePaidOrder).not.toHaveBeenCalled();
    expect(world.finalization.cancelPendingOrder).not.toHaveBeenCalled();
  });

  it('개인정보·취소 메모·토큰·환불 키를 기록과 알림에 남기지 않는다', async () => {
    const world = makeWorld();
    seedOrder(world.occ, 'order-1', legacyShape());

    await world.payments.reconcileCancelledOrderPayments();

    const [issue] = issues(world.occ);
    expect(issue).toBeDefined();
    const stored = JSON.stringify(issue);
    const alerted = JSON.stringify(world.opsAlerts.send.mock.calls);
    for (const text of [stored, alerted]) {
      expect(text).not.toContain(SECRET_TOKEN);
      expect(text).not.toContain(SECRET_PROVIDER_KEY);
      expect(text).not.toContain(SECRET_PII.buyerName);
      expect(text).not.toContain(SECRET_PII.buyerPhone);
      expect(text).not.toContain(SECRET_PII.deliveryPhone);
      expect(text).not.toContain(SECRET_PII.deliveryAddress.address);
      expect(text).not.toContain(SECRET_PII.requestNote);
      expect(text).not.toContain(SECRET_PII.cancellationMemo);
      expect(text).not.toContain('비밀 환불 사유');
    }
    expect(issue?.['idempotencyKey']).toBe(
      stalledCancellationIssueKey('order-1', legacyShape()),
    );
    expect(issue?.['idempotencyKey']).not.toContain(SECRET_TOKEN);
  });

  it('한 실행에 50건만 처리하고, 이미 기록이 있는 건은 자리를 차지하지 않는다', async () => {
    const world = makeWorld();
    for (let i = 0; i < 60; i += 1) {
      const id = `order-${String(i).padStart(2, '0')}`;
      seedOrder(
        world.occ,
        id,
        roundShape({
          cancellation: {
            status: 'REFUNDING',
            reason: '판매자 취소',
            updatedAt: iso(NOW - (100 - i) * MINUTE),
          },
        }),
      );
    }
    // 가장 오래 멈춘 5건은 이미 닫힌 기록이 있다. 새 50건이 이 5건 때문에 밀리면 안 된다.
    const existingPaths: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const id = `order-${String(i).padStart(2, '0')}`;
      const data = world.occ.getData(`orders/${id}`) as Data;
      const key = stalledCancellationIssueKey(id, data);
      const issueId = operationIssueId(key);
      const path = `operationIssues/${issueId}`;
      world.occ.seed(path, {
        id: issueId,
        storeId: 'store-1',
        orderId: id,
        paymentId: id,
        type: ORDER_CANCELLATION_STALLED_TYPE,
        severity: 'critical',
        status: 'RESOLVED',
        idempotencyKey: key,
        latestSnapshot: {},
        actions: [],
        createdAt: new Date(NOW - HOUR),
        updatedAt: new Date(NOW - HOUR),
        resolvedAt: new Date(NOW - HOUR),
      });
      existingPaths.push(path);
    }
    const versions = existingPaths.map((path) => world.occ.getVersion(path));

    await world.payments.reconcileCancelledOrderPayments();

    const created = issues(world.occ).filter((issue) => issue['status'] === 'OPEN');
    expect(created).toHaveLength(50);
    const createdOrderIds = new Set(created.map((issue) => issue['orderId']));
    for (let i = 5; i < 55; i += 1) {
      expect(createdOrderIds.has(`order-${String(i).padStart(2, '0')}`)).toBe(true);
    }
    for (let i = 55; i < 60; i += 1) {
      expect(createdOrderIds.has(`order-${String(i).padStart(2, '0')}`)).toBe(false);
    }
    existingPaths.forEach((path, i) => {
      expect(world.occ.getVersion(path)).toBe(versions[i]);
      expect(world.occ.getData(path)).toMatchObject({ status: 'RESOLVED' });
    });
    expect(world.opsAlerts.send).toHaveBeenCalledTimes(50);
  });

  it('가장 오래 멈춘 것부터 처리한다', async () => {
    const world = makeWorld();
    const order = (updatedAt: string) =>
      roundShape({
        cancellation: { status: 'REFUNDING', reason: '판매자 취소', updatedAt },
      });
    seedOrder(world.occ, 'middle', order(iso(NOW - 60 * MINUTE)));
    seedOrder(world.occ, 'newest', order(iso(NOW - 35 * MINUTE)));
    seedOrder(world.occ, 'oldest', order(iso(NOW - 120 * MINUTE)));
    const seen: string[] = [];
    const original = world.issueWriter.createOrMergeIssue.bind(world.issueWriter);
    jest
      .spyOn(world.issueWriter, 'createOrMergeIssue')
      .mockImplementation(async (input, transaction, options) => {
        seen.push(String(input['orderId']));
        return original(input, transaction, options);
      });

    await world.payments.reconcileCancelledOrderPayments();

    expect(seen).toEqual(['oldest', 'middle', 'newest']);
  });
});
