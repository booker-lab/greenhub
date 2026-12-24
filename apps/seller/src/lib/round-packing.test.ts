import type { OrderStatus, RoundPackingRow } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildPackingListPath,
  findShortageOrders,
  groupPackingRows,
  packingRowName,
} from './round-packing';

const row = (
  n: number,
  status: OrderStatus,
  items: Array<[string, number]> = [['p1', 1]],
  extra: Partial<RoundPackingRow> = {},
): RoundPackingRow => ({
  orderId: `order-${n}`,
  orderNumber: `20261001-00000${n}`,
  status,
  cancelling: false,
  createdAt: `2026-10-01T0${n}:00:00.000Z`,
  buyerName: '김이천',
  recipientName: null,
  addressLabel: `10${n}동`,
  packageLabel: null,
  requestNote: null,
  items: items.map(([productId, quantity]) => ({
    roundItemId: `item-${productId}`,
    productId,
    productName: productId,
    quantity,
    options: [],
  })),
  ...extra,
});
const ids = (rows: readonly RoundPackingRow[]) => rows.map((item) => item.orderId);

describe('포장 목록 묶음', () => {
  it('배송 전 주문만 포장할 것으로 세고, 배송 중이거나 끝난 주문은 상태로 먼저 가른다', () => {
    const groups = groupPackingRows(
      [
        row(1, 'ACCEPTED'),
        row(2, 'PREPARING'),
        row(3, 'DELIVERING'),
        row(4, 'DELIVERED'),
        row(5, 'DELIVERY_HELD'),
      ],
      new Set(['order-2', 'order-4']),
    );
    expect(ids(groups.toPack)).toEqual(['order-1']);
    expect(ids(groups.packed)).toEqual(['order-2']);
    expect(ids(groups.shipped)).toEqual(['order-3', 'order-4', 'order-5']);
  });

  it('"포장하지 마세요"는 배송 전에 취소 중인 주문에만 붙인다(배송 후 환불 중인 주문은 아니다)', () => {
    const groups = groupPackingRows(
      [
        row(1, 'ACCEPTED', undefined, { cancelling: true }),
        row(2, 'PREPARING', undefined, { cancelling: true }),
        row(3, 'DELIVERED', undefined, { cancelling: true }),
        row(4, 'DELIVERING', undefined, { cancelling: true }),
      ],
      new Set(['order-2']),
    );
    expect(ids(groups.cancelling)).toEqual(['order-1', 'order-2']);
    expect(ids(groups.shipped)).toEqual(['order-3', 'order-4']);
    expect(groups.toPack).toEqual([]);
    expect(groups.packed).toEqual([]);
  });

  it('선물은 받는 분 이름을, 아니면 주문자 이름을 쓴다', () => {
    expect(packingRowName(row(1, 'ACCEPTED'))).toBe('김이천');
    expect(packingRowName(row(1, 'ACCEPTED', undefined, { recipientName: '박엄마' }))).toBe(
      '박엄마',
    );
    expect(packingRowName(row(1, 'ACCEPTED', undefined, { buyerName: null }))).toBe('이름 없음');
  });

  it('조회 주소는 가게와 회차를 안전하게 넣는다', () => {
    expect(buildPackingListPath('store/1', 'round 1')).toBe(
      '/stores/store%2F1/orders/packing-list?roundId=round%201',
    );
  });
});

describe('모자란 꽃이 든 주문', () => {
  const rows = [
    row(1, 'ACCEPTED', [['p1', 2]]),
    row(2, 'ACCEPTED', [['p2', 1]]),
    row(3, 'ACCEPTED', [
      ['p1', 1],
      ['p2', 3],
    ]),
    row(4, 'PREPARING', [
      ['p1', 1],
      ['p1', 1],
    ]),
  ];

  it('늦게 들어온 주문부터, 모자란 개수를 채우는 주문까지 표시한다', () => {
    const shortage = findShortageOrders(rows, 'p1', 3);
    expect(
      shortage.orders.map((order) => [order.row.orderId, order.quantity, order.needed]),
    ).toEqual([
      ['order-4', 2, true],
      ['order-3', 1, true],
      ['order-1', 2, false],
    ]);
    expect(shortage.neededCount).toBe(2);
  });

  it('취소하면 함께 취소될 그 주문의 다른 상품을 알려 준다', () => {
    const [, second] = findShortageOrders(rows, 'p1', 3).orders;
    expect(second.others.map((item) => [item.productId, item.quantity])).toEqual([['p2', 3]]);
  });

  it('이미 취소 중이거나 배송을 시작한 주문은 고르지 않는다', () => {
    const shortage = findShortageOrders(
      [
        row(1, 'ACCEPTED'),
        row(2, 'ACCEPTED', undefined, { cancelling: true }),
        row(3, 'DELIVERING'),
        row(4, 'DELIVERY_HELD'),
      ],
      'p1',
      1,
    );
    expect(shortage.orders.map((order) => order.row.orderId)).toEqual(['order-1']);
  });

  it('취소 처리 중인 주문의 몫은 빼고 센다(서버는 취소가 끝나야 주문 수량을 줄인다)', () => {
    const shortage = findShortageOrders(
      [
        row(1, 'ACCEPTED'),
        row(2, 'ACCEPTED'),
        row(3, 'ACCEPTED', [['p1', 2]], { cancelling: true }),
        // 배송 후 환불 중인 주문은 꽃을 이미 썼다.
        row(4, 'DELIVERED', [['p1', 5]], { cancelling: true }),
      ],
      'p1',
      3,
    );
    expect(shortage).toMatchObject({ missing: 1, cancellingQuantity: 2, neededCount: 1 });
  });

  it('들어온 시각을 모르는 주문은 맨 뒤에 둔다', () => {
    const shortage = findShortageOrders(
      [row(1, 'ACCEPTED', undefined, { createdAt: null }), row(2, 'ACCEPTED')],
      'p1',
      1,
    );
    expect(shortage.orders.map((order) => order.row.orderId)).toEqual(['order-2', 'order-1']);
  });

  it('모자란 꽃이 없으면 취소할 주문도 없다', () => {
    expect(findShortageOrders(rows, 'p1', 0).neededCount).toBe(0);
  });
});
