import type { RoundPackingRow } from '@greenhub/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildRoundLabels } from '../../../../lib/round-labels';
import { PackingOrderCard } from './PackingOrderCard';

const ROW: RoundPackingRow = {
  orderId: 'order-1',
  orderNumber: '20261001-000001',
  status: 'ACCEPTED',
  cancelling: false,
  createdAt: '2026-10-01T03:00:00.000Z',
  buyerName: '김그린',
  recipientName: '박엄마',
  addressLabel: '101동 1203호',
  packageLabel: '祝 개업',
  requestNote: '공동현관 #1234\n문 앞에 놓아 주세요',
  items: [
    {
      roundItemId: 'i1',
      productId: 'p1',
      productName: '빅립',
      quantity: 2,
      options: ['화분: 백자', '토퍼: 감사'],
    },
    { roundItemId: 'i2', productId: 'p2', productName: '만천홍', quantity: 1, options: [] },
  ],
};
const render = (row: Partial<RoundPackingRow> = {}, packed = false) =>
  renderToStaticMarkup(
    <PackingOrderCard row={{ ...ROW, ...row }} packed={packed} onPacked={() => {}} />,
  );

describe('포장할 주문', () => {
  it('포장에 필요한 것을 한 장에 모두 보인다', () => {
    const html = render();
    for (const text of [
      '101동 1203호',
      '박엄마',
      '주문한 분 김그린',
      '빅립',
      '2개',
      '화분: 백자',
      '토퍼: 감사',
      '만천홍',
      '祝 개업',
      '공동현관 #1234',
    ]) {
      expect(html).toContain(text);
    }
  });

  it('문구 택은 화분마다 큰 줄과 작은 줄을 보이고, 화분 번호는 라벨과 같게 주문 전체에서 센다', () => {
    const items = [
      ROW.items[1],
      {
        ...ROW.items[0],
        tagTexts: [
          { main: '축하합니다', sub: '엄마 딸 지은' },
          { main: '사랑해요', sub: '' },
        ],
      },
    ];
    const text = render({ items })
      .replace(/<[^>]+>/g, '|')
      .replace(/\|+/g, '|');
    expect(text).toContain('|문구 택 (화분마다 하나씩 달아 주세요)|빅립|');
    expect(text).toContain('|화분 2/3 큰 줄|축하합니다|화분 2/3 작은 줄|엄마 딸 지은|');
    expect(text).toContain('|화분 3/3 큰 줄|사랑해요|');
    expect(text).not.toContain('화분 3/3 작은 줄');
    const labels = buildRoundLabels([{ ...ROW, items }], 'receiver').labels;
    expect(labels.filter(({ tag }) => tag).map(({ potText }) => potText)).toEqual(['2/3', '3/3']);
  });

  it('문구 택이 없는 주문에는 택 칸을 그리지 않는다', () => {
    expect(render()).not.toContain('문구 택');
  });

  it('누르면 포장했다고 체크하고, 이름으로 어느 주문인지 읽힌다', () => {
    expect(render()).toMatch(
      /role="checkbox"[^>]*aria-checked="false"[^>]*aria-label="101동 1203호 박엄마 포장했어요"/,
    );
    expect(render({}, true)).toContain('aria-checked="true"');
  });

  it('라벨 문구와 요청사항이 없으면 칸을 그리지 않고, 동·호수가 없으면 없다고 쓴다', () => {
    const html = render({ packageLabel: null, requestNote: null, addressLabel: null });
    expect(html).not.toContain('라벨');
    expect(html).not.toContain('요청사항');
    expect(html).toContain('주소 없음');
  });

  it('포장 체크로 주문 상태를 짐작하지 않고, 서버가 준비 중이라고 할 때만 그렇게 보인다', () => {
    expect(render({}, true)).not.toContain('준비 중');
    expect(render({ status: 'PREPARING' })).toContain('준비 중');
  });
});
