import type { RoundPackingRow, SettlementPayoutState } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import type { PayoutAccountStatus } from '../hooks/usePayoutAccountStatus.state';
import {
  buildReceivable,
  countUnfinishedOrders,
  payoutLines,
  payoutText,
  type ReceivableSettlement,
  summarizeSettlements,
} from './receivable';

const settlement = (
  id: string,
  status: ReceivableSettlement['status'],
  netAmount: number,
  roundId: string | null = 'round-now',
  payout: Partial<ReceivableSettlement> = {},
): ReceivableSettlement => ({
  id,
  orderId: `order-${id}`,
  roundId,
  status,
  totalAmount: netAmount + 1000,
  platformFee: 1000,
  netAmount,
  payoutState:
    ({ pending: 'scheduled', confirmed: 'ready' } as Record<string, SettlementPayoutState>)[
      status
    ] ?? null,
  payableDate: status === 'pending' ? '2027-02-03' : null,
  ...payout,
});
const held = { payoutState: 'held', payableDate: null } as const;
const row = (orderId: string, status: RoundPackingRow['status'], cancelling = false) =>
  ({ orderId, status, cancelling }) as RoundPackingRow;
const round = (id: string, day: string) => ({
  id,
  name: `${id} 회차`,
  schedule: { deliveryStartAt: `${day}T00:00:00.000Z` },
});

describe('정산을 받을 돈·받은 돈·지급 보류·취소로 가른다(work-app-convenience-plan.md Q59)', () => {
  it('서버가 보류라고 알린 정산과 취소는 받을 돈에 넣지 않고 따로 센다', () => {
    const totals = summarizeSettlements([
      settlement('a', 'pending', 10_000),
      settlement('b', 'confirmed', 20_000),
      settlement('c', 'paid', 30_000),
      settlement('d', 'cancelled', 40_000),
      settlement('e', 'pending', 50_000, 'round-now', held),
      settlement('f', 'confirmed', 60_000, 'round-now', held),
    ]);
    expect(totals.receivable).toEqual({ count: 2, net: 30_000 });
    expect(totals.pending).toEqual({ count: 1, net: 10_000 });
    expect(totals.confirmed).toEqual({ count: 1, net: 20_000 });
    expect(totals.paid).toEqual({ count: 1, net: 30_000 });
    expect(totals.held).toEqual({ count: 2, net: 110_000 });
    expect(totals.cancelled).toEqual({ count: 1, net: 40_000 });
    // 매출과 수수료도 보류·취소를 뺀 같은 주문으로 센다(매출 − 수수료 = 정산액).
    expect(totals.counted).toEqual({ count: 3, sales: 63_000, fee: 3_000, net: 60_000 });
  });
});

describe('입금할 수 있는 날(Q77)', () => {
  const on = (id: string, payableDate: string | null, net = 10_000) =>
    settlement(id, 'pending', net, 'round-now', { payableDate });
  const lines = (list: ReceivableSettlement[]) =>
    payoutLines(summarizeSettlements(list), 'registered');

  it('날짜가 하나면 그날부터, 여럿이면 가장 이른 날부터 차례로라고 쓴다', () => {
    expect(lines([on('a', '2027-02-03'), on('b', '2027-02-03')])).toEqual([
      { text: '2월 3일(수)부터 입금할 수 있어요', net: null },
    ]);
    expect(lines([on('a', '2027-02-10'), on('b', '2027-02-02'), on('c', '2027-02-03')])).toEqual([
      { text: '2월 2일(화)부터 차례로 입금할 수 있어요', net: null },
    ]);
  });

  it('모두 확정이면 지금, 섞이면 금액과 함께 나눠 쓴다', () => {
    expect(lines([settlement('a', 'confirmed', 20_000)])).toEqual([
      { text: '지금 입금할 수 있어요', net: null },
    ]);
    expect(lines([settlement('a', 'confirmed', 20_000), on('b', '2027-02-03', 7_000)])).toEqual([
      { text: '지금 입금할 수 있어요', net: 20_000 },
      { text: '2월 3일(수)부터 입금할 수 있어요', net: 7_000 },
    ]);
  });

  it('날짜를 모르는 정산은 확인 중이라고 쓰고, 읽을 수 없는 날짜를 지어내지 않는다', () => {
    const unknown = { text: '입금할 수 있는 날을 확인하고 있어요', net: null };
    expect(lines([on('a', null)])).toEqual([unknown]);
    expect(lines([on('a', '2027-02-31')])).toEqual([unknown]);
    expect(lines([on('a', '곧')])).toEqual([unknown]);
    expect(lines([on('a', null, 3_000), on('b', '2027-02-03', 7_000)])).toEqual([
      { text: '2월 3일(수)부터 입금할 수 있어요', net: 7_000 },
      { text: '입금할 수 있는 날을 확인하고 있어요', net: 3_000 },
    ]);
  });

  it('보류·지급 완료·취소만 있거나 정산이 없으면 날짜를 쓰지 않는다', () => {
    expect(
      lines([
        settlement('a', 'pending', 1, 'round-now', held),
        settlement('b', 'paid', 1),
        settlement('c', 'cancelled', 1),
      ]),
    ).toEqual([]);
    expect(lines([])).toEqual([]);
  });

  it('새 칸이 없는 이전 서버의 정산은 "지금"으로 잘못 보이지 않고 날짜 없이 금액만 센다', () => {
    const old = (id: string, status: ReceivableSettlement['status']) =>
      settlement(id, status, 10_000, 'round-now', {
        payoutState: undefined,
        payableDate: undefined,
      });
    const list = [old('a', 'confirmed'), old('b', 'pending')];
    expect(summarizeSettlements(list).receivable).toEqual({ count: 2, net: 20_000 });
    expect(lines(list)).toEqual([]);
    expect(payoutText(old('a', 'confirmed'), 'registered')).toBeNull();
  });

  it('정산 계좌가 없거나 확인하지 못했으면 지금 입금할 수 있다고 하지 않는다', () => {
    const ready = settlement('a', 'confirmed', 20_000);
    const said = (account: PayoutAccountStatus) => [
      payoutLines(summarizeSettlements([ready]), account)[0].text,
      payoutText(ready, account),
    ];
    expect(said('missing')).toEqual(['계좌를 등록하면 입금할 수 있어요', '계좌 등록 필요']);
    expect(said('loading')).toEqual(['정산 계좌를 확인하고 있어요', '계좌 확인 중']);
    expect(said('error')).toEqual(['정산 계좌를 확인하지 못했어요', '계좌 확인 못 함']);
  });

  it('정산 계좌가 없으면 날짜가 정해진 돈도 계좌를 등록해야 한다고 쓴다', () => {
    const dated = on('a', '2027-02-03');
    const text = (list: ReceivableSettlement[]) =>
      payoutLines(summarizeSettlements(list), 'missing').map((line) => line.text);
    expect(text([dated])).toEqual(['계좌를 등록하면 2월 3일(수)부터 입금할 수 있어요']);
    expect(text([dated, on('b', '2027-02-10')])).toEqual([
      '계좌를 등록하면 2월 3일(수)부터 차례로 입금할 수 있어요',
    ]);
    expect(payoutText(dated, 'missing')).toBe('계좌를 등록하면 2월 3일부터');
    expect(payoutText(on('a', null), 'missing')).toBe('날짜 확인 중');
  });

  it('주문별 목록 한 줄에 짧게 쓴다', () => {
    expect(payoutText(on('a', '2027-02-03'), 'registered')).toBe('2월 3일부터');
    expect(payoutText(on('a', null), 'registered')).toBe('날짜 확인 중');
    expect(payoutText(settlement('a', 'confirmed', 1), 'registered')).toBe('지금 가능');
    expect(payoutText(settlement('a', 'confirmed', 1, null, held), 'registered')).toBe('지급 보류');
    // 한국 시각으로 2월 5일 새벽에 지급했다.
    const paidAt = '2027-02-04T16:00:00.000Z';
    expect(payoutText({ ...settlement('a', 'paid', 1), paidAt }, 'registered')).toBe(
      '2월 5일 지급',
    );
    expect(payoutText({ ...settlement('a', 'paid', 1), paidAt: null }, 'registered')).toBeNull();
    expect(payoutText(settlement('a', 'cancelled', 1), 'registered')).toBeNull();
  });
});

describe('이번 회차 받을 돈', () => {
  const rounds = [
    round('round-old', '2026-12-08'),
    round('round-now', '2026-12-15'),
    round('round-next', '2026-12-22'),
  ];

  it('배송이 끝난 주문이 있는 가장 늦은 회차를 이번 회차로 본다', () => {
    const result = buildReceivable(rounds, [
      settlement('b', 'confirmed', 20_000, 'round-old'),
      settlement('a', 'pending', 10_000),
      settlement('c', 'paid', 5_000, 'round-old'),
      settlement('d', 'pending', 7_000, null),
    ]);
    expect(result.round).toEqual({ id: 'round-now', name: 'round-now 회차' });
    expect(result.current.receivable).toEqual({ count: 1, net: 10_000 });
    // 지난 회차에서 아직 받지 못한 돈과 회차를 모르는 옛 정산은 따로 보인다.
    expect(result.earlier.receivable).toEqual({ count: 2, net: 27_000 });
  });

  it('정산이 아직 없으면 0원이고 회차도 정하지 않는다', () => {
    const result = buildReceivable(rounds, []);
    expect(result.round).toBeNull();
    expect(result.current.receivable).toEqual({ count: 0, net: 0 });
  });

  it('배송이 끝나지 않은 주문을 센다. 취소 처리 중인 주문은 세지 않는다', () => {
    expect(
      countUnfinishedOrders([
        row('order-a', 'DELIVERED'),
        row('x', 'DELIVERING'),
        row('y', 'DELIVERY_HELD'),
        row('z', 'PREPARING', true),
      ]),
    ).toBe(2);
  });
});
