import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from '../auth/types/jwt-payload.type';
import { STORE_ORDER_ACTIVE_STATUSES, STORE_ORDER_ARCHIVED_STATUSES } from './dto/query-orders.dto';
import {
  OrdersQueryService,
  resolveStoreOrderPageLimit,
  STORE_ORDER_PAGE_DEFAULT_LIMIT,
  STORE_ORDER_PAGE_MAX_LIMIT,
} from './orders-query.service';

type RecordMap = Record<string, Record<string, unknown>>;

function makeFirestore(records: RecordMap) {
  const makeQuery = (filters: Array<[string, unknown]> = []) => ({
    where: jest.fn((field: string, _operator: string, value: unknown) =>
      makeQuery([...filters, [field, value]]),
    ),
    orderBy: jest.fn().mockReturnThis(),
    get: jest.fn(async () => {
      const docs = Object.entries(records)
        .filter(([path]) => path.startsWith('orders/'))
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .map(([path, data]) => ({
          id: path.split('/')[1],
          data: () => data,
        }));
      return { docs };
    }),
  });

  return {
    doc: jest.fn((path: string) => ({
      get: jest.fn(async () => ({
        exists: path in records,
        data: () => records[path],
      })),
    })),
    collection: jest.fn(() => makeQuery()),
  };
}

const requester = (sub: string, role: JwtPayload['role']): JwtPayload => ({ sub, role });

describe('OrdersQueryService 조회 권한', () => {
  const records: RecordMap = {
    'stores/store-1': { ownerId: 'seller-1' },
    'stores/store-2': { ownerId: 'seller-2' },
    'orders/order-1': {
      id: 'order-1',
      storeId: 'store-1',
      userId: 'consumer-1',
      driverId: 'driver-1',
      totalAmount: 10000,
      quantity: 1,
    },
    'orders/order-2': {
      id: 'order-2',
      storeId: 'store-1',
      userId: 'consumer-2',
      driverId: 'driver-2',
      totalAmount: 20000,
      quantity: 1,
    },
    'orders/order-3': {
      id: 'order-3',
      storeId: 'store-2',
      userId: 'consumer-1',
      driverId: 'driver-1',
      totalAmount: 30000,
      quantity: 1,
    },
  };

  it('소비자는 매장 주문 목록 API를 사용할 수 없다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    await expect(
      service.getOrders('store-1', requester('consumer-1', 'consumer'), {
        userId: 'consumer-2',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('소비자는 다른 소비자의 주문 상세를 조회할 수 없다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    await expect(
      service.getOrder('store-1', 'order-2', requester('consumer-1', 'consumer')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('판매자는 실제 소유하지 않은 스토어의 주문 목록과 상세를 조회할 수 없다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);
    const seller = requester('seller-1', 'seller');

    await expect(service.getOrders('store-2', seller, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.getOrder('store-2', 'order-3', seller)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('기사는 매장 주문 목록·상세 API를 사용할 수 없다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);
    const driver = requester('driver-1', 'driver');

    await expect(service.getOrders('store-1', driver, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.getOrder('store-1', 'order-2', driver)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it.each([
    ['처리 중', { status: 'REFUNDING', refundClaim: { expiresAt: Date.now() } }, 'in_progress'],
    ['실패로 멈춤', { status: 'REFUND_FAILED' }, 'stopped'],
    ['마무리 실패로 멈춤', { status: 'LOCAL_FAILED' }, 'stopped'],
    ['기한이 지나도록 처리 중', { status: 'REFUNDING', refundClaim: { expiresAt: 0 } }, 'stopped'],
    ['끝난 취소', { status: 'COMPLETED' }, undefined],
    ['취소 없음', null, undefined],
  ])('판매자 목록·상세에 취소 진행 상태만 싣는다: %s', async (_name, cancellation, expected) => {
    const order = {
      storeId: 'store-1',
      status: 'ACCEPTED',
      totalAmount: 1000,
      quantity: 1,
      cancellation: cancellation && {
        ...cancellation,
        lastError: 'hidden-error',
        requestedBy: 'hidden-user',
      },
    };
    const service = new OrdersQueryService(
      makeFirestore({
        'stores/store-1': { ownerId: 'seller-1' },
        'orders/order-1': order,
      }) as never,
    );
    const seller = requester('seller-1', 'seller');

    const [listed] = await service.getOrders('store-1', seller, {});
    const detail = await service.getOrder('store-1', 'order-1', seller);

    for (const view of [listed, detail]) {
      expect(view.cancellationProgress).toBe(expected);
      if (expected === undefined) expect(view).not.toHaveProperty('cancellationProgress');
      expect(view).not.toHaveProperty('cancellation');
      expect(JSON.stringify(view)).not.toContain('hidden-');
    }
  });

  it('판매자 자기 매장 주문만 목록·상세에서 운영 필드 투영으로 조회한다', async () => {
    const sellerOrder = {
      id: 'seller-order',
      storeId: 'store-1',
      userId: 'consumer-1',
      driverId: 'driver-1',
      orderNumber: '20260830-000001',
      productId: 'product-1',
      productName: '호접란',
      quantity: 2,
      saleType: 'normal',
      status: 'PREPARING',
      deliveryMethod: 'direct',
      deliveryFee: 3000,
      totalAmount: 23000,
      requestedDeliveryDate: '2026-08-31',
      preparedAt: '2026-08-30T05:00:00.000Z',
      pickupCode: null,
      createdAt: '2026-08-30T00:00:00.000Z',
      updatedAt: '2026-08-30T01:00:00.000Z',
      deliveryAddress: {
        address: '서울시 중구 세종대로 1',
        addressDetail: '101호',
        zipCode: '04524',
        internalAddressToken: 'hidden-address-token',
      },
      isMetropolitan: true,
      hubId: null,
      cancelReason: null,
      buyerName: '구매자',
      deliveryPhone: '010-1111-1111',
      buyerPhone: '010-2222-2222',
      requestNote: '토퍼 문구: 개업 축하',
      deliveryHold: {
        heldAt: '2026-08-29T00:00:00.000Z',
        reasonCode: 'ACCESS_UNAVAILABLE',
        reasonMessage: '출입 불가',
        customerResponsible: false,
        redeliveryFee: null,
        nextContactAt: '2026-08-30T02:00:00.000Z',
        nextDeliveryAt: '2026-08-31T02:00:00.000Z',
        resolvedAt: null,
        internalHoldToken: 'hidden-hold-token',
      },
      orderItems: [
        {
          roundItemId: null,
          productId: 'product-1',
          productName: '호접란',
          productImageUrl: null,
          unitPrice: 10000,
          quantity: 2,
          subtotalAmount: 20000,
          lineAmount: 20000,
          internalItemCost: 4000,
        },
      ],
      reservationId: 'reservation-1',
      clientOrderPayloadHash: 'payload-hash',
      marketingConsent: { agreed: true },
      acquisition: {
        source: 'instagram',
        campaign: 'hidden-campaign',
        content: 'hidden-content',
        landingUrl: 'https://greenlove.co.kr/?round=hidden-landing',
        capturedAt: '2026-08-29T23:00:00.000Z',
      },
      deliveryPhotoIds: ['photo-1'],
      redeliveryChargeId: 'charge-1',
    };
    const service = new OrdersQueryService(
      makeFirestore({
        'stores/store-1': { ownerId: 'seller-1' },
        'orders/seller-order': sellerOrder,
      }) as never,
    );
    const seller = requester('seller-1', 'seller');

    const list = await service.getOrders('store-1', seller, {});
    const detail = await service.getOrder('store-1', 'seller-order', seller);

    expect(list[0]).toMatchObject({
      id: 'seller-order',
      storeId: 'store-1',
      orderNumber: '20260830-000001',
      productName: '호접란',
      status: 'PREPARING',
      totalAmount: 23000,
    });
    expect(list[0]).not.toHaveProperty('userId');
    expect(list[0]).not.toHaveProperty('driverId');
    // 목록 카드("첫 상품 외 N종")용 상품 줄은 이름과 수량만 싣고 가격·사진·내부 값은 뺀다.
    expect(list[0].orderItems).toEqual([{ productName: '호접란', quantity: 2 }]);
    expect(list[0]).not.toHaveProperty('marketingConsent');
    expect(list[0]).not.toHaveProperty('acquisition');
    expect(list[0]).not.toHaveProperty('acquisitionSource');
    expect(list[0]).not.toHaveProperty('redeliveryChargeId');
    expect(list[0]).not.toHaveProperty('requestNote');
    // 목록 카드용 손님 이름은 상세와 같은 buyerName, 전화는 목록에 싣지 않는다.
    expect(list[0]).toMatchObject({ buyerName: '구매자' });
    expect(list[0]).not.toHaveProperty('deliveryPhone');
    expect(list[0]).not.toHaveProperty('buyerPhone');

    expect(detail).toMatchObject({
      id: 'seller-order',
      deliveryAddress: {
        address: '서울시 중구 세종대로 1',
        addressDetail: '101호',
        zipCode: '04524',
      },
      buyerName: '구매자',
      deliveryPhone: '010-1111-1111',
      requestNote: '토퍼 문구: 개업 축하',
      orderItems: [
        {
          productId: 'product-1',
          productName: '호접란',
          unitPrice: 10000,
          quantity: 2,
          subtotalAmount: 20000,
        },
      ],
      deliveryHold: {
        reasonCode: 'ACCESS_UNAVAILABLE',
        reasonMessage: '출입 불가',
        customerResponsible: false,
        redeliveryFee: null,
        nextContactAt: '2026-08-30T02:00:00.000Z',
        nextDeliveryAt: '2026-08-31T02:00:00.000Z',
        resolvedAt: null,
      },
    });
    expect(detail.redeliveryPayment).toEqual(
      expect.objectContaining({ required: false, status: 'NOT_REQUIRED' }),
    );
    for (const field of [
      'userId',
      'driverId',
      'reservationId',
      'clientOrderPayloadHash',
      'marketingConsent',
      'acquisition',
      'deliveryPhotoIds',
      'redeliveryChargeId',
      'buyerPhone',
    ]) {
      expect(detail).not.toHaveProperty(field);
    }
    // 온 곳은 값 하나만 싣고 캠페인·도착 주소·시각은 싣지 않는다.
    expect(detail.acquisitionSource).toBe('instagram');
    expect(JSON.stringify(detail)).not.toMatch(/hidden-|2026-08-29T23:00/);
    expect(detail.deliveryAddress).not.toHaveProperty('internalAddressToken');
    expect(detail.deliveryHold).not.toHaveProperty('internalHoldToken');
    expect(detail.orderItems[0]).not.toHaveProperty('lineAmount');
    expect(detail.orderItems[0]).not.toHaveProperty('internalItemCost');
    expect(detail.redeliveryPayment).not.toHaveProperty('chargeId');
  });

  it.each([
    ['유입 기록이 없는 예전 주문', undefined],
    ['유입 기록이 null인 주문', null],
    ['정해지지 않은 값이 저장된 주문', { source: 'hidden-source' }],
  ])('판매자 상세는 %s에 온 곳 칸을 만들지 않는다', async (_name, acquisition) => {
    const service = new OrdersQueryService(
      makeFirestore({
        'stores/store-1': { ownerId: 'seller-1' },
        'orders/old-order': { storeId: 'store-1', status: 'PREPARING', acquisition },
      }) as never,
    );

    const detail = await service.getOrder('store-1', 'old-order', requester('seller-1', 'seller'));

    expect(detail).not.toHaveProperty('acquisitionSource');
    expect(detail).not.toHaveProperty('acquisition');
  });

  it('손님의 주문 상세에는 판매자용 온 곳 칸이 없다', async () => {
    const service = new OrdersQueryService(
      makeFirestore({
        'orders/order-1': {
          storeId: 'store-1',
          userId: 'consumer-1',
          status: 'DELIVERING',
          acquisition: { source: 'kakao' },
        },
      }) as never,
    );

    const mine = await service.getOrderById('order-1', requester('consumer-1', 'consumer'));

    expect(mine).not.toHaveProperty('acquisitionSource');
  });

  it('재배송비로 할 수 있는 일은 판매자·관리자 상세의 두 경로에 같게 싣고 손님·기사에게는 싣지 않는다', async () => {
    const heldAt = '2027-01-26T00:00:00.000Z';
    const service = new OrdersQueryService(
      makeFirestore({
        'users/driver-1': { id: 'driver-1', role: 'driver', driverApproved: true },
        'stores/store-1': { ownerId: 'seller-1', salesMode: 'round_direct' },
        'saleRounds/round-1': { id: 'round-1', storeId: 'store-1' },
        'orders/order-1': {
          schemaVersion: 2,
          roundId: 'round-1',
          storeId: 'store-1',
          userId: 'consumer-1',
          driverId: 'driver-1',
          deliveryMethod: 'direct',
          status: 'DELIVERY_HELD',
          deliveryHold: {
            heldAt,
            reasonCode: 'CUSTOMER_UNREACHABLE',
            reasonMessage: '연락이 닿지 않음',
            customerResponsible: true,
            redeliveryFee: 5000,
            resolvedAt: null,
          },
        },
      }) as never,
    );
    const actions = {
      canChangeAmount: true,
      canWaive: true,
      canRequestPayment: true,
      requestsLeftToday: 3,
    };

    for (const actor of [requester('seller-1', 'seller'), requester('admin-1', 'admin')]) {
      const byStore = await service.getOrder('store-1', 'order-1', actor);
      const byId = await service.getOrderById('order-1', actor);
      expect(byStore).toMatchObject({ redeliveryFeeActions: actions });
      expect(byId).toMatchObject({ redeliveryFeeActions: actions });
    }
    for (const actor of [
      requester('consumer-1', 'consumer'),
      requester('driver-1', 'driver'),
    ]) {
      const detail = await service.getOrderById('order-1', actor);
      expect(detail).toMatchObject({ status: 'DELIVERY_HELD' });
      expect(detail).not.toHaveProperty('redeliveryFeeActions');
    }
  });

  it('판매자 목록은 상품 줄이 저장되지 않은 예전 주문에 상품 줄을 만들지 않는다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    const list = await service.getOrders('store-1', requester('seller-1', 'seller'), {});

    expect(list).toHaveLength(2);
    for (const order of list) expect(order).not.toHaveProperty('orderItems');
  });

  describe('판매자 주문 검색(전화번호·주소)', () => {
    const order = (storeId: string, address: string, addressDetail: string, phone: string) => ({
      storeId,
      buyerName: '김손님',
      deliveryPhone: phone,
      status: 'PREPARING',
      deliveryAddress: { address, addressDetail, zipCode: '17379' },
    });
    const searchRecords: RecordMap = {
      'stores/store-1': { ownerId: 'seller-1' },
      'stores/store-2': { ownerId: 'seller-2' },
      'orders/a-302': order('store-1', '경기도 이천시 증신로 20', '101동 302호', '010-1111-5678'),
      'orders/b-1302': order('store-1', '경기도 이천시 증신로 20', '101동 1302호', '010-2222-0000'),
      'orders/c-dash': order(
        'store-1',
        '경기도 이천시 부발읍 경충대로 2091',
        '103-302',
        '010-3333-0000',
      ),
      'orders/d-dong': order('store-1', '경기도 이천시 갈산로 12', '302동 101호', '010-4444-0000'),
      'orders/e-hub': { storeId: 'store-1', status: 'PREPARING', deliveryMethod: 'hub' },
      'orders/f-other': order('store-2', '경기도 이천시 증신로 20', '101동 302호', '010-1111-5678'),
    };
    const seller = requester('seller-1', 'seller');
    const makeService = () => new OrdersQueryService(makeFirestore(searchRecords) as never);
    const find = async (search: string) =>
      (await makeService().getOrders('store-1', seller, { search })).map(
        (found: { id: string }) => found.id,
      );

    it.each([
      ['302호', ['a-302', 'c-dash']],
      ['302 호', ['a-302', 'c-dash']],
      ['101동 302호', ['a-302']],
      ['101동302호', ['a-302']],
      ['103동 302호', ['c-dash']],
      ['103-302', ['c-dash']],
      ['1302호', ['b-1302']],
      ['302동', ['d-dong']],
      ['증신로20', ['a-302', 'b-1302']],
      ['부발읍', ['c-dash']],
      ['이천시 갈산', ['d-dong']],
      // 띄어 쓴 번지와 동을 이은 숫자로는 찾지 않는다("20 101동"의 "2010").
      ['2010', []],
      // 정규식 기호는 글자 그대로 견준다.
      ['.*', []],
      ['(302', []],
    ])('주소 "%s"로 찾는다', async (query, expected) => {
      await expect(find(query)).resolves.toEqual(expected);
    });

    it('숫자 4자리부터는 전화번호로도 찾고, 글자가 섞이면 전화로 찾지 않는다', async () => {
      await expect(find('5678')).resolves.toEqual(['a-302']);
      await expect(find('010-4444-0000')).resolves.toEqual(['d-dong']);
      await expect(find('김5678')).resolves.toEqual([]);
      await expect(find('567')).resolves.toEqual([]);
    });

    it('응답은 주문 목록과 같은 칸이라 주소도 전화번호도 없다', async () => {
      const [found] = await makeService().getOrders('store-1', seller, { search: '101동 302호' });
      const listed = await makeService().getOrders('store-1', seller, {});
      expect(found).toEqual(listed.find((each: { id: string }) => each.id === 'a-302'));
      expect(JSON.stringify(found)).not.toMatch(/증신로|302호|010-/);
    });

    it('다른 가게 주문은 나오지 않고, 다른 가게·손님·기사의 검색은 거부한다', async () => {
      await expect(find('302호')).resolves.not.toContain('f-other');
      for (const [storeId, user] of [
        ['store-2', seller],
        ['store-1', requester('seller-2', 'seller')],
        ['store-1', requester('consumer-1', 'consumer')],
        ['store-1', requester('driver-1', 'driver')],
      ] as const) {
        await expect(
          makeService().getOrders(storeId, user, { search: '302호' }),
        ).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('한 글자이거나 너무 길거나 다른 범위와 함께 온 검색은 거부한다', async () => {
      for (const query of [
        { search: '' },
        { search: ' 3 ' },
        { search: '가'.repeat(51) },
        { search: '302호', scope: 'active' },
        { search: '302호', roundId: 'round-1' },
      ]) {
        await expect(makeService().getOrders('store-1', seller, query)).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
    });
  });


  describe('판매자 목록 전화 검색', () => {
    const phoneRecords: RecordMap = {
      'stores/store-1': { ownerId: 'seller-1' },
      'stores/store-2': { ownerId: 'seller-2' },
      'orders/delivery-phone': {
        storeId: 'store-1',
        buyerName: '김손님',
        deliveryPhone: '010-1234-5678',
        buyerPhone: '010-9999-0000',
        status: 'PREPARING',
      },
      'orders/profile-phone-only': {
        storeId: 'store-1',
        buyerName: '이손님',
        buyerPhone: '010 5555 5678',
        status: 'PREPARING',
      },
      'orders/no-phone': {
        storeId: 'store-1',
        buyerName: '박손님',
        status: 'PREPARING',
      },
      'orders/other-store': {
        storeId: 'store-2',
        buyerName: '다른매장손님',
        deliveryPhone: '010-1234-5678',
        status: 'PREPARING',
      },
    };
    const seller = requester('seller-1', 'seller');

    it('판매자에게 보이는 연락처(deliveryPhone 우선, 없으면 buyerPhone) 숫자로만 찾고 전화는 응답에 없다', async () => {
      const service = new OrdersQueryService(makeFirestore(phoneRecords) as never);

      const byEnding = await service.getOrders('store-1', seller, { phone: '5678' });
      expect(byEnding.map((order) => order.id).sort()).toEqual([
        'delivery-phone',
        'profile-phone-only',
      ]);
      for (const order of byEnding) {
        expect(order).toHaveProperty('buyerName');
        expect(order).not.toHaveProperty('deliveryPhone');
        expect(order).not.toHaveProperty('buyerPhone');
      }

      const withHyphen = await service.getOrders('store-1', seller, { phone: '1234-5678' });
      expect(withHyphen.map((order) => order.id)).toEqual(['delivery-phone']);
    });

    it('수령 연락처가 있으면 가입 프로필 전화로는 찾지 않는다', async () => {
      const service = new OrdersQueryService(makeFirestore(phoneRecords) as never);

      await expect(service.getOrders('store-1', seller, { phone: '9999' })).resolves.toEqual([]);
    });

    it('다른 매장 주문은 같은 번호여도 나오지 않고, 남의 매장 검색은 거부한다', async () => {
      const service = new OrdersQueryService(makeFirestore(phoneRecords) as never);

      const result = await service.getOrders('store-1', seller, { phone: '01012345678' });
      expect(result.map((order) => order.id)).toEqual(['delivery-phone']);
      await expect(
        service.getOrders('store-2', seller, { phone: '01012345678' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('숫자 4자리 미만 검색은 거부한다', async () => {
      const service = new OrdersQueryService(makeFirestore(phoneRecords) as never);

      for (const phone of ['', '123', '김손님', '01-2']) {
        await expect(service.getOrders('store-1', seller, { phone })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
    });
  });

  it('admin은 기존처럼 스토어 주문 전체를 조회할 수 있다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    const result = await service.getOrders('store-1', requester('admin-1', 'admin'), {});

    expect(result.map((order) => order.id)).toEqual(['order-1', 'order-2']);
  });

  it('storeId 없는 상세 조회도 판매자 소유권과 기사 배정을 검증한다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    await expect(
      service.getOrderById('order-3', requester('seller-1', 'seller')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.getOrderById('order-2', requester('driver-1', 'driver')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('공유 GET의 Driver 읽기도 assigned-self만으로 Pilot structural contract를 우회할 수 없다', async () => {
    const pilotRecords: RecordMap = {
      'users/driver-1': { id: 'driver-1', role: 'driver', driverApproved: true },
      'stores/pilot': { id: 'pilot', salesMode: 'round_direct' },
      'saleRounds/round-valid': { id: 'round-valid', storeId: 'pilot' },
      'saleRounds/round-foreign': { id: 'round-foreign', storeId: 'other-store' },
      'orders/pilot-assigned': {
        id: 'pilot-assigned',
        storeId: 'pilot',
        schemaVersion: 2,
        roundId: 'round-valid',
        deliveryMethod: 'direct',
        status: 'DELIVERING',
        driverId: 'driver-1',
        totalAmount: 10000,
        quantity: 1,
      },
      'orders/pilot-missing-round': {
        id: 'pilot-missing-round',
        storeId: 'pilot',
        schemaVersion: 2,
        roundId: 'round-missing',
        deliveryMethod: 'direct',
        status: 'DELIVERING',
        driverId: 'driver-1',
        totalAmount: 10000,
        quantity: 1,
      },
      'orders/pilot-foreign-round': {
        id: 'pilot-foreign-round',
        storeId: 'pilot',
        schemaVersion: 2,
        roundId: 'round-foreign',
        deliveryMethod: 'direct',
        status: 'DELIVERING',
        driverId: 'driver-1',
        totalAmount: 10000,
        quantity: 1,
      },
    };
    const service = new OrdersQueryService(makeFirestore(pilotRecords) as never);
    const driver = requester('driver-1', 'driver');

    await expect(service.getOrderById('pilot-assigned', driver)).resolves.toMatchObject({
      id: 'pilot-assigned',
      status: 'DELIVERING',
    });
    await expect(service.getOrderById('pilot-missing-round', driver)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.getOrderById('pilot-foreign-round', driver)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it.each([
    ['PREPARING', false],
    ['DELIVERING', true],
    ['DELIVERY_HELD', true],
  ])('공유 GET의 배정 기사 응답도 기사 전용 조회처럼 %s 단계별로 고객 연락처를 가린다', async (status, phoneVisible) => {
    const driverRecords: RecordMap = {
      'users/driver-1': { id: 'driver-1', role: 'driver', driverApproved: true },
      'stores/pilot': { id: 'pilot', salesMode: 'round_direct' },
      'saleRounds/round-valid': { id: 'round-valid', storeId: 'pilot' },
      'orders/pilot-order': {
        id: 'pilot-order',
        storeId: 'pilot',
        userId: 'consumer-1',
        schemaVersion: 2,
        roundId: 'round-valid',
        deliveryMethod: 'direct',
        status,
        driverId: 'driver-1',
        buyerName: '받는 분',
        buyerPhone: '010-0000-0001',
        deliveryPhone: '010-0000-0002',
        sellerPhone: '02-000-0000',
        requestNote: '문 앞',
        deliveryAddress: { address: '서울시 어딘가', addressDetail: '101호' },
        paymentId: 'payment-secret',
        acquisition: { source: 'kakao' },
        totalAmount: 10000,
        quantity: 1,
      },
    };
    const service = new OrdersQueryService(makeFirestore(driverRecords) as never);

    const result = await service.getOrderById('pilot-order', requester('driver-1', 'driver'));

    expect(result).toMatchObject({ id: 'pilot-order', status, requestNote: '문 앞' });
    expect(result).not.toHaveProperty('userId');
    expect(result).not.toHaveProperty('paymentId');
    expect(result).not.toHaveProperty('acquisition');
    expect(result).not.toHaveProperty('acquisitionSource');
    expect(result).not.toHaveProperty('totalAmount');
    expect(result).toHaveProperty('deliveryAddress', { address: '서울시 어딘가' });
    if (phoneVisible) {
      expect(result).toHaveProperty('buyerPhone', '010-0000-0002');
    } else {
      expect(result).not.toHaveProperty('buyerPhone');
    }
  });

  it.each([
    'DELIVERED',
    'REVIEWED',
  ])('%s 단건 상세은 권한 확인 뒤 첫 연결 사진의 15분 서명 URL을 반환한다', async (status) => {
    const completedRecords: RecordMap = {
      ...records,
      'orders/order-completed': {
        id: 'order-completed',
        storeId: 'store-1',
        userId: 'consumer-1',
        driverId: 'driver-1',
        schemaVersion: 2,
        roundId: 'round-1',
        deliveryMethod: 'direct',
        status,
        deliveryPhotoIds: ['photo-first', 'photo-second'],
        totalAmount: 10000,
        quantity: 1,
      },
    };
    const storage = {
      createDeliveryPhotoReadUrl: jest.fn().mockResolvedValue({
        url: 'https://signed.example.invalid/photo-first',
        expiresAt: '2026-07-18T03:15:00.000Z',
      }),
    };
    const service = new OrdersQueryService(
      makeFirestore(completedRecords) as never,
      storage as never,
    );

    await expect(
      service.getOrderById('order-completed', requester('consumer-1', 'consumer')),
    ).resolves.toMatchObject({
      id: 'order-completed',
      deliveryPhotoUrl: 'https://signed.example.invalid/photo-first',
    });
    expect(storage.createDeliveryPhotoReadUrl).toHaveBeenCalledWith({
      storeId: 'store-1',
      orderId: 'order-completed',
      photoId: 'photo-first',
      requesterId: 'consumer-1',
      requesterRole: 'consumer',
    });
  });

  describe('판매자 상세의 도착 사진과 완료 시각', () => {
    const seller = requester('seller-1', 'seller');
    const delivered = {
      storeId: 'store-1',
      userId: 'consumer-1',
      driverId: 'driver-1',
      schemaVersion: 2,
      roundId: 'round-1',
      deliveryMethod: 'direct',
      status: 'DELIVERED',
      deliveredAt: '2027-01-25T21:12:00.000Z',
      deliveryPhotoIds: ['photo-first', 'photo-second'],
      totalAmount: 10000,
      quantity: 1,
    };
    const signed = {
      url: 'https://signed.example.invalid/photo-first',
      expiresAt: '',
    };
    const setup = (
      order: Record<string, unknown>,
      createUrl = jest.fn().mockResolvedValue(signed),
    ) => {
      const storage = { createDeliveryPhotoReadUrl: createUrl };
      const service = new OrdersQueryService(
        makeFirestore({
          'stores/store-1': { ownerId: 'seller-1' },
          'orders/order-done': order,
        }) as never,
        storage as never,
      );
      return { service, createUrl };
    };

    it.each(['DELIVERED', 'REVIEWED'])(
      '%s 주문은 두 상세 경로 모두 사진의 서명 URL과 완료 시각을 준다',
      async (status) => {
        const { service, createUrl } = setup({ ...delivered, status });

        for (const detail of [
          await service.getOrder('store-1', 'order-done', seller),
          await service.getOrderById('order-done', seller),
        ]) {
          expect(detail).toMatchObject({
            deliveredAt: '2027-01-25T21:12:00.000Z',
            deliveryPhotoUrl: 'https://signed.example.invalid/photo-first',
          });
          expect(detail).not.toHaveProperty('deliveryPhotoIds');
          expect(detail).not.toHaveProperty('driverId');
        }
        expect(createUrl).toHaveBeenCalledWith({
          storeId: 'store-1',
          orderId: 'order-done',
          photoId: 'photo-first',
          requesterId: 'seller-1',
          requesterRole: 'seller',
        });
      },
    );

    it('목록에는 완료 시각도 사진도 싣지 않는다', async () => {
      const { service, createUrl } = setup(delivered);
      const [listed] = await service.getOrders('store-1', seller, {});
      expect(listed).not.toHaveProperty('deliveredAt');
      expect(listed).not.toHaveProperty('deliveryPhotoUrl');
      expect(createUrl).not.toHaveBeenCalled();
    });

    it('배송이 끝나지 않았거나 사진이 없으면 사진 칸을 만들지 않는다', async () => {
      const { deliveredAt: _deliveredAt, ...unfinished } = delivered;
      for (const order of [
        { ...unfinished, status: 'DELIVERING' },
        { ...delivered, deliveryPhotoIds: [] },
      ]) {
        const { service, createUrl } = setup(order);
        const detail = await service.getOrder('store-1', 'order-done', seller);
        expect(detail).not.toHaveProperty('deliveryPhotoUrl');
        expect(createUrl).not.toHaveBeenCalled();
      }
    });

    it('보관 기간이 지난 주문만 지났다고 알리고, 남아 있을 수 있는 사진의 주소는 그대로 준다', async () => {
      const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
      const read = (order: Record<string, unknown>, createUrl?: jest.Mock) =>
        setup(order, createUrl).service.getOrder('store-1', 'order-done', seller);

      await expect(read({ ...delivered, deliveredAt: daysAgo(91) })).resolves.toMatchObject({
        deliveryPhotoUrl: signed.url,
        deliveryPhotoRetentionEnded: true,
      });
      const failing = jest.fn().mockRejectedValue(new Error('storage down'));
      await expect(
        read({ ...delivered, deliveredAt: daysAgo(91) }, failing),
      ).resolves.toMatchObject({ deliveryPhotoUrl: null, deliveryPhotoRetentionEnded: true });
      for (const order of [
        { ...delivered, deliveredAt: daysAgo(89) },
        { ...delivered, deliveredAt: undefined },
        { ...delivered, deliveredAt: daysAgo(91), deliveryPhotoIds: [] },
      ]) {
        await expect(read(order)).resolves.not.toHaveProperty('deliveryPhotoRetentionEnded');
      }
    });

    it('사진 주소를 만들지 못해도 주문 상세는 주고 사진 칸만 null로 알린다', async () => {
      const { service } = setup(delivered, jest.fn().mockRejectedValue(new Error('storage down')));
      await expect(service.getOrder('store-1', 'order-done', seller)).resolves.toMatchObject({
        id: 'order-done',
        deliveredAt: '2027-01-25T21:12:00.000Z',
        deliveryPhotoUrl: null,
      });
    });

    it('다른 가게 판매자는 사진 주소를 만들기 전에 거부한다', async () => {
      const { service, createUrl } = setup(delivered);
      await expect(
        service.getOrder('store-1', 'order-done', requester('seller-2', 'seller')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.getOrderById('order-done', requester('seller-2', 'seller')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(createUrl).not.toHaveBeenCalled();
    });
  });


  it('목록과 미완료 상세은 사진 ID가 있어도 서명 URL을 생성하지 않는다', async () => {
    const photoRecords: RecordMap = {
      ...records,
      'orders/order-1': {
        ...records['orders/order-1'],
        schemaVersion: 2,
        roundId: 'round-1',
        deliveryMethod: 'direct',
        status: 'DELIVERING',
        deliveryPhotoIds: ['photo-first'],
      },
    };
    const storage = {
      createDeliveryPhotoReadUrl: jest.fn().mockResolvedValue({
        url: 'https://signed.example.invalid/photo-first',
        expiresAt: '2026-07-18T03:15:00.000Z',
      }),
    };
    const service = new OrdersQueryService(makeFirestore(photoRecords) as never, storage as never);

    const list = await service.getMyOrders('consumer-1');
    const detail = await service.getOrderById('order-1', requester('consumer-1', 'consumer'));

    expect(list[0]).not.toHaveProperty('deliveryPhotoUrl');
    expect(detail).not.toHaveProperty('deliveryPhotoUrl');
    expect(storage.createDeliveryPhotoReadUrl).not.toHaveBeenCalled();
  });

  describe('거점(legacy) 주문 배송 사진(RULES-2)', () => {
    const UNIT_BUCKET = 'greenhub-api-unit-test.appspot.com';
    const tokenUrl = (orderId: string) =>
      `https://firebasestorage.googleapis.com/v0/b/${UNIT_BUCKET}/o/${encodeURIComponent(
        `deliveryPhotos/${orderId}_1760000000000.jpg`,
      )}?alt=media&token=8df4ed49-2dab-4687-b13c-70094f5cf24e`;
    const legacyRecords = (status: string, deliveryPhotoUrl: string): RecordMap => ({
      ...records,
      'orders/legacy-1': {
        id: 'legacy-1',
        storeId: 'store-1',
        userId: 'consumer-1',
        status,
        deliveryPhotoUrl,
        totalAmount: 10000,
        quantity: 1,
      },
    });
    const legacyStorage = () => ({
      createDeliveryPhotoReadUrl: jest.fn(),
      createLegacyDeliveryPhotoReadUrl: jest
        .fn()
        .mockResolvedValue('https://signed.example.invalid/legacy-1'),
    });

    it('배송 완료 상세는 저장된 토큰 URL 대신 그 경로의 서명 URL을 싣는다', async () => {
      const storage = legacyStorage();
      const service = new OrdersQueryService(
        makeFirestore(legacyRecords('DELIVERED', tokenUrl('legacy-1'))) as never,
        storage as never,
      );

      const detail = await service.getOrderById('legacy-1', requester('consumer-1', 'consumer'));

      expect(detail).toMatchObject({ deliveryPhotoUrl: 'https://signed.example.invalid/legacy-1' });
      expect(JSON.stringify(detail)).not.toContain('token=');
      expect(storage.createLegacyDeliveryPhotoReadUrl).toHaveBeenCalledWith(
        'deliveryPhotos/legacy-1_1760000000000.jpg',
      );
      expect(storage.createDeliveryPhotoReadUrl).not.toHaveBeenCalled();
    });

    it('내 주문 목록에는 저장된 사진 주소를 싣지 않는다', async () => {
      const storage = legacyStorage();
      const service = new OrdersQueryService(
        makeFirestore(legacyRecords('DELIVERED', tokenUrl('legacy-1'))) as never,
        storage as never,
      );

      const list = await service.getMyOrders('consumer-1');

      const legacy = list.find((order: Record<string, unknown>) => order['id'] === 'legacy-1');
      expect(legacy).toBeDefined();
      expect(legacy).not.toHaveProperty('deliveryPhotoUrl');
      expect(storage.createLegacyDeliveryPhotoReadUrl).not.toHaveBeenCalled();
    });

    it.each([
      ['배송 완료 전(거점 도착)', 'HUB_ARRIVED', tokenUrl('legacy-1')],
      ['다른 주문의 사진', 'DELIVERED', tokenUrl('other-order')],
      ['자사 bucket이 아닌 주소', 'DELIVERED', 'https://example.com/deliveryPhotos/legacy-1_1.jpg'],
    ])('%s이면 사진 없이 돌려주고 서명 URL도 만들지 않는다', async (_label, status, storedUrl) => {
      const storage = legacyStorage();
      const service = new OrdersQueryService(
        makeFirestore(legacyRecords(status, storedUrl)) as never,
        storage as never,
      );

      const detail = await service.getOrderById('legacy-1', requester('consumer-1', 'consumer'));

      expect(detail).not.toHaveProperty('deliveryPhotoUrl');
      expect(storage.createLegacyDeliveryPhotoReadUrl).not.toHaveBeenCalled();
    });
  });

  it('서명 URL 생성 실패를 공개 URL이나 원본 경로로 우회하지 않는다', async () => {
    const completedRecords: RecordMap = {
      ...records,
      'orders/order-completed': {
        id: 'order-completed',
        storeId: 'store-1',
        userId: 'consumer-1',
        schemaVersion: 2,
        roundId: 'round-1',
        deliveryMethod: 'direct',
        status: 'DELIVERED',
        deliveryPhotoIds: ['photo-first'],
        totalAmount: 10000,
        quantity: 1,
      },
    };
    const storage = {
      createDeliveryPhotoReadUrl: jest.fn().mockRejectedValue(new Error('서명 실패')),
    };
    const service = new OrdersQueryService(
      makeFirestore(completedRecords) as never,
      storage as never,
    );

    await expect(
      service.getOrderById('order-completed', requester('consumer-1', 'consumer')),
    ).rejects.toThrow('서명 실패');
  });

  it.each([
    ['PENDING', { canPay: true, paid: false, requiresRecovery: false }],
    ['PAID', { canPay: false, paid: true, requiresRecovery: false }],
    // 실패로 닫힌 청구도 다시 결제할 수 있다. 손님 앱이 읽을 수 있게 PENDING으로 답한다.
    ['FAILED', { status: 'PENDING', canPay: true, paid: false, requiresRecovery: false }],
  ] as const)('%s current charge의 semantic을 제공한다', async (chargeStatus, expected) => {
    const holdAt = '2026-08-26T00:00:00.000Z';
    const paymentRecords: RecordMap = {
      'orders/payment-order': {
        id: 'payment-order',
        storeId: 'store-1',
        userId: 'consumer-1',
        driverId: 'driver-1',
        status: 'PREPARING',
        totalAmount: 10000,
        quantity: 1,
        deliveryHold: {
          heldAt: holdAt,
          customerResponsible: true,
          redeliveryFee: 5000,
          resolvedAt: null,
        },
        redeliveryChargeId: 'charge-1',
        redeliveryChargeHoldAt: holdAt,
      },
      'orderCharges/charge-1': {
        id: 'charge-1',
        orderId: 'payment-order',
        storeId: 'store-1',
        userId: 'consumer-1',
        type: 'REDELIVERY_FEE',
        customerResponsible: true,
        holdAt,
        amount: 5000,
        portonePaymentId: 'payment-charge-1',
        status: chargeStatus,
      },
    };
    const service = new OrdersQueryService(makeFirestore(paymentRecords) as never);

    const result = await service.getOrderById('payment-order', requester('consumer-1', 'consumer'));

    expect(result.redeliveryPayment).toEqual(
      expect.objectContaining({
        required: true,
        holdAt,
        chargeId: 'charge-1',
        status: chargeStatus,
        ...expected,
      }),
    );
    expect(Object.keys(result.redeliveryPayment).sort()).toEqual(
      ['required', 'holdAt', 'chargeId', 'status', 'canPay', 'paid', 'requiresRecovery'].sort(),
    );
  });
});

// ── 주문 목록 범위 줄이기(scope·roundId·archive 이어받기·건수 요약) ──────────────

type QueryCall = {
  filters: Array<[string, string, unknown]>;
  orderBy: Array<[string, string]>;
  limit: number | null;
  startAfterId: string | null;
  counted: boolean;
};

/** where(==, in)·orderBy(createdAt)·startAfter·limit·count를 흉내 내고 조회 모양을 기록한다. */
function makePagedFirestore(records: RecordMap) {
  const calls: QueryCall[] = [];
  const matches = (data: Record<string, unknown>, [field, op, value]: [string, string, unknown]) =>
    op === 'in' ? (value as unknown[]).includes(data[field]) : data[field] === value;
  const run = (call: QueryCall) => {
    let docs = Object.entries(records)
      .filter(([path]) => path.startsWith('orders/'))
      .filter(([, data]) => call.filters.every((filter) => matches(data, filter)))
      .map(([path, data]) => ({ id: path.split('/')[1], data: () => data }));
    if (call.orderBy.length > 0) {
      docs = docs.sort(
        (a, b) =>
          String(b.data()['createdAt']).localeCompare(String(a.data()['createdAt'])) ||
          a.id.localeCompare(b.id),
      );
    }
    if (call.startAfterId !== null) {
      const index = docs.findIndex((doc) => doc.id === call.startAfterId);
      docs = docs.slice(index + 1);
    }
    if (call.limit !== null) docs = docs.slice(0, call.limit);
    return docs;
  };
  const makeQuery = (call: QueryCall): any => ({
    where: (field: string, op: string, value: unknown) =>
      makeQuery({ ...call, filters: [...call.filters, [field, op, value]] }),
    orderBy: (field: string, direction: string) =>
      makeQuery({ ...call, orderBy: [...call.orderBy, [field, direction]] }),
    startAfter: (snap: { id: string }) => makeQuery({ ...call, startAfterId: snap.id }),
    limit: (limit: number) => makeQuery({ ...call, limit }),
    count: () => ({
      get: async () => {
        calls.push({ ...call, counted: true });
        return { data: () => ({ count: run(call).length }) };
      },
    }),
    get: async () => {
      calls.push(call);
      return { docs: run(call) };
    },
  });
  return {
    calls,
    firestore: {
      doc: jest.fn((path: string) => ({
        get: jest.fn(async () => ({
          id: path.split('/')[1],
          exists: path in records,
          data: () => records[path],
        })),
      })),
      collection: jest.fn(() =>
        makeQuery({ filters: [], orderBy: [], limit: null, startAfterId: null, counted: false }),
      ),
    },
  };
}

describe('OrdersQueryService 주문 목록 범위 줄이기', () => {
  const order = (
    id: string,
    status: string,
    createdAt: string,
    extra: Record<string, unknown> = {},
  ) => ({
    [`orders/${id}`]: {
      id,
      storeId: 'store-1',
      userId: 'consumer-1',
      productName: '호접란',
      quantity: 1,
      totalAmount: 10000,
      saleType: 'normal',
      status,
      createdAt,
      ...extra,
    },
  });
  const records: RecordMap = {
    'stores/store-1': { ownerId: 'seller-1' },
    'stores/store-2': { ownerId: 'seller-2' },
    ...order('active-old', 'ACCEPTED', '2026-01-01T00:00:00.000Z'),
    ...order('active-new', 'DELIVERY_HELD', '2026-10-01T00:00:00.000Z', { roundId: 'round-1' }),
    ...order('done-1', 'DELIVERED', '2026-10-05T00:00:00.000Z', { roundId: 'round-1' }),
    ...order('done-2', 'REVIEWED', '2026-10-04T00:00:00.000Z'),
    ...order('done-3', 'PICKED_UP', '2026-10-03T00:00:00.000Z'),
    ...order('cancel-1', 'CANCELLED', '2026-10-03T00:00:00.000Z'),
    ...order('cancel-2', 'CANCELLED', '2026-09-01T00:00:00.000Z', { roundId: 'round-2' }),
    ...order('other-store', 'DELIVERED', '2026-10-06T00:00:00.000Z', { storeId: 'store-2' }),
  };
  const seller = requester('seller-1', 'seller');

  it('scope=active는 기간과 상관없이 진행 중 주문만 최신순으로 기존 색인 모양(status in + createdAt)으로 읽는다', async () => {
    const { firestore, calls } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    const list = (await service.getOrders('store-1', seller, { scope: 'active' })) as Array<{
      id: string;
    }>;

    expect(list.map((item) => item.id)).toEqual(['active-new', 'active-old']);
    expect(calls[0]?.filters).toEqual([
      ['storeId', '==', 'store-1'],
      ['status', 'in', STORE_ORDER_ACTIVE_STATUSES],
    ]);
    expect(calls[0]?.orderBy).toEqual([['createdAt', 'desc']]);
  });

  it('roundId는 그 회차 주문만 같음 조건으로 읽고 정렬하지 않는다', async () => {
    const { firestore, calls } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    const list = (await service.getOrders('store-1', seller, { roundId: 'round-1' })) as Array<{
      id: string;
    }>;

    expect(list.map((item) => item.id).sort()).toEqual(['active-new', 'done-1']);
    expect(calls[0]?.filters).toEqual([
      ['storeId', '==', 'store-1'],
      ['roundId', '==', 'round-1'],
    ]);
    expect(calls[0]?.orderBy).toEqual([]);
  });

  it('scope=archive는 끝난 주문을 최신순으로 나눠 주고, 이어받기는 빠짐·겹침 없이 끝난다', async () => {
    const { firestore, calls } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    const first = await service.getArchivedOrders('store-1', seller, {
      scope: 'archive',
      limit: '2',
    });
    expect(first.orders.map((item: any) => item.id)).toEqual(['done-1', 'done-2']);
    expect(first).toMatchObject({ hasMore: true, nextCursor: 'done-2' });
    expect(first.orders[0]).not.toHaveProperty('userId');
    expect(calls[0]?.filters).toEqual([
      ['storeId', '==', 'store-1'],
      ['status', 'in', STORE_ORDER_ARCHIVED_STATUSES],
    ]);
    expect(calls[0]?.orderBy).toEqual([['createdAt', 'desc']]);
    expect(calls[0]?.limit).toBe(3);

    const second = await service.getArchivedOrders('store-1', seller, {
      scope: 'archive',
      limit: 2,
      cursor: first.nextCursor ?? undefined,
    });
    expect(second.orders.map((item: any) => item.id)).toEqual(['cancel-1', 'done-3']);
    const third = await service.getArchivedOrders('store-1', seller, {
      scope: 'archive',
      limit: 2,
      cursor: second.nextCursor ?? undefined,
    });
    expect(third).toMatchObject({ hasMore: false, nextCursor: null });
    expect(third.orders.map((item: any) => item.id)).toEqual(['cancel-2']);
  });

  it('이어받기 위치는 같은 매장의 실제 주문만 받는다', async () => {
    const { firestore } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    for (const cursor of ['other-store', 'missing-order', 'orders/x']) {
      await expect(
        service.getArchivedOrders('store-1', seller, { scope: 'archive', cursor }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('한 번에 받는 건수는 기본 50, 상한 100이다', () => {
    expect(resolveStoreOrderPageLimit(undefined)).toBe(STORE_ORDER_PAGE_DEFAULT_LIMIT);
    expect(resolveStoreOrderPageLimit('20')).toBe(20);
    expect(resolveStoreOrderPageLimit(1000)).toBe(STORE_ORDER_PAGE_MAX_LIMIT);
    expect(STORE_ORDER_PAGE_DEFAULT_LIMIT).toBe(50);
    expect(STORE_ORDER_PAGE_MAX_LIMIT).toBe(100);
  });

  it.each([
    ['scope와 상태', { scope: 'active', status: 'PREPARING' }],
    ['회차와 판매 방식', { roundId: 'round-1', saleType: 'normal' }],
    ['scope와 회차', { scope: 'active', roundId: 'round-1' }],
    ['회차와 전화', { roundId: 'round-1', phone: '5678' }],
    ['archive가 아닌 limit', { scope: 'active', limit: 10 }],
    ['범위 없는 cursor', { cursor: 'done-1' }],
    ['배열 목록 경로의 archive', { scope: 'archive' }],
  ])('%s 조합은 읽기 전에 400으로 거부한다', async (_label, query) => {
    const { firestore, calls } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    await expect(service.getOrders('store-1', seller, query)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(calls).toHaveLength(0);
  });

  it('끝난 주문 페이지 조회는 scope=archive만 받는다', async () => {
    const { firestore } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    await expect(service.getArchivedOrders('store-1', seller, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('끝난 주문 건수는 상태마다 집계(count)로만 세고 목록을 내려받지 않는다', async () => {
    const { firestore, calls } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    await expect(service.getArchivedOrderCounts('store-1', seller)).resolves.toEqual({
      archivedStatusCounts: {
        DELIVERED: 1,
        PICKED_UP: 1,
        REVIEWED: 1,
        CANCELLED: 2,
        CLOSED_UNDELIVERED: 0,
      },
    });
    expect(calls).toHaveLength(STORE_ORDER_ARCHIVED_STATUSES.length);
    expect(calls.every((call) => call.counted)).toBe(true);
  });

  it('다른 매장 판매자·소비자는 끝난 주문 페이지와 건수를 볼 수 없다', async () => {
    const { firestore, calls } = makePagedFirestore(records);
    const service = new OrdersQueryService(firestore as never);

    for (const who of [requester('seller-2', 'seller'), requester('consumer-1', 'consumer')]) {
      await expect(
        service.getArchivedOrders('store-1', who, { scope: 'archive' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.getArchivedOrderCounts('store-1', who)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe('회차 포장 라벨 목록(getRoundPackageLabels)', () => {
  const base = { storeId: 'store-1', roundId: 'round-1', buyerName: '김손님' };
  const records: RecordMap = {
    'stores/store-1': { ownerId: 'seller-1' },
    'stores/store-2': { ownerId: 'seller-2' },
    'orders/o-accepted': {
      ...base,
      orderNumber: '20261220-000002',
      status: 'ACCEPTED',
      packageLabel: '  (주)그린 대표 홍길동  ',
      deliveryAddress: { address: '경기도 이천시 어딘가 1', addressDetail: '101동 1001호' },
      deliveryPhone: '01012345678',
      orderItems: [
        {
          productName: '빅립',
          quantity: 1,
          selectedOptions: [
            { groupName: '화분', choiceLabel: '백자' },
            { groupName: '', choiceLabel: '리본' },
          ],
        },
      ],
    },
    'orders/o-gift': {
      ...base,
      orderNumber: '20261220-000001',
      status: 'PREPARING',
      packageLabel: '이몽룡',
      gift: { recipientName: '성춘향', recipientPhone: '01099998888', senderName: '이몽룡' },
      orderItems: [{ productName: '만천홍', quantity: 2 }],
    },
    'orders/o-no-label': { ...base, orderNumber: '20261220-000003', status: 'ACCEPTED' },
    'orders/o-blank-label': {
      ...base,
      orderNumber: '20261220-000004',
      status: 'ACCEPTED',
      packageLabel: '   ',
    },
    'orders/o-pending': { ...base, status: 'PENDING', packageLabel: '결제 전' },
    'orders/o-cancelled': { ...base, status: 'CANCELLED', packageLabel: '취소' },
    'orders/o-closed': { ...base, status: 'CLOSED_UNDELIVERED', packageLabel: '미배송 종결' },
    'orders/o-cancelling': {
      ...base,
      status: 'ACCEPTED',
      packageLabel: '취소 진행 중',
      cancellation: { status: 'REFUNDING' },
    },
    'orders/o-other-round': {
      ...base,
      roundId: 'round-2',
      status: 'ACCEPTED',
      packageLabel: '다른 회차',
    },
    'orders/o-other-store': {
      ...base,
      storeId: 'store-2',
      status: 'ACCEPTED',
      packageLabel: '다른 가게',
    },
  };

  it('라벨 문구가 있는 유효 주문만 주문번호 순으로, 라벨에 필요한 칸만 돌려준다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    const rows = await service.getRoundPackageLabels(
      'store-1',
      'round-1',
      requester('seller-1', 'seller'),
    );

    expect(rows).toEqual([
      {
        orderId: 'o-gift',
        orderNumber: '20261220-000001',
        buyerName: '김손님',
        recipientName: '성춘향',
        packageLabel: '이몽룡',
        items: [{ productName: '만천홍', quantity: 2, options: [] }],
      },
      {
        orderId: 'o-accepted',
        orderNumber: '20261220-000002',
        buyerName: '김손님',
        recipientName: null,
        packageLabel: '(주)그린 대표 홍길동',
        items: [{ productName: '빅립', quantity: 1, options: ['화분: 백자', '리본'] }],
      },
    ]);
    // 주소·전화·선물 받는 분 전화는 싣지 않는다.
    expect(JSON.stringify(rows)).not.toMatch(/01012345678|01099998888|이천시|101동/);
  });

  it('다른 가게 판매자는 볼 수 없다', async () => {
    const service = new OrdersQueryService(makeFirestore(records) as never);

    await expect(
      service.getRoundPackageLabels('store-1', 'round-1', requester('seller-2', 'seller')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([undefined, '', 'round/../x', ['round-1']])(
    'roundId %p는 400으로 거절한다',
    async (roundId) => {
      const service = new OrdersQueryService(makeFirestore(records) as never);

      await expect(
        service.getRoundPackageLabels('store-1', roundId, requester('seller-1', 'seller')),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});

describe('회차 문구 택 목록(getRoundTagTexts)', () => {
  const base = { storeId: 'store-1', roundId: 'round-1', status: 'ACCEPTED', buyerName: '김손님' };
  const tag = (main: string, sub = '') => ({ main, sub });
  const itemOf = (productName: string, tagTexts?: unknown) => ({
    productName,
    quantity: Array.isArray(tagTexts) ? tagTexts.length : 1,
    ...(tagTexts === undefined ? {} : { tagTexts }),
  });
  const tagged = [itemOf('빅립', [tag('빼는 주문')])];
  const records: RecordMap = {
    'stores/store-1': { ownerId: 'seller-1' },
    'stores/store-2': { ownerId: 'seller-2' },
    'orders/o-second': {
      ...base,
      orderNumber: '20270117-000002',
      status: 'PREPARING',
      orderItems: [itemOf('만천홍', [{ main: '사랑해요' }])],
    },
    'orders/o-first': {
      ...base,
      orderNumber: '20270117-000001',
      deliveryPhone: '01012345678',
      deliveryAddress: { address: '경기도 이천시 어딘가 1', addressDetail: '101동 1001호' },
      orderItems: [
        itemOf('빅립', [tag('축하합니다', '엄마'), tag('고마워요')]),
        itemOf('택 없는 난'),
        itemOf('풍란', [tag('개업')]),
      ],
    },
    'orders/o-no-tag': { ...base, orderNumber: '20270117-000003', orderItems: [itemOf('빅립')] },
    'orders/o-broken': { ...base, orderItems: [itemOf('빅립', [{ sub: '큰 줄 없음' }])] },
    'orders/o-pending': { ...base, status: 'PENDING', orderItems: tagged },
    'orders/o-cancelled': { ...base, status: 'CANCELLED', orderItems: tagged },
    'orders/o-closed': { ...base, status: 'CLOSED_UNDELIVERED', orderItems: tagged },
    'orders/o-cancelling': {
      ...base,
      orderItems: tagged,
      cancellation: { status: 'REFUNDING' },
    },
    'orders/o-other-round': { ...base, roundId: 'round-2', orderItems: tagged },
    'orders/o-other-store': { ...base, storeId: 'store-2', orderItems: tagged },
  };
  const service = () => new OrdersQueryService(makeFirestore(records) as never);

  it.each(['seller', 'admin'] as const)(
    '%s에게 유효 주문의 택을 주문번호·상품·화분 순으로, 출력에 필요한 칸만 준다',
    async (role) => {
      const rows = await service().getRoundTagTexts(
        'store-1',
        'round-1',
        requester(`${role}-1`, role),
      );

      const first = { orderId: 'o-first', orderNumber: '20270117-000001' };
      expect(rows).toEqual([
        { ...first, productName: '빅립', potNumber: 1, potCount: 4, main: '축하합니다', sub: '엄마' },
        { ...first, productName: '빅립', potNumber: 2, potCount: 4, main: '고마워요', sub: '' },
        { ...first, productName: '풍란', potNumber: 4, potCount: 4, main: '개업', sub: '' },
        {
          orderId: 'o-second',
          orderNumber: '20270117-000002',
          productName: '만천홍',
          potNumber: 1,
          potCount: 1,
          main: '사랑해요',
          sub: '',
        },
      ]);
    },
  );

  it('화분 번호는 포장 목록의 화분을 차례로 센 번호(받는 집 라벨의 번호)와 같다', async () => {
    const seller = requester('seller-1', 'seller');
    const packing = await service().getRoundPackingList('store-1', 'round-1', seller);
    const labelled = packing
      .filter((row) => !row.cancelling)
      .flatMap(({ orderId, items }) => {
        const pots = items.flatMap(({ quantity, tagTexts }) =>
          Array.from({ length: quantity }, (_, index) => tagTexts?.[index]?.main),
        );
        return pots.map((main, index) => `${orderId} ${index + 1}/${pots.length} ${main}`);
      })
      .filter((line) => !line.endsWith('undefined'));

    const tags = await service().getRoundTagTexts('store-1', 'round-1', seller);
    expect(
      tags.map(({ orderId, potNumber, potCount, main }) => {
        return `${orderId} ${potNumber}/${potCount} ${main}`;
      }),
    ).toEqual(labelled);
    expect(labelled).toHaveLength(4);
  });

  it.each([
    ['다른 가게 판매자', requester('seller-2', 'seller')],
    ['기사', requester('driver-1', 'driver')],
    ['소비자', requester('consumer-1', 'consumer')],
  ])('%s는 볼 수 없다', async (_label, who) => {
    await expect(service().getRoundTagTexts('store-1', 'round-1', who)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it.each([undefined, '', 'round/../x', ['round-1']])(
    'roundId %p는 400으로 거절한다',
    async (roundId) => {
      await expect(
        service().getRoundTagTexts('store-1', roundId, requester('seller-1', 'seller')),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});

describe('회차 포장 목록(getRoundPackingList)', () => {
  const base = {
    storeId: 'store-1',
    roundId: 'round-1',
    userId: 'consumer-secret',
    status: 'ACCEPTED',
    buyerName: '김손님',
    buyerPhone: '010-1111-2222',
    deliveryPhone: '010-3333-4444',
    sellerPhone: '031-555-6666',
    paymentId: 'payment-secret',
    reservationId: 'reservation-secret',
    driverId: 'driver-secret',
    createdAt: '2026-12-20T01:00:00.000Z',
    deliveryAddress: {
      address: '경기도 이천시 중리천로 1',
      addressDetail: ' 101동 1001호 ',
      zipCode: '17373',
    },
  };
  const stores: RecordMap = {
    'stores/store-1': { ownerId: 'seller-1' },
    'stores/store-2': { ownerId: 'seller-2' },
  };
  const seller = requester('seller-1', 'seller');
  const listOf = (orders: RecordMap) =>
    new OrdersQueryService(makeFirestore({ ...stores, ...orders }) as never).getRoundPackingList(
      'store-1',
      'round-1',
      seller,
    );

  it('주문별 상품·옵션·라벨·요청사항·동·호수를 계약의 칸으로만 돌려준다', async () => {
    const rows = await listOf({
      'orders/o-1': {
        ...base,
        orderNumber: '20261220-000001',
        packageLabel: ' (주)그린 ',
        requestNote: ' 문 앞에 놓아 주세요 ',
        orderItems: [
          {
            roundItemId: 'item-1',
            productId: 'product-1',
            productName: '빅립',
            quantity: 2,
            unitPrice: 20000,
            selectedOptions: [
              { groupName: '화분', choiceLabel: '백자', stockId: 'stock-1' },
              { groupName: '', choiceLabel: '리본' },
            ],
          },
          { roundItemId: null, productName: '만천홍', quantity: 1 },
        ],
      },
    });

    expect(rows).toEqual([
      {
        orderId: 'o-1',
        orderNumber: '20261220-000001',
        status: 'ACCEPTED',
        cancelling: false,
        createdAt: '2026-12-20T01:00:00.000Z',
        buyerName: '김손님',
        recipientName: null,
        addressLabel: '101동 1001호',
        address: '경기도 이천시 중리천로 1',
        packageLabel: '(주)그린',
        requestNote: '문 앞에 놓아 주세요',
        items: [
          {
            roundItemId: 'item-1',
            productId: 'product-1',
            productName: '빅립',
            quantity: 2,
            options: ['화분: 백자', '리본'],
          },
          {
            roundItemId: null,
            productId: null,
            productName: '만천홍',
            quantity: 1,
            options: [],
          },
        ],
      },
    ]);
  });

  it('택 문구는 고른 상품에만 화분 순서대로 싣는다', async () => {
    const [row] = await listOf({
      'orders/o-1': {
        ...base,
        orderItems: [
          { productName: '빅립', quantity: 2, tagTexts: [{ main: '축하', sub: '엄마' }, { main: '감사' }] },
          { productName: '만천홍', quantity: 1 },
        ],
      },
    });

    expect(row.items[0].tagTexts).toEqual([
      { main: '축하', sub: '엄마' },
      { main: '감사', sub: '' },
    ]);
    expect(row.items[1]).not.toHaveProperty('tagTexts');
  });

  it('선물 주문은 받는 분 이름과 실제 배송지(deliveryAddress)의 동·호수를 준다', async () => {
    const [row] = await listOf({
      'orders/o-gift': {
        ...base,
        gift: { recipientName: '성춘향', recipientPhone: '010-7777-8888', senderName: '이몽룡' },
        packageLabel: '이몽룡',
      },
    });

    expect(row).toMatchObject({
      buyerName: '김손님',
      recipientName: '성춘향',
      addressLabel: '101동 1001호',
      packageLabel: '이몽룡',
    });
  });

  it('전화번호·결제 식별자·사용자 id·기사 id는 응답에 없다', async () => {
    const rows = await listOf({
      'orders/o-gift': {
        ...base,
        gift: { recipientName: '성춘향', recipientPhone: '010-7777-8888', senderName: '이몽룡' },
        cancellation: { status: 'REFUNDING', requestedBy: 'canceller-secret' },
        orderItems: [{ productName: '빅립', quantity: 1 }],
      },
    });

    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        'orderId',
        'orderNumber',
        'status',
        'cancelling',
        'createdAt',
        'buyerName',
        'recipientName',
        'addressLabel',
        'address',
        'packageLabel',
        'requestNote',
        'items',
      ].sort(),
    );
    expect(JSON.stringify(rows)).not.toMatch(/010-|031-|secret/);
  });

  it('결제 전·취소·미배송 종결과 다른 회차·다른 가게 주문은 빼고 주문번호(없으면 id) 순으로 준다', async () => {
    const rows = await listOf({
      'orders/z-no-number': { ...base },
      'orders/o-delivered': { ...base, orderNumber: '20261220-000003', status: 'DELIVERED' },
      'orders/o-delivering': { ...base, orderNumber: '20261220-000002', status: 'DELIVERING' },
      'orders/o-accepted': { ...base, orderNumber: '20261220-000001' },
      'orders/o-pending': { ...base, status: 'PENDING' },
      'orders/o-cancelled': { ...base, status: 'CANCELLED' },
      'orders/o-closed': { ...base, status: 'CLOSED_UNDELIVERED' },
      'orders/o-other-round': { ...base, roundId: 'round-2' },
      'orders/o-other-store': { ...base, storeId: 'store-2' },
    });

    expect(rows.map(({ orderId, status }) => [orderId, status])).toEqual([
      ['o-accepted', 'ACCEPTED'],
      ['o-delivering', 'DELIVERING'],
      ['o-delivered', 'DELIVERED'],
      ['z-no-number', 'ACCEPTED'],
    ]);
  });

  it.each([
    ['REFUNDING', true],
    ['LOCAL_PENDING', true],
    ['LOCAL_FAILED', true],
    ['REFUND_FAILED', true],
    ['COMPLETED', false],
  ])('취소 진행 상태 %s이면 주문을 빼지 않고 cancelling은 %s다', async (status, cancelling) => {
    const rows = await listOf({ 'orders/o-1': { ...base, cancellation: { status } } });

    expect(rows).toEqual([expect.objectContaining({ status: 'ACCEPTED', cancelling })]);
  });

  const instant = new Date('2026-12-20T01:00:00.000Z');
  it.each([
    ['Firestore Timestamp', { toDate: () => instant }, instant.toISOString()],
    ['ISO 문자열', '2026-12-20T10:00:00+09:00', instant.toISOString()],
    ['읽을 수 없는 문자열', '어제', null],
    ['잘못된 Timestamp', { toDate: () => new Date(Number.NaN) }, null],
    ['다른 객체', { seconds: 1 }, null],
    ['숫자', 1, null],
    ['null', null, null],
    ['없음', undefined, null],
  ])('createdAt이 %s이면 ISO 문자열이나 null로 준다', async (_label, createdAt, expected) => {
    const [row] = await listOf({ 'orders/o-1': { ...base, createdAt } });

    expect(row.createdAt).toBe(expected);
  });

  it.each([
    ['상세주소가 공백이면 기본 주소', { address: ' 이천시 1 ', addressDetail: '  ' }, '이천시 1'],
    ['둘 다 비면 null', { address: '', addressDetail: '' }, null],
    ['주소가 없으면 null', undefined, null],
  ])('%s', async (_label, deliveryAddress, expected) => {
    const [row] = await listOf({ 'orders/o-1': { ...base, deliveryAddress } });

    expect(row.addressLabel).toBe(expected);
  });

  it('비어 있는 이름·라벨·요청사항은 null이고 상품이 없으면 빈 배열이다', async () => {
    const [row] = await listOf({
      'orders/o-1': { ...base, buyerName: ' ', packageLabel: ' ', requestNote: '' },
    });

    expect(row).toMatchObject({
      orderNumber: null,
      buyerName: null,
      recipientName: null,
      packageLabel: null,
      requestNote: null,
      items: [],
    });
  });

  it.each([
    ['다른 가게 판매자', requester('seller-2', 'seller')],
    ['기사', requester('driver-1', 'driver')],
    ['소비자', requester('consumer-secret', 'consumer')],
  ])('%s는 볼 수 없고 주문을 읽지도 않는다', async (_label, who) => {
    const firestore = makeFirestore({ ...stores, 'orders/o-1': base });
    const service = new OrdersQueryService(firestore as never);

    await expect(service.getRoundPackingList('store-1', 'round-1', who)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(firestore.collection).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 'round/../x', ['round-1']])(
    'roundId %p는 400으로 거절한다',
    async (roundId) => {
      const service = new OrdersQueryService(makeFirestore(stores) as never);

      await expect(service.getRoundPackingList('store-1', roundId, seller)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    },
  );
});
