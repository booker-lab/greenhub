import { describe, expect, it } from 'vitest';
import type { AdminSettlement } from '@/hooks/useAdmin';
import {
  canPay,
  describePayConfirm,
  groupSettlementsByStore,
  holdReasonText,
  summarizeLoadedBlocks,
  toDateStr,
} from './_lib';

// 오전/오후 표기는 ICU 버전에 따라 'AM'·'오전'으로 달라질 수 있으므로
// 월·일과 시:분 숫자만 검증한다. 포매터가 timeZone을 고정하므로 실행 환경 시간대와 무관하다.
describe('toDateStr (정산일시 KST 표기)', () => {
  it('UTC 15:00 직전은 KST 같은 날 23:59로 표시한다', () => {
    const text = toDateStr('2026-09-27T14:59:00.000Z');
    expect(text).toContain('9월 27일');
    expect(text).toContain('11:59');
  });

  it('UTC 15:00 직후는 KST 다음 날 0시로 표시한다', () => {
    const text = toDateStr('2026-09-27T15:00:00.000Z');
    expect(text).toContain('9월 28일');
    expect(text).not.toContain('27일');
    expect(text).toContain('12:00');
  });

  it('연말 경계도 KST 기준으로 다음 해 1월 1일로 넘어간다', () => {
    const text = toDateStr('2026-12-31T15:30:00.000Z');
    expect(text).toContain('1월 1일');
    expect(text).toContain('12:30');
  });

  it('Firestore raw 직렬화 `{ _seconds }`도 같은 KST 기준으로 표시한다', () => {
    const seconds = Date.parse('2026-09-27T15:00:00.000Z') / 1000;
    expect(toDateStr({ _seconds: seconds })).toBe(toDateStr('2026-09-27T15:00:00.000Z'));
  });

  it('파싱할 수 없는 값은 "-"로 표시한다', () => {
    expect(toDateStr('not-a-date')).toBe('-');
    expect(toDateStr(null)).toBe('-');
    expect(toDateStr(undefined)).toBe('-');
    expect(toDateStr(12345)).toBe('-');
  });
});

describe('groupSettlementsByStore (가게별 이체 합계)', () => {
  const account = {
    bankName: '국민은행',
    accountHolder: '김그린',
    accountNumber: '110-123-456789',
  };
  const row = (id: string, net: number, patch: Partial<AdminSettlement> = {}): AdminSettlement => ({
    id,
    storeId: 'store-a',
    storeName: '난플렉스',
    orderId: `order-${id}`,
    totalAmount: net + 5_000,
    platformFee: 5_000,
    netAmount: net,
    status: 'confirmed',
    settledAt: '2026-12-20T00:00:00.000Z',
    paidAt: null,
    holdReason: null,
    payoutAccount: account,
    ...patch,
  });

  it('지급 보류 행은 건수·거래액·수수료·지급액에서 빼고 빠진 건수와 금액을 따로 센다', () => {
    const rows = [
      row('a', 95_000),
      row('b', 45_000, { holdReason: 'PROVIDER_REVERSAL' }),
      row('c', 20_000),
    ];
    const [group] = groupSettlementsByStore(rows);
    expect(group).toMatchObject({
      payableCount: 2,
      totalAmount: 125_000,
      platformFee: 10_000,
      netAmount: 115_000,
      held: { count: 1, netAmount: 45_000 },
    });
    // 보류 행도 목록에는 남고, 숫자 띠의 보류 금액과 같은 값이다.
    expect(group.rows).toHaveLength(3);
    expect(summarizeLoadedBlocks(rows).held).toEqual(group.held);
  });

  it('취소·환불이 진행 중인 보류(payoutState만 held)도 합계에서 빼고 기록하지 못하게 한다', () => {
    const cancelling = row('b', 45_000, { payoutState: 'held' });
    const [group] = groupSettlementsByStore([
      row('a', 95_000, { payoutState: 'ready' }),
      cancelling,
    ]);
    expect(group).toMatchObject({ netAmount: 95_000, held: { count: 1, netAmount: 45_000 } });
    expect(canPay(cancelling)).toBe(false);
    expect(describePayConfirm(cancelling).blocked).toContain('취소·환불');
    expect(holdReasonText(cancelling)).toBe('취소·환불 진행 중');
    const reversal = row('c', 1, { payoutState: 'held', holdReason: 'PROVIDER_REVERSAL' });
    expect(holdReasonText(reversal)).toBe('결제사 취소·분쟁 확인 중');
    expect(holdReasonText(row('d', 1, { payoutState: 'ready' }))).toBeNull();
    // 이전 서버는 payoutState 없이 holdReason만 준다.
    expect(canPay(row('e', 1, { holdReason: 'PROVIDER_REVERSAL' }))).toBe(false);
    expect(canPay(row('f', 1))).toBe(true);
  });

  it('지급 대기가 모두 보류면 이체할 합계는 0이다', () => {
    const [group] = groupSettlementsByStore([
      row('a', 95_000, { holdReason: 'PROVIDER_REVERSAL' }),
    ]);
    expect(group).toMatchObject({
      payableCount: 0,
      netAmount: 0,
      held: { count: 1, netAmount: 95_000 },
    });
  });

  it('회차 마감 전·지급 완료·취소 행은 이체 합계에도 보류에도 넣지 않고, 보류는 가게마다 따로 센다', () => {
    const groups = groupSettlementsByStore([
      row('a', 10_000, { status: 'pending', holdReason: 'PROVIDER_REVERSAL' }),
      row('b', 20_000, { status: 'paid' }),
      row('c', 30_000, { status: 'cancelled' }),
      row('d', 40_000),
      row('e', 50_000, { storeId: 'store-b', holdReason: 'PROVIDER_REVERSAL' }),
    ]);
    expect(groups.map((g) => [g.storeId, g.payableCount, g.netAmount, g.held])).toEqual([
      ['store-a', 1, 40_000, { count: 0, netAmount: 0 }],
      ['store-b', 0, 0, { count: 1, netAmount: 50_000 }],
    ]);
  });
});
