import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PayoutAccountStatus } from '../../../hooks/usePayoutAccountStatus.state';
import { buildReceivable, type ReceivableSettlement } from '../../../lib/receivable';
import { ReceivableCard } from './ReceivableCard';

const settlement = (
  id: string,
  status: ReceivableSettlement['status'],
  netAmount: number,
  roundId: string | null,
  payout: Partial<ReceivableSettlement> = {},
): ReceivableSettlement => ({
  id,
  orderId: id,
  roundId,
  status,
  totalAmount: netAmount,
  platformFee: 0,
  netAmount,
  payoutState: status === 'pending' ? 'scheduled' : status === 'confirmed' ? 'ready' : null,
  payableDate: status === 'pending' ? '2027-02-03' : null,
  ...payout,
});
const rounds = [
  { id: 'r1', name: '12월 24일 배송 회차', schedule: { deliveryStartAt: '2026-12-24T00:00:00Z' } },
];
const render = (
  settlements: ReceivableSettlement[],
  props: {
    loading?: boolean;
    error?: string | null;
    empty?: boolean;
    unfinished?: number | 'failed' | null;
    account?: PayoutAccountStatus;
  } = {},
) =>
  renderToStaticMarkup(
    <ReceivableCard
      receivable={props.empty ? null : buildReceivable(rounds, settlements)}
      account={props.account ?? 'registered'}
      unfinished={props.unfinished ?? null}
      loading={props.loading ?? false}
      error={props.error ?? null}
      onRetry={() => {}}
    />,
  )
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

describe('이번 회차 받을 돈 카드', () => {
  it('큰 숫자에는 받을 돈만, 보류·취소·받은 돈은 따로 쓴다', () => {
    const text = render([
      settlement('a', 'pending', 10_000, 'r1'),
      settlement('b', 'confirmed', 20_000, 'r1'),
      settlement('held', 'pending', 40_000, 'r1', { payoutState: 'held', payableDate: null }),
      settlement('c', 'cancelled', 80_000, 'r1'),
      settlement('d', 'paid', 160_000, 'r1'),
      settlement('e', 'confirmed', 320_000, null),
    ]);
    expect(text).toContain('이번 회차 받을 돈 12월 24일 배송 회차 30,000원');
    expect(text).toContain('지금 입금할 수 있어요 20,000원');
    expect(text).toContain('2월 3일(수)부터 입금할 수 있어요 10,000원');
    expect(text).toContain('지급 보류 1건 · 40,000원');
    // 보류 사유는 서버가 지급을 막는 두 경우를 모두 담는다.
    expect(text).toMatch(/결제사 취소·분쟁[^.]*취소·환불/);
    expect(text).toContain('취소·환불한 주문 1건 · 80,000원');
    expect(text).toContain('이미 받은 돈 1건 · 160,000원');
    expect(text).toContain('지난 회차에서 받을 돈 1건 · 320,000원 지금 입금할 수 있어요');
  });

  it('정산 계좌가 없으면 지금 입금할 수 있다고 하지 않고 등록할 곳을 보인다', () => {
    const list = [
      settlement('b', 'confirmed', 20_000, 'r1'),
      settlement('e', 'confirmed', 1, null),
    ];
    const text = render(list, { account: 'missing' });
    expect(text).not.toContain('지금 입금할 수 있어요');
    expect(text).toContain('계좌를 등록하면 입금할 수 있어요');
    expect(text).toContain('정산 계좌 등록');
    expect(render(list)).not.toContain('정산 계좌 등록');
    // 받을 돈이 없으면 재촉하지 않는다.
    expect(render([settlement('d', 'paid', 1, 'r1')], { account: 'missing' })).not.toContain(
      '정산 계좌 등록',
    );
  });

  it('날짜가 여럿이면 날짜별 금액을 볼 곳을 알린다', () => {
    const text = render([
      settlement('a', 'pending', 10_000, 'r1', { payableDate: '2027-02-03' }),
      settlement('b', 'pending', 10_000, 'r1', { payableDate: '2027-02-02' }),
    ]);
    expect(text).toContain('2월 2일(화)부터 차례로 입금할 수 있어요');
    expect(text).toContain('주문별 상세');
  });

  it('약속한 입금일로 읽히는 말을 쓰지 않는다', () => {
    const text = render([
      settlement('a', 'pending', 10_000, 'r1'),
      settlement('b', 'pending', 10_000, 'r1', { payableDate: null }),
    ]);
    expect(text).toContain('확인하고 있어요');
    expect(text).not.toMatch(/입금 예정|입금됩니다|입금돼요/);
  });

  it('배송이 끝나지 않은 주문에는 날짜를 지어내지 않고, 배송이 끝나면 나온다고 쓴다', () => {
    const waiting = render([settlement('d', 'paid', 160_000, 'r1')], { unfinished: 3 });
    expect(waiting).toContain('배송이 끝나지 않은 주문 3건');
    expect(waiting).toContain('배송이 끝나면 받을 돈에 더해지고 입금할 수 있는 날이 나와요');
    expect(waiting).not.toMatch(/월 \d+일\(/);
    expect(render([])).toContain('배송이 끝나면 받을 돈과 입금할 수 있는 날이 여기에 나와요');
    // 건수를 받지 못했으면 없는 것처럼 숨기지 않는다.
    expect(render([settlement('a', 'pending', 1, 'r1')], { unfinished: 'failed' })).toContain(
      '배송이 끝나지 않은 주문 확인하지 못했어요',
    );
  });

  it('회차를 모르는 옛 정산만 있으면 그 돈을 받을 돈으로 보인다', () => {
    const text = render([settlement('e', 'confirmed', 320_000, null)]);
    expect(text).toContain('받을 돈 320,000원');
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
