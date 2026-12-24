import type { RoundPackingRow } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildReceivable,
  findHeldOrderIds,
  type ReceivableSettlement,
  roundIdsToCheck,
  summarizeSettlements,
} from './receivable';

const settlement = (
  id: string,
  status: ReceivableSettlement['status'],
  netAmount: number,
  roundId: string | null = 'round-now',
): ReceivableSettlement => ({
  id,
  orderId: `order-${id}`,
  roundId,
  status,
  totalAmount: netAmount + 1000,
  platformFee: 1000,
  netAmount,
});
const row = (orderId: string, status: RoundPackingRow['status'], cancelling = false) =>
  ({ orderId, status, cancelling }) as RoundPackingRow;
const round = (id: string, day: string, status = 'CLOSED') => ({
  id,
  name: `${id} 회차`,
  status: status as 'CLOSED',
  schedule: { deliveryStartAt: `${day}T00:00:00.000Z` },
});

describe('정산을 받을 돈·받은 돈·지급 보류·취소로 가른다(work-app-convenience-plan.md Q59)', () => {
  it('지급 보류와 취소는 받을 돈에 넣지 않고 따로 센다', () => {
    const list = [
      settlement('a', 'pending', 10_000),
      settlement('b', 'confirmed', 20_000),
      settlement('c', 'paid', 30_000),
      settlement('d', 'cancelled', 40_000),
      settlement('e', 'pending', 50_000),
      settlement('f', 'paid', 60_000),
    ];
    // 이미 지급한 정산은 나중에 보류 사유가 생겨도 받은 돈이다.
    const totals = summarizeSettlements(list, new Set(['order-e', 'order-f']));
    expect(totals.receivable).toEqual({ count: 2, net: 30_000 });
    expect(totals.pending).toEqual({ count: 1, net: 10_000 });
    expect(totals.confirmed).toEqual({ count: 1, net: 20_000 });
    expect(totals.paid).toEqual({ count: 2, net: 90_000 });
    expect(totals.held).toEqual({ count: 1, net: 50_000 });
    expect(totals.cancelled).toEqual({ count: 1, net: 40_000 });
    // 매출과 수수료도 보류·취소를 뺀 같은 주문으로 센다(매출 − 수수료 = 정산액).
    expect(totals.counted).toEqual({ count: 4, sales: 124_000, fee: 4_000, net: 120_000 });
  });

  it('서버가 지급을 막는 두 경우를 보류로 본다: 열린 결제사 취소 기록, 취소·환불이 진행 중인 주문', () => {
    const held = findHeldOrderIds(
      [row('order-refunding', 'DELIVERED', true), row('order-fine', 'DELIVERED')],
      [
        { orderId: 'order-dispute', type: 'PROVIDER_REVERSAL_DETECTED', status: 'OPEN' },
        { orderId: 'order-resolved', type: 'PROVIDER_REVERSAL_DETECTED', status: 'RESOLVED' },
        { orderId: 'order-notice', type: 'CUSTOMER_NOTICE_FAILED', status: 'OPEN' },
      ],
    );
    expect([...held].sort()).toEqual(['order-dispute', 'order-refunding']);
  });
});

describe('이번 회차 받을 돈', () => {
  const rounds = [
    round('round-old', '2026-12-08'),
    round('round-now', '2026-12-15'),
    round('round-next', '2026-12-22', 'OPEN'),
  ];

  it('배송이 끝난 주문이 있는 가장 늦은 회차를 이번 회차로 본다', () => {
    const result = buildReceivable({
      rounds,
      settlements: [
        settlement('a', 'pending', 10_000),
        settlement('b', 'confirmed', 20_000, 'round-old'),
        settlement('c', 'paid', 5_000, 'round-old'),
        settlement('d', 'pending', 7_000, null),
      ],
      rows: new Map([
        [
          'round-now',
          [
            row('order-a', 'DELIVERED'),
            row('x', 'DELIVERING'),
            row('y', 'DELIVERY_HELD'),
            row('z', 'PREPARING', true),
          ],
        ],
      ]),
      issues: [],
    });
    expect(result.round).toEqual({ id: 'round-now', name: 'round-now 회차' });
    expect(result.current.receivable).toEqual({ count: 1, net: 10_000 });
    // 배송이 끝나지 않은 주문은 금액에 섞지 않고 건수만 알린다. 취소 처리 중인 주문은 세지 않는다.
    expect(result.unfinishedCount).toBe(2);
    // 지난 회차에서 아직 받지 못한 돈과 회차를 모르는 옛 정산은 따로 보인다.
    expect(result.earlier.receivable).toEqual({ count: 2, net: 27_000 });
  });

  it('정산이 아직 없으면 0원이고 회차도 정하지 않는다', () => {
    const result = buildReceivable({ rounds, settlements: [], rows: new Map(), issues: [] });
    expect(result.round).toBeNull();
    expect(result.current.receivable).toEqual({ count: 0, net: 0 });
    expect(result.unfinishedCount).toBeNull();
  });

  it('보류를 가리려고 읽을 회차는 아직 받지 못한 정산이 있는 회차와 가장 최근 정산의 회차다', () => {
    expect(
      roundIdsToCheck([
        settlement('a', 'paid', 1, 'round-now'),
        settlement('b', 'confirmed', 1, 'round-old'),
        settlement('c', 'pending', 1, 'round-old'),
        settlement('d', 'paid', 1, 'round-older'),
        settlement('e', 'pending', 1, null),
      ]),
    ).toEqual(['round-now', 'round-old']);
  });
});
