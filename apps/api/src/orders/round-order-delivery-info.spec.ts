import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  type INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { sanitizedValidationPipeOptions } from '../common/validation/sanitized-validation';
import type { UpdateDeliveryInfoDto } from './dto/update-delivery-info.dto';
import { OrdersQueryService } from './orders-query.service';
import { RoundOrderDeliveryInfoController } from './round-order-delivery-info.controller';
import {
  DELIVERY_INFO_CHANGE_CLOSED_CODE,
  RoundOrderDeliveryInfoService,
} from './round-order-delivery-info.service';

type Data = Record<string, any>;

const NOW = new Date('2026-07-15T03:00:00.000+09:00');
const ORDER_PATH = 'orders/order-1';

function seed(overrides: { order?: Data; round?: Data } = {}): Record<string, Data> {
  return {
    [ORDER_PATH]: {
      id: 'order-1',
      orderNumber: '20260715-000001',
      storeId: 'store-round',
      userId: 'user-1',
      roundId: 'round-1',
      schemaVersion: 2,
      saleType: 'normal',
      deliveryMethod: 'direct',
      status: 'ACCEPTED',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      address: '경기도 이천시 중리천로 1 201호',
      deliveryPhone: '010-9999-0000',
      requestNote: '경비실에 맡겨 주세요',
      reservationId: 'reservation-1',
      createdAt: new Date('2026-07-15T01:00:00.000+09:00'),
      updatedAt: new Date('2026-07-15T01:00:00.000+09:00'),
      ...overrides.order,
    },
    'saleRounds/round-1': {
      id: 'round-1',
      storeId: 'store-round',
      status: 'OPEN',
      closeReason: null,
      cancellation: null,
      schedule: {
        orderOpenAt: '2026-07-14T00:00:00.000+09:00',
        orderCloseAt: '2026-07-20T00:00:00.000+09:00',
        timezone: 'Asia/Seoul',
      },
      deliveryRegion: { city: '이천시', enabled: true },
      limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 1,
        orderedItemQuantity: 1,
        heldOrderCount: 0,
      },
      ...overrides.round,
    },
  };
}

function setup(overrides: { order?: Data; round?: Data } = {}) {
  const memory = createInMemoryFirestore(seed(overrides));
  memory.firestore.Timestamp.now = () => new Date(NOW.getTime());
  const service = new RoundOrderDeliveryInfoService(memory.firestore as never);
  return { ...memory, service };
}

function change(overrides: Partial<UpdateDeliveryInfoDto> = {}): UpdateDeliveryInfoDto {
  return {
    deliveryAddress: {
      address: '경기도 이천시 부악로 20',
      addressDetail: '1203호',
      zipCode: '17379',
    },
    deliveryPhone: '010 1234 5678',
    requestNote: ' 문 앞에 두세요 ',
    ...overrides,
  };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('거절되어야 하는 요청이 성공했다.');
}

describe('주문 뒤 배송지·연락처 변경(RoundOrderDeliveryInfoService)', () => {
  it('주문자·결제 완료·마감 전이면 배송 스냅샷과 합친 주소·변경 시각을 바꾸고 바뀐 값을 돌려준다', async () => {
    const { service, read } = setup();

    const result = await service.changeDeliveryInfo('store-round', 'order-1', 'user-1', change());

    expect(result).toEqual({
      orderId: 'order-1',
      deliveryAddress: {
        address: '경기도 이천시 부악로 20',
        addressDetail: '1203호',
        zipCode: '17379',
      },
      deliveryPhone: '010-1234-5678',
      requestNote: '문 앞에 두세요',
    });
    const order = read(ORDER_PATH)!;
    expect(order['deliveryAddress']).toEqual(result.deliveryAddress);
    expect(order['address']).toBe('경기도 이천시 부악로 20 1203호');
    expect(order['deliveryPhone']).toBe('010-1234-5678');
    expect(order['requestNote']).toBe('문 앞에 두세요');
    expect(order['deliveryInfoChangedAt']).toEqual(NOW);
    expect(order['updatedAt']).toEqual(NOW);
    // 상태·예약·금액 등 다른 칸은 그대로다.
    expect(order['status']).toBe('ACCEPTED');
    expect(order['reservationId']).toBe('reservation-1');
  });

  it('요청사항을 보내지 않으면 기존 요청사항을 두고, 빈 요청사항은 지운다', async () => {
    const kept = setup();
    await kept.service.changeDeliveryInfo(
      'store-round',
      'order-1',
      'user-1',
      change({ requestNote: undefined }),
    );
    expect(kept.read(ORDER_PATH)!['requestNote']).toBe('경비실에 맡겨 주세요');

    const cleared = setup();
    await cleared.service.changeDeliveryInfo(
      'store-round',
      'order-1',
      'user-1',
      change({ requestNote: '  ' }),
    );
    expect(cleared.read(ORDER_PATH)!['requestNote']).toBeNull();
  });

  it('선물 주문은 선물 받는 분 휴대폰도 같은 번호로 바꾼다', async () => {
    const { service, read } = setup({
      order: {
        gift: {
          recipientName: '김그린',
          recipientPhone: '010-9999-0000',
          senderName: '이보냄',
          cardMessage: '축하해요',
        },
      },
    });
    await service.changeDeliveryInfo('store-round', 'order-1', 'user-1', change());
    expect(read(ORDER_PATH)!['gift']).toEqual({
      recipientName: '김그린',
      recipientPhone: '010-1234-5678',
      senderName: '이보냄',
      cardMessage: '축하해요',
    });
  });

  it('같은 값을 다시 보내면 쓰지 않고 같은 응답을 돌려준다', async () => {
    const { service, records } = setup();
    const first = await service.changeDeliveryInfo('store-round', 'order-1', 'user-1', change());
    const afterFirst = new Map(records);

    const second = await service.changeDeliveryInfo('store-round', 'order-1', 'user-1', change());

    expect(second).toEqual(first);
    expect(records).toEqual(afterFirst);
  });

  it('회차 한도가 다 차 닫힌 회차(CAPACITY)도 마감 시각 전이면 바꿀 수 있고 한도 카운터는 그대로다', async () => {
    const { service, read } = setup({
      round: {
        status: 'CLOSED',
        closeReason: 'CAPACITY',
        limits: { maxDeliveryAddresses: 1, maxItemQuantity: 30 },
      },
    });
    const before = read('saleRounds/round-1');
    await service.changeDeliveryInfo('store-round', 'order-1', 'user-1', change());
    expect(read(ORDER_PATH)!['deliveryPhone']).toBe('010-1234-5678');
    expect(read('saleRounds/round-1')).toEqual(before);
  });

  describe('거절은 아무것도 쓰지 않는다', () => {
    async function expectRejected(
      overrides: { order?: Data; round?: Data },
      args: { storeId?: string; orderId?: string; userId?: string; dto?: UpdateDeliveryInfoDto },
      assertError: (error: unknown) => void,
    ) {
      const { service, records } = setup(overrides);
      const before = new Map(records);
      const error = await captureError(
        service.changeDeliveryInfo(
          args.storeId ?? 'store-round',
          args.orderId ?? 'order-1',
          args.userId ?? 'user-1',
          args.dto ?? change(),
        ),
      );
      assertError(error);
      expect(records).toEqual(before);
    }

    function expectClosed(error: unknown) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        statusCode: 409,
        message: '주문이 마감돼 배송지를 바꿀 수 없어요. 고객센터로 문의해 주세요.',
        error: 'Conflict',
        code: DELIVERY_INFO_CHANGE_CLOSED_CODE,
      });
    }

    it('다른 고객은 403이다', async () => {
      await expectRejected({}, { userId: 'user-2' }, (error) =>
        expect(error).toBeInstanceOf(ForbiddenException),
      );
    });

    it.each([
      ['다른 가게', {}, { storeId: 'other-store' }],
      ['없는 주문', {}, { orderId: 'missing' }],
      ['회차 주문이 아닌 주문', { order: { roundId: null, schemaVersion: 1 } }, {}],
    ])('%s은 404다', async (_label, overrides, args) => {
      await expectRejected(overrides, args, (error) =>
        expect(error).toBeInstanceOf(NotFoundException),
      );
    });

    it.each(['PENDING', 'PREPARING', 'DELIVERING', 'DELIVERY_HELD', 'DELIVERED', 'CANCELLED'])(
      '주문 상태가 %s면 409 DELIVERY_INFO_CHANGE_CLOSED다',
      async (status) => {
        await expectRejected({ order: { status } }, {}, expectClosed);
      },
    );

    it('취소가 진행 중인 주문은 409다', async () => {
      await expectRejected(
        { order: { cancellation: { status: 'REFUNDING', reason: '고객 요청' } } },
        {},
        expectClosed,
      );
    });

    it.each([
      [
        '마감 시각이 지났으면(저장값은 OPEN)',
        {
          schedule: {
            orderOpenAt: '2026-07-14T00:00:00.000+09:00',
            orderCloseAt: '2026-07-15T03:00:00.000+09:00',
          },
        },
      ],
      ['판매자가 직접 닫았으면', { status: 'CLOSED', closeReason: 'MANUAL' }],
      ['마감 처리됐으면', { status: 'CLOSED', closeReason: 'SCHEDULE_ENDED' }],
      ['회차가 끝났으면', { status: 'COMPLETED' }],
      ['회차가 취소됐으면', { status: 'CANCELLED' }],
      ['회차 취소가 진행 중이면', { cancellation: { status: 'CANCELLING' } }],
      ['다른 가게 회차면', { storeId: 'other-store' }],
    ])('회차가 %s 409다', async (_label, round) => {
      await expectRejected({ round }, {}, expectClosed);
    });

    it('회차 문서가 없으면 409다', async () => {
      const { service, records } = setup();
      records.delete('saleRounds/round-1');
      const before = new Map(records);
      expectClosed(
        await captureError(
          service.changeDeliveryInfo('store-round', 'order-1', 'user-1', change()),
        ),
      );
      expect(records).toEqual(before);
    });

    it('배송 가능 지역 밖 주소는 400이다', async () => {
      await expectRejected(
        {},
        {
          dto: change({
            deliveryAddress: {
              address: '서울특별시 강남구 이천시로 1',
              addressDetail: '',
              zipCode: '',
            },
          }),
        },
        (error) => {
          expect(error).toBeInstanceOf(BadRequestException);
          expect((error as Error).message).toBe('배송 가능 지역의 주소만 주문할 수 있습니다.');
        },
      );
    });

    it.each(['00000000', '031-123-4567', '010-123-567'])(
      '휴대폰 번호가 아니면(%s) 트랜잭션 전에 400이다',
      async (deliveryPhone) => {
        await expectRejected({}, { dto: change({ deliveryPhone }) }, (error) => {
          expect(error).toBeInstanceOf(BadRequestException);
          expect((error as Error).message).toContain('받는 분 휴대폰 번호를 확인해 주세요');
        });
      },
    );
  });
});

describe('배송지 변경 경로(PATCH /stores/:storeId/orders/:orderId/delivery-info)', () => {
  let app: INestApplication;
  const deliveryInfo = { changeDeliveryInfo: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [RoundOrderDeliveryInfoController],
      providers: [{ provide: RoundOrderDeliveryInfoService, useValue: deliveryInfo }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.use((req: Record<string, unknown>, _res: unknown, next: () => void) => {
      req.user = { sub: 'user-1', role: 'consumer' };
      next();
    });
    app.useGlobalPipes(new ValidationPipe(sanitizedValidationPipeOptions()));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    deliveryInfo.changeDeliveryInfo.mockReset();
  });

  it('주문자 id로 서비스를 부르고 200으로 돌려준다', async () => {
    deliveryInfo.changeDeliveryInfo.mockResolvedValue({ orderId: 'order-1' });
    const body = change();
    await request(app.getHttpServer())
      .patch('/stores/store-round/orders/order-1/delivery-info')
      .send(body)
      .expect(200)
      .expect({ orderId: 'order-1' });
    expect(deliveryInfo.changeDeliveryInfo).toHaveBeenCalledWith(
      'store-round',
      'order-1',
      'user-1',
      expect.objectContaining({ deliveryPhone: body.deliveryPhone, requestNote: body.requestNote }),
    );
  });

  it.each([
    ['주소가 없으면', { deliveryAddress: undefined }],
    [
      '주소가 200자를 넘으면',
      {
        deliveryAddress: { address: `이천시 ${'가'.repeat(200)}`, addressDetail: '', zipCode: '' },
      },
    ],
    [
      '우편번호가 10자를 넘으면',
      {
        deliveryAddress: { address: '이천시 부악로 1', addressDetail: '', zipCode: '12345678901' },
      },
    ],
    ['연락처 형식이 다르면', { deliveryPhone: 'abc' }],
    ['요청사항이 200자를 넘으면', { requestNote: '가'.repeat(201) }],
    ['모르는 칸이 있으면', { status: 'CANCELLED' }],
  ])('%s 400이고 서비스를 부르지 않는다', async (_label, overrides) => {
    await request(app.getHttpServer())
      .patch('/stores/store-round/orders/order-1/delivery-info')
      .send({ ...change(), ...overrides })
      .expect(400);
    expect(deliveryInfo.changeDeliveryInfo).not.toHaveBeenCalled();
  });
});

describe('주문 상세의 배송지 변경 가능 여부(canChangeDeliveryInfo)', () => {
  function query(overrides: { order?: Data; round?: Data } = {}) {
    // 조회는 실제 시각(Date.now())으로 판정하므로 마감 시각을 먼 미래·과거로 둔다.
    const memory = createInMemoryFirestore(
      seed({
        ...overrides,
        round: {
          schedule: {
            orderOpenAt: '2026-01-01T00:00:00.000+09:00',
            orderCloseAt: '2099-01-01T00:00:00.000+09:00',
          },
          ...overrides.round,
        },
      }),
    );
    return new OrdersQueryService(memory.firestore as never);
  }

  it('주문자·결제 완료·마감 전이면 true다', async () => {
    await expect(
      query().getOrderById('order-1', { sub: 'user-1', role: 'consumer' }),
    ).resolves.toMatchObject({ canChangeDeliveryInfo: true });
  });

  it.each([
    ['결제 대기 주문', { order: { status: 'PENDING' } }],
    ['준비 중 주문', { order: { status: 'PREPARING' } }],
    [
      '마감 시각이 지난 회차',
      {
        round: {
          schedule: {
            orderOpenAt: '2026-01-01T00:00:00.000+09:00',
            orderCloseAt: '2026-01-02T00:00:00.000+09:00',
          },
        },
      },
    ],
    ['판매자가 닫은 회차', { round: { status: 'CLOSED', closeReason: 'MANUAL' } }],
  ])('%s는 false다', async (_label, overrides) => {
    await expect(
      query(overrides).getOrderById('order-1', { sub: 'user-1', role: 'consumer' }),
    ).resolves.toMatchObject({ canChangeDeliveryInfo: false });
  });
});
