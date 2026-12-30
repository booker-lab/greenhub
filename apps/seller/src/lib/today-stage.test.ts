import type { Order, OrderStatus, SaleRoundCancellation, SaleRoundStatus } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import { countRoundOrders } from './round-orders';
import {
  countTodayOrders,
  formatDayTime,
  formatWeekday,
  midnightText,
  orderTodayRounds,
  resolveTodayStage,
  TODAY_STAGE_STEP,
  TODAY_STEPS,
  type TodayRound,
} from './today-stage';

const SCHEDULE = {
  orderOpenAt: '2026-09-28T00:00:00.000Z',
  orderCloseAt: '2026-09-30T15:00:00.000Z',
  auctionAt: '2026-10-01T03:00:00.000Z',
  deliveryStartAt: '2026-10-02T11:00:00.000Z',
  deliveryEndAt: '2026-10-03T00:00:00.000Z',
  timezone: 'Asia/Seoul',
} as TodayRound['schedule'];

const round = (
  id: string,
  status: SaleRoundStatus,
  schedule: Partial<TodayRound['schedule']> = {},
  cancellation: SaleRoundCancellation | null = null,
): TodayRound => ({ id, status, schedule: { ...SCHEDULE, ...schedule }, cancellation });

const counts = (...statuses: OrderStatus[]) =>
  countRoundOrders(statuses.map((status) => ({ status })));

const BEFORE_AUCTION = Date.parse(SCHEDULE.auctionAt) - 1;
const AUCTION = Date.parse(SCHEDULE.auctionAt);

describe('오늘 할 일 단계', () => {
  it.each([
    ['SCHEDULED', 'SCHEDULED'],
    ['OPEN', 'OPEN'],
    ['DRAFT', null],
    ['COMPLETED', null],
    ['CANCELLED', null],
  ] as const)('%s 회차는 주문과 상관없이 %s', (status, stage) => {
    expect(resolveTodayStage(round('a', status), counts('ACCEPTED'), AUCTION)).toBe(stage);
  });

  it.each([
    ['경매 전 + 결제 완료', BEFORE_AUCTION, counts('ACCEPTED', 'PREPARING'), 'AUCTION'],
    ['경매 시각부터는 포장·준비', AUCTION, counts('ACCEPTED'), 'PREPARE'],
    ['주문 확정도 준비 시작 전이다', AUCTION, counts('CONFIRMED', 'DELIVERING'), 'PREPARE'],
    ['모두 준비 시작함', AUCTION, counts('PREPARING', 'DELIVERED'), 'READY'],
    ['하나라도 출발함', AUCTION, counts('PREPARING', 'DELIVERING'), 'DELIVERING'],
    ['보류만 남음', AUCTION, counts('DELIVERY_HELD', 'DELIVERED'), 'HELD'],
    ['결제 대기만 남음', AUCTION, counts('PENDING', 'DELIVERED'), 'PAYMENT'],
    ['남은 주문 없음', AUCTION, counts('DELIVERED', 'CANCELLED', 'REVIEWED'), 'FINISHED'],
    ['주문이 하나도 없음', BEFORE_AUCTION, counts(), 'FINISHED'],
  ] as const)('마감 회차: %s', (_name, now, orderCounts, stage) => {
    expect(resolveTodayStage(round('a', 'CLOSED'), orderCounts, now)).toBe(stage);
  });

  it('취소가 끝나지 않은 주문은 살 꽃·포장·배송에 세지 않고, 그 주문만 남으면 취소를 끝낼 차례다', () => {
    const order = (status: OrderStatus, cancellationProgress?: Order['cancellationProgress']) => ({
      status,
      cancellationProgress,
    });
    const stage = (orders: ReturnType<typeof order>[]) => {
      const { counts: left, cancelling } = countTodayOrders(orders);
      return resolveTodayStage(round('a', 'CLOSED'), left, AUCTION, cancelling);
    };
    expect(stage([order('ACCEPTED', 'in_progress'), order('PREPARING')])).toBe('READY');
    expect(stage([order('ACCEPTED', 'stopped'), order('DELIVERED')])).toBe('CANCELLING');
    expect(stage([order('DELIVERY_HELD', 'in_progress')])).toBe('CANCELLING');
    // 배송을 마친 주문의 환불은 회차를 끝내는 데 걸리지 않는다.
    expect(stage([order('DELIVERED', 'stopped')])).toBe('FINISHED');
  });

  it('단계 번호는 막대 칸 수를 넘지 않는다', () => {
    for (const step of Object.values(TODAY_STAGE_STEP)) {
      expect(step).toBeLessThanOrEqual(TODAY_STEPS.length);
    }
  });
});

describe('오늘 보일 회차 순서', () => {
  it('남은 주문이 있는 마감 회차, 끝난 마감 회차, 주문받는 회차, 주문 시작 전 회차 순서다', () => {
    const rounds = [
      round('scheduled', 'SCHEDULED'),
      round('open-late', 'OPEN', { orderCloseAt: '2026-10-09T00:00:00.000Z' }),
      round('open-soon', 'OPEN'),
      round('closed-empty', 'CLOSED'),
      round('closed-late', 'CLOSED', { deliveryStartAt: '2026-10-05T00:00:00.000Z' }),
      round('closed-soon', 'CLOSED'),
      round('draft', 'DRAFT'),
      round('completed', 'COMPLETED'),
      round('cancelled', 'CANCELLED'),
    ];
    const orders = [{ roundId: 'closed-late' }, { roundId: 'closed-soon' }, { roundId: null }];
    expect(orderTodayRounds(rounds, orders, AUCTION).map(({ id }) => id)).toEqual([
      'closed-soon',
      'closed-late',
      'closed-empty',
      'open-soon',
      'open-late',
      'scheduled',
    ]);
  });

  describe('보류가 남은 채 배송이 끝난 지난 회차', () => {
    const now = Date.parse('2027-01-31T23:10:00.000Z');
    const schedule = (day: string) => ({
      deliveryStartAt: `${day}T00:00:00+09:00`,
      deliveryEndAt: `${day}T09:00:00+09:00`,
    });
    const past = round('past', 'CLOSED', schedule('2027-01-26'));
    const next = round('next', 'CLOSED', schedule('2027-02-02'));
    const orders = [{ roundId: 'past' }, { roundId: 'next' }];
    const order = (...rounds: TodayRound[]) =>
      orderTodayRounds(rounds, orders, now).map(({ id }) => id);

    it('살 꽃이 있는 새 회차 뒤로 간다', () => {
      expect(order(past, next)).toEqual(['next', 'past']);
    });

    it('마감한 새 회차가 없으면 지금처럼 맨 앞이다', () => {
      expect(order(past)).toEqual(['past']);
      expect(order(round('open', 'OPEN'), past)).toEqual(['past', 'open']);
    });

    it('배송 종료 시각을 읽지 못하면 순서를 바꾸지 않는다', () => {
      const unknown = { ...past, schedule: { ...past.schedule, deliveryEndAt: '' } };
      expect(order(next, unknown)).toEqual(['past', 'next']);
    });
  });

  it('취소를 처리하는 중인 회차는 고르지 않는다', () => {
    const cancelling = round(
      'a',
      'CLOSED',
      {},
      {
        status: 'CANCELLING',
        reason: '경매 취소',
        failedOrderId: null,
        updatedAt: SCHEDULE.auctionAt,
        completedAt: null,
      },
    );
    expect(orderTodayRounds([cancelling], [{ roundId: 'a' }], AUCTION)).toEqual([]);
  });
});

it('요일과 시각은 한국 시간으로 쓴다', () => {
  expect(formatWeekday('2026-09-30T16:00:00.000Z')).toBe('목요일');
  expect(formatDayTime('2026-09-30T15:00:00.000Z')).toBe('10월 1일 (목) 00:00');
  expect(formatDayTime('2026-10-02T05:30:00.000Z')).toBe('10월 2일 (금) 14:30');
  expect(formatDayTime('')).toBe('—');
});

it('자정과 0시대는 손님 화면처럼 전날 밤으로도 읽는다', () => {
  // 2027-01-25(월) 00:00·00:30·01:00·23:59 KST
  expect(midnightText('2027-01-24T15:00:00.000Z')).toBe('일요일 밤 12시');
  expect(midnightText('2027-01-24T15:30:00.000Z')).toBe('일요일 밤 12시 30분');
  expect(midnightText('2027-01-24T16:00:00.000Z')).toBeNull();
  expect(midnightText('2027-01-25T14:59:00.000Z')).toBeNull();
  expect(midnightText('')).toBeNull();
});
