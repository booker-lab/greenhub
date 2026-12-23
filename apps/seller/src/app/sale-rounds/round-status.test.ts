import type { SaleRoundStatus } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import { formatRoundTime, groupRounds, type RoundListItem } from './round-status';

function round(
  id: string,
  status: SaleRoundStatus,
  day: number,
  cancellation: 'LOCAL_FAILED' | null = null,
): RoundListItem {
  const at = `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`;
  return {
    id,
    status,
    schedule: {
      orderOpenAt: at,
      orderCloseAt: at,
      auctionAt: at,
      deliveryStartAt: at,
      deliveryEndAt: at,
      timezone: 'Asia/Seoul',
    },
    cancellation: cancellation && ({ status: cancellation } as RoundListItem['cancellation']),
  };
}
const ids = (rounds: RoundListItem[]) => rounds.map(({ id }) => id);

describe('groupRounds', () => {
  const rounds = [
    round('done-old', 'COMPLETED', 1),
    round('scheduled', 'SCHEDULED', 20),
    round('open', 'OPEN', 15),
    round('draft', 'DRAFT', 28),
    round('closed-late', 'CLOSED', 12),
    round('closed-early', 'CLOSED', 10),
    round('cancelled', 'CANCELLED', 8),
    round('stuck', 'SCHEDULED', 30, 'LOCAL_FAILED'),
  ];

  it('멈춘 취소, 배송할 회차, 주문받는 회차, 시작 전 회차 순으로 먼저 보인다', () => {
    expect(ids(groupRounds(rounds).active)).toEqual([
      'stuck',
      'closed-early',
      'closed-late',
      'open',
      'scheduled',
    ]);
  });

  it('작성 중과 끝난 회차를 따로 묶고, 끝난 회차는 최근 배송부터 보인다', () => {
    expect(ids(groupRounds(rounds).draft)).toEqual(['draft']);
    expect(ids(groupRounds(rounds).finished)).toEqual(['cancelled', 'done-old']);
  });

  it('회차를 빠뜨리지 않는다', () => {
    const { active, draft, finished } = groupRounds(rounds);
    expect(ids([...active, ...draft, ...finished]).sort()).toEqual(ids(rounds).sort());
  });
});

describe('formatRoundTime', () => {
  it('한국 시간으로 쓰고, 읽지 못하면 null이다', () => {
    expect(formatRoundTime('2026-09-27T15:00:00.000Z')).toMatch(/9월 28일 \(월\)/);
    expect(formatRoundTime('')).toBeNull();
  });
});
