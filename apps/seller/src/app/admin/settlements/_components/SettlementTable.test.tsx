import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminSettlement, AdminSettlementsSummary } from '@/hooks/useAdmin';
import { SettlementTable } from './SettlementTable';
import { SummaryCards } from './SummaryCards';

const wide = vi.hoisted(() => ({ value: true }));
vi.mock('@/hooks/useIsWide', () => ({ useIsWide: () => wide.value }));

function settlement(id: string, overrides: Partial<AdminSettlement> = {}): AdminSettlement {
  return {
    id,
    storeId: 'store-1',
    storeName: '디어 오키드',
    orderId: `order-${id}`,
    orderNumber: `ORD-${id}`,
    totalAmount: 33000,
    platformFee: 3300,
    platformFeeRate: 0.1,
    netAmount: 29700,
    status: 'confirmed',
    settledAt: '2026-12-21T00:00:00.000Z',
    payoutAccount: {
      bankName: '국민은행',
      accountNumber: '123-456-7654',
      accountHolder: '디어오키드',
    },
    ...overrides,
  } as AdminSettlement;
}

const rows = [
  settlement('PAY'),
  settlement('HOLD', { holdReason: 'PROVIDER_REVERSAL' }),
  settlement('NOACC', { storeId: 'store-2', storeName: '계좌 없는 가게', payoutAccount: null }),
  settlement('BACK', {
    status: 'paid',
    recoveryRequired: true,
    recoveryAmount: 25200,
  }),
];

describe.each([
  ['표', true],
  ['카드', false],
] as const)('정산 목록 — %s', (_name, isWide) => {
  const render = () => {
    wide.value = isWide;
    return renderToStaticMarkup(
      <SettlementTable settlements={rows} loading={false} processingId={null} onPay={() => {}} />,
    );
  };

  it('지급 완료 기록은 보류·계좌 없음·지급 완료가 아닌 정산 1건에만 있다', () => {
    const out = render();
    expect(out.match(/지급 완료 기록…/g)).toHaveLength(1);
    expect(out).toContain('aria-label="주문 ORD-PAY 지급 완료 기록"');
  });

  it('계좌번호는 끝 4자리만 보이고, 보류 사유·회수할 금액·계좌 미등록을 글자로 알린다', () => {
    const out = render();
    expect(out).toContain('***-***-7654');
    expect(out).not.toContain('123-456-7654');
    expect(out).toContain('결제사 취소·분쟁 확인 중');
    expect(out).toContain('회수 필요 25,200원');
    expect(out).toContain('계좌 미등록 · 지급 불가');
  });
});

describe('정산 합계', () => {
  it('지급할 금액만 초록 카드이고, 보류·계좌 없음은 불러온 행 기준이라고 밝힌다', () => {
    const summary = {
      count: 4,
      payable: { count: 3, netAmount: 89100 },
      paid: { count: 1, netAmount: 29700 },
      platformFee: 13200,
      recovery: { count: 1, amount: 25200 },
      truncated: false,
    } as AdminSettlementsSummary;
    const out = renderToStaticMarkup(
      <SummaryCards summary={summary} loading={false} error={null} loadedRows={rows} />,
    );
    expect(out.match(/bg-\(--todo\)/g)).toHaveLength(1);
    expect(out).toMatch(/aria-label="지급할 금액"[\s\S]*?89,100원[\s\S]*?계좌 없음·지급 보류 포함/);
    expect(out.match(/1건 · 불러온 4건 기준/g)).toHaveLength(2);
    expect(out).toMatch(/aria-label="회수할 금액"[\s\S]*?25,200원/);
  });
});

describe('가게 묶음 합계', () => {
  const held = {
    holdReason: 'PROVIDER_REVERSAL',
    netAmount: 45000,
    platformFeeRate: 0.05,
  } as const;
  /** 카드 머리 글자(첫 정산 행 앞까지). */
  const head = (settlements: AdminSettlement[]) => {
    const html = renderToStaticMarkup(
      <SettlementTable
        settlements={settlements}
        loading={false}
        processingId={null}
        onPay={() => {}}
      />,
    );
    return html
      .slice(html.indexOf('<section'), html.indexOf('ORD-'))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  it('지급 보류를 뺀 합계와 건수·수수료율을 보이고, 빠진 건수와 금액을 옆에 쓴다', () => {
    const out = head([settlement('A'), settlement('B', held)]);
    expect(out).toContain('지급 대기 1건 · 전체 2건');
    expect(out).toContain('29,700원');
    expect(out).toContain('지급 보류 1건 45,000원 제외');
    expect(out).toContain('(10%)');
    expect(out).not.toContain('74,700');
  });

  it('지급 대기가 모두 보류면 합계 없이 제외 안내만 보인다', () => {
    const out = head([settlement('A', held)]);
    expect(out).toContain('지급 대기 없음 · 전체 1건');
    expect(out).not.toContain('지급 대기 합계');
    expect(out).toContain('지급 보류 1건 45,000원 제외');
  });

  it('보류가 없으면 제외 안내를 쓰지 않는다', () => {
    const out = head([settlement('A')]);
    expect(out).toContain('29,700원');
    expect(out).not.toContain('지급 보류');
  });
});
