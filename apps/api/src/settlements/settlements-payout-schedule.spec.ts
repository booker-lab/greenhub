// 정산 줄의 "이체할 수 있게 되는 첫날"(사용자 결정 Q77)을 실제 확정 작업과 같은 자료로 대조한다.
// 판매자 목록(SettlementsService)과 관리자 목록(AdminService와 같은 조회 함수)을 함께 확인한다.
import { toDateStrKST } from '@greenhub/shared';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { listAdminSettlements } from '../admin/_lib/admin-settlements-query';
import { SettlementsService } from './settlements.service';

type Data = Record<string, unknown>;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const kst = (text: string) => new Date(`${text}+09:00`);

function settlement(id: string, status: string, settledAt: unknown): Data {
  return {
    id,
    orderId: id,
    storeId: 'store-1',
    orderNumber: `N-${id}`,
    status,
    totalAmount: 10_000,
    platformFee: 500,
    netAmount: 9_500,
    settledAt,
  };
}

function setup(rows: Record<string, Data>, delayDays?: string) {
  const memory = createInMemoryFirestore({
    'stores/store-1': { ownerId: 'seller-1', name: '디어 오키드' },
    ...rows,
  });
  const collection = jest.spyOn(memory.firestore, 'collection');
  const doc = jest.spyOn(memory.firestore, 'doc');
  const service = new SettlementsService(
    memory.firestore as never,
    {
      get: (key: string) => (key === 'SETTLEMENT_CONFIRM_DELAY_DAYS' ? delayDays : undefined),
    } as never,
  );
  const payout = (row: Data) => ({ state: row['payoutState'], date: row['payableDate'] });
  const seller = async (dto = {}) => {
    const { settlements } = await service.getSettlements('store-1', 'seller-1', 'seller', dto);
    return new Map<string, unknown>(
      (settlements as Data[]).map((row) => [row['id'] as string, payout(row)]),
    );
  };
  const admin = async () => {
    const { settlements } = await listAdminSettlements(
      memory.firestore as never,
      {},
      service.confirmDelayDays,
    );
    return new Map<string, unknown>(
      (settlements as Data[]).map((row) => [row['id'] as string, payout(row)]),
    );
  };
  return { ...memory, service, seller, admin, collection, doc };
}

describe('이체할 수 있게 되는 첫날(payableDate)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  });
  afterEach(() => jest.useRealTimers());

  describe.each([undefined, '0', '1', '3', '10'])('확정 대기일 %s', (delayDays) => {
    it.each([
      '2026-12-24T03:59:00',
      '2026-12-24T03:59:59.999',
      '2026-12-24T04:00:00',
      '2026-12-24T04:00:00.001',
      '2026-12-24T04:01:00',
      '2026-12-24T09:30:00',
      '2026-12-24T23:59:59.999',
      '2026-12-25T00:00:00',
      '2026-12-25T00:00:01',
      '2026-12-31T23:30:00',
    ])('%s에 배송 완료된 정산을 실제로 확정하는 날과 같다', async (settledAt) => {
      const at = kst(settledAt);
      const { service, seller, admin, read } = setup(
        {
          'settlements/o-1': settlement('o-1', 'pending', at),
          'orders/o-1': { status: 'DELIVERED' },
        },
        delayDays,
      );
      jest.setSystemTime(at);
      const announced = (await seller()).get('o-1');
      expect((await admin()).get('o-1')).toEqual(announced);

      // 배송 완료 뒤 매일 04:00 작업을 차례로 돌려 처음 확정된 날을 찾는다.
      let run = kst(`${settledAt.slice(0, 10)}T04:00:00`).getTime();
      if (run < at.getTime()) run += DAY;
      let confirmedOn: string | null = null;
      for (let day = 0; day < 20 && !confirmedOn; day += 1, run += DAY) {
        jest.setSystemTime(run);
        await service.confirmDueSettlements();
        if (read('settlements/o-1')?.['status'] === 'confirmed') {
          confirmedOn = toDateStrKST(new Date(run));
        }
      }
      expect(confirmedOn).not.toBeNull();
      expect(announced).toEqual({ state: 'scheduled', date: confirmedOn });
    });
  });

  it('기본 7일: 04:00 직전에 끝난 주문은 7일 뒤, 04:00부터는 8일 뒤다', async () => {
    jest.setSystemTime(kst('2026-12-24T12:00:00'));
    const { seller } = setup({
      'settlements/before': settlement('before', 'pending', kst('2026-12-24T03:59:00')),
      'settlements/after': settlement('after', 'pending', kst('2026-12-24T04:00:00')),
    });
    const rows = await seller();
    expect(rows.get('before')).toEqual({ state: 'scheduled', date: '2026-12-31' });
    expect(rows.get('after')).toEqual({ state: 'scheduled', date: '2027-01-01' });
  });

  it('보류가 풀려 예정일이 이미 지난 대기 정산은 지난 날이 아니라 다음 확정 작업 날을 준다', async () => {
    const { service, seller, read } = setup({
      'settlements/o-1': settlement('o-1', 'pending', kst('2026-12-01T10:00:00')),
      'orders/o-1': { status: 'DELIVERED' },
    });
    jest.setSystemTime(kst('2026-12-24T03:00:00'));
    expect((await seller()).get('o-1')).toEqual({ state: 'scheduled', date: '2026-12-24' });
    jest.setSystemTime(kst('2026-12-24T12:00:00'));
    expect((await seller()).get('o-1')).toEqual({ state: 'scheduled', date: '2026-12-25' });

    jest.setSystemTime(kst('2026-12-25T04:00:00'));
    await service.confirmDueSettlements();
    expect(read('settlements/o-1')?.['status']).toBe('confirmed');
    expect((await seller()).get('o-1')).toEqual({ state: 'ready', date: null });
  });

  it('확정이면 지금 이체할 수 있음, 지급 완료·취소·보류에는 날짜를 주지 않는다', async () => {
    jest.setSystemTime(kst('2026-12-24T12:00:00'));
    const at = kst('2026-12-23T10:00:00');
    const cancelling = (status: string) => ({ status: 'DELIVERED', cancellation: { status } });
    const { seller, admin } = setup({
      'settlements/ready': settlement('ready', 'confirmed', at),
      'settlements/paid': settlement('paid', 'paid', at),
      'settlements/cancelled': settlement('cancelled', 'cancelled', at),
      'settlements/reversal': settlement('reversal', 'pending', at),
      'settlements/reversal-confirmed': settlement('reversal-confirmed', 'confirmed', at),
      'settlements/refunding': settlement('refunding', 'pending', at),
      'settlements/refund-failed': settlement('refund-failed', 'confirmed', at),
      'settlements/refund-done': settlement('refund-done', 'paid', at),
      'settlements/resolved': settlement('resolved', 'pending', at),
      ...Object.fromEntries(
        [
          ['reversal', 'OPEN'],
          ['reversal-confirmed', 'OPEN'],
          ['resolved', 'RESOLVED'],
        ].map(([orderId, status]) => [
          `operationIssues/${orderId}`,
          { orderId, status, type: 'PROVIDER_REVERSAL_DETECTED', storeId: 'store-1' },
        ]),
      ),
      'orders/refunding': cancelling('REFUNDING'),
      'orders/refund-failed': cancelling('REFUND_FAILED'),
      'orders/refund-done': cancelling('LOCAL_FAILED'),
    });

    const held = { state: 'held', date: null };
    const expected = {
      ready: { state: 'ready', date: null },
      paid: { state: null, date: null },
      cancelled: { state: null, date: null },
      reversal: held,
      'reversal-confirmed': held,
      refunding: held,
      'refund-failed': held,
      'refund-done': { state: null, date: null },
      resolved: { state: 'scheduled', date: '2026-12-31' },
    };
    expect(Object.fromEntries(await seller())).toEqual(expected);
    expect(Object.fromEntries(await admin())).toEqual(expected);
  });

  it('배송 완료 시각이나 확정 대기일을 읽을 수 없으면 날짜를 지어내지 않는다', async () => {
    jest.setSystemTime(kst('2026-12-24T12:00:00'));
    const broken = setup({
      'settlements/none': settlement('none', 'pending', null),
      'settlements/text': settlement('text', 'pending', '알 수 없음'),
    });
    const unknown = { state: 'scheduled', date: null };
    expect(Object.fromEntries(await broken.seller())).toEqual({ none: unknown, text: unknown });

    const misconfigured = setup(
      { 'settlements/o-1': settlement('o-1', 'pending', kst('2026-12-23T10:00:00')) },
      '일주일',
    );
    expect((await misconfigured.seller()).get('o-1')).toEqual(unknown);
  });

  it('보류는 조회 두 번으로 찾고 줄마다 주문을 읽지 않는다. 지급 전 정산이 없으면 찾지도 않는다', async () => {
    jest.setSystemTime(kst('2026-12-24T12:00:00'));
    const at = kst('2026-12-23T10:00:00');
    const unpaid = setup(
      Object.fromEntries(
        Array.from({ length: 5 }, (_, i) => [
          `settlements/o-${i}`,
          settlement(`o-${i}`, 'pending', new Date(at.getTime() + i * HOUR)),
        ]),
      ),
    );
    await unpaid.seller();
    expect(unpaid.collection.mock.calls.map(([name]) => name).sort()).toEqual([
      'operationIssues',
      'orders',
      'settlements',
    ]);
    expect(unpaid.doc.mock.calls.map(([path]) => path)).toEqual(['stores/store-1']);

    const paid = setup({ 'settlements/o-1': settlement('o-1', 'paid', at) });
    await paid.seller();
    expect(paid.collection.mock.calls.map(([name]) => name)).toEqual(['settlements']);
  });
});
