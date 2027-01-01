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

describe('전화를 받았을 때 볼 것', () => {
  it('이름·연락처·주소·요청사항·전화 걸기를 한 카드에 모은다', () => {
    const html = render({
      deliveryPhone: '010-1234-5678',
      deliveryMethod: 'direct',
      deliveryAddress: {
        address: '경기도 이천시 증신로 20',
        addressDetail: '101동 302호',
        zipCode: '17379',
      },
      requestNote: '문 앞에 놓아 주세요',
    });
    const order = ['김손님', '010-1234-5678', '101동 302호', '문 앞에 놓아 주세요', '전화 걸기'];
    const places = order.map((text) => html.indexOf(text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(html).toContain('경기도 이천시 증신로 20 101동 302호 (17379)');
  });

  it('거점 픽업 주문에는 손님 주소를 적지 않는다', () => {
    const html = render({
      deliveryMethod: 'hub',
      deliveryAddress: { address: '경기도 이천시 증신로 20', addressDetail: '', zipCode: '' },
    });
    expect(html).not.toContain('증신로');
  });
});
