import { Logger } from '@nestjs/common';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { toAdminOrderRow } from '../admin/admin-lists';
import { projectDriverOrder } from '../orders/driver-order-read-model';
import { projectRoundPackingRow } from '../orders/round-packing-read-model';
import { projectSellerOrder } from '../orders/seller-order-read-model';
import { RetentionService } from './retention.service';

type Data = Record<string, any>;

const NOW = new Date('2027-05-01T18:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
const OLD = daysAgo(120);
const NOTE = '받는 분 김그린 010-3333-3333, 공동현관 #1234';

function order(overrides: Data = {}): Data {
  return {
    storeId: 'store-1',
    userId: 'user-1',
    roundId: 'round-1',
    schemaVersion: 2,
    status: 'DELIVERED',
    requestNote: NOTE,
    packageLabel: '개업 축하',
    deliveryAddress: { address: '경기도 이천시', addressDetail: '101호', zipCode: '17300' },
    createdAt: daysAgo(125),
    deliveredAt: OLD,
    updatedAt: OLD,
    ...overrides,
  };
}

const cancelled = (overrides: Data = {}) =>
  order({
    status: 'CANCELLED',
    deliveredAt: undefined,
    cancellation: { status: 'COMPLETED', completedAt: OLD.toISOString() },
    ...overrides,
  });

const closed = (overrides: Data = {}) =>
  order({
    status: 'CLOSED_UNDELIVERED',
    deliveredAt: undefined,
    customerFaultClosure: { closedAt: OLD.toISOString() },
    ...overrides,
  });

function setup(initial: Record<string, Data>) {
  const memory = createInMemoryFirestore(initial);
  const service = new RetentionService(memory.firestore as never, { deleteObject: jest.fn() }, {
    createOrMergeIssue: jest.fn(),
  } as never);
  return { ...memory, service, note: (id: string) => memory.read(`orders/${id}`)?.['requestNote'] };
}

const run = (service: RetentionService, now = NOW) => service.clearExpiredRequestNotes({ now });

describe('배송 요청사항 90일 정리', () => {
  let logs: string[];

  beforeEach(() => {
    logs = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((message: unknown) => {
        logs.push(String(message));
      });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('지운다', () => {
    it.each([
      ['배송 완료', order()],
      ['후기 작성', order({ status: 'REVIEWED' })],
      ['픽업 완료', order({ status: 'PICKED_UP', deliveredAt: undefined })],
      ['취소 완료', cancelled()],
      ['취소 기록 없이 닫힌 결제 대기 주문', cancelled({ cancellation: undefined })],
      ['미배송 종결', closed()],
      [
        '끝난 배송 후 환불',
        cancelled({
          deliveredAt: daysAgo(125),
          postDeliveryRefund: { completedAt: OLD.toISOString() },
        }),
      ],
      ['끝난 확정 환불', cancelled({ finalizationRefund: { status: 'REFUNDED' } })],
      ['배송 완료 시각 칸이 없던 때의 주문', order({ deliveredAt: undefined })],
    ])('%s 뒤 90일이 지나면 요청사항만 지우고 다른 칸은 그대로 둔다', async (_label, data) => {
      const { service, read } = setup({ 'orders/o1': data });
      const before = read('orders/o1');

      await expect(run(service)).resolves.toEqual({
        scannedCount: 1,
        clearedCount: 1,
        blockedCount: 0,
        unreadableCount: 0,
        failedCount: 0,
      });

      expect(read('orders/o1')).toEqual({ ...before, requestNote: null });
    });

    it('후기를 늦게 써도 배송 완료 시각에서 센다', async () => {
      const { service, note } = setup({
        'orders/o1': order({ status: 'REVIEWED', updatedAt: daysAgo(1) }),
      });
      await run(service);
      expect(note('o1')).toBeNull();
    });

    it('결제가 정상으로 남은 배송 완료 주문과 재배송비를 낸 주문을 지운다', async () => {
      const { service, note } = setup({
        'orders/o1': order(),
        'payments/o1': { status: 'PAID', refundedAt: null, refundClaim: null },
        'orderCharges/c1': { orderId: 'o1', status: 'PAID' },
        'legalOrderRecords/o1:contract': { orderId: 'o1' },
      });
      await run(service);
      expect(note('o1')).toBeNull();
    });

    it('정확히 90일이 된 주문은 지우고 1ms 모자란 주문은 남긴다', async () => {
      const boundary = daysAgo(90);
      const { service, note } = setup({
        'orders/due': order({ deliveredAt: boundary }),
        'orders/early': order({ deliveredAt: new Date(boundary.getTime() + 1) }),
      });
      await run(service);
      expect(note('due')).toBeNull();
      expect(note('early')).toBe(NOTE);
    });

    it('며칠 쉰 뒤에도 밀린 주문을 한 번에 지우고, 다시 돌려도 지운 주문을 읽지 않는다', async () => {
      const { service, note } = setup({
        'orders/o1': order({ deliveredAt: daysAgo(91) }),
        'orders/o2': order({ deliveredAt: daysAgo(100) }),
        'orders/o3': order({ deliveredAt: daysAgo(400) }),
        'orders/none': order({ requestNote: null }),
      });
      await expect(run(service)).resolves.toMatchObject({ scannedCount: 3, clearedCount: 3 });
      expect([note('o1'), note('o2'), note('o3')]).toEqual([null, null, null]);
      await expect(run(service)).resolves.toMatchObject({ scannedCount: 0, clearedCount: 0 });
    });

    it('450건을 넘어도 나눠 읽어 모두 지운다', async () => {
      const initial: Record<string, Data> = {};
      for (let index = 0; index < 460; index += 1) {
        // 요청사항이 같은 주문이 쪽 경계에 걸려도 빠지지 않아야 한다.
        initial[`orders/o${index}`] = order({ requestNote: index < 455 ? '문 앞' : `${index}동` });
      }
      const { service } = setup(initial);
      await expect(run(service)).resolves.toMatchObject({ scannedCount: 460, clearedCount: 460 });
    });
  });

  describe('지우지 않는다', () => {
    it.each([
      'PENDING',
      'RECRUITING',
      'CONFIRMED',
      'ACCEPTED',
      'PREPARING',
      'DELIVERING',
      'DELIVERY_HELD',
      'HUB_ARRIVED',
      'NEW_STATUS',
      undefined,
    ])('끝나지 않은 상태(%s)는 오래돼도 그대로 둔다', async (status) => {
      const { service, note } = setup({ 'orders/o1': order({ status }) });
      await expect(run(service)).resolves.toMatchObject({ clearedCount: 0 });
      expect(note('o1')).toBe(NOTE);
    });

    it.each([
      ['배송 완료', order({ deliveredAt: daysAgo(89) })],
      [
        '취소 완료(배송은 오래전)',
        cancelled({
          deliveredAt: OLD,
          cancellation: { status: 'COMPLETED', completedAt: daysAgo(89).toISOString() },
        }),
      ],
      ['미배송 종결', closed({ customerFaultClosure: { closedAt: daysAgo(89).toISOString() } })],
      ['픽업 완료', order({ status: 'PICKED_UP', deliveredAt: undefined, updatedAt: daysAgo(89) })],
    ])('90일이 안 된 %s 주문', async (_label, data) => {
      const { service, note } = setup({ 'orders/o1': data });
      await expect(run(service)).resolves.toMatchObject({ clearedCount: 0, blockedCount: 0 });
      expect(note('o1')).toBe(NOTE);
    });

    it.each([
      ['배송 완료 시각', order({ deliveredAt: 'broken' })],
      ['취소 완료 시각', cancelled({ cancellation: { status: 'COMPLETED', completedAt: '' } })],
      ['종결 시각', closed({ customerFaultClosure: { closedAt: 'broken' } })],
      ['대신 쓸 변경 시각', order({ deliveredAt: undefined, updatedAt: undefined })],
    ])('%s을 읽을 수 없으면 남기고 세어서 로그에 남긴다', async (_label, data) => {
      const { service, note } = setup({ 'orders/o1': data });
      await expect(run(service)).resolves.toMatchObject({ clearedCount: 0, unreadableCount: 1 });
      expect(note('o1')).toBe(NOTE);
      expect(logs.some((line) => line.includes('끝난 시각') && line.includes('count=1'))).toBe(
        true,
      );
    });

    it.each<[string, Data, Record<string, Data>]>([
      ...['REFUNDING', 'LOCAL_PENDING', 'LOCAL_FAILED', 'REFUND_FAILED', 'UNKNOWN'].map(
        (status): [string, Data, Record<string, Data>] => [
          `취소가 끝나지 않은 주문(${status})`,
          cancelled({ cancellation: { status, updatedAt: OLD.toISOString() } }),
          {},
        ],
      ),
      [
        '배송 후 환불이 진행 중인 배송 완료 주문',
        order({
          cancellation: { status: 'REFUNDING' },
          postDeliveryRefund: { requestedAt: OLD.toISOString(), completedAt: null },
        }),
        {},
      ],
      [
        '배송 후 환불 기록이 끝나지 않은 주문',
        order({ postDeliveryRefund: { requestedAt: OLD.toISOString(), completedAt: null } }),
        {},
      ],
      [
        '확정 환불이 끝나지 않은 주문',
        cancelled({ cancellation: undefined, finalizationRefund: { status: 'UNKNOWN' } }),
        {},
      ],
      ['본 결제가 환불되지 않은 취소 주문', cancelled(), { 'payments/o1': { status: 'PAID' } }],
      [
        '본 결제 환불 표시가 남은 배송 완료 주문',
        order(),
        { 'payments/o1': { status: 'PAID', refundClaim: { token: 't' } } },
      ],
      [
        '재배송비가 환불되지 않은 취소 주문',
        cancelled(),
        {
          'payments/o1': { status: 'CANCELLED', refundedAt: OLD },
          'orderCharges/c1': { orderId: 'o1', status: 'PAID' },
        },
      ],
      [
        '재배송비 환불이 멈춘 종결 주문',
        closed(),
        { 'orderCharges/c1': { orderId: 'o1', status: 'PAID', refundClaim: { token: 't' } } },
      ],
      [
        '배송 사진에 보존 보류가 걸린 주문',
        order(),
        { 'deliveryPhotoRecords/o1:p1': { orderId: 'o1', legalHold: true } },
      ],
      [
        '계약 기록에 보존 보류가 걸린 주문',
        order(),
        { 'legalOrderRecords/o1:contract': { orderId: 'o1', legalHold: true } },
      ],
      [
        '환불 기록에 보존 보류가 걸린 주문',
        cancelled(),
        { 'legalDisputeRecords/o1:refund': { orderId: 'o1', legalHold: true } },
      ],
      [
        '분쟁이 열린 주문',
        cancelled(),
        { 'legalDisputeRecords/o1:refund': { orderId: 'o1', disputeStatus: 'OPEN' } },
      ],
    ])('%s은 90일이 지나도 남기고 따로 센다', async (_label, data, related) => {
      const { service, note } = setup({ 'orders/o1': data, ...related });
      await expect(run(service)).resolves.toMatchObject({ clearedCount: 0, blockedCount: 1 });
      expect(note('o1')).toBe(NOTE);
    });
  });

  it('보존 보류를 풀면 다음 정리에서 지운다', async () => {
    const { service, note } = setup({
      'orders/o1': order(),
      'legalOrderRecords/o1:contract': { orderId: 'o1' },
    });
    const hold = (value: boolean) =>
      service.setOrderLegalHold({ orderId: 'o1', hold: value, reason: '분쟁', actorId: 'admin-1' });

    await hold(true);
    await expect(run(service)).resolves.toMatchObject({ clearedCount: 0, blockedCount: 1 });
    await hold(false);
    await expect(run(service)).resolves.toMatchObject({ clearedCount: 1, blockedCount: 0 });
    expect(note('o1')).toBeNull();
  });

  it.each<[string, (firestore: Data) => Promise<void>]>([
    [
      '보존 보류가 걸리면',
      (firestore) => firestore.doc('legalOrderRecords/o1:contract').update({ legalHold: true }),
    ],
    [
      '배송 후 환불이 시작되면',
      (firestore) =>
        firestore.doc('orders/o1').update({
          cancellation: { status: 'REFUNDING' },
          postDeliveryRefund: { completedAt: null },
        }),
    ],
  ])('조회한 뒤 지우기 전에 %s 지우지 않는다', async (_label, change) => {
    const { firestore, service, note } = setup({
      'orders/o1': order(),
      'legalOrderRecords/o1:contract': { orderId: 'o1' },
    });
    const runTransaction = firestore.runTransaction;
    firestore.runTransaction = async (callback) => {
      await change(firestore);
      return runTransaction(callback);
    };

    await expect(run(service)).resolves.toMatchObject({ clearedCount: 0, blockedCount: 1 });
    expect(note('o1')).toBe(NOTE);
  });

  it('한 주문이 실패해도 나머지를 지우고, 실패한 주문은 다음 날 지운다', async () => {
    const { firestore, service, note } = setup({ 'orders/o1': order(), 'orders/o2': order() });
    const runTransaction = firestore.runTransaction;
    let calls = 0;
    firestore.runTransaction = async (callback) => {
      calls += 1;
      if (calls === 1) throw new Error(`write failed ${NOTE}`);
      return runTransaction(callback);
    };

    await expect(run(service)).resolves.toMatchObject({ clearedCount: 1, failedCount: 1 });
    expect([note('o1'), note('o2')].filter((value) => value === null)).toHaveLength(1);
    expect(logs.join('\n')).not.toContain(NOTE);

    await expect(run(service)).resolves.toMatchObject({ clearedCount: 1, failedCount: 0 });
    expect([note('o1'), note('o2')]).toEqual([null, null]);
  });

  it('지운 주문도 판매자·포장 목록·기사·어드민 응답이 요청사항 없는 주문과 같다', async () => {
    const { service, read } = setup({ 'orders/o1': order({ driverId: 'driver-1' }) });
    await run(service);
    const cleared = { ...read('orders/o1'), id: 'o1' };

    expect(projectSellerOrder(cleared, 'detail')['requestNote']).toBeNull();
    expect(projectRoundPackingRow({ id: 'o1', order: cleared }).requestNote).toBeNull();
    expect(toAdminOrderRow(cleared, new Map())['requestNote']).toBeNull();
    expect(projectDriverOrder(cleared, 'driver-1', 'detail')).not.toHaveProperty('requestNote');
  });

  it('매일 정기 파기가 함께 돌리고 로그에는 건수만 남긴다', async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const { service, note } = setup({
        'orders/o1': order(),
        'orders/o2': order({ deliveredAt: 'broken' }),
      });
      await expect(service.runScheduledPurge()).resolves.toMatchObject({
        requestNotes: { scannedCount: 2, clearedCount: 1, unreadableCount: 1 },
      });
      expect(note('o1')).toBeNull();
      const output = logs.join('\n');
      expect(output).toContain('"clearedCount":1');
      for (const secret of [NOTE, '김그린', '1234', 'o1', 'o2', 'user-1']) {
        expect(output).not.toContain(secret);
      }
    } finally {
      jest.useRealTimers();
    }
  });
});
