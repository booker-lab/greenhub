import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminSettlement, AdminSettlementsSummary } from '@/hooks/useAdmin';
import { readAdminSettlementsSummary } from '../../../../hooks/useAdmin.settlements.read';
import { transferablePayout } from '../_lib';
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
  settlement('CANCELLING', { payoutState: 'held' }),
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
    // holdReason이 없는 보류는 취소·환불이 진행 중인 주문이다.
    expect(out).toContain('취소·환불 진행 중');
    expect(out).toContain('회수 필요 25,200원');
    expect(out).toContain('계좌 미등록 · 지급 불가');
  });
});

describe('정산 합계', () => {
  const base = {
    count: 4,
    payable: { count: 3, netAmount: 89100 },
    held: { count: 1, netAmount: 29700 },
    paid: { count: 1, netAmount: 29700 },
    platformFee: 13200,
    recovery: { count: 1, amount: 25200 },
    truncated: false,
  } satisfies AdminSettlementsSummary;
  const render = (summary: Partial<AdminSettlementsSummary> = {}, hasMore = false) =>
    renderToStaticMarkup(
      <SummaryCards
        summary={{ ...base, ...summary }}
        loading={false}
        error={null}
        loadedRows={rows}
        rowsLoading={false}
        hasMore={hasMore}
      />,
    );

  it('초록 카드는 지급 보류를 뺀 "이체할 돈"이고, 보류는 서버 합계다', () => {
    const out = render();
    expect(out.match(/bg-\(--todo\)/g)).toHaveLength(1);
    expect(out).toMatch(/aria-label="이체할 돈"[\s\S]*?59,400원[\s\S]*?2건/);
    expect(out).toMatch(/aria-label="지급 보류"[\s\S]*?29,700원[\s\S]*?1건/);
    expect(out).not.toContain('지급할 금액');
    expect(out).toMatch(/aria-label="회수할 금액"[\s\S]*?25,200원/);
  });

  it('"처리할 일"의 이체할 돈과 같은 계산이다', () => {
    expect(render()).toContain(`${transferablePayout(base).netAmount.toLocaleString()}원`);
  });

  it('이체할 돈에 든 계좌 없는 가게의 금액을 알리고 그 가게로 가는 버튼을 둔다', () => {
    const all = render();
    expect(all).toMatch(/계좌가 없어[\s\S]*?29,700원/);
    expect(all).toMatch(/<button[^>]*>계좌 없는 가게 29,700원/);
    expect(all).not.toContain('불러온 5건 기준');
    // 목록이 더 남아 있으면 전체를 모르므로 기준을 밝힌다.
    expect(render({}, true)).toContain('불러온 5건 기준');
  });

  it('보류 합계를 주지 않는 이전 서버면 뺀 금액인 척하지 않고 이전 이름으로 보인다', () => {
    const out = render({ held: null });
    expect(out).toMatch(/aria-label="지급할 금액"[\s\S]*?89,100원[\s\S]*?지급 보류 포함/);
    expect(out).toMatch(/aria-label="지급 보류"[\s\S]*?불러온 5건 기준/);
    expect(out).not.toContain('이체할 돈');
  });

  it('서버 합계를 읽을 때 보류가 없으면 0원으로 채우지 않는다', () => {
    expect(readAdminSettlementsSummary({ ...base, held: undefined }).held).toBeNull();
    expect(readAdminSettlementsSummary(base).held).toEqual(base.held);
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
