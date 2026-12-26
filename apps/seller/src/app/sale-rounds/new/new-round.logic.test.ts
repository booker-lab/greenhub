import type { Product } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import type { CreateSaleRoundInput, SellerSaleRound } from '@/hooks/useSaleRounds';
import { validateRoundFormInput } from '../[id]/RoundForm.logic';
import {
  buildNewRoundTemplate,
  buildRepeatRoundTemplate,
  DEFAULT_DELIVERY_REGION,
  defaultRoundName,
  describeShortenedOrderPeriod,
  nextCycleSchedule,
  nextRoundSchedule,
  pickRepeatSource,
} from './new-round.logic';

// KST 시각을 UTC Date로 만든다.
const kst = (iso: string) => new Date(`${iso}+09:00`);
const toKstLocal = (iso: string) =>
  new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16);

function product(overrides: Partial<Product>): Product {
  return {
    id: 'p',
    storeId: 'store-1',
    name: '상품',
    images: ['https://example.test/p.jpg'],
    price: 30000,
    saleType: 'normal',
    isActive: true,
    ...overrides,
  } as Product;
}

describe('새 회차 기본 일정', () => {
  it('월요일 오후에는 그 주 목요일 10:00 시작·일요일 24:00 마감·월 07:00 경매·화 00:00~09:00 배송', () => {
    const schedule = nextRoundSchedule(kst('2026-09-28T17:00:00'));

    expect(toKstLocal(schedule.orderOpenAt)).toBe('2026-10-01T10:00');
    expect(toKstLocal(schedule.orderCloseAt)).toBe('2026-10-05T00:00');
    expect(toKstLocal(schedule.auctionAt)).toBe('2026-10-05T07:00');
    expect(toKstLocal(schedule.deliveryStartAt)).toBe('2026-10-06T00:00');
    expect(toKstLocal(schedule.deliveryEndAt)).toBe('2026-10-06T09:00');
    expect(schedule.timezone).toBe('Asia/Seoul');
  });

  it('주문 시작까지 1시간 이하로 남으면 다음 주기로 넘긴다', () => {
    const schedule = nextRoundSchedule(kst('2026-10-01T09:30:00'));

    expect(toKstLocal(schedule.orderOpenAt)).toBe('2026-10-08T10:00');
    expect(toKstLocal(schedule.orderCloseAt)).toBe('2026-10-12T00:00');
  });

  it('일요일 밤(KST)에도 다음 주 목요일 시작 주기를 고른다', () => {
    // UTC로는 일요일 14:30이지만 KST로는 일요일 23:30이다.
    const schedule = nextRoundSchedule(kst('2026-10-04T23:30:00'));

    expect(toKstLocal(schedule.orderOpenAt)).toBe('2026-10-08T10:00');
    expect(toKstLocal(schedule.orderCloseAt)).toBe('2026-10-12T00:00');
  });

  it('배송일 기준으로 회차 이름을 만든다', () => {
    expect(defaultRoundName(nextRoundSchedule(kst('2026-09-28T17:00:00')))).toBe(
      '10월 6일 배송 회차',
    );
  });
});

describe('새 회차 템플릿', () => {
  const products = [
    product({ id: 'normal-1', name: '만천홍', price: 25000 }),
    product({ id: 'group-1', name: 'k9', saleType: 'group' }),
    product({ id: 'inactive-1', name: '비활성', isActive: false }),
    product({ id: 'normal-2', name: '빅립', price: 30000, images: [] }),
  ];

  it('활성 일반 판매 상품만 현재 가격·한도 10개·순서대로 넣고 공동구매·비활성은 뺀다', () => {
    const round = buildNewRoundTemplate(products, 'store-1', kst('2026-09-28T17:00:00'));

    expect(round.status).toBe('DRAFT');
    expect(round.deliveryRegion).toEqual(DEFAULT_DELIVERY_REGION);
    expect(round.limits).toEqual({ maxDeliveryAddresses: 15, maxItemQuantity: 30 });
    expect(
      round.items.map(({ productId, roundPrice, saleLimitQuantity, displayOrder }) => ({
        productId,
        roundPrice,
        saleLimitQuantity,
        displayOrder,
      })),
    ).toEqual([
      { productId: 'normal-1', roundPrice: 25000, saleLimitQuantity: 10, displayOrder: 0 },
      { productId: 'normal-2', roundPrice: 30000, saleLimitQuantity: 10, displayOrder: 1 },
    ]);
    expect(round.items[1]?.productImageUrlSnapshot).toBeNull();
  });

  it('템플릿 값은 회차 양식 검증을 그대로 통과한다', () => {
    const round = buildNewRoundTemplate(products, 'store-1', kst('2026-09-28T17:00:00'));
    const input: CreateSaleRoundInput = {
      name: round.name,
      schedule: round.schedule,
      deliveryRegion: round.deliveryRegion,
      limits: round.limits,
      items: round.items.map(({ productId, roundPrice, saleLimitQuantity, displayOrder }) => ({
        productId,
        roundPrice,
        saleLimitQuantity,
        displayOrder,
      })),
    };

    expect(validateRoundFormInput(input)).toEqual([]);
  });
});

describe('지난 회차를 다음 주기로 옮긴다(work-app-convenience-plan.md Q67)', () => {
  const products = [
    product({ id: 'p1', name: '만천홍(새 이름)', price: 26000 }),
    product({ id: 'p2', name: '빅립' }),
    product({ id: 'inactive', name: '비활성', isActive: false }),
    product({ id: 'group', name: '공동구매', saleType: 'group' }),
  ];
  const base = buildNewRoundTemplate(products, 'store-1', kst('2026-09-28T17:00:00'));
  const item = (productId: string, name: string, patch: object = {}) => ({
    ...base.items[0],
    id: `item-${productId}`,
    productId,
    productNameSnapshot: name,
    roundPrice: 21000,
    saleLimitQuantity: 7,
    ...patch,
  });
  const source: SellerSaleRound = {
    ...base,
    id: 'round-last',
    name: '10월 7일 배송 회차',
    status: 'COMPLETED',
    // 기본 요일과 다른 회차: 수요일 배송.
    schedule: {
      orderOpenAt: kst('2026-10-02T09:00:00').toISOString(),
      orderCloseAt: kst('2026-10-05T22:00:00').toISOString(),
      auctionAt: kst('2026-10-06T06:30:00').toISOString(),
      deliveryStartAt: kst('2026-10-07T01:00:00').toISOString(),
      deliveryEndAt: kst('2026-10-07T10:00:00').toISOString(),
      timezone: 'Asia/Seoul',
    },
    limits: { maxDeliveryAddresses: 22, maxItemQuantity: 44 },
    carrotLandingUrl: 'https://greenlove.co.kr/?round=round-last',
    items: [
      item('p2', '빅립', { displayOrder: 3, roundNote: '이번 주만 싸요' }),
      item('gone', '지운 꽃', { displayOrder: 4 }),
      item('p1', '만천홍', { displayOrder: 5, roundPrice: 19000, saleLimitQuantity: 3 }),
      item('inactive', '비활성', { displayOrder: 6 }),
      item('group', '공동구매', { displayOrder: 7 }),
    ],
  };

  it('요일과 시각을 지키며 한 주 뒤로 옮기고, 이미 지났으면 더 뒤로 옮긴다', () => {
    const next = nextCycleSchedule(source.schedule, kst('2026-10-07T12:00:00'));
    expect(toKstLocal(next.orderOpenAt)).toBe('2026-10-09T09:00');
    expect(toKstLocal(next.orderCloseAt)).toBe('2026-10-12T22:00');
    expect(toKstLocal(next.auctionAt)).toBe('2026-10-13T06:30');
    expect(toKstLocal(next.deliveryStartAt)).toBe('2026-10-14T01:00');
    expect(toKstLocal(next.deliveryEndAt)).toBe('2026-10-14T10:00');

    // 세 주를 쉬었다. 주문 시작까지 한 시간도 안 남은 주기는 건너뛴다.
    const later = nextCycleSchedule(source.schedule, kst('2026-10-23T08:30:00'));
    expect(toKstLocal(later.orderOpenAt)).toBe('2026-10-30T09:00');
    // 아직 오지 않은 회차를 본보기로 써도 같은 주에 겹치지 않는다.
    const ahead = nextCycleSchedule(source.schedule, kst('2026-09-28T12:00:00'));
    expect(toKstLocal(ahead.orderOpenAt)).toBe('2026-10-09T09:00');
  });

  it('주문을 한 주 넘게 받은 회차 뒤에도 한 주를 건너뛰지 않고 주문 시작만 줄인다', () => {
    const long = {
      orderOpenAt: kst('2026-10-04T10:00:00').toISOString(),
      orderCloseAt: kst('2026-10-12T00:00:00').toISOString(),
      auctionAt: kst('2026-10-12T07:00:00').toISOString(),
      deliveryStartAt: kst('2026-10-13T00:00:00').toISOString(),
      deliveryEndAt: kst('2026-10-13T09:00:00').toISOString(),
      timezone: 'Asia/Seoul' as const,
    };
    const next = nextCycleSchedule(long, kst('2026-10-13T15:00:00'));
    expect(toKstLocal(next.orderOpenAt)).toBe('2026-10-15T10:00');
    expect(toKstLocal(next.orderCloseAt)).toBe('2026-10-19T00:00');
    expect(toKstLocal(next.deliveryStartAt)).toBe('2026-10-20T00:00');
    expect(describeShortenedOrderPeriod(long, next.orderOpenAt)).toBe(
      '지난 회차는 주문을 한 주 넘게 받았어요. 이번에는 10월 15일 (목) 10:00부터 받게 채웠어요.',
    );
    // 꼭 한 주까지는 그대로 옮긴다.
    const week = { ...long, orderOpenAt: kst('2026-10-05T00:00:00').toISOString() };
    expect(describeShortenedOrderPeriod(week, week.orderOpenAt)).toBeNull();
    const kept = nextCycleSchedule(week, kst('2026-10-11T12:00:00'));
    expect(toKstLocal(kept.orderOpenAt)).toBe('2026-10-12T00:00');
  });

  it('해가 바뀌어도 한국 날짜로 옮긴다', () => {
    const next = nextCycleSchedule(
      {
        orderOpenAt: kst('2026-12-24T10:00:00').toISOString(),
        orderCloseAt: kst('2026-12-28T00:00:00').toISOString(),
        auctionAt: kst('2026-12-28T07:00:00').toISOString(),
        deliveryStartAt: kst('2026-12-29T00:00:00').toISOString(),
        deliveryEndAt: kst('2026-12-29T09:00:00').toISOString(),
        timezone: 'Asia/Seoul',
      },
      kst('2026-12-29T12:00:00'),
    );
    expect(toKstLocal(next.deliveryStartAt)).toBe('2027-01-05T00:00');
    expect(defaultRoundName(next)).toBe('1월 5일 배송 회차');
  });

  it('가격·수량·한도를 옮기고 한마디와 당근 링크는 비운다', () => {
    const { round, removedNames } = buildRepeatRoundTemplate(
      source,
      products,
      'store-1',
      kst('2026-10-07T12:00:00'),
    );
    expect(round).toMatchObject({
      id: 'new',
      status: 'DRAFT',
      name: '10월 14일 배송 회차',
      limits: { maxDeliveryAddresses: 22, maxItemQuantity: 44 },
      carrotLandingUrl: null,
      completedAt: null,
      counters: { orderedItemQuantity: 0, orderedDeliveryAddresses: 0 },
    });
    expect(
      round.items.map((entry) => [
        entry.productId,
        entry.productNameSnapshot,
        entry.roundPrice,
        entry.saleLimitQuantity,
        entry.displayOrder,
        entry.orderedQuantity,
        entry.roundNote,
      ]),
    ).toEqual([
      ['p2', '빅립', 21000, 7, 0, 0, undefined],
      ['p1', '만천홍(새 이름)', 19000, 3, 1, 0, undefined],
    ]);
    // 지운 상품·비활성 상품·공동구매로 바뀐 상품은 빼고 이름을 알린다.
    expect(removedNames).toEqual(['지운 꽃', '비활성', '공동구매']);
  });

  it('배송이 가장 늦은 회차를 본보기로 쓰고 취소·취소 중·작성 중은 쓰지 않는다', () => {
    const at = (id: string, day: string, patch: object = {}) => ({
      ...source,
      id,
      schedule: { ...source.schedule, deliveryStartAt: kst(`${day}T01:00:00`).toISOString() },
      ...patch,
    });
    const cancelling = {
      status: 'CANCELLING' as const,
      reason: '취소',
      failedOrderId: null,
      updatedAt: '2026-10-07T00:00:00.000Z',
      completedAt: null,
    };
    expect(
      pickRepeatSource([
        at('old', '2026-09-30'),
        at('last', '2026-10-07', { status: 'CLOSED' }),
        at('draft', '2026-10-14', { status: 'DRAFT' }),
        at('cancelled', '2026-10-21', { status: 'CANCELLED' }),
        at('cancelling', '2026-10-28', { status: 'SCHEDULED', cancellation: cancelling }),
      ])?.id,
    ).toBe('last');
    expect(pickRepeatSource([at('draft', '2026-10-14', { status: 'DRAFT' })])).toBeNull();
    expect(pickRepeatSource([])).toBeNull();
  });
});
