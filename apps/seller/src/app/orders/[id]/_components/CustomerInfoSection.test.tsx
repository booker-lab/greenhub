import type { Order } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CustomerInfoSection } from './CustomerInfoSection';

const render = (order: Partial<Order>) =>
  renderToStaticMarkup(
    <CustomerInfoSection order={{ id: 'order-1', buyerName: '김손님', ...order } as Order} />,
  );

describe('주문 상세 고객 정보의 온 곳', () => {
  it('온 곳을 한 줄로 보인다', () => {
    const html = render({ acquisitionSource: 'instagram' });
    expect(html.match(/온 곳/g)).toHaveLength(1);
    expect(html).toContain('인스타그램');
  });

  it('온 곳을 싣지 않는 예전 API 응답에서도 화면이 깨지지 않는다', () => {
    const html = render({});
    expect(html).toContain('김손님');
    expect(html).toContain('온 곳');
    expect(html).toContain('알 수 없음');
  });
});
