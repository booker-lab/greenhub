import 'reflect-metadata';
import { ORDER_REQUEST_NOTE_MAX_LENGTH } from '@greenhub/shared';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ACQUISITION_TAG_MAX_LENGTH,
  CreateOrderDto,
  DELIVERY_ADDRESS_DETAIL_MAX_LENGTH,
  DELIVERY_ADDRESS_MAX_LENGTH,
  DELIVERY_ZIP_CODE_MAX_LENGTH,
  ORDER_ITEM_MAX_QUANTITY,
  ROUND_ORDER_MAX_ITEMS,
  TAG_LINE_INPUT_MAX_LENGTH,
} from './create-order.dto';

const roundOrder = {
  clientOrderRequestId: 'payment-attempt-1',
  productId: 'product-1',
  quantity: 1,
  saleType: 'normal',
  deliveryMethod: 'direct',
  requestedDeliveryDate: '2026-11-10',
  roundId: 'round-1',
  roundItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
  deliveryPhone: '010-9999-0000',
  deliveryAddress: {
    address: '경기도 이천시 중리천로 1',
    addressDetail: '201호',
    zipCode: '17373',
  },
};

async function requestNoteErrors(requestNote: unknown) {
  const errors = await validate(plainToInstance(CreateOrderDto, { ...roundOrder, requestNote }));
  return errors.filter((error) => error.property === 'requestNote');
}

describe('주문 요청사항 입력 계약', () => {
  it('요청사항이 없어도 된다', async () => {
    await expect(requestNoteErrors(undefined)).resolves.toHaveLength(0);
  });

  it(`${ORDER_REQUEST_NOTE_MAX_LENGTH}자까지 허용하고 넘으면 거부한다`, async () => {
    await expect(
      requestNoteErrors('가'.repeat(ORDER_REQUEST_NOTE_MAX_LENGTH)),
    ).resolves.toHaveLength(0);
    await expect(
      requestNoteErrors('가'.repeat(ORDER_REQUEST_NOTE_MAX_LENGTH + 1)),
    ).resolves.not.toHaveLength(0);
  });

  it('문자열이 아니면 거부한다', async () => {
    await expect(requestNoteErrors({ text: '토퍼' })).resolves.not.toHaveLength(0);
  });
});

async function orderErrors(overrides: Record<string, unknown>) {
  return validate(plainToInstance(CreateOrderDto, { ...roundOrder, ...overrides }));
}

function roundItems(count: number, quantity = 1) {
  return Array.from({ length: count }, (_, index) => ({
    roundItemId: `round-item-${index + 1}`,
    quantity,
  }));
}

describe('주문 수량 입력 상한', () => {
  it(`회차 품목 수량은 1~${ORDER_ITEM_MAX_QUANTITY} 정수만 허용한다`, async () => {
    await expect(
      orderErrors({ roundItems: roundItems(1, ORDER_ITEM_MAX_QUANTITY) }),
    ).resolves.toHaveLength(0);
    await expect(
      orderErrors({ roundItems: roundItems(1, ORDER_ITEM_MAX_QUANTITY + 1) }),
    ).resolves.not.toHaveLength(0);
    await expect(orderErrors({ roundItems: roundItems(1, 0) })).resolves.not.toHaveLength(0);
    await expect(orderErrors({ roundItems: roundItems(1, 1.5) })).resolves.not.toHaveLength(0);
  });

  it(`회차 주문 품목은 ${ROUND_ORDER_MAX_ITEMS}개까지 허용한다`, async () => {
    await expect(
      orderErrors({ roundItems: roundItems(ROUND_ORDER_MAX_ITEMS) }),
    ).resolves.toHaveLength(0);
    await expect(
      orderErrors({ roundItems: roundItems(ROUND_ORDER_MAX_ITEMS + 1) }),
    ).resolves.not.toHaveLength(0);
    await expect(orderErrors({ roundItems: [] })).resolves.not.toHaveLength(0);
  });

  it(`일반 주문 수량은 1~${ORDER_ITEM_MAX_QUANTITY} 정수만 허용한다`, async () => {
    await expect(orderErrors({ quantity: 99 })).resolves.toHaveLength(0);
    await expect(orderErrors({ quantity: ORDER_ITEM_MAX_QUANTITY })).resolves.toHaveLength(0);
    await expect(orderErrors({ quantity: ORDER_ITEM_MAX_QUANTITY + 1 })).resolves.not.toHaveLength(
      0,
    );
    await expect(orderErrors({ quantity: 2.5 })).resolves.not.toHaveLength(0);
  });
});

function errorPaths(errors: Awaited<ReturnType<typeof validate>>, prefix = ''): string[] {
  return errors.flatMap((error) => {
    const path = prefix ? `${prefix}.${error.property}` : error.property;
    return error.children?.length ? errorPaths(error.children, path) : [path];
  });
}

describe('문구 택 입력 모양', () => {
  const tagErrors = async (tagTexts: unknown) => {
    const dto = plainToInstance(CreateOrderDto, {
      ...roundOrder,
      roundItems: [{ roundItemId: 'round-item-1', quantity: 1, tagTexts }],
    });
    return errorPaths(await validate(dto, { whitelist: true, forbidNonWhitelisted: true }));
  };

  it.each([
    ['칸 없음', undefined],
    ['빈 배열', []],
    ['큰 줄만', [{ main: '축하' }]],
    ['두 줄', [{ main: '축하', sub: '엄마' }]],
    // 글자 수와 빈 큰 줄은 서비스가 손님이 읽을 말로 알려 준다.
    ['정리 전 상한까지 긴 글', [{ main: '가'.repeat(TAG_LINE_INPUT_MAX_LENGTH), sub: '' }]],
    ['빈 큰 줄', [{ main: '' }]],
  ])('%s은 받는다', async (_label, tagTexts) => {
    await expect(tagErrors(tagTexts)).resolves.toEqual([]);
  });

  it.each([
    ['배열이 아님', { main: '축하' }],
    ['글자만 보냄', ['축하']],
    ['비어 있는 화분', [null]],
    ['큰 줄이 없음', [{ sub: '엄마' }]],
    ['문자가 아닌 큰 줄', [{ main: 1 }]],
    ['문자가 아닌 작은 줄', [{ main: '축하', sub: {} }]],
    ['모르는 칸', [{ main: '축하', font: 'serif' }]],
    ['정리 전 상한을 넘는 글', [{ main: '가'.repeat(TAG_LINE_INPUT_MAX_LENGTH + 1) }]],
    ['수량 상한을 넘는 개수', Array(ORDER_ITEM_MAX_QUANTITY + 1).fill({ main: '축하' })],
  ])('%s은 거부한다', async (_label, tagTexts) => {
    const paths = await tagErrors(tagTexts);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((path) => path.startsWith('roundItems.0.tagTexts'))).toBe(true);
  });
});

describe('배송지 묶음 필수', () => {
  it('정상 배송지 객체는 허용한다', async () => {
    await expect(orderErrors({})).resolves.toHaveLength(0);
  });

  it('배송지가 없으면 거부한다', async () => {
    const { deliveryAddress: _omitted, ...withoutAddress } = roundOrder;
    const errors = await validate(plainToInstance(CreateOrderDto, withoutAddress));
    expect(errorPaths(errors)).toEqual(['deliveryAddress']);
    await expect(orderErrors({ deliveryAddress: null })).resolves.not.toHaveLength(0);
  });

  it.each([
    ['문자열', '경기도 이천시 중리천로 1'],
    ['배열', [{ address: '경기도 이천시 중리천로 1', addressDetail: '201호', zipCode: '17373' }]],
  ])('배송지가 %s이면 거부한다', async (_label, deliveryAddress) => {
    const errors = await orderErrors({ deliveryAddress });
    expect(errorPaths(errors)).toContain('deliveryAddress');
  });
});

describe('배송지·유입 태그 길이 상한', () => {
  it('상한까지는 허용하고 넘으면 해당 필드만 거부한다', async () => {
    const atLimit = {
      deliveryAddress: {
        address: '가'.repeat(DELIVERY_ADDRESS_MAX_LENGTH),
        addressDetail: '가'.repeat(DELIVERY_ADDRESS_DETAIL_MAX_LENGTH),
        zipCode: '1'.repeat(DELIVERY_ZIP_CODE_MAX_LENGTH),
      },
    };
    await expect(orderErrors(atLimit)).resolves.toHaveLength(0);

    const over = await orderErrors({
      deliveryAddress: {
        address: '가'.repeat(DELIVERY_ADDRESS_MAX_LENGTH + 1),
        addressDetail: '가'.repeat(DELIVERY_ADDRESS_DETAIL_MAX_LENGTH + 1),
        zipCode: '1'.repeat(DELIVERY_ZIP_CODE_MAX_LENGTH + 1),
      },
    });
    expect(errorPaths(over).sort()).toEqual([
      'deliveryAddress.address',
      'deliveryAddress.addressDetail',
      'deliveryAddress.zipCode',
    ]);
  });

  it('유입 캠페인·콘텐츠 태그는 상한을 넘으면 거부한다', async () => {
    const acquisition = (tag: string) => ({
      acquisition: {
        source: 'carrot',
        campaign: tag,
        content: tag,
        capturedAt: '2026-10-12T00:00:00.000Z',
      },
    });
    await expect(
      orderErrors(acquisition('a'.repeat(ACQUISITION_TAG_MAX_LENGTH))),
    ).resolves.toHaveLength(0);
    const over = await orderErrors(acquisition('a'.repeat(ACQUISITION_TAG_MAX_LENGTH + 1)));
    expect(errorPaths(over).sort()).toEqual(['acquisition.campaign', 'acquisition.content']);
  });

  describe('손님이 온 곳', () => {
    const from = (source: unknown) => ({
      acquisition: { source, capturedAt: '2026-12-25T00:00:00.000Z' },
    });

    it.each(['carrot', 'instagram', 'kakao', 'direct', 'unknown'])(
      '%s에서 온 주문을 받는다',
      async (source) => {
        await expect(orderErrors(from(source))).resolves.toHaveLength(0);
      },
    );

    it('예전 소비자 앱이 보내는 당근 주문과 온 곳이 없는 주문을 그대로 받는다', async () => {
      await expect(
        orderErrors({
          acquisition: {
            source: 'carrot',
            campaign: null,
            content: null,
            landingUrl: 'https://greenlove.co.kr/?round=round-1',
            capturedAt: '2026-12-25T00:00:00.000Z',
          },
        }),
      ).resolves.toHaveLength(0);
      await expect(orderErrors({})).resolves.toHaveLength(0);
    });

    it.each(['ig', 'newsletter', '', null])('정해지지 않은 값 %s는 거부한다', async (source) => {
      expect(errorPaths(await orderErrors(from(source)))).toEqual(['acquisition.source']);
    });
  });
});

describe('문서 식별자 형식', () => {
  it('영문·숫자·_·-로 된 식별자는 허용한다', async () => {
    await expect(
      orderErrors({ productId: 'a1B2_c3-d4', roundId: 'round-direct-e2e-1', hubId: 'hub_1' }),
    ).resolves.toHaveLength(0);
  });

  it.each([
    ['productId', { productId: 'products/other' }],
    ['roundId', { roundId: '../round' }],
    ['hubId', { hubId: 'hub 1' }],
    ['productId', { productId: '' }],
    ['productId', { productId: 'a'.repeat(129) }],
  ])('경로 문자·공백·빈 값·과도한 길이의 %s는 거부한다', async (field, overrides) => {
    const errors = await orderErrors(overrides);
    expect(errorPaths(errors)).toEqual([field]);
  });

  it('회차 품목 식별자에 경로 문자가 있으면 거부한다', async () => {
    const errors = await orderErrors({
      roundItems: [{ roundItemId: 'saleRoundItems/x', quantity: 1 }],
    });
    expect(errorPaths(errors)).toEqual(['roundItems.0.roundItemId']);
  });
});

describe('공동구매 동의 시각', () => {
  it('ISO 8601 시각만 받는다', async () => {
    await expect(
      orderErrors({ groupBuyConsent: { agreed: true, agreedAt: '2026-10-12T00:00:00.000Z' } }),
    ).resolves.toHaveLength(0);
    const errors = await orderErrors({ groupBuyConsent: { agreed: true, agreedAt: 'not-a-date' } });
    expect(errorPaths(errors)).toEqual(['groupBuyConsent.agreedAt']);
  });
});

describe('이미 확인한 주문(acknowledgedOrders) 입력 계약', () => {
  const errors = async (acknowledgedOrders: unknown) =>
    (
      await validate(plainToInstance(CreateOrderDto, { ...roundOrder, acknowledgedOrders }), {
        whitelist: true,
        forbidNonWhitelisted: true,
      })
    ).filter((error) => error.property === 'acknowledgedOrders');
  const orders = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      orderId: `order-${index}`,
      paymentState: index % 2 === 0 ? 'paid' : 'pending',
    }));

  it('없거나 빈 배열이거나 100개까지면 받는다', async () => {
    await expect(errors(undefined)).resolves.toHaveLength(0);
    await expect(errors([])).resolves.toHaveLength(0);
    await expect(errors(orders(100))).resolves.toHaveLength(0);
  });

  it.each([
    ['101개', orders(101)],
    ['배열이 아님', orders(1)[0]],
    ['null', null],
    ['null이 든 배열', [null]],
    ['배열이 든 배열', [[]]],
    ['문자열이 든 배열', ['order-1']],
    ['빈 객체', [{}]],
    ['주문 ID 없음', [{ paymentState: 'paid' }]],
    ['결제 상태 없음', [{ orderId: 'order-1' }]],
    ['모르는 결제 상태', [{ orderId: 'order-1', paymentState: 'not_paid' }]],
    ['경로 문자', [{ orderId: 'orders/order-1', paymentState: 'paid' }]],
    ['모르는 칸', [{ orderId: 'order-1', paymentState: 'paid', extra: 1 }]],
  ])('%s이면 거부한다', async (_label, value) => {
    await expect(errors(value)).resolves.not.toHaveLength(0);
  });
});
