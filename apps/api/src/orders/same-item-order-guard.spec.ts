import { ConflictException } from '@nestjs/common';
import { createOccFirestore } from '../../test/helpers/firestore-occ-fake';
import { OrderCapacityService } from './order-capacity.service';
import { RoundOrderCreateService } from './round-order-create.service';

type Data = Record<string, any>;

// 새로고침·다른 기기처럼 결제 시도 ID가 바뀐 재주문이 같은 상품을 두 번 결제하지 않도록,
// 같은 회차에 같은 상품·옵션 주문이 있으면 손님이 확인하기 전까지 새 주문을 만들지 않는다.

const MESSAGE = '이미 결제한 상품이에요. 주문 내역에서 확인해 주세요.';

const OPTIONS = [
  {
    id: 'pot',
    name: '화분',
    choices: [
      { id: 'white', label: '흰색', priceDelta: 0 },
      { id: 'black', label: '검정', priceDelta: 1000 },
    ],
  },
  {
    id: 'topper',
    name: '토퍼',
    choices: [
      { id: 'none', label: '없음', priceDelta: 0 },
      { id: 'congrats', label: '축하', priceDelta: 2000 },
    ],
  },
];
const WHITE = { groupId: 'pot', groupName: '화분', choiceId: 'white', choiceLabel: '흰색', priceDelta: 0 };
const BLACK = { ...WHITE, choiceId: 'black', choiceLabel: '검정', priceDelta: 1000 };
const NO_TOPPER = { groupId: 'topper', groupName: '토퍼', choiceId: 'none', choiceLabel: '없음', priceDelta: 0 };

function roundItem(id: string, productId: string): Data {
  return {
    id,
    roundId: 'round-1',
    storeId: 'store-1',
    productId,
    productNameSnapshot: `상품 ${productId}`,
    productImageUrlSnapshot: null,
    roundPrice: 30000,
    saleLimitQuantity: 20,
    reservedQuantity: 0,
    orderedQuantity: 0,
    status: 'ACTIVE',
  };
}

/** 다른 결제 시도로 만든 같은 고객의 기존 주문. 기본은 옵션 없는 round-item-1 결제 완료다. */
function existingOrder(overrides: Data = {}): Data {
  return {
    storeId: 'store-1',
    userId: 'user-1',
    roundId: 'round-1',
    status: 'ACCEPTED',
    orderItems: [{ roundItemId: 'round-item-1', quantity: 3 }],
    ...overrides,
  };
}

function setup(orders: Record<string, Data> = {}) {
  const occ = createOccFirestore();
  const seed: Record<string, Data> = {
    'stores/store-1': { id: 'store-1', salesMode: 'round_direct', ownerId: 'seller-1' },
    'users/user-1': { id: 'user-1', name: '고객', email: 'buyer@example.com' },
    'products/product-1': { id: 'product-1', storeId: 'store-1' },
    'products/product-2': { id: 'product-2', storeId: 'store-1' },
    'products/product-3': { id: 'product-3', storeId: 'store-1', options: OPTIONS },
    'saleRounds/round-1': {
      id: 'round-1',
      storeId: 'store-1',
      status: 'OPEN',
      schedule: {
        orderOpenAt: '2026-07-14T00:00:00.000+09:00',
        orderCloseAt: '2099-07-20T00:00:00.000+09:00',
        timezone: 'Asia/Seoul',
      },
      deliveryRegion: { city: '이천시', enabled: true },
      limits: { maxDeliveryAddresses: 30, maxItemQuantity: 60 },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
        heldOrderCount: 0,
      },
    },
    'saleRoundItems/round-item-1': roundItem('round-item-1', 'product-1'),
    'saleRoundItems/round-item-2': roundItem('round-item-2', 'product-2'),
    'saleRoundItems/round-item-3': roundItem('round-item-3', 'product-3'),
  };
  for (const [id, order] of Object.entries(orders)) seed[`orders/${id}`] = { id, ...order };
  for (const [path, data] of Object.entries(seed)) occ.seed(path, data);

  const capacity = new OrderCapacityService(occ.firestore as never);
  const reserve = jest.spyOn(capacity, 'reserveCheckoutInTransaction');
  const saveRecord = jest.fn().mockResolvedValue({});
  // 요청마다 다른 서버가 받은 것처럼 서비스를 따로 만든다. 한 서버의 줄이 없어도 트랜잭션이 중복을 막아야 한다.
  const create = (requestId: string, overrides: Data = {}) =>
    new RoundOrderCreateService(occ.firestore as never, capacity, {
      saveRecord,
    } as never).create('store-1', 'user-1', {
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      deliveryPhone: '010-1234-5678',
      roundId: 'round-1',
      roundItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
      clientOrderRequestId: requestId,
      acknowledgedOrders: [],
      ...overrides,
    }) as Promise<{ orderId: string; reservationId: string }>;
  return { occ, reserve, saveRecord, create };
}

const paid = (orderId: string) => ({ orderId, paymentState: 'paid' });
const pending = (orderId: string) => ({ orderId, paymentState: 'pending' });

async function rejection(promise: Promise<unknown>): Promise<ConflictException> {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return error as ConflictException;
}

async function expectSameItem(promise: Promise<unknown>, orders: Data[]) {
  expect((await rejection(promise)).getResponse()).toEqual({
    statusCode: 409,
    error: 'Conflict',
    code: 'SAME_ITEM_ORDER_EXISTS',
    message: MESSAGE,
    orders,
  });
}

describe('같은 회차에서 같은 상품을 다시 주문할 때(SAME_ITEM_ORDER_EXISTS)', () => {
  it.each([
    ['결제 완료', { status: 'ACCEPTED' }, 'paid'],
    ['상품 준비', { status: 'PREPARING' }, 'paid'],
    ['배송 중', { status: 'DELIVERING' }, 'paid'],
    ['배송 보류', { status: 'DELIVERY_HELD' }, 'paid'],
    ['배송 완료', { status: 'DELIVERED' }, 'paid'],
    ['후기 작성', { status: 'REVIEWED' }, 'paid'],
    ['결제 대기', { status: 'PENDING' }, 'pending'],
  ])('%s 주문이 있으면 거절하고 아무것도 쓰지 않는다', async (_label, overrides, paymentState) => {
    const { occ, reserve, saveRecord, create } = setup({ 'order-a': existingOrder(overrides) });
    const before = occ.listData('');

    await expectSameItem(create('attempt-new'), [
      { orderId: 'order-a', paymentState, roundItemIds: ['round-item-1'] },
    ]);

    expect(occ.listData('')).toEqual(before);
    expect(reserve).not.toHaveBeenCalled();
    expect(saveRecord).not.toHaveBeenCalled();
  });

  it.each(['HELD', 'EXPIRED'])(
    '결제 대기 주문은 예약이 만료 시각을 지났거나 만료 처리됐어도(%s) pending으로 알린다',
    async (status) => {
      const { occ, create } = setup();
      const first = await create('attempt-old');
      occ.updateOutsideTransaction(`checkoutReservations/${first.reservationId}`, {
        status,
        expiresAt: '2026-01-01T00:00:00.000Z',
      });

      await expectSameItem(create('attempt-new'), [
        { orderId: first.orderId, paymentState: 'pending', roundItemIds: ['round-item-1'] },
      ]);
    },
  );

  it.each([
    ['취소됨', { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } }],
    ['취소됐고 환불이 남음', { status: 'CANCELLED', cancellation: { status: 'REFUND_FAILED' } }],
    ['미배송 종결', { status: 'CLOSED_UNDELIVERED' }],
    ['환불 중', { status: 'ACCEPTED', cancellation: { status: 'REFUNDING' } }],
    ['환불 실패로 재시도 대기', { status: 'ACCEPTED', cancellation: { status: 'REFUND_FAILED' } }],
    ['로컬 취소 대기', { status: 'PENDING', cancellation: { status: 'LOCAL_PENDING' } }],
    ['로컬 취소 실패', { status: 'ACCEPTED', cancellation: { status: 'LOCAL_FAILED' } }],
    ['배송 후 환불 중', { status: 'DELIVERED', cancellation: { status: 'REFUNDING' } }],
    ['확정 환불 중', { status: 'PENDING', finalizationRefund: { status: 'CLAIMED' } }],
    ['확정 환불 끝', { status: 'PENDING', finalizationRefund: { status: 'REFUNDED' } }],
  ])('%s 주문은 다시 사는 것이 정상이라 막지 않는다', async (_label, overrides) => {
    const { create } = setup({ 'order-a': existingOrder(overrides) });
    await expect(create('attempt-new')).resolves.toHaveProperty('orderId');
  });

  it.each([
    ['다른 회차', { roundId: 'round-2' }],
    ['다른 가게', { storeId: 'store-2' }],
    ['다른 고객', { userId: 'user-2' }],
    ['다른 상품', { orderItems: [{ roundItemId: 'round-item-2', quantity: 1 }] }],
  ])('%s의 주문은 보지 않는다', async (_label, overrides) => {
    const { create } = setup({ 'order-a': existingOrder(overrides) });
    await expect(create('attempt-new')).resolves.toHaveProperty('orderId');
  });

  it('옵션이 같으면 순서가 달라도 같은 상품이고, 하나라도 다르면 다른 상품이다', async () => {
    const withOptions = (selectedOptions: Data[]) =>
      existingOrder({ orderItems: [{ roundItemId: 'round-item-3', quantity: 1, selectedOptions }] });
    const { create } = setup({
      'order-black': withOptions([BLACK, NO_TOPPER]),
      'order-white': withOptions([NO_TOPPER, WHITE]),
    });
    const pick = (...optionChoiceIds: string[]) => ({
      roundItems: [{ roundItemId: 'round-item-3', quantity: 1, optionChoiceIds }],
    });

    for (const choices of [
      ['white', 'none'],
      ['none', 'white'],
    ]) {
      await expectSameItem(create('attempt-new', pick(...choices)), [
        { orderId: 'order-white', paymentState: 'paid', roundItemIds: ['round-item-3'] },
      ]);
    }
    await expect(create('attempt-new', pick('white', 'congrats'))).resolves.toHaveProperty(
      'orderId',
    );
  });

  it('겹친 주문을 한 번에 모두 주고, 상품은 겹친 것만 싣고, 확인한 주문은 뺀다', async () => {
    const { create } = setup({
      'order-a': existingOrder(),
      'order-b': existingOrder({
        status: 'PENDING',
        orderItems: [
          { roundItemId: 'round-item-2', quantity: 1 },
          { roundItemId: 'round-item-1', quantity: 1 },
        ],
      }),
    });
    const roundItems = [
      { roundItemId: 'round-item-1', quantity: 1 },
      { roundItemId: 'round-item-2', quantity: 1 },
    ];
    const a = { orderId: 'order-a', paymentState: 'paid', roundItemIds: ['round-item-1'] };
    const b = {
      orderId: 'order-b',
      paymentState: 'pending',
      roundItemIds: ['round-item-1', 'round-item-2'],
    };

    await expectSameItem(create('attempt-new', { roundItems }), [a, b]);
    await expectSameItem(
      create('attempt-new', { roundItems, acknowledgedOrders: [paid('order-a')] }),
      [b],
    );
    await expect(
      create('attempt-new', { roundItems, acknowledgedOrders: [paid('order-a'), pending('order-b')] }),
    ).resolves.toHaveProperty('orderId');
  });

  it('칸이 없는 요청(옛 앱)은 확인받지 않는다', async () => {
    const { create } = setup({ 'order-a': existingOrder() });
    await expect(
      create('attempt-new', { acknowledgedOrders: undefined }),
    ).resolves.toHaveProperty('orderId');
  });

  it('같은 결제 시도 ID의 기존 주문이 있으면 지금 규칙이 먼저다', async () => {
    const { occ, create } = setup({ 'order-a': existingOrder() });
    const first = await create('attempt-1', { acknowledgedOrders: [paid('order-a')] });
    expect(occ.getData(`orders/${first.orderId}`)).not.toHaveProperty('acknowledgedOrders');

    // 확인하지 않은 같은 상품 주문(order-a)이 있어도 자기 주문의 결제·종료를 먼저 알린다.
    occ.updateOutsideTransaction(`orders/${first.orderId}`, { status: 'ACCEPTED' });
    expect((await rejection(create('attempt-1'))).getResponse()).toMatchObject({
      code: 'CHECKOUT_ATTEMPT_PAID',
      orderId: first.orderId,
    });
    occ.updateOutsideTransaction(`orders/${first.orderId}`, { status: 'CANCELLED' });
    expect((await rejection(create('attempt-1'))).getResponse()).toMatchObject({
      code: 'CHECKOUT_ATTEMPT_ENDED',
    });
  });

  describe('확인은 확인한 때의 결제 상태에서만 유효하다', () => {
    it('결제 대기로 확인한 주문이 다시 보내기 전에 결제되면 paid로 다시 알린다', async () => {
      const { occ, create } = setup();
      const old = await create('attempt-old');
      const overlap = (paymentState: string) => [
        { orderId: old.orderId, paymentState, roundItemIds: ['round-item-1'] },
      ];
      await expectSameItem(create('attempt-new'), overlap('pending'));

      occ.updateOutsideTransaction(`orders/${old.orderId}`, { status: 'ACCEPTED' });

      await expectSameItem(
        create('attempt-new', { acknowledgedOrders: [pending(old.orderId)] }),
        overlap('paid'),
      );
      expect(occ.listData('orders/')).toHaveLength(1);
      await expect(
        create('attempt-new', { acknowledgedOrders: [paid(old.orderId)] }),
      ).resolves.toHaveProperty('orderId');
    });

    it('조회와 저장 사이에 결제돼도 재시도에서 다시 알린다', async () => {
      const { occ, create } = setup();
      const old = await create('attempt-old');
      occ.setBeforeCommit(() => {
        occ.updateOutsideTransaction(`orders/${old.orderId}`, { status: 'ACCEPTED' });
      });

      await expectSameItem(
        create('attempt-new', { acknowledgedOrders: [pending(old.orderId)] }),
        [{ orderId: old.orderId, paymentState: 'paid', roundItemIds: ['round-item-1'] }],
      );
      expect(occ.listData('orders/')).toHaveLength(1);
    });

    it('결제 대기 주문은 어느 상태로 확인했든 넘어간다', async () => {
      for (const acknowledge of [paid, pending]) {
        const { create } = setup({ 'order-a': existingOrder({ status: 'PENDING' }) });
        await expect(
          create('attempt-new', { acknowledgedOrders: [acknowledge('order-a')] }),
        ).resolves.toHaveProperty('orderId');
      }
    });

    it('겹친 주문이 21건이어도 모두 확인하면 주문된다', async () => {
      const ids = Array.from({ length: 21 }, (_, index) => `order-${index}`);
      const { create } = setup(Object.fromEntries(ids.map((id) => [id, existingOrder()])));

      await expectSameItem(
        create('attempt-new', { acknowledgedOrders: ids.slice(1).map(paid) }),
        [{ orderId: 'order-0', paymentState: 'paid', roundItemIds: ['round-item-1'] }],
      );
      await expect(
        create('attempt-new', { acknowledgedOrders: ids.map(paid) }),
      ).resolves.toHaveProperty('orderId');
    });
  });

  describe('같은 결제 시도 ID를 이어 쓸 때', () => {
    it('그사이 다른 탭에서 같은 상품을 결제했으면 결제 정보를 주지 않고 알린다', async () => {
      const { occ, create } = setup();
      const first = await create('attempt-tab-1');
      const other = await create('attempt-tab-2', {
        acknowledgedOrders: [pending(first.orderId)],
      });
      occ.updateOutsideTransaction(`orders/${other.orderId}`, { status: 'ACCEPTED' });
      const before = occ.listData('');
      const overlap = [
        { orderId: other.orderId, paymentState: 'paid', roundItemIds: ['round-item-1'] },
      ];

      await expectSameItem(create('attempt-tab-1'), overlap);
      await expectSameItem(
        create('attempt-tab-1', { acknowledgedOrders: [pending(other.orderId)] }),
        overlap,
      );
      await expect(
        create('attempt-tab-1', { acknowledgedOrders: [paid(other.orderId)] }),
      ).resolves.toEqual(first);
      expect(occ.listData('')).toEqual(before);
    });

    it('자기 주문은 겹친 주문으로 세지 않는다', async () => {
      const { create } = setup();
      const first = await create('attempt-1');
      await expect(create('attempt-1')).resolves.toEqual(first);
    });

    it('기존 주문에 저장된 옵션으로 비교한다', async () => {
      const { occ, create } = setup();
      const pick = (...optionChoiceIds: string[]) => ({
        roundItems: [{ roundItemId: 'round-item-3', quantity: 1, optionChoiceIds }],
      });
      const first = await create('attempt-1', pick('white', 'none'));
      const seedOther = (selectedOptions: Data[]) =>
        occ.seed('orders/order-a', {
          id: 'order-a',
          ...existingOrder({
            orderItems: [{ roundItemId: 'round-item-3', quantity: 1, selectedOptions }],
          }),
        });

      seedOther([BLACK, NO_TOPPER]);
      await expect(create('attempt-1', pick('white', 'none'))).resolves.toEqual(first);
      seedOther([NO_TOPPER, WHITE]);
      await expectSameItem(create('attempt-1', pick('white', 'none')), [
        { orderId: 'order-a', paymentState: 'paid', roundItemIds: ['round-item-3'] },
      ]);
    });

    it('칸이 없는 요청(옛 앱)은 지금처럼 기존 주문을 돌려준다', async () => {
      const { create } = setup({ 'order-a': existingOrder() });
      const first = await create('attempt-1', { acknowledgedOrders: undefined });
      await expect(create('attempt-1', { acknowledgedOrders: undefined })).resolves.toEqual(first);
    });
  });

  describe('같은 상품의 다른 주문이 결제 확인에서 멈췄을 때(PAYMENT_ON_HOLD)', () => {
    const HELD = { paymentContextHold: { status: 'HELD' } };
    const expectOnHold = async (promise: Promise<unknown>) =>
      expect((await rejection(promise)).getResponse()).toMatchObject({
        statusCode: 409,
        code: 'PAYMENT_ON_HOLD',
        message: '결제를 확인하고 있어요. 다시 결제하지 마세요.',
      });

    it.each([
      ['결제 대기', { status: 'PENDING' }],
      ['취소됨', { status: 'CANCELLED', cancellation: { status: 'COMPLETED' } }],
      ['확정 환불 중', { status: 'CANCELLED', finalizationRefund: { status: 'CLAIMED' } }],
    ])('%s 주문이라도 확인했거나 옛 앱이어도 새 주문을 만들지 않는다', async (_label, overrides) => {
      const { occ, reserve, create } = setup({
        'order-a': existingOrder({ ...overrides, ...HELD }),
      });
      const before = occ.listData('');

      await expectOnHold(create('attempt-new'));
      await expectOnHold(create('attempt-new', { acknowledgedOrders: [paid('order-a')] }));
      await expectOnHold(create('attempt-new', { acknowledgedOrders: [pending('order-a')] }));
      await expectOnHold(create('attempt-new', { acknowledgedOrders: undefined }));

      expect(occ.listData('')).toEqual(before);
      expect(reserve).not.toHaveBeenCalled();
    });

    it('겹친 주문이 여러 건이면 결제됨보다 먼저 알린다', async () => {
      const { create } = setup({
        'order-a': existingOrder(),
        'order-b': existingOrder({ status: 'PENDING', ...HELD }),
      });
      await expectOnHold(create('attempt-new'));
    });

    it('예전 결제 시도를 이어 쓸 때도 결제 정보를 주지 않는다', async () => {
      const { occ, create } = setup();
      await create('attempt-tab-1');
      occ.seed('orders/order-b', {
        id: 'order-b',
        ...existingOrder({ status: 'PENDING', ...HELD }),
      });
      await expectOnHold(create('attempt-tab-1'));
      await expectOnHold(create('attempt-tab-1', { acknowledgedOrders: undefined }));
    });

    it.each([
      ['다른 상품', { orderItems: [{ roundItemId: 'round-item-2', quantity: 1 }] }],
      ['다른 가게', { storeId: 'store-2' }],
      ['다른 고객', { userId: 'user-2' }],
      ['멈춤이 풀린', { status: 'CANCELLED', paymentContextHold: { status: 'RELEASED' } }],
    ])('%s 주문은 막지 않는다', async (_label, overrides) => {
      const { create } = setup({
        'order-a': existingOrder({ status: 'PENDING', ...HELD, ...overrides }),
      });
      await expect(create('attempt-new')).resolves.toHaveProperty('orderId');
    });

    it.each(['PENDING', 'ACCEPTED'])(
      '결제사에서 전액 취소된 %s 주문은 결제한 상품으로 세지 않는다',
      async (status) => {
        const { create } = setup({
          'order-a': existingOrder({ status, providerCancelledAt: '2026-07-15T02:00:00.000Z' }),
        });
        await expect(create('attempt-new')).resolves.toHaveProperty('orderId');
      },
    );
  });

  it('조회와 저장 사이에 다른 시도가 먼저 주문하면 재시도에서 그 주문을 보고 거절한다', async () => {
    const { occ, create } = setup();
    let winner: { orderId: string } | undefined;
    occ.setBeforeCommit(async () => {
      winner = await create('attempt-2');
    });

    const error = await rejection(create('attempt-1'));

    expect(error.getResponse()).toMatchObject({
      code: 'SAME_ITEM_ORDER_EXISTS',
      orders: [
        { orderId: winner!.orderId, paymentState: 'pending', roundItemIds: ['round-item-1'] },
      ],
    });
    expect(occ.listData('orders/')).toHaveLength(1);
    expect(occ.listData('checkoutReservations/')).toHaveLength(1);
  });

  it('동시에 들어온 서로 다른 시도 두 건은 하나만 주문된다', async () => {
    const { occ, create } = setup();
    const results = await Promise.allSettled([create('attempt-1'), create('attempt-2')]);

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find((result) => result.status === 'rejected');
    expect((rejected!.reason as ConflictException).getResponse()).toMatchObject({
      code: 'SAME_ITEM_ORDER_EXISTS',
    });
    expect(occ.listData('orders/')).toHaveLength(1);
    expect(occ.listData('checkoutReservations/')).toHaveLength(1);
  });
});
