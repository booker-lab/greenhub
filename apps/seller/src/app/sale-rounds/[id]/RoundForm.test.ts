import type { Product, SaleRoundSchedule, Variety } from '@greenhub/shared';
import { SALE_ROUND_ITEM_NOTE_MAX_LENGTH } from '@greenhub/shared';
import { describe, expect, it } from 'vitest';
import type { CreateSaleRoundInput } from '@/hooks/useSaleRounds';
import {
  buildSaleRoundItemInputs,
  countEmptyDetailSlots,
  isSaveConflict,
  parseKstDateTimeInput,
  moveItem,
  perCustomerLimit,
  roundEditLockNotice,
  toKstDateTimeInput,
  validateRoundFormInput,
} from './RoundForm.logic';

const VALID_INPUT: CreateSaleRoundInput = {
  name: '7월 넷째 주 회차',
  schedule: {
    orderOpenAt: '2026-07-18T15:00:00.000Z',
    orderCloseAt: '2026-07-19T15:00:00.000Z',
    auctionAt: '2026-07-20T00:00:00.000Z',
    deliveryStartAt: '2026-07-20T15:00:00.000Z',
    deliveryEndAt: '2026-07-21T00:00:00.000Z',
    timezone: 'Asia/Seoul',
  },
  deliveryRegion: {
    id: 'icheon',
    label: '경기도 이천시',
    province: '경기도',
    city: '이천시',
    enabled: true,
  },
  limits: {
    maxDeliveryAddresses: 15,
    maxItemQuantity: 30,
  },
  items: [
    {
      productId: 'product-a',
      roundPrice: 39_000,
      saleLimitQuantity: 20,
      displayOrder: 0,
    },
    {
      productId: 'product-b',
      roundPrice: 45_000,
      saleLimitQuantity: 10,
      displayOrder: 1,
    },
  ],
  carrotLandingUrl: 'https://greenlove.co.kr/?round=round-a',
};

function withSchedule(schedule: SaleRoundSchedule): CreateSaleRoundInput {
  return { ...VALID_INPUT, schedule };
}

describe('RoundForm 검증', () => {
  it('Asia/Seoul 로컬 입력을 손실 없이 ISO8601로 변환한다', () => {
    expect(parseKstDateTimeInput('2026-07-20T00:00')).toBe('2026-07-19T15:00:00.000Z');
    expect(toKstDateTimeInput('2026-07-19T15:00:00.000Z')).toBe('2026-07-20T00:00');
    expect(parseKstDateTimeInput('2026-02-31T09:00')).toBeNull();
  });

  it('유효한 전체 편집 입력과 비활성 배송 지역을 허용한다', () => {
    expect(validateRoundFormInput(VALID_INPUT)).toEqual([]);
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        deliveryRegion: { ...VALID_INPUT.deliveryRegion, enabled: false },
      }),
    ).toEqual([]);
  });

  it.each([
    ['주문 시작과 주문 마감이 같은 경우', { orderOpenAt: VALID_INPUT.schedule.orderCloseAt }],
    ['주문 마감이 경매보다 늦은 경우', { orderCloseAt: '2026-07-20T01:00:00.000Z' }],
    ['경매가 배송 시작보다 늦은 경우', { auctionAt: '2026-07-20T16:00:00.000Z' }],
    ['배송 시작과 배송 종료가 같은 경우', { deliveryStartAt: VALID_INPUT.schedule.deliveryEndAt }],
  ])('%s 일정 순서를 거부한다', (_, patch) => {
    const schedule = { ...VALID_INPUT.schedule, ...patch };
    expect(validateRoundFormInput(withSchedule(schedule))).toContain(
      '일정 순서를 확인해 주세요. 주문 시작 < 주문 마감 <= 경매 시각 <= 배송 시작 < 배송 종료여야 합니다.',
    );
  });

  it('Asia/Seoul이 아닌 시간대와 잘못된 URL을 거부한다', () => {
    expect(
      validateRoundFormInput(
        withSchedule({ ...VALID_INPUT.schedule, timezone: 'UTC' } as unknown as SaleRoundSchedule),
      ),
    ).toContain('시간대는 Asia/Seoul이어야 합니다.');
    expect(
      validateRoundFormInput({ ...VALID_INPUT, carrotLandingUrl: 'javascript:alert(1)' }),
    ).toContain('당근 대표 링크는 http 또는 https URL이어야 합니다.');
  });

  it('양수가 아닌 한도·가격과 음수 노출 순서를 거부한다', () => {
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        limits: { ...VALID_INPUT.limits, maxDeliveryAddresses: 0 },
      }),
    ).toContain('배송지 한도와 판매 수량 한도는 1 이상의 정수여야 합니다.');
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        items: [{ ...VALID_INPUT.items[0], roundPrice: 0 }],
      }),
    ).toContain('각 상품의 회차 가격과 상품별 한도는 1 이상의 정수여야 합니다.');
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        items: [{ ...VALID_INPUT.items[0], displayOrder: -1 }],
      }),
    ).toContain('상품 노출 순서는 0 이상의 정수여야 합니다.');
  });

  it('빈 상품 목록과 중복 상품을 거부한다', () => {
    expect(validateRoundFormInput({ ...VALID_INPUT, items: [] })).toContain(
      '회차 상품을 한 개 이상 선택해 주세요.',
    );
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        items: [VALID_INPUT.items[0], { ...VALID_INPUT.items[1], productId: 'product-a' }],
      }),
    ).toContain('같은 상품을 회차에 두 번 포함할 수 없습니다.');
  });

  it('이번 회차 한마디는 상한을 넘으면 거부한다', () => {
    const tooLong = '가'.repeat(SALE_ROUND_ITEM_NOTE_MAX_LENGTH + 1);
    expect(
      buildSaleRoundItemInputs([
        {
          key: 'new:p1',
          productId: 'product-a',
          name: '호접란',
          roundPrice: 39_000,
          saleLimitQuantity: 20,
          displayOrder: 0,
          roundNote: tooLong,
        },
      ]),
    ).toMatchObject({ ok: false });
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        items: [{ ...VALID_INPUT.items[0], roundNote: tooLong }],
      }),
    ).toContain(`이번 회차 한마디는 ${SALE_ROUND_ITEM_NOTE_MAX_LENGTH}자까지 쓸 수 있어요.`);
  });
});

describe('buildSaleRoundItemInputs', () => {
  it('API 기준으로 80자인 한글 79자+🌹 한마디는 통과하고 81자인 경우는 막는다', () => {
    const boundary = `${'가'.repeat(79)}🌹`;
    const over = `${'가'.repeat(80)}🌹`;
    const item = (roundNote: string) => [
      {
        key: 'new:p1',
        productId: 'product-a',
        name: '호접란',
        roundPrice: '39000',
        saleLimitQuantity: '20',
        displayOrder: 0,
        roundNote,
      },
    ];
    expect(buildSaleRoundItemInputs(item(boundary))).toEqual({
      ok: true,
      items: [
        {
          productId: 'product-a',
          roundPrice: 39000,
          saleLimitQuantity: 20,
          displayOrder: 0,
          roundNote: boundary,
        },
      ],
    });
    expect(buildSaleRoundItemInputs(item(over))).toMatchObject({ ok: false });
    expect(
      validateRoundFormInput({
        ...VALID_INPUT,
        items: [{ ...VALID_INPUT.items[0], roundNote: over }],
      }),
    ).toContain(`이번 회차 한마디는 ${SALE_ROUND_ITEM_NOTE_MAX_LENGTH}자까지 쓸 수 있어요.`);
  });

  it('이번 회차 한마디는 공백을 걷어 싣고 비면 넣지 않는다', () => {
    const items = [
      {
        key: 'new:p1',
        productId: 'product-a',
        name: '호접란',
        roundPrice: '39000',
        saleLimitQuantity: '20',
        displayOrder: 0,
        roundNote: '  이번 회차는 봉오리가 단단한 꽃만 골라 왔어요  ',
      },
      {
        key: 'new:p2',
        productId: 'product-b',
        name: '장미',
        roundPrice: '45000',
        saleLimitQuantity: '10',
        displayOrder: 1,
        roundNote: '   ',
      },
    ];
    expect(buildSaleRoundItemInputs(items)).toEqual({
      ok: true,
      items: [
        {
          productId: 'product-a',
          roundPrice: 39000,
          saleLimitQuantity: 20,
          displayOrder: 0,
          roundNote: '이번 회차는 봉오리가 단단한 꽃만 골라 왔어요',
        },
        {
          productId: 'product-b',
          roundPrice: 45000,
          saleLimitQuantity: 10,
          displayOrder: 1,
        },
      ],
    });
  });

  it('정수가 아닌 가격·한도는 오류로 돌려준다', () => {
    expect(
      buildSaleRoundItemInputs([
        {
          key: 'new:p1',
          productId: 'product-a',
          name: '호접란',
          roundPrice: '3.5',
          saleLimitQuantity: '20',
          displayOrder: 0,
          roundNote: '',
        },
      ]),
    ).toEqual({ ok: false, error: '상품 가격·한도는 정수로 입력해 주세요.' });
  });
});

describe('회차 상품의 순서', () => {
  const items = ['a', 'b', 'c'].map((key, index) => ({
    key,
    productId: `product-${key}`,
    name: key,
    roundPrice: 1000,
    saleLimitQuantity: 10,
    displayOrder: index * 10,
    roundNote: '',
  }));
  const moved = (key: string, step: -1 | 1) =>
    moveItem(items, key, step)
      .map((item) => item.key)
      .join('');

  it('한 칸씩 옮기고 끝에서는 그대로다', () => {
    expect(moved('c', -1)).toBe('acb');
    expect(moved('a', 1)).toBe('bac');
    expect(moved('a', -1)).toBe('abc');
    expect(moved('c', 1)).toBe('abc');
    expect(moveItem(items, 'c', -1).map((item) => item.displayOrder)).toEqual([0, 1, 2]);
  });

  it('놓인 순서로 저장한다. 적지 않은 순서가 있어도 막지 않는다', () => {
    const result = buildSaleRoundItemInputs([
      { ...items[1], displayOrder: '' },
      { ...items[0], displayOrder: 7 },
    ]);
    expect(result.ok && result.items.map((item) => [item.productId, item.displayOrder])).toEqual([
      ['product-b', 0],
      ['product-a', 1],
    ]);
  });
});

it('한 손님의 한도는 서버처럼 상품별 한도의 절반을 올린 값이다', () => {
  expect([10, 11, '7', 1].map(perCustomerLimit)).toEqual([5, 6, 4, 1]);
  expect(['', 0, '1.5', '많이'].map(perCustomerLimit)).toEqual([null, null, null, null]);
});

describe('roundEditLockNotice', () => {
  it('폼의 주문 시작 시각을 한국 시간으로 넣어 안내한다', () => {
    expect(roundEditLockNotice('2026-11-09T09:00')).toBe(
      '주문 시작 시각인 11월 9일 (월) 09:00 이후에는 회차 내용·가격을 고칠 수 없어요.',
    );
  });

  it('주문 시작 시각을 읽을 수 없으면 시각 없이 안내한다', () => {
    expect(roundEditLockNotice('')).toBe('주문 시작 이후에는 회차 내용·가격을 고칠 수 없어요.');
    expect(roundEditLockNotice('2026-02-30T09:00')).toBe(
      '주문 시작 이후에는 회차 내용·가격을 고칠 수 없어요.',
    );
  });
});

describe('countEmptyDetailSlots', () => {
  const full = {
    id: 'full',
    varietyId: 'v3',
    images: ['a', 'b', 'c', 'd', 'e'],
    photoByKind: { whole: 'a', closeup: 'b', scale: 'c', packed: 'd', placed: 'e' },
    size: { heightCm: 60, potDiameterCm: 12 },
    pickCriteria: ['기준'],
  } as unknown as Product;
  const oldProduct = { id: 'old', images: ['a'] } as unknown as Product;
  const selected = new Set(['full', 'old']);
  const v3 = { id: 'v3', intro: '소개', careGuide: { light: '밝은 곳' } } as Variety;

  it('회차에 넣은 상품만 세고 다 채운 상품은 알리지 않는다', () => {
    const varieties = { loading: false, byId: new Map([['v3', v3]]) };
    expect([...countEmptyDetailSlots([full, oldProduct], selected, varieties)]).toEqual([
      ['old', 8],
    ]);
    expect(countEmptyDetailSlots([oldProduct], new Set(), varieties).size).toBe(0);
  });

  it('도감이 비었으면 한 칸으로 세고, 읽지 못했으면 그 칸을 비었다고 하지 않는다', () => {
    expect(countEmptyDetailSlots([full], selected, { loading: false, byId: new Map() })).toEqual(
      new Map([['full', 1]]),
    );
    expect(countEmptyDetailSlots([full], selected, { loading: false, byId: null }).size).toBe(0);
  });

  it('도감을 읽는 동안은 품종이 있는 상품의 수를 미리 보이지 않는다', () => {
    expect([
      ...countEmptyDetailSlots([full, oldProduct], selected, { loading: true, byId: null }).keys(),
    ]).toEqual(['old']);
  });
});

describe('저장 거절(409) 구분', () => {
  it('서버가 409로 거절한 저장만 새로 불러오기를 권한다', () => {
    expect(
      isSaveConflict(Object.assign(new Error('다른 곳에서 바뀌었어요.'), { status: 409 })),
    ).toBe(true);
    expect(isSaveConflict(Object.assign(new Error('입력 오류'), { status: 400 }))).toBe(false);
    expect(isSaveConflict(new TypeError('Failed to fetch'))).toBe(false);
    expect(isSaveConflict(undefined)).toBe(false);
  });
});
