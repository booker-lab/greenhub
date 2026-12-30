// 합계의 지급 보류(held)를 목록 줄의 payoutState와 실제 지급 함수(markAsPaid)에 같은 자료로 대조한다.
// 어드민은 은행 앱에서 먼저 이체하고 나중에 기록하므로, 지급이 409로 막힐 돈이 payable - held에 섞이면 안 된다.
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { CANCELLATION_IN_PROGRESS_STATUSES } from '../orders/order-cancellation-state';
import { summarizeAdminPayouts } from './_lib/admin-settlements-query';
import { AdminService } from './admin.service';

type Data = Record<string, unknown>;

/** 정산마다 금액을 다르게 둬서 어느 줄이 빠지거나 두 번 더해졌는지 합계로 드러나게 한다. */
let amount = 1_000;
function row(id: string, status = 'confirmed', extra: Data = {}): [string, Data] {
  amount *= 2;
  return [
    `settlements/${id}`,
    {
      id,
      orderId: id,
      storeId: 'store-1',
      orderNumber: `N-${id}`,
      status,
      totalAmount: amount,
      platformFee: 0,
      netAmount: amount,
      settledAt: new Date('2026-12-20T01:00:00.000Z'),
      ...extra,
    },
  ];
}
const order = (id: string, extra: Data = {}): [string, Data] => [
  `orders/${id}`,
  { status: 'DELIVERED', storeId: 'store-1', ...extra },
];
const reversal = (orderId: string, status = 'OPEN'): [string, Data] => [
  `operationIssues/${orderId}-${status}`,
  { orderId, status, type: 'PROVIDER_REVERSAL_DETECTED', storeId: 'store-1' },
];
const cancelling = (status: string) => ({ cancellation: { status } });

function setup() {
  amount = 1_000;
  const memory = createInMemoryFirestore(
    Object.fromEntries([
      ['stores/store-1', { ownerId: 'seller-1', name: '디어 오키드' }],
      ['stores/store-2', { ownerId: 'seller-2', name: '난플렉스' }],
      ...['store-1', 'store-2'].map((id): [string, Data] => [
        `storePayoutAccounts/${id}`,
        { bankName: '국민은행', accountHolder: '김그린', accountNumber: '110-123-456789' },
      ]),
      row('ready'),
      order('ready'),
      row('resolved'),
      order('resolved'),
      reversal('resolved', 'RESOLVED'),
      row('reversal'),
      order('reversal'),
      reversal('reversal'),
      ...CANCELLATION_IN_PROGRESS_STATUSES.flatMap((status) => [
        row(status),
        order(status, cancelling(status)),
      ]),
      // 두 이유에 모두 걸린 줄
      row('both'),
      order('both', cancelling('REFUND_FAILED')),
      reversal('both'),
      row('other-store', 'confirmed', { storeId: 'store-2' }),
      order('other-store', cancelling('REFUNDING')),
      // 지급 대기가 아닌 줄은 막혀 있어도 합계의 보류가 아니다.
      row('pending-held', 'pending'),
      order('pending-held', cancelling('REFUNDING')),
      row('paid', 'paid'),
      order('paid', cancelling('LOCAL_FAILED')),
      // 목록과 합계가 가리지 못하는 것으로 명세에 적어 둔 두 경우(settlements.md §6)
      row('cancelled-left'),
      order('cancelled-left', { status: 'CANCELLED', ...cancelling('COMPLETED') }),
      row('order-missing'),
    ]),
  );
  const collection = jest.spyOn(memory.firestore, 'collection');
  const admin = new AdminService(
    memory.firestore as never,
    {} as never,
    { confirmDelayDays: 7 } as never,
    {} as never,
    { logAdmin: jest.fn() } as never,
  );
  return { firestore: memory.firestore, admin, collection };
}

const total = (rows: Data[]) => ({
  count: rows.length,
  netAmount: rows.reduce((sum, item) => sum + (item['netAmount'] as number), 0),
});

describe('지급 보류 합계', () => {
  it.each([{}, { storeId: 'store-1' }, { storeId: 'store-2' }, { status: 'confirmed' as const }])(
    '조건 %j에서 목록 줄의 held 합과 같고, 두 이유에 걸린 줄도 한 번만 센다',
    async (filter) => {
      const { admin } = setup();
      const list = (await admin.getSettlements({ ...filter, limit: 500 })).settlements as Data[];
      const summary = await admin.getSettlementsSummary(filter);
      const confirmed = list.filter((item) => item['status'] === 'confirmed');

      expect(summary.held).toEqual(
        total(confirmed.filter((item) => item['payoutState'] === 'held')),
      );
      expect(summary.held.count).toBeGreaterThan(0);
      // 지급 대기의 뜻은 그대로다(보류 포함).
      expect(summary.payable).toEqual(total(confirmed));
    },
  );

  it('"처리할 일"의 지급 대기도 같은 값이다', async () => {
    const { admin, firestore } = setup();
    const { payable, held } = await admin.getSettlementsSummary({});
    expect(await summarizeAdminPayouts(firestore as never)).toEqual({
      payable,
      held,
      truncated: false,
    });
  });

  it('payable - held에는 실제 지급이 거절되는 줄이 들어가지 않는다(명세의 두 예외만 남는다)', async () => {
    const { admin } = setup();
    const { payable, held } = await admin.getSettlementsSummary({});
    const { settlements } = await admin.getSettlements({ status: 'confirmed', limit: 500 });

    const payableNow: Data[] = [];
    const refused = new Set<unknown>();
    for (const item of settlements as Data[]) {
      try {
        await admin.markAsPaid(item['id'] as string, 'admin-1');
        payableNow.push(item);
      } catch (error) {
        expect((error as { status?: number }).status).toBe(409);
        refused.add(item['id']);
      }
    }
    expect(payableNow.map((item) => item['id']).sort()).toEqual(['ready', 'resolved']);

    const unseen = (settlements as Data[]).filter(
      (item) => refused.has(item['id']) && item['payoutState'] !== 'held',
    );
    expect(unseen.map((item) => item['id']).sort()).toEqual(['cancelled-left', 'order-missing']);
    expect(payable.netAmount - held.netAmount).toBe(total([...payableNow, ...unseen]).netAmount);
  });

  it('보류는 조회 두 번으로 찾고, 지급 대기가 없으면 찾지 않는다', async () => {
    const { admin, collection } = setup();
    const read = async (status: 'confirmed' | 'pending') => {
      collection.mockClear();
      await admin.getSettlementsSummary({ status });
      return collection.mock.calls.map(([name]) => name).sort();
    };
    expect(await read('confirmed')).toEqual(['operationIssues', 'orders', 'settlements']);
    expect(await read('pending')).toEqual(['settlements']);
  });
});
