import { describe, expect, it } from 'vitest';
import {
  buildPurchaseProgress,
  countCancellingQuantities,
  readBoughtInput,
} from './purchase-progress';

const LINES = [
  { productId: 'p1', productName: '빅립', orderedQuantity: 4 },
  { productId: 'p2', productName: '만천홍', orderedQuantity: 5 },
  { productId: 'p3', productName: 'v3', orderedQuantity: 0 },
];

describe('산 꽃과 남은 꽃', () => {
  it('적기 전에는 주문 수량이 모두 남은 개수다', () => {
    const progress = buildPurchaseProgress(LINES, {});
    expect(progress).toMatchObject({ needed: 9, missing: 9, recorded: false, done: false });
    // 주문도 산 것도 없는 품목은 빼고 보인다.
    expect(progress.lines.map((line) => line.productId)).toEqual(['p1', 'p2']);
    expect(progress.lines[0]).toMatchObject({ needed: 4, bought: null, missing: 4, surplus: 0 });
  });

  it('산 개수를 빼면 품목마다 남은 개수가 나온다', () => {
    const progress = buildPurchaseProgress(LINES, { p1: 4, p2: 3 });
    expect(progress).toMatchObject({ missing: 2, recorded: true, done: false });
    expect(progress.lines.map((line) => line.missing)).toEqual([0, 2]);
  });

  it('한 품목을 더 사도 다른 품목의 모자란 개수를 채우지 않는다', () => {
    expect(buildPurchaseProgress(LINES, { p1: 9, p2: 0 })).toMatchObject({
      missing: 5,
      done: false,
    });
  });

  it('취소로 필요한 개수가 줄면 산 개수는 그대로 두고 남는 개수를 알린다', () => {
    const progress = buildPurchaseProgress(
      [
        { productId: 'p1', productName: '빅립', orderedQuantity: 2 },
        { productId: 'p2', productName: '만천홍', orderedQuantity: 0 },
      ],
      { p1: 4, p2: 1 },
    );
    expect(progress.done).toBe(true);
    expect(progress.lines).toMatchObject([
      { bought: 4, missing: 0, surplus: 2 },
      { bought: 1, missing: 0, surplus: 1 },
    ]);
  });

  it('같은 상품이 두 줄이면 한 줄로 합친다(산 개수를 두 번 빼지 않는다)', () => {
    const line = { productId: 'p1', productName: '빅립', orderedQuantity: 2 };
    expect(buildPurchaseProgress([line, line], { p1: 3 }).lines).toMatchObject([
      { needed: 4, missing: 1 },
    ]);
  });

  it('직접 입력은 0 이상 정수만 받고, 비우면 적지 않은 것으로 돌린다', () => {
    expect(readBoughtInput('12')).toBe(12);
    expect(readBoughtInput(' 07 ')).toBe(7);
    expect(readBoughtInput('')).toBeNull();
    for (const text of ['-1', '1.5', '세 개', '100000'])
      expect(readBoughtInput(text)).toBeUndefined();
  });
});

describe('취소가 끝나지 않은 주문의 꽃', () => {
  type CancellingOrder = Parameters<typeof countCancellingQuantities>[0][number];
  // 주문 목록 응답의 품목에는 이름과 수량만 있다(상품 ID는 상세에만 있다).
  const order = (
    status: CancellingOrder['status'],
    cancellationProgress: CancellingOrder['cancellationProgress'],
    items: Array<[string, number]>,
  ): CancellingOrder => ({
    status,
    cancellationProgress,
    orderItems: items.map(([productName, quantity]) => ({ productName, quantity })),
  });

  it('아직 나가지 않은 주문의 몫만 상품별로 센다', () => {
    expect([
      ...countCancellingQuantities([
        order('ACCEPTED', 'stopped', [
          ['V3', 2],
          ['빅립', 1],
        ]),
        order('PREPARING', 'in_progress', [['V3', 1]]),
        order('ACCEPTED', undefined, [['V3', 9]]),
        order('DELIVERED', 'stopped', [['V3', 9]]),
        { status: 'ACCEPTED', cancellationProgress: 'stopped' },
      ]),
    ]).toEqual([
      ['V3', 3],
      ['빅립', 1],
    ]);
  });

  it('살 개수에서 빼고, 뺀 개수를 함께 알린다', () => {
    const line = { productId: 'p1', productName: 'V3', orderedQuantity: 10 };
    const progress = buildPurchaseProgress([line], { p1: 8 }, new Map([['V3', 2]]));
    expect(progress).toMatchObject({ needed: 8, missing: 0, done: true });
    expect(progress.lines).toMatchObject([{ needed: 8, cancelling: 2, missing: 0, surplus: 0 }]);
    // 집계가 먼저 줄어든 순간에도 음수가 되지 않는다.
    expect(buildPurchaseProgress([line], { p1: 1 }, new Map([['V3', 12]])).needed).toBe(0);
  });
});
