import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildReceivable, type ReceivableSettlement } from '../../../lib/receivable';
import { ReceivableCard } from './ReceivableCard';

const settlement = (
  id: string,
  status: ReceivableSettlement['status'],
  netAmount: number,
  roundId: string | null,
): ReceivableSettlement => ({
  id,
  orderId: id,
  roundId,
  status,
  totalAmount: netAmount,
  platformFee: 0,
  netAmount,
});
const rounds = [
  { id: 'r1', name: '12월 24일 배송 회차', schedule: { deliveryStartAt: '2026-12-24T00:00:00Z' } },
];
const render = (
  settlements: ReceivableSettlement[],
  props: { loading?: boolean; error?: string | null; empty?: boolean } = {},
) =>
  renderToStaticMarkup(
    <ReceivableCard
      receivable={
        props.empty
          ? null
          : buildReceivable({
              rounds,
              settlements,
              rows: new Map(),
              issues: [{ orderId: 'held', type: 'PROVIDER_REVERSAL_DETECTED', status: 'OPEN' }],
            })
      }
      loading={props.loading ?? false}
      error={props.error ?? null}
      onRetry={() => {}}
    />,
  ).replace(/<[^>]+>/g, ' ');

describe('이번 회차 받을 돈 카드', () => {
  it('큰 숫자에는 받을 돈만, 보류·취소·받은 돈은 따로 쓴다', () => {
    const text = render([
      settlement('a', 'pending', 10_000, 'r1'),
      settlement('b', 'confirmed', 20_000, 'r1'),
      settlement('held', 'pending', 40_000, 'r1'),
      settlement('c', 'cancelled', 80_000, 'r1'),
      settlement('d', 'paid', 160_000, 'r1'),
      settlement('e', 'confirmed', 320_000, null),
    ]);
    expect(text).toMatch(/이번 회차 받을 돈\s+12월 24일 배송 회차\s+30,000원/);
    expect(text).toMatch(/지급 보류\s+1건 · 40,000원/);
    expect(text).toMatch(/취소·환불한 주문\s+1건 · 80,000원/);
    expect(text).toMatch(/이미 받은 돈\s+1건 · 160,000원/);
    expect(text).toMatch(/지난 회차에서 받을 돈\s+1건 · 320,000원/);
  });

  it('회차를 모르는 옛 정산만 있으면 그 돈을 받을 돈으로 보인다', () => {
    const text = render([settlement('e', 'confirmed', 320_000, null)]);
    expect(text).toMatch(/받을 돈\s+320,000원/);
    expect(text).not.toContain('이번 회차');
  });

  it('받지 못한 금액을 0원으로 보이지 않는다', () => {
    const failed = render([], { empty: true, error: '정산을 불러오지 못했습니다.' });
    expect(failed).toContain('정산을 불러오지 못했습니다.');
    expect(failed).not.toContain('0원');
    expect(render([], { empty: true, loading: true })).not.toContain('0원');
  });

  it('이전에 받은 금액이면 최신이 아니라고 밝힌다', () => {
    const text = render([settlement('a', 'pending', 10_000, 'r1')], { error: '실패' });
    expect(text).toContain('이전 내용을 보여 줘요');
    expect(text).toContain('10,000원');
  });
});
