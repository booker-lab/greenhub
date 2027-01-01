import type { RoundPackingRow } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import {
  buildRoundLabels,
  DEFAULT_LABEL_SETTINGS,
  excludedMessage,
  layoutRoundLabel,
  orderTailOf,
  parseLabelSize,
  readLabelSettings,
  setAllLabels,
  toggleLabel,
  writeLabelSettings,
} from './round-labels';
import { buildPackingListPath } from './round-packing';

const NOTE = '공동현관 1234 누르고 들어오세요';
const row = (over: Partial<RoundPackingRow> = {}): RoundPackingRow => ({
  orderId: 'order-1',
  orderNumber: '20270117-000012',
  status: 'PREPARING',
  cancelling: false,
  createdAt: '2027-01-17T01:00:00.000Z',
  buyerName: '이준호',
  recipientName: null,
  addressLabel: '101동 1203호',
  packageLabel: null,
  requestNote: NOTE,
  items: [
    {
      roundItemId: 'item-1',
      productId: 'product-1',
      productName: '만천홍',
      quantity: 1,
      options: [],
    },
  ],
  ...over,
});
const item = (productName: string, quantity: number, options: string[] = []) => ({
  roundItemId: null,
  productId: null,
  productName,
  quantity,
  options,
});

describe('받는 집 라벨', () => {
  it('화분마다 한 장이고 주문의 화분 가운데 몇 번째인지 적는다', () => {
    const { labels } = buildRoundLabels(
      [row({ items: [item('만천홍', 2, ['화분: 백자']), item('빅립', 1)] })],
      'receiver',
    );
    expect(labels.map((label) => [label.productName, label.options, label.potText])).toEqual([
      ['만천홍', '화분: 백자', '1/3'],
      ['만천홍', '화분: 백자', '2/3'],
      ['빅립', '', '3/3'],
    ]);
    expect(new Set(labels.map((label) => label.key)).size).toBe(3);
  });

  it('문구 택을 고른 화분에는 그 화분의 택 문구를 적는다', () => {
    const tagTexts = [
      { main: '생신 축하드려요', sub: '사랑하는 딸 지은' },
      { main: 'A / B', sub: '' },
      { main: 'A', sub: 'B' },
    ];
    const { labels } = buildRoundLabels(
      [row({ items: [item('빅립', 1), { ...item('만천홍', 3, ['택: 문구 택']), tagTexts }] })],
      'receiver',
    );
    expect(labels.map((label) => [label.productName, label.potText, label.tag])).toEqual([
      ['빅립', '1/4', ''],
      ['만천홍', '2/4', '택 문구: 생신 축하드려요 · 사랑하는 딸 지은'],
      ['만천홍', '3/4', '택 문구: A / B'],
      ['만천홍', '4/4', '택 문구: A · B'],
    ]);
    const layout = layoutRoundLabel(labels[2], { width: 100, height: 50 }, true);
    expect(layout.texts.map((text) => text.text)).toContain('택 문구: A / B');
  });

  it('선물이면 받는 분, 아니면 주문자 이름을 쓴다', () => {
    const { labels } = buildRoundLabels(
      [row(), row({ orderId: 'order-2', recipientName: '박서연' })],
      'receiver',
    );
    expect(labels.map((label) => label.recipient)).toEqual(['이준호 님', '박서연 님']);
  });

  it('주문번호 끝 네 자리를 쓰고, 없으면 id 끝을 쓴다', () => {
    expect(orderTailOf(row())).toBe('주문 0012');
    expect(orderTailOf(row({ orderNumber: null, orderId: 'abcdef' }))).toBe('주문 CDEF');
  });
});

describe('문구 라벨', () => {
  it('문구를 적은 주문마다 한 장이고 종이에는 문구만 찍는다', () => {
    const { labels } = buildRoundLabels(
      [row(), row({ orderId: 'order-2', packageLabel: '늘 고마워요', items: [item('만천홍', 3)] })],
      'phrase',
    );
    expect(labels).toHaveLength(1);
    expect(labels[0].caption).toContain('101동 1203호');
    const layout = layoutRoundLabel(labels[0], { width: 100, height: 50 }, true);
    expect(layout.texts.map((text) => text.text).join(' ')).toBe('늘 고마워요');
  });
});

describe('빼는 주문', () => {
  const rows = [
    row(),
    row({ orderId: 'cancelling', cancelling: true }),
    row({ orderId: 'delivered', status: 'DELIVERED' }),
    row({ orderId: 'reviewed', status: 'REVIEWED' }),
    // 배송이 끝난 뒤 환불 중인 주문은 배송이 끝난 주문으로 센다.
    row({ orderId: 'refunding', status: 'DELIVERED', cancelling: true }),
    row({ orderId: 'held', status: 'DELIVERY_HELD' }),
  ];

  it('취소가 진행 중이거나 배송이 끝난 주문을 빼고 알린다', () => {
    const result = buildRoundLabels(rows, 'receiver');
    expect(result.labels.map((label) => label.key)).toEqual([
      'receiver:order-1:1',
      'receiver:held:1',
    ]);
    expect(excludedMessage(result)).toBe('취소 중인 주문 1건과 배송이 끝난 주문 3건은 뺐어요.');
  });

  it('문구 라벨에서는 문구가 있는 주문만 센다', () => {
    const result = buildRoundLabels(
      [...rows, row({ orderId: 'x', cancelling: true, packageLabel: '축하해요' })],
      'phrase',
    );
    expect(excludedMessage(result)).toBe('취소 중인 주문 1건은 뺐어요.');
  });

  it('뺀 주문이 없으면 안내하지 않는다', () => {
    expect(excludedMessage(buildRoundLabels([row()], 'receiver'))).toBeNull();
  });
});

it('요청사항은 라벨 자료 어디에도 싣지 않는다', () => {
  const rows = [row({ packageLabel: '축하해요' })];
  for (const kind of ['receiver', 'phrase'] as const) {
    const built = buildRoundLabels(rows, kind);
    expect(built.labels).toHaveLength(1);
    expect(JSON.stringify(built)).not.toContain('1234');
    const layout = layoutRoundLabel(built.labels[0], { width: 100, height: 50 }, true);
    expect(JSON.stringify(layout)).not.toContain('공동현관');
  }
});

describe('고르기', () => {
  const { labels } = buildRoundLabels([row({ items: [item('만천홍', 3)] })], 'receiver');
  const selected = (unselected: ReadonlySet<string>) =>
    labels.filter((label) => !unselected.has(label.key)).map((label) => label.potText);

  it('모두 뺀 뒤 한 장만 다시 고를 수 있다', () => {
    const none = setAllLabels(new Set(), labels, false);
    expect(selected(none)).toEqual([]);
    expect(selected(toggleLabel(none, labels[1].key, true))).toEqual(['2/3']);
    expect(selected(setAllLabels(none, labels, true))).toEqual(['1/3', '2/3', '3/3']);
  });

  it('다른 종류에서 뺀 것은 그대로 둔다', () => {
    const next = setAllLabels(new Set(['phrase:order-1', labels[0].key]), labels, true);
    expect([...next]).toEqual(['phrase:order-1']);
  });
});

describe('라벨 크기와 안내 기억하기', () => {
  const storageOf = (value: string | null = null) => {
    const store = { value };
    return {
      store,
      getItem: () => store.value,
      setItem: (_key: string, next: string) => {
        store.value = next;
      },
    };
  };

  it('기억한 값을 다시 읽는다', () => {
    const storage = storageOf();
    writeLabelSettings(storage, { size: { width: 101.6, height: 50.8 }, notice: false });
    expect(readLabelSettings(storage)).toEqual({
      size: { width: 101.6, height: 50.8 },
      notice: false,
    });
  });

  it.each([null, '{', '{"size":{"width":500,"height":50}}', '[]'])(
    '없거나 망가진 값이면 처음 값을 쓴다: %s',
    (saved) => {
      expect(readLabelSettings(storageOf(saved))).toEqual(DEFAULT_LABEL_SETTINGS);
    },
  );

  it('저장하지 못해도 멈추지 않는다', () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(() => writeLabelSettings(storage, DEFAULT_LABEL_SETTINGS)).not.toThrow();
  });

  it('직접 적은 크기는 범위 안의 숫자만 받는다', () => {
    expect(parseLabelSize('30', '160')).toEqual({ width: 30, height: 160 });
    expect(parseLabelSize('101.6', '50.8')).toEqual({ width: 101.6, height: 50.8 });
    for (const [width, height] of [
      ['29', '50'],
      ['111', '50'],
      ['100', '19'],
      ['100', '161'],
      ['', '50'],
      ['가', '50'],
    ]) {
      expect(parseLabelSize(width, height)).toBeNull();
    }
  });
});

it('포장 목록 주소에 매장과 회차를 넣는다', () => {
  expect(buildPackingListPath('store-1', 'round-1')).toBe(
    '/stores/store-1/orders/packing-list?roundId=round-1',
  );
});
