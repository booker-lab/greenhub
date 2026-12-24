import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AdminSettlement } from '@/hooks/useAdmin';
import { SettlementTable } from './SettlementTable';

const row = (id: string, net: number, held = false): AdminSettlement => ({
  id,
  storeId: 'store-a',
  storeName: '난플렉스',
  orderId: `order-${id}`,
  totalAmount: net + 5_000,
  platformFee: 5_000,
  // 보류 행만 수수료율이 달라도 묶음 줄의 수수료율은 이체할 행으로 정한다.
  platformFeeRate: held ? 0.1 : 0.05,
  netAmount: net,
  status: 'confirmed',
  settledAt: '2026-12-20T00:00:00.000Z',
  paidAt: null,
  holdReason: held ? 'PROVIDER_REVERSAL' : null,
  payoutAccount: { bankName: '국민은행', accountHolder: '김그린', accountNumber: '110-123-456789' },
});

/** 묶음 머리 글자 — 휴대폰 머리(section의 첫 div)와 표의 묶음 줄(tbody의 첫 tr). */
function groupHeads(settlements: AdminSettlement[]): { mobile: string; table: string } {
  const html = renderToStaticMarkup(
    createElement(SettlementTable, {
      settlements,
      loading: false,
      processingId: null,
      onPay: () => {},
    }),
  );
  const text = (part: string) =>
    part
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const mobile = html.slice(html.indexOf('<section'), html.indexOf('>order-'));
  const body = html.slice(html.indexOf('<tbody'));
  return { mobile: text(mobile), table: text(body.slice(0, body.indexOf('</tr>'))) };
}

describe('SettlementTable 가게 묶음 합계', () => {
  it('지급 보류를 뺀 합계와 건수를 보이고, 빠진 건수와 금액을 옆에 쓴다', () => {
    const heads = groupHeads([row('a', 95_000), row('b', 45_000, true)]);
    for (const head of Object.values(heads)) {
      expect(head).toContain('지급 대기 1건 · 전체 2건');
      expect(head).toContain('95,000원');
      expect(head).toContain('지급 보류 1건 45,000원 제외');
      expect(head).toContain('5%');
      expect(head).not.toContain('140,000');
    }
  });

  it('지급 대기가 모두 보류면 합계 대신 빈 값과 제외 안내만 보인다', () => {
    for (const head of Object.values(groupHeads([row('a', 95_000, true)]))) {
      expect(head).toContain('지급 대기 없음 · 전체 1건');
      expect(head).toContain('– 지급 보류 1건 95,000원 제외');
    }
  });

  it('보류가 없으면 제외 안내를 쓰지 않는다', () => {
    for (const head of Object.values(groupHeads([row('a', 95_000)]))) {
      expect(head).toContain('95,000원');
      expect(head).not.toContain('지급 보류');
    }
  });
});
