import type { Order } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OrderBenchmarkSection } from './OrderBenchmarkSection';

// 옵션 시트를 포함해 모든 토글이 꺼진 상태에서 본다.
vi.mock('@/lib/features', () => ({ isFeatureOn: () => false }));

const item = { productId: 'product-1', roundItemId: 'item-1', productName: '빅립', quantity: 2 };
const render = (order: object) =>
  renderToStaticMarkup(<OrderBenchmarkSection order={{ id: 'order-1', ...order } as Order} />);
const textOf = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

describe('주문 상세의 문구 택', () => {
  it('옵션 스위치가 꺼져 있어도 화분마다 문구를 보이고, 화분 번호는 주문의 화분 전체에서 센다', () => {
    const text = textOf(
      render({
        orderItems: [
          { ...item, productId: 'product-2', productName: '택 없는 난', quantity: 1 },
          {
            ...item,
            quantity: 2,
            tagTexts: [
              { main: '축하합니다', sub: '엄마 딸 지은' },
              { main: '사랑해요', sub: '' },
            ],
          },
        ],
      }),
    );
    expect(text).toContain('문구 택 (화분마다 하나씩 달아 주세요)|빅립|');
    expect(text).toContain('|화분 2/3 큰 줄|축하합니다|화분 2/3 작은 줄|엄마 딸 지은|');
    expect(text).toContain('|화분 3/3 큰 줄|사랑해요|');
    expect(text).not.toContain('화분 3/3 작은 줄');
    expect(text).not.toContain('택 없는 난');
  });

  it('택도 라벨도 없는 주문에는 아무것도 그리지 않는다', () => {
    expect(render({ orderItems: [item] })).toBe('');
    expect(render({ orderItems: [{ ...item, tagTexts: [] }] })).toBe('');
  });
});
