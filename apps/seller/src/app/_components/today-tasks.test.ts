import { readFileSync } from 'node:fs';
import type { Order, OrderStatus } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import { buildTodayTasks, type TaskRound } from './today-tasks';

let seq = 0;

function order(status: OrderStatus, overrides: Partial<Order> = {}): Order {
  seq += 1;
  return {
    id: `order-${seq}`,
    status,
    saleType: 'normal',
    requestedDeliveryDate: null,
    ...overrides,
  } as Order;
}

function round(status: OrderStatus, overrides: Partial<Order> = {}): Order {
  return order(status, { roundId: 'round-1', requestedDeliveryDate: '2026-11-10', ...overrides });
}

const labels = (tasks: ReturnType<typeof buildTodayTasks>) => tasks.map((task) => task.label);

describe('홈 오늘 할 일', () => {
  it('할 일이 없으면 줄을 만들지 않는다', () => {
    expect(buildTodayTasks({ orders: [], today: '2026-11-01' })).toEqual([]);
  });

  it('신규 주문은 결제가 끝난 일반 주문만 센다(결제 전·보류·모집 중·회차 주문 제외)', () => {
    const tasks = buildTodayTasks({
      orders: [
        order('ACCEPTED'),
        order('CONFIRMED', { saleType: 'group' }),
        order('PENDING'),
        order('RECRUITING', { saleType: 'group' }),
        order('DELIVERY_HELD'),
        round('ACCEPTED'),
      ],
      today: '2026-11-01',
    });
    const newOrders = tasks.find((task) => task.key === 'new');
    expect(newOrders).toEqual({
      key: 'new',
      dot: 'var(--color-text)',
      label: '신규 주문 2건 처리하기',
      href: '/orders?tab=ACTION_REQUIRED',
    });
  });

  it('배송 보류는 따로 보이고 배송 보류만 걸린 목록으로 간다', () => {
    const tasks = buildTodayTasks({
      orders: [order('DELIVERY_HELD'), round('DELIVERY_HELD')],
      today: '2026-11-10',
    });
    expect(tasks).toEqual([
      {
        key: 'held',
        dot: 'var(--color-danger)',
        label: '배송 보류 2건 확인',
        href: '/orders?tab=ACTION_REQUIRED&held=1',
      },
    ]);
  });

  it('결제 완료에 머문 회차 주문은 "준비 시작 대기"로 보이고 그 회차 상세로 간다', () => {
    const tasks = buildTodayTasks({
      orders: [round('ACCEPTED'), round('ACCEPTED'), round('PENDING')],
      today: '2026-11-02',
    });
    expect(tasks).toEqual([
      {
        key: 'round-prepare',
        dot: 'var(--color-text)',
        label: '준비 시작 대기 2건',
        href: '/sale-rounds/round-1',
      },
    ]);
  });

  it('할 일 카드에 나온 회차의 준비·배송 줄은 되풀이하지 않고, 보류와 다른 회차는 그대로 센다', () => {
    const orders = [
      round('ACCEPTED'),
      round('DELIVERING'),
      round('DELIVERY_HELD'),
      round('ACCEPTED', { roundId: 'round-2' }),
      order('ACCEPTED'),
    ];
    const today = '2026-11-10';
    expect(labels(buildTodayTasks({ orders, today }))).toEqual([
      '배송 보류 1건 확인',
      '준비 시작 대기 2건',
      '배송할 회차 주문 1건',
      '신규 주문 1건 처리하기',
    ]);
    expect(labels(buildTodayTasks({ orders, today, excludeRoundId: 'round-1' }))).toEqual([
      '배송 보류 1건 확인',
      '준비 시작 대기 1건',
      '신규 주문 1건 처리하기',
    ]);
  });

  it('여러 회차에 걸치면 회차 목록으로 간다', () => {
    const tasks = buildTodayTasks({
      orders: [round('ACCEPTED'), round('ACCEPTED', { roundId: 'round-2' })],
      today: '2026-11-02',
    });
    expect(tasks.find((task) => task.key === 'round-prepare')?.href).toBe('/sale-rounds');
  });

  it('배송 전날 밤에 모두 준비 중이어도 "모두 마쳤어요" 대신 배송할 회차 주문을 보여 준다', () => {
    const orders = [
      round('PREPARING'),
      round('PREPARING'),
      round('DELIVERING'),
      round('DELIVERED'),
    ];
    // 배송 1주 전에는 아직 띄우지 않는다.
    expect(buildTodayTasks({ orders, today: '2026-11-03' })).toEqual([]);
    // 배송 전날(11/9)과 배송일(11/10)에는 할 일로 보인다.
    for (const today of ['2026-11-09', '2026-11-10']) {
      expect(buildTodayTasks({ orders, today })).toEqual([
        {
          key: 'round-delivery',
          dot: 'var(--color-text)',
          label: '배송할 회차 주문 3건',
          href: '/sale-rounds/round-1',
        },
      ]);
    }
    // 배송일이 지나도 남아 있으면 빨간 점으로 남는다.
    expect(buildTodayTasks({ orders, today: '2026-11-11' })[0]).toMatchObject({
      key: 'round-delivery',
      dot: 'var(--color-danger)',
    });
  });

  it('배송일이 지난 회차 주문은 발송 지연으로 세지 않는다(준비 화면도 회차 주문을 빼므로)', () => {
    const tasks = buildTodayTasks({
      orders: [round('PREPARING'), order('ACCEPTED', { requestedDeliveryDate: '2026-11-09' })],
      today: '2026-11-11',
    });
    expect(tasks.find((task) => task.key === 'delayed')?.label).toBe('발송 지연 1건 확인');
  });

  it('취소가 끝나지 않은 주문은 준비·배송 줄에서 빼고, 멈춘 취소만 따로 알린다', () => {
    const inProgress = { cancellationProgress: 'in_progress' } as const;
    const stopped = { cancellationProgress: 'stopped' } as const;
    const tasks = buildTodayTasks({
      orders: [
        order('ACCEPTED', { ...inProgress, requestedDeliveryDate: '2026-11-01' }),
        round('ACCEPTED', inProgress),
        round('PREPARING', { ...stopped, id: 'stuck' }),
      ],
      today: '2026-11-10',
    });
    expect(tasks).toEqual([
      {
        key: 'cancel-stopped',
        dot: 'var(--color-danger)',
        label: '취소가 멈춘 주문 1건 확인',
        href: '/orders/stuck',
      },
    ]);
    expect(
      buildTodayTasks({ orders: [round('PREPARING', stopped), round('ACCEPTED', stopped)] })[0],
    ).toMatchObject({ label: '취소가 멈춘 주문 2건 확인', href: '/orders?tab=WAITING' });
  });

  describe('회차 완료하기', () => {
    const END = Date.parse('2027-01-26T00:00:00.000Z');
    const saleRound = (overrides: Partial<TaskRound> = {}, held = 0) =>
      ({
        id: 'round-1',
        name: '1월 26일 배송 회차',
        status: 'CLOSED',
        cancellation: null,
        counters: { heldOrderCount: held },
        schedule: {
          deliveryStartAt: '2027-01-25T15:00:00.000Z',
          deliveryEndAt: '2027-01-26T00:00:00.000Z',
        },
        ...overrides,
      }) as TaskRound;
    const complete = (rounds: TaskRound[], orders: Order[] = [], nowMs = END) =>
      buildTodayTasks({ orders, rounds, today: '2027-01-26', nowMs }).filter((task) =>
        task.key.startsWith('round-complete'),
      );

    it('배송 종료 시각이 지나고 완료하지 않은 회차만 보이고 그 회차로 간다', () => {
      expect(complete([saleRound()])).toEqual([
        {
          key: 'round-complete-round-1',
          dot: 'var(--color-text)',
          label: '1월 26일 회차 완료하기',
          detail: undefined,
          href: '/sale-rounds/round-1',
        },
      ]);
      expect(complete([saleRound()], [], END - 1)).toEqual([]);
      for (const status of ['DRAFT', 'SCHEDULED', 'COMPLETED', 'CANCELLED'] as const) {
        expect(complete([saleRound({ status })])).toEqual([]);
      }
    });

    it('보류하거나 남은 주문이 있으면 완료할 수 없는 까닭을 쓴다(다른 회차 주문은 세지 않는다)', () => {
      const orders = [round('DELIVERY_HELD'), round('PREPARING', { roundId: 'round-2' })];
      expect(complete([saleRound({}, 1)], orders)[0].detail).toBe('보류 1건을 먼저 끝내야 해요');
      expect(complete([saleRound()], [round('DELIVERING')])[0].detail).toBe(
        '남은 주문 1건을 먼저 끝내야 해요',
      );
      expect(complete([saleRound({}, 1)], [...orders, round('DELIVERING')])[0].detail).toBe(
        '보류 1건과 남은 주문 1건을 먼저 끝내야 해요',
      );
    });

    it('지금 할 일 카드에 나온 회차는 되풀이하지 않는다', () => {
      const tasks = buildTodayTasks({
        orders: [],
        rounds: [saleRound(), saleRound({ id: 'round-2' })],
        excludeRoundId: 'round-1',
        nowMs: END,
      });
      expect(tasks.map((task) => task.href)).toEqual(['/sale-rounds/round-2']);
    });

    it('취소하는 중인 회차는 완료하라고 하지 않는다', () => {
      const cancellation = { status: 'LOCAL_FAILED' } as TaskRound['cancellation'];
      expect(complete([saleRound({ cancellation })])).toEqual([]);
    });
  });

  it('운영 확인·비활성 상품 줄은 넘겨받은 건수로 만든다', () => {
    expect(
      labels(
        buildTodayTasks({ orders: [], openIssueCount: 2, inactiveCount: 1, today: '2026-11-01' }),
      ),
    ).toEqual(['운영 확인 2건 보기', '비활성 상품 1건 점검']);
  });
});

describe('상품을 확인하는 동안의 할 일 카드', () => {
  const source = readFileSync(new URL('./TodayTasks.tsx', import.meta.url), 'utf8');

  it('판매자에게 뜻 없는 점검 문구를 보이지 않고, 확인이 끝날 때까지 다 했다고 말하지 않는다', () => {
    expect(source).not.toMatch(/상품 상태 확인 중|건너뜁니다/);
    expect(source).toMatch(/nothingLeft && readsKnown && !checkingProducts/);
    // 불러오지 못한 것은 숨기지 않는다.
    expect(source).toContain('판매를 멈춘 상품이 있는지 확인하지 못했어요.');
  });
});

describe('"오늘"의 이 회차 주문 숫자', () => {
  it('할 일 카드와 같은 간격으로 다시 받아 옛 숫자에 멈추지 않는다', () => {
    const progress = readFileSync(new URL('./TodayRoundProgress.tsx', import.meta.url), 'utf8');
    expect(progress).toMatch(/pollIntervalMs: SELLER_ORDERS_POLL_INTERVAL_MS/);
  });
});
