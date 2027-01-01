import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { OperationIssueWriterService } from '../operations/operation-issue-writer.service';
import { getAllowedTransitions, NOTIFICATION_MAP } from './orders.helpers';
import { OrdersCreateService } from './orders-create.service';
import { OrdersQueryService } from './orders-query.service';
import { RoundOrderCreateService } from './round-order-create.service';
import { RoundOrderLifecycleService } from './round-order-lifecycle.service';
import { createSettledOrdersLifecycle } from '../../test/helpers/settled-orders-lifecycle';
import { OrderNoticeDispatcher } from './order-notice-dispatcher';

type RecordData = Record<string, unknown>;
function makeSnap(data: RecordData | null) {
  return {
    exists: data !== null,
    data: () => data,
    id: data?.['id'],
  };
}
function makeFirestore(initial: Record<string, RecordData>) {
  const records = new Map<string, RecordData>(Object.entries(initial));
  const writes: Array<{ op: string; path: string; data: RecordData }> = [];

  const doc = (path: string) => ({
    path,
    get: jest.fn(async () => makeSnap(records.get(path) ?? null)),
    set: jest.fn(async (data: RecordData) => {
      writes.push({ op: 'set', path, data });
      records.set(path, { ...(records.get(path) ?? {}), ...data });
    }),
    update: jest.fn(async (data: RecordData) => {
      writes.push({ op: 'update', path, data });
      records.set(path, { ...(records.get(path) ?? {}), ...data });
    }),
  });
  const collection = (name: string) => {
    const filters: Array<[string, unknown]> = [];
    const query = {
      where(field: string, _op: string, value: unknown) {
        filters.push([field, value]);
        return query;
      },
      async get() {
        const docs = Array.from(records.entries())
          .filter(([path]) => path.startsWith(`${name}/`))
          .map(([path, data]) => ({ id: path.split('/')[1], data: () => data }))
          .filter((snap) => filters.every(([field, value]) => snap.data()[field] === value));
        return { docs };
      },
      doc(id: string) {
        return doc(`${name}/${id}`);
      },
    };
    return query;
  };
  let transactionQueue = Promise.resolve();
  const firestore = {
    doc,
    collection,
    runTransaction: jest.fn((callback: (transaction: any) => Promise<unknown>) => {
      const result = transactionQueue.then(async () => {
        const pending = new Map<string, RecordData>();
        const tx = {
          get: jest.fn(async (ref: { path?: string; get(): Promise<unknown> }) =>
            typeof ref.path === 'string'
              ? makeSnap(pending.get(ref.path) ?? records.get(ref.path) ?? null)
              : ref.get(),
          ),
          getAll: jest.fn((...refs: any[]) => Promise.all(refs.map((ref) => tx.get(ref)))),
          set: jest.fn((ref: { path: string }, data: RecordData, options?: { merge?: boolean }) => {
            if ((ref as { failOrderWrite?: boolean }).failOrderWrite) {
              throw new Error('주문 저장 중단');
            }
            const current = pending.get(ref.path) ?? records.get(ref.path) ?? {};
            pending.set(ref.path, options?.merge ? { ...current, ...data } : data);
          }),
          update: jest.fn((ref: { path: string }, data: RecordData) => {
            const current = pending.get(ref.path) ?? records.get(ref.path) ?? {};
            pending.set(ref.path, { ...current, ...data });
          }),
        };
        const value = await callback(tx);
        for (const [path, data] of pending) {
          writes.push({ op: records.has(path) ? 'update' : 'set', path, data });
          records.set(path, data);
        }
        return value;
      });
      transactionQueue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    }),
    Timestamp: {
      now: jest.fn(() => new Date('2026-07-15T03:00:00.000+09:00')),
      fromDate: jest.fn((date: Date) => date),
    },
    FieldValue: {
      increment: jest.fn((value: number) => ({ __increment: value })),
    },
  };

  return { firestore, records, writes };
}

function seedRoundRecords(overrides: Record<string, RecordData> = {}) {
  return {
    'stores/store-round': {
      id: 'store-round',
      salesMode: 'round_direct',
      ownerId: 'seller-1',
      phone: '010-1111-2222',
    },
    'users/user-1': {
      id: 'user-1',
      name: '고객',
      email: 'buyer@example.com',
      phone: '010-3333-4444',
    },
    'products/product-1': {
      id: 'product-1',
      storeId: 'store-round',
      name: '미니 호접란',
      price: 50000,
      deliverySize: 'small',
      imageUrl: 'https://example.com/mini.jpg',
    },
    'products/product-2': {
      id: 'product-2',
      storeId: 'store-round',
      name: '대형 호접란',
      price: 80000,
      deliverySize: 'large',
      imageUrl: 'https://example.com/large.jpg',
    },
    'saleRounds/round-1': {
      id: 'round-1',
      storeId: 'store-round',
      name: '7월 3주차',
      status: 'OPEN',
      schedule: {
        orderOpenAt: '2026-07-14T00:00:00.000+09:00',
        orderCloseAt: '2099-07-20T00:00:00.000+09:00',
        timezone: 'Asia/Seoul',
      },
      deliveryRegion: { city: '이천시', enabled: true },
      limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
        heldOrderCount: 0,
      },
    },
    'saleRoundItems/round-item-1': {
      id: 'round-item-1',
      roundId: 'round-1',
      storeId: 'store-round',
      productId: 'product-1',
      productNameSnapshot: '미니 호접란',
      productImageUrlSnapshot: 'https://example.com/mini.jpg',
      roundPrice: 50000,
      saleLimitQuantity: 20,
      reservedQuantity: 0,
      orderedQuantity: 0,
      status: 'ACTIVE',
    },
    'saleRoundItems/round-item-2': {
      id: 'round-item-2',
      roundId: 'round-1',
      storeId: 'store-round',
      productId: 'product-2',
      productNameSnapshot: '대형 호접란',
      productImageUrlSnapshot: 'https://example.com/large.jpg',
      roundPrice: 80000,
      saleLimitQuantity: 10,
      reservedQuantity: 0,
      orderedQuantity: 0,
      status: 'ACTIVE',
    },
    'dailyCaps/store-round_2026-07-21': {
      id: 'store-round_2026-07-21',
      storeId: 'store-round',
      date: '2026-07-21',
      totalCap: 15,
      usedSlots: 0,
    },
    ...overrides,
  };
}

describe('MVP 회차 주문 흐름 계약', () => {
  const notifications = {
    sendToUser: jest.fn(),
    sendToGroupParticipants: jest.fn(),
    processGroupBuyEarlyConfirm: jest.fn(),
  };
  const payments = {
    processRefundByOrderId: jest.fn(),
    refundOrderChargesByOrderId: jest.fn().mockResolvedValue({ unsettledCount: 0 }),
  };
  const settlements = {
    createSettlement: jest.fn(),
    cancelSettlement: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function roundOrderRequest(overrides: RecordData = {}) {
    return {
      clientOrderRequestId: 'payment-attempt-1',
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      requestedDeliveryDate: '2026-07-21',
      roundId: 'round-1',
      roundItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
      deliveryPhone: '010-9999-0000',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      ...overrides,
    };
  }

  it('같은 결제 시도 ID와 같은 payload는 주문과 예약 한 건을 반환한다', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
    const service = new RoundOrderCreateService(firestore as never, capacity, retention as never);

    const first = await service.create('store-round', 'user-1', roundOrderRequest());
    const second = await service.create('store-round', 'user-1', roundOrderRequest());

    expect(second).toEqual(first);
    expect(Array.from(records.keys()).filter((path) => path.startsWith('orders/'))).toHaveLength(1);
    expect(
      Array.from(records.keys()).filter((path) => path.startsWith('checkoutReservations/')),
    ).toHaveLength(1);
  });

  it.each([
    ['주문이 결제 대기가 아니면(결제 실패로 취소됨)', { order: { status: 'CANCELLED' } }],
    ['예약이 반환됐으면', { reservation: { status: 'RELEASED' } }],
    ['예약이 만료 처리됐으면', { reservation: { status: 'EXPIRED' } }],
    ['예약이 HELD여도 만료 시각이 지났으면', { reservation: { expiresAt: '2026-07-15T02:59:59.000+09:00' } }],
  ])(
    '같은 결제 시도 ID 재요청은 %s 기존 주문을 돌려주지 않고 CHECKOUT_ATTEMPT_ENDED로 거절한다(C-02)',
    async (_label, change: { order?: RecordData; reservation?: RecordData }) => {
      const { firestore, records } = makeFirestore(seedRoundRecords());
      const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
      const service = new RoundOrderCreateService(firestore as never, capacity, {
        saveRecord: jest.fn().mockResolvedValue({}),
      } as never);

      const first = await service.create('store-round', 'user-1', roundOrderRequest());
      const orderPath = `orders/${first.orderId as string}`;
      const reservationPath = `checkoutReservations/${first.reservationId as string}`;
      if (change.order) records.set(orderPath, { ...records.get(orderPath), ...change.order });
      if (change.reservation) {
        records.set(reservationPath, { ...records.get(reservationPath), ...change.reservation });
      }
      const before = new Map(records);

      let error: unknown;
      try {
        await service.create('store-round', 'user-1', roundOrderRequest());
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        statusCode: 409,
        code: 'CHECKOUT_ATTEMPT_ENDED',
      });
      // 거절은 읽기만 하고 주문·예약·회차 카운터를 바꾸지 않는다.
      expect(records).toEqual(before);
    },
  );

  it('같은 결제 시도 ID 재요청은 결제 대기·예약 HELD·만료 전이면 기존 주문을 그대로 돌려준다(C-02)', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const service = new RoundOrderCreateService(firestore as never, capacity, {
      saveRecord: jest.fn().mockResolvedValue({}),
    } as never);

    const first = await service.create('store-round', 'user-1', roundOrderRequest());
    const reservation = records.get(`checkoutReservations/${first.reservationId as string}`);
    expect(reservation?.['status']).toBe('HELD');
    await expect(service.create('store-round', 'user-1', roundOrderRequest())).resolves.toEqual(
      first,
    );
  });

  describe('주문 상세 이어서 결제(resumePayment, 빠진 기능 2순위)', () => {
    async function setup() {
      const { firestore, records } = makeFirestore(seedRoundRecords());
      const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
      const service = new RoundOrderCreateService(firestore as never, capacity, {
        saveRecord: jest.fn().mockResolvedValue({}),
      } as never);
      const created = await service.create('store-round', 'user-1', roundOrderRequest());
      return { service, records, created };
    }

    it('주문자·결제 대기·예약 유효면 주문 생성과 같은 결제 정보를 돌려주고 아무것도 쓰지 않는다', async () => {
      const { service, records, created } = await setup();
      const before = new Map(records);
      await expect(
        service.resumePayment('store-round', created.orderId as string, 'user-1'),
      ).resolves.toEqual(created);
      expect(records).toEqual(before);
    });

    it('다른 고객은 403, 다른 가게·없는 주문은 404다', async () => {
      const { service, created } = await setup();
      await expect(
        service.resumePayment('store-round', created.orderId as string, 'user-2'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.resumePayment('other-store', created.orderId as string, 'user-1'),
      ).rejects.toThrow('주문을 찾을 수 없습니다.');
      await expect(service.resumePayment('store-round', 'missing', 'user-1')).rejects.toThrow(
        '주문을 찾을 수 없습니다.',
      );
    });

    it.each([
      ['결제가 멈춘 주문', { paymentContextHold: { status: 'HELD' } }, 'PAYMENT_ON_HOLD'],
      [
        '멈춘 채 취소된 주문',
        { status: 'CANCELLED', paymentContextHold: { status: 'HELD' } },
        'PAYMENT_ON_HOLD',
      ],
      [
        '멈춘 채 환불이 끝나지 않은 주문',
        {
          status: 'CANCELLED',
          paymentContextHold: { status: 'HELD' },
          finalizationRefund: { status: 'CLAIMED' },
        },
        'PAYMENT_ON_HOLD',
      ],
      [
        '결제사 취소가 기록된 주문',
        { providerCancelledAt: '2026-07-15T02:00:00.000Z' },
        'CHECKOUT_ATTEMPT_ENDED',
      ],
    ])('%s에는 이어서 결제와 같은 결제 시도 모두 결제 정보를 주지 않는다', async (_name, change, code) => {
      const { service, records, created } = await setup();
      const orderPath = `orders/${created.orderId as string}`;
      records.set(orderPath, { ...records.get(orderPath), ...change });
      const before = new Map(records);

      for (const request of [
        () => service.resumePayment('store-round', created.orderId as string, 'user-1'),
        () => service.create('store-round', 'user-1', roundOrderRequest()),
      ]) {
        await expect(request()).rejects.toMatchObject({
          status: 409,
          response:
            code === 'PAYMENT_ON_HOLD'
              ? { code, message: '결제를 확인하고 있어요. 다시 결제하지 마세요.' }
              : { code },
        });
      }
      expect(records).toEqual(before);
    });

    it('주문이 취소됐거나 예약이 만료됐으면 CHECKOUT_ATTEMPT_ENDED로 거절한다', async () => {
      const { service, records, created } = await setup();
      const reservationPath = `checkoutReservations/${created.reservationId as string}`;
      records.set(reservationPath, {
        ...records.get(reservationPath),
        expiresAt: '2026-07-15T02:00:00.000+09:00',
      });
      let error: unknown;
      try {
        await service.resumePayment('store-round', created.orderId as string, 'user-1');
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'CHECKOUT_ATTEMPT_ENDED',
      });
    });
  });

  describe('이미 결제한 시도는 끝난 시도와 다른 코드로 거절한다(두 번 결제 방지)', () => {
    async function rejectionsAfter(change: RecordData) {
      const { firestore, records } = makeFirestore(seedRoundRecords());
      const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
      const service = new RoundOrderCreateService(firestore as never, capacity, {
        saveRecord: jest.fn().mockResolvedValue({}),
      } as never);
      const created = await service.create('store-round', 'user-1', roundOrderRequest());
      const orderId = created.orderId as string;
      records.set(`orders/${orderId}`, { ...records.get(`orders/${orderId}`), ...change });
      const before = new Map(records);
      const rejection = (request: Promise<unknown>) =>
        request.then(
          () => null,
          (error: ConflictException) => error.getResponse(),
        );
      const responses = [
        await rejection(service.create('store-round', 'user-1', roundOrderRequest())),
        await rejection(service.resumePayment('store-round', orderId, 'user-1')),
      ];
      // 거절은 읽기만 한다.
      expect(records).toEqual(before);
      return { service, orderId, responses, rejection };
    }

    const refunding = (status: string) => ({ cancellation: { status, reason: '고객 요청' } });

    it.each<[string, RecordData]>([
      ['결제 완료', { status: 'ACCEPTED' }],
      ['상품 준비 중', { status: 'PREPARING' }],
      ['배송 중', { status: 'DELIVERING' }],
      ['배송 보류', { status: 'DELIVERY_HELD' }],
      ['배송 완료', { status: 'DELIVERED' }],
      ['구매 확정', { status: 'REVIEWED' }],
      ['취소 진행 중', { status: 'PREPARING', ...refunding('REFUNDING') }],
      ['환불은 끝났고 취소를 마무리하는 중', { status: 'ACCEPTED', ...refunding('LOCAL_PENDING') }],
      ['취소 중 환불이 실패함', { status: 'ACCEPTED', ...refunding('REFUND_FAILED') }],
      ['주문 확정 전에 취소돼 환불 중', { status: 'PENDING', ...refunding('REFUNDING') }],
      ['취소된 뒤 확인된 결제를 환불 중', { status: 'CANCELLED', ...refunding('REFUND_FAILED') }],
      [
        '확정하지 못한 결제를 환불 중',
        { status: 'CANCELLED', cancelReason: 'timeout', finalizationRefund: { status: 'CLAIMED' } },
      ],
    ])('%s: CHECKOUT_ATTEMPT_PAID와 주문 ID를 준다', async (_label, change) => {
      const { orderId, responses } = await rejectionsAfter(change);
      for (const response of responses) {
        expect(response).toEqual({
          statusCode: 409,
          error: 'Conflict',
          code: 'CHECKOUT_ATTEMPT_PAID',
          message: '이미 결제를 마친 주문이에요. 주문 내역에서 확인해 주세요.',
          orderId,
        });
      }
    });

    it.each<[string, RecordData]>([
      ['시간 초과 취소', { status: 'CANCELLED', cancelReason: 'timeout' }],
      ['환불까지 끝난 취소', { status: 'CANCELLED', ...refunding('COMPLETED') }],
      [
        '확정하지 못한 결제의 환불이 끝남',
        { status: 'CANCELLED', finalizationRefund: { status: 'REFUNDED' } },
      ],
      ['미배송 종결', { status: 'CLOSED_UNDELIVERED' }],
    ])('%s: 지금처럼 CHECKOUT_ATTEMPT_ENDED이고 주문 ID는 없다', async (_label, change) => {
      const { responses } = await rejectionsAfter(change);
      for (const response of responses) {
        expect(response).toMatchObject({ statusCode: 409, code: 'CHECKOUT_ATTEMPT_ENDED' });
        expect(response).not.toHaveProperty('orderId');
      }
    });

    it('내용이 다른 재요청과 다른 고객에게는 결제 여부와 주문 ID를 알리지 않는다', async () => {
      const { service, orderId, rejection } = await rejectionsAfter({ status: 'ACCEPTED' });

      const responses = [
        await rejection(
          service.create(
            'store-round',
            'user-1',
            roundOrderRequest({ requestNote: '문 앞에 놓아 주세요' }),
          ),
        ),
        await rejection(service.resumePayment('store-round', orderId, 'user-2')),
      ];

      expect(responses[0]).toMatchObject({
        statusCode: 409,
        message: '같은 결제 시도 ID에 다른 주문 내용이 요청되었습니다.',
      });
      expect(responses[1]).toMatchObject({ statusCode: 403 });
      expect(JSON.stringify(responses)).not.toMatch(/CHECKOUT_ATTEMPT_PAID|orderId/);
      expect(JSON.stringify(responses)).not.toContain(orderId);
    });
  });

  it('같은 결제 시도 ID에 다른 payload가 들어오면 충돌로 거부한다', async () => {
    const { firestore } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const service = new RoundOrderCreateService(firestore as never, capacity, {
      saveRecord: jest.fn(),
    } as never);

    await service.create('store-round', 'user-1', roundOrderRequest());
    let error: unknown;
    try {
      await service.create(
        'store-round',
        'user-1',
        roundOrderRequest({
          roundItems: [{ roundItemId: 'round-item-1', quantity: 2 }],
        }),
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConflictException);
  });

  it('요청사항은 앞뒤 공백과 줄바꿈을 정리해 저장하고 비어 있으면 null로 저장한다', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const service = new RoundOrderCreateService(firestore as never, capacity, {
      saveRecord: jest.fn().mockResolvedValue({}),
    } as never);

    const withNote = await service.create(
      'store-round',
      'user-1',
      roundOrderRequest({ requestNote: '  받는 분 김그린\r\n토퍼: 개업 축하  ' }),
    );
    const blank = await service.create(
      'store-round',
      'user-1',
      roundOrderRequest({ clientOrderRequestId: 'payment-attempt-2', requestNote: '   ' }),
    );

    expect(records.get(`orders/${withNote.orderId as string}`)?.['requestNote']).toBe(
      '받는 분 김그린\n토퍼: 개업 축하',
    );
    expect(records.get(`orders/${blank.orderId as string}`)?.['requestNote']).toBeNull();
  });

  it('같은 결제 시도 ID에 요청사항만 달라도 충돌로 거부하고, 빈 요청사항은 없는 것과 같게 본다', async () => {
    const { firestore } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const service = new RoundOrderCreateService(firestore as never, capacity, {
      saveRecord: jest.fn().mockResolvedValue({}),
    } as never);

    const first = await service.create('store-round', 'user-1', roundOrderRequest());
    await expect(
      service.create('store-round', 'user-1', roundOrderRequest({ requestNote: ' ' }) as never),
    ).resolves.toEqual(first);
    await expect(
      service.create(
        'store-round',
        'user-1',
        roundOrderRequest({ requestNote: '토퍼: 승진 축하' }) as never,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('주문 저장 직전 실패해도 예약과 카운터 부분 데이터가 남지 않는다', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const service = new RoundOrderCreateService(firestore as never, capacity, {
      saveRecord: jest.fn(),
    } as never);
    const originalDoc = firestore.doc;
    firestore.doc = jest.fn((path: string) => {
      const ref = originalDoc(path);
      if (path.startsWith('orders/')) return { ...ref, failOrderWrite: true };
      return ref;
    }) as never;

    await expect(
      service.create('store-round', 'user-1', roundOrderRequest() as never),
    ).rejects.toThrow('주문 저장 중단');
    expect(Array.from(records.keys()).some((path) => path.startsWith('orders/'))).toBe(false);
    expect(
      Array.from(records.keys()).some((path) => path.startsWith('checkoutReservations/')),
    ).toBe(false);
    expect(records.get('saleRounds/round-1')?.['counters']).toMatchObject({
      reservedDeliveryAddresses: 0,
      reservedItemQuantity: 0,
    });
  });

  it('역할별 기존 전환과 배송 보류 해소 상태를 보존한다', () => {
    expect(getAllowedTransitions('consumer', 'DELIVERED')).toEqual(['REVIEWED']);
    expect(getAllowedTransitions('seller', 'DELIVERY_HELD')).toEqual(['PREPARING', 'CANCELLED']);
    expect(getAllowedTransitions('driver', 'DELIVERY_HELD')).toEqual(['DELIVERING']);
    expect(getAllowedTransitions('admin', 'DELIVERY_HELD')).toEqual([
      'PREPARING',
      'CANCELLED',
      'DELIVERING',
    ]);
  });

  it('배송 보류와 재배송 단계의 거래 알림 전환을 상태표에 연결한다', () => {
    expect(NOTIFICATION_MAP.PREPARING?.DELIVERY_HELD).toBe('ORDER_DELIVERY_HELD');
    expect(NOTIFICATION_MAP.DELIVERING?.DELIVERY_HELD).toBe('ORDER_DELIVERY_HELD');
    expect(NOTIFICATION_MAP.DELIVERY_HELD?.PREPARING).toBe('ORDER_REDELIVERY_PAYMENT_REQUESTED');
    expect(NOTIFICATION_MAP.DELIVERY_HELD?.DELIVERING).toBe('ORDER_DELIVERING');
  });

  function makeLifecycle(firestore: Record<string, unknown>) {
    const { OrderCapacityService } = require('./order-capacity.service');
    const realCapacity = new OrderCapacityService(firestore);
    const roundLifecycle = new RoundOrderLifecycleService(
      firestore as never,
      payments as never,
      settlements as never,
      realCapacity as never,
    );
    const lifecycle = createSettledOrdersLifecycle(
      firestore as never,
      notifications as never,
      payments as never,
      settlements as never,
      realCapacity as never,
      roundLifecycle,
    );
    // Expose real capacity for tests that previously asserted mocked calls.
    (lifecycle as unknown as Record<string, unknown>)['__capacity'] = realCapacity;
    return lifecycle;
  }

  function makeCreateService(firestore: Record<string, unknown>) {
    const { OrderCapacityService } = require('./order-capacity.service');
    const orderCapacity = new OrderCapacityService(firestore);
    const roundCreate = new RoundOrderCreateService(firestore as never, orderCapacity, {
      saveRecord: jest.fn(),
    } as never);
    return new OrdersCreateService(
      firestore as never,
      notifications as never,
      orderCapacity,
      roundCreate,
    );
  }

  it('받는 분 연락처가 휴대폰 번호가 아니면 예약·주문 전에 거절한다', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
    const service = new RoundOrderCreateService(firestore as never, capacity, retention as never);
    const before = JSON.stringify(Array.from(records.entries()));

    for (const deliveryPhone of ['00000000', '031-123-4567', '010-123-567']) {
      await expect(
        service.create('store-round', 'user-1', roundOrderRequest({ deliveryPhone }) as never),
      ).rejects.toThrow('받는 분 휴대폰 번호를 확인해 주세요');
    }
    expect(JSON.stringify(Array.from(records.entries()))).toBe(before);
    expect(firestore.runTransaction).not.toHaveBeenCalled();
  });

  it('받는 분 휴대폰 번호는 010-1234-5678 꼴로 맞춰 저장한다', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const capacity = new (require('./order-capacity.service').OrderCapacityService)(firestore);
    const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
    const service = new RoundOrderCreateService(firestore as never, capacity, retention as never);

    const result = await service.create(
      'store-round',
      'user-1',
      roundOrderRequest({ deliveryPhone: ' 010 9999 0000 ' }),
    );

    expect(records.get(`orders/${result['orderId'] as string}`)?.['deliveryPhone']).toBe('010-9999-0000');
  });

  it('round_direct 주문은 이천시 밖 배송 주소를 결제 예약 전에 차단한다', async () => {
    const { firestore } = makeFirestore(seedRoundRecords());
    const service = makeCreateService(firestore);

    await expect(
      service.createOrder('store-round', 'user-1', {
        clientOrderRequestId: 'payment-outside-city',
        productId: 'product-1',
        quantity: 1,
        saleType: 'normal',
        deliveryMethod: 'direct',
        requestedDeliveryDate: '2026-07-21',
        roundId: 'round-1',
        roundItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
        deliveryPhone: '010-9999-0000',
        deliveryAddress: {
          address: '서울특별시 강남구 이천시로 1',
          addressDetail: '101호',
          zipCode: '06234',
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('round_direct는 회차 필수값 누락과 중복 roundItemId를 legacy 경로로 우회시키지 않는다', async () => {
    const { firestore } = makeFirestore(seedRoundRecords());
    const service = makeCreateService(firestore);
    const base = {
      clientOrderRequestId: 'payment-invalid-round',
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      requestedDeliveryDate: '2026-07-21',
      deliveryPhone: '010-9999-0000',
      deliveryAddress: { address: '경기도 이천시 중리천로 1', addressDetail: '', zipCode: '17373' },
    };

    await expect(
      service.createOrder('store-round', 'user-1', base as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createOrder('store-round', 'user-1', {
        ...base,
        roundId: 'round-1',
        roundItems: [
          { roundItemId: 'round-item-1', quantity: 1 },
          { roundItemId: 'round-item-1', quantity: 1 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('같은 회차의 여러 상품을 한 주문 스냅샷과 한 번의 결제 금액으로 묶는다', async () => {
    const { firestore, writes } = makeFirestore(seedRoundRecords());
    const service = makeCreateService(firestore);

    const result = await service.createOrder('store-round', 'user-1', {
      clientOrderRequestId: 'payment-multi-item',
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      requestedDeliveryDate: '2026-07-21',
      roundId: 'round-1',
      roundItems: [
        { roundItemId: 'round-item-1', quantity: 1 },
        { roundItemId: 'round-item-2', quantity: 1 },
      ],
      deliveryPhone: '010-9999-0000',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      acquisition: {
        source: 'carrot',
        campaign: 'july-round',
        content: 'feed',
        landingUrl: 'https://greenlove.co.kr/products/product-1?round=round-1',
        capturedAt: '2026-07-15T03:00:00.000+09:00',
      },
    } as never);

    const orderWrite = writes.find((write) => write.path.startsWith('orders/'))?.data;
    expect(result.portonePaymentParams).toMatchObject({ amount: 130000 });
    expect(orderWrite).toMatchObject({
      schemaVersion: 2,
      roundId: 'round-1',
      deliveryPhone: '010-9999-0000',
      totalAmount: 130000,
      acquisition: expect.objectContaining({ source: 'carrot' }),
    });
    expect(orderWrite?.['orderItems']).toHaveLength(2);
    expect((orderWrite?.['orderItems'] as RecordData[])[0]).toHaveProperty('subtotalAmount', 50000);
    expect((orderWrite?.['orderItems'] as RecordData[])[0]).not.toHaveProperty('lineAmount');
  });

  it('파일럿 회차 주문은 계약 기록만 남기고 마케팅 동의를 저장하지 않는다', async () => {
    const { firestore } = makeFirestore(seedRoundRecords());
    const { OrderCapacityService } = require('./order-capacity.service');
    const retention = { saveRecord: jest.fn().mockResolvedValue({}) };
    const service = new RoundOrderCreateService(
      firestore as never,
      new OrderCapacityService(firestore),
      retention as never,
    );

    const result = await service.create('store-round', 'user-1', roundOrderRequest());

    expect(retention.saveRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'LEGAL_ORDER',
        metadata: expect.objectContaining({
          orderId: expect.any(String),
          recordTypes: ['CONTRACT', 'SUPPLY'],
        }),
        transaction: expect.anything(),
      }),
    );
    expect(retention.saveRecord).not.toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'MARKETING_CONSENT' }),
    );
    expect(JSON.stringify(retention.saveRecord.mock.calls)).not.toMatch(/phone|address/i);
    expect(result).toEqual(expect.objectContaining({ orderId: expect.any(String) }));
  });

  it('파일럿 회차 요청에 마케팅 동의가 들어오면 주문·예약·보관 기록 전에 거부한다', async () => {
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const { OrderCapacityService } = require('./order-capacity.service');
    const retention = { saveRecord: jest.fn() };
    const service = new RoundOrderCreateService(
      firestore as never,
      new OrderCapacityService(firestore),
      retention as never,
    );

    await expect(
      service.create(
        'store-round',
        'user-1',
        roundOrderRequest({
          marketingConsent: {
            agreed: true,
            channels: ['sms'],
            copyVersion: 'marketing-v1',
          },
        }) as never,
      ),
    ).rejects.toThrow('파일럿에서는 마케팅 동의를 수집하지 않습니다.');
    expect(retention.saveRecord).not.toHaveBeenCalled();
    expect(Array.from(records.keys()).some((path) => path.startsWith('orders/'))).toBe(false);
    expect(
      Array.from(records.keys()).some((path) => path.startsWith('checkoutReservations/')),
    ).toBe(false);
  });

  it('결제 예약은 배송지 1건과 주문 상품 수량 합계를 15분간 확보한다', async () => {
    const { OrderCapacityService } = require('./order-capacity.service');
    const { firestore, records } = makeFirestore(seedRoundRecords());
    const service = new OrderCapacityService(firestore);

    const reservation = await service.reserveCheckout({
      storeId: 'store-round',
      roundId: 'round-1',
      userId: 'user-1',
      idempotencyKey: 'checkout-1',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      items: [
        { roundItemId: 'round-item-1', quantity: 2 },
        { roundItemId: 'round-item-2', quantity: 1 },
      ],
    });
    expect(reservation).toMatchObject({
      status: 'HELD',
      deliveryAddressCount: 1,
      itemQuantityTotal: 3,
    });
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({
        reservedDeliveryAddresses: 1,
        reservedItemQuantity: 3,
      }),
    });
    await service.consumeReservation({ reservationId: reservation.id, orderId: 'order-1' });
    await service.releaseReservation(reservation.id);
    await service.releaseReservation(reservation.id);
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
      }),
    });
  });

  it('주문 시작 전이거나 OPEN이 아닌 회차에서는 예약을 만들지 않는다', async () => {
    const { OrderCapacityService } = require('./order-capacity.service');
    const beforeOpen = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          schedule: {
            ...seedRoundRecords()['saleRounds/round-1']['schedule'],
            orderOpenAt: '2099-07-14T00:00:00.000+09:00',
          },
        },
      }),
    );
    const beforeOpenService = new OrderCapacityService(beforeOpen.firestore);
    const request = {
      storeId: 'store-round',
      roundId: 'round-1',
      userId: 'user-1',
      idempotencyKey: 'before-open',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      items: [{ roundItemId: 'round-item-1', quantity: 1 }],
    };
    await expect(beforeOpenService.reserveCheckout(request)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(
      [...beforeOpen.records.keys()].some((path) => path.startsWith('checkoutReservations/')),
    ).toBe(false);

    const scheduledBeforeOpen = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          status: 'SCHEDULED',
          schedule: {
            ...seedRoundRecords()['saleRounds/round-1']['schedule'],
            orderOpenAt: '2099-07-14T00:00:00.000+09:00',
          },
        },
      }),
    );
    await expect(
      new OrderCapacityService(scheduledBeforeOpen.firestore).reserveCheckout({
        ...request,
        idempotencyKey: 'scheduled-before-open',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(scheduledBeforeOpen.records.get('saleRounds/round-1')).toMatchObject({
      status: 'SCHEDULED',
    });

    const manuallyClosed = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          status: 'CLOSED',
          closeReason: 'MANUAL',
        },
      }),
    );
    await expect(
      new OrderCapacityService(manuallyClosed.firestore).reserveCheckout({
        ...request,
        idempotencyKey: 'manually-closed',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    for (const probe of [scheduledBeforeOpen, manuallyClosed]) {
      expect(
        [...probe.records.keys()].some((path) => path.startsWith('checkoutReservations/')),
      ).toBe(false);
    }
  });

  it('저장값이 SCHEDULED여도 주문 시작 시각이 지났으면 예약하고 OPEN 전이를 함께 저장한다', async () => {
    const { OrderCapacityService } = require('./order-capacity.service');
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          status: 'SCHEDULED',
          closeReason: null,
        },
      }),
    );
    const reservation = await new OrderCapacityService(firestore).reserveCheckout({
      storeId: 'store-round',
      roundId: 'round-1',
      userId: 'user-1',
      idempotencyKey: 'auto-open',
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
      items: [{ roundItemId: 'round-item-1', quantity: 1 }],
    });
    expect(reservation).toMatchObject({ status: 'HELD', itemQuantityTotal: 1 });
    expect(records.get('saleRounds/round-1')).toMatchObject({
      status: 'OPEN',
      closeReason: null,
      counters: expect.objectContaining({ reservedDeliveryAddresses: 1, reservedItemQuantity: 1 }),
    });
  });

  it('장바구니 검증도 주문 시작 시각이 지난 SCHEDULED 회차를 주문 가능으로 본다', async () => {
    const scheduled = (orderOpenAt: string) =>
      makeFirestore(
        seedRoundRecords({
          'saleRounds/round-1': {
            ...seedRoundRecords()['saleRounds/round-1'],
            status: 'SCHEDULED',
            closeReason: null,
            schedule: { ...seedRoundRecords()['saleRounds/round-1']['schedule'], orderOpenAt },
          },
        }),
      );
    const dto = {
      productId: 'product-1',
      quantity: 1,
      saleType: 'normal',
      deliveryMethod: 'direct',
      roundId: 'round-1',
      roundItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
      deliveryAddress: {
        address: '경기도 이천시 중리천로 1',
        addressDetail: '201호',
        zipCode: '17373',
      },
    } as never;

    const opened = scheduled('2026-07-14T00:00:00.000+09:00');
    await expect(
      makeCreateService(opened.firestore).validateCart('store-round', 'user-1', dto),
    ).resolves.toMatchObject({ ok: true });
    // 장바구니 검증은 읽기 전용이다.
    expect(opened.records.get('saleRounds/round-1')).toMatchObject({ status: 'SCHEDULED' });

    const beforeOpen = scheduled('2099-07-14T00:00:00.000+09:00');
    await expect(
      makeCreateService(beforeOpen.firestore).validateCart('store-round', 'user-1', dto),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    'RELEASED',
    'EXPIRED',
    'CONSUMED',
  ])('%s 예약은 다른 결제 주문이 다시 소비할 수 없다', async (status) => {
    const reservation = {
      id: 'reservation-closed',
      roundId: 'round-1',
      storeId: 'store-round',
      userId: 'user-1',
      orderId: status === 'CONSUMED' ? 'old-order' : null,
      paymentId: null,
      status,
      addressKey: '17373|경기도 이천시 중리천로 1|',
      deliveryAddressCount: 1,
      itemQuantityTotal: 1,
      items: [
        { roundItemId: 'round-item-1', productId: 'product-1', quantity: 1, unitPrice: 50000 },
      ],
      idempotencyKey: 'closed',
      expiresAt: '2026-07-20T00:00:00.000Z',
      consumedAt: null,
      releasedAt: null,
      createdAt: '2026-07-17T00:00:00.000Z',
      updatedAt: '2026-07-17T00:00:00.000Z',
    };
    const { OrderCapacityService } = require('./order-capacity.service');
    const { firestore } = makeFirestore(
      seedRoundRecords({
        'checkoutReservations/reservation-closed': reservation,
      }),
    );
    const service = new OrderCapacityService(firestore);

    await expect(
      service.consumeReservation({
        reservationId: 'reservation-closed',
        orderId: 'new-order',
      }),
    ).rejects.toThrow('이미 닫힌 결제 예약입니다.');
  });

  it('만료 시각이 지난 HELD 예약은 결제 주문이 소비할 수 없다', async () => {
    const { OrderCapacityService } = require('./order-capacity.service');
    const { firestore } = makeFirestore(
      seedRoundRecords({
        'checkoutReservations/reservation-expired': {
          id: 'reservation-expired',
          roundId: 'round-1',
          storeId: 'store-round',
          userId: 'user-1',
          orderId: null,
          paymentId: null,
          status: 'HELD',
          addressKey: 'address',
          deliveryAddressCount: 1,
          itemQuantityTotal: 1,
          items: [
            { roundItemId: 'round-item-1', productId: 'product-1', quantity: 1, unitPrice: 50000 },
          ],
          idempotencyKey: 'expired',
          expiresAt: '2020-01-01T00:00:00.000Z',
          consumedAt: null,
          releasedAt: null,
          createdAt: '2020-01-01T00:00:00.000Z',
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      }),
    );
    const service = new OrderCapacityService(firestore);

    await expect(
      service.consumeReservation({
        reservationId: 'reservation-expired',
        orderId: 'order-1',
      }),
    ).rejects.toThrow('만료된 결제 예약입니다.');
  });

  it('마감 전 고객 취소는 결제 환불과 회차 예약·주문 한도 반환을 함께 수행한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          counters: {
            reservedDeliveryAddresses: 0,
            reservedItemQuantity: 0,
            orderedDeliveryAddresses: 1,
            orderedItemQuantity: 2,
            heldOrderCount: 0,
          },
        },
        'saleRoundItems/round-item-1': {
          ...seedRoundRecords()['saleRoundItems/round-item-1'],
          reservedQuantity: 0,
          orderedQuantity: 2,
        },
        'checkoutReservations/reservation-1': {
          id: 'reservation-1',
          roundId: 'round-1',
          storeId: 'store-round',
          userId: 'user-1',
          orderId: 'order-1',
          paymentId: 'order-1',
          status: 'CONSUMED',
          addressKey: 'test',
          deliveryAddressCount: 1,
          itemQuantityTotal: 2,
          items: [{ roundItemId: 'round-item-1', productId: 'product-1', quantity: 2, unitPrice: 50000 }],
          idempotencyKey: 'checkout:payment-attempt-1',
          expiresAt: '2099-07-20T00:00:00.000Z',
          consumedAt: '2026-07-15T00:00:00.000Z',
          releasedAt: null,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
          reservationId: 'reservation-1',
          orderItems: [{ roundItemId: 'round-item-1', quantity: 2 }],
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      (service as any).cancelOrder('store-round', 'order-1', 'user-1', '고객 요청'),
    ).resolves.toMatchObject({ orderId: 'order-1', status: 'CANCELLED' });

    expect(payments.processRefundByOrderId).toHaveBeenCalledWith('order-1', '고객 요청');
    // Single-owner proof: assert final counters, not mock call counts.
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
      }),
    });
    expect(records.get('saleRoundItems/round-item-1')).toMatchObject({
      reservedQuantity: 0,
      orderedQuantity: 0,
    });
    expect(records.get('checkoutReservations/reservation-1')).toMatchObject({
      status: 'RELEASED',
    });
  });

  it('유료 배송 보류를 PREPARING으로 옮겨도 결제 obligation과 회차 보류 수를 유지한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-1',
        'seller-1',
        {
          status: 'DELIVERY_HELD',
          deliveryHold: {
            reasonCode: 'ACCESS_UNAVAILABLE',
            reasonMessage: '공동현관 출입 불가',
            customerResponsible: true,
            redeliveryFee: 5000,
            nextContactAt: '2026-07-22T09:00:00.000+09:00',
          },
        } as never,
        'seller',
      ),
    ).resolves.toMatchObject({ orderId: 'order-1', status: 'DELIVERY_HELD' });

    expect(records.get('orders/order-1')).toMatchObject({
      status: 'DELIVERY_HELD',
      deliveryHold: expect.objectContaining({ customerResponsible: true }),
    });
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({ heldOrderCount: 1 }),
    });
    expect(notifications.sendToUser).toHaveBeenCalledWith(
      'user-1',
      'ORDER_DELIVERY_HELD',
      {
        orderId: 'order-1',
        reason: '배송지 출입이 어려워 배송이 보류되었습니다.',
      },
      'order-1',
      'order-transition:order-1:PREPARING:DELIVERY_HELD:hold-1',
    );
    expect(notifications.sendToUser.mock.calls[0][2]).not.toHaveProperty(
      'reason',
      '공동현관 출입 불가',
    );
    const paymentRequested = [
      'user-1',
      'ORDER_REDELIVERY_PAYMENT_REQUESTED',
      { orderId: 'order-1' },
      'order-1',
      'order-transition:order-1:DELIVERY_HELD:PREPARING:hold-1',
    ];
    expect(notifications.sendToUser).toHaveBeenCalledTimes(2);
    expect(notifications.sendToUser).toHaveBeenLastCalledWith(...paymentRequested);
    await service.updateStatus(
      'store-round',
      'order-1',
      'seller-1',
      { status: 'PREPARING' } as never,
      'seller',
    );
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({ heldOrderCount: 1 }),
    });
    expect(records.get('orders/order-1')?.['deliveryHold']).toMatchObject({
      heldAt: expect.any(String),
      resolvedAt: null,
    });
    // 재배송 준비로 돌릴 때도 같은 멱등 키를 써서, 보류 때 보낸 안내가 다시 나가지 않는다.
    expect(notifications.sendToUser).toHaveBeenLastCalledWith(...paymentRequested);
  });

  it('알 수 없는 배송 보류 사유 코드는 상태 저장 전에 거부한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-unknown-hold': {
          id: 'order-unknown-hold',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-unknown-hold',
        'seller-1',
        {
          status: 'DELIVERY_HELD',
          deliveryHold: {
            reasonCode: 'UNKNOWN',
            reasonMessage: '외부에 보내면 안 되는 자유 입력',
            customerResponsible: false,
          },
        } as never,
        'seller',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(records.get('orders/order-unknown-hold')?.['status']).toBe('PREPARING');
    expect(notifications.sendToUser).not.toHaveBeenCalled();
  });

  it.each([
    ['판매자 공백 기본값', '   ', '판매자 취소', 'seller-1', 'seller'],
    ['판매자 trim한 확정값', '  재고 부족  ', '재고 부족', 'seller-1', 'seller'],
    ['관리자 trim한 확정값', '  운영 정책 취소  ', '운영 정책 취소', 'admin-1', 'admin'],
  ])('%s을 환불·저장·알림에 동일하게 사용한다', async (_name, reason, expected, requesterId, role) => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          counters: {
            reservedDeliveryAddresses: 0,
            reservedItemQuantity: 0,
            orderedDeliveryAddresses: 1,
            orderedItemQuantity: 1,
            heldOrderCount: 0,
          },
        },
        'saleRoundItems/round-item-1': {
          ...seedRoundRecords()['saleRoundItems/round-item-1'],
          reservedQuantity: 0,
          orderedQuantity: 1,
        },
        'checkoutReservations/reservation-1': {
          id: 'reservation-1',
          roundId: 'round-1',
          storeId: 'store-round',
          userId: 'user-1',
          orderId: 'order-cancel',
          paymentId: 'order-cancel',
          status: 'CONSUMED',
          addressKey: 'test',
          deliveryAddressCount: 1,
          itemQuantityTotal: 1,
          items: [{ roundItemId: 'round-item-1', productId: 'product-1', quantity: 1, unitPrice: 50000 }],
          idempotencyKey: 'checkout:cancel',
          expiresAt: '2099-07-20T00:00:00.000Z',
          consumedAt: '2026-07-15T00:00:00.000Z',
          releasedAt: null,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
        'payments/order-cancel': { id: 'order-cancel', orderId: 'order-cancel', status: 'CANCELLED' },
        'orders/order-cancel': {
          id: 'order-cancel',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
          reservationId: 'reservation-1',
          orderItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await service.updateStatus(
      'store-round',
      'order-cancel',
      requesterId,
      { status: 'CANCELLED', reason } as never,
      role,
    );

    expect(payments.processRefundByOrderId).toHaveBeenCalledWith('order-cancel', expected);
    expect(records.get('orders/order-cancel')).toMatchObject({
      status: 'CANCELLED',
      cancelReason: expected,
    });
    expect(notifications.sendToUser).toHaveBeenCalledWith(
      'user-1',
      'ORDER_CANCELLED',
      { orderId: 'order-cancel', reason: `${expected} (전액 환불했습니다)` },
      'order-cancel',
      'order-transition:order-cancel:CANCELLED',
    );
  });

  it.each([
    ['너무 긴 사유', '가'.repeat(101)],
    ['줄바꿈 사유', '재고 부족\n연락처 확인'],
    ['제어문자 사유', '재고\t부족'],
    ['이메일 포함', 'buyer@example.com 요청'],
    ['전화번호 포함', '010-1234-5678 요청'],
    ['대표번호 포함', '환불은 1588-1234로 문의'],
    ['유선번호 포함', '고객센터 02-123-4567'],
    ['인터넷전화 포함', '070 1234 5678 연락 바람'],
    ['웹 주소 포함', '자세한 안내 https://example.test/refund'],
    ['짧은 링크 포함', '환불 신청 bit.ly/abc'],
    ['도메인 포함', '그린러브.kr 에서 확인'],
    // 문자열로 바꾸면 빈 값이 되는 배열도 기본 사유로 받지 않는다.
    ['빈 배열', []],
    ['공백 문자열 배열', ['   ']],
    ['숫자', 0],
    ['객체', {}],
  ])('%s는 환불과 상태 저장 전에 거부한다', async (_name, reason) => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-invalid-cancel': {
          id: 'order-invalid-cancel',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-invalid-cancel',
        'seller-1',
        { status: 'CANCELLED', reason } as never,
        'seller',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(payments.processRefundByOrderId).not.toHaveBeenCalled();
    expect(records.get('orders/order-invalid-cancel')?.['status']).toBe('ACCEPTED');
  });

  it('취소 저장 뒤 알림 예외가 나도 요청은 성공하고 상태·사유를 유지하며 알림을 다시 시도한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'payments/order-notice-failure': {
          id: 'order-notice-failure',
          orderId: 'order-notice-failure',
          status: 'CANCELLED',
        },
        'orders/order-notice-failure': {
          id: 'order-notice-failure',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
        },
      }),
    );
    notifications.sendToUser.mockRejectedValueOnce(new Error('알림 운영 예외'));
    // 알림은 응답 뒤에 보내고 예외는 짧게 다시 시도한다(OrderNoticeDispatcher). 대기만 없앤다.
    const sleep = jest
      .spyOn(OrderNoticeDispatcher.prototype as never, 'sleep')
      .mockResolvedValue(undefined as never);
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-notice-failure',
        'seller-1',
        { status: 'CANCELLED', reason: '재고 부족' } as never,
        'seller',
      ),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    // 같은 멱등 키로 다시 시도해 고객 취소 안내가 나간다.
    expect(notifications.sendToUser).toHaveBeenCalledTimes(2);
    expect(notifications.sendToUser.mock.calls[1]).toEqual(notifications.sendToUser.mock.calls[0]);
    expect(records.get('orders/order-notice-failure')).toMatchObject({
      status: 'CANCELLED',
      cancelReason: '재고 부족',
    });
    sleep.mockRestore();
  });

  it.each([
    [
      '고객 책임',
      {
        reasonCode: 'WEATHER',
        reasonMessage: '폭우로 배송 연기',
        customerResponsible: true,
        redeliveryFee: null,
        nextDeliveryAt: '2026-07-22T09:00:00.000+09:00',
      },
    ],
    [
      '재배송비',
      {
        reasonCode: 'WEATHER',
        reasonMessage: '폭우로 배송 연기',
        customerResponsible: false,
        redeliveryFee: 5000,
        nextDeliveryAt: '2026-07-22T09:00:00.000+09:00',
      },
    ],
    [
      '새 배송 일정 누락',
      {
        reasonCode: 'WEATHER',
        reasonMessage: '폭우로 배송 연기',
        customerResponsible: false,
        redeliveryFee: null,
      },
    ],
    [
      '잘못된 새 배송 일정',
      {
        reasonCode: 'WEATHER',
        reasonMessage: '폭우로 배송 연기',
        customerResponsible: false,
        redeliveryFee: null,
        nextDeliveryAt: '잘못된-날짜',
      },
    ],
  ])('회차 주문의 기상 보류에 %s 조합을 저장하지 않는다', async (_name, deliveryHold) => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-weather': {
          id: 'order-weather',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-weather',
        'seller-1',
        { status: 'DELIVERY_HELD', deliveryHold } as never,
        'seller',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(records.get('orders/order-weather')).not.toHaveProperty('deliveryHold');
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({ heldOrderCount: 0 }),
    });
  });

  it('legacy 주문도 회차 주문과 같은 기상 보류 정책을 적용한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-legacy-weather': {
          id: 'order-legacy-weather',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          deliveryMethod: 'parcel',
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-legacy-weather',
        'seller-1',
        {
          status: 'DELIVERY_HELD',
          deliveryHold: {
            reasonCode: 'WEATHER',
            reasonMessage: '폭우로 배송 연기',
            customerResponsible: true,
            redeliveryFee: 5000,
            nextDeliveryAt: '2026-07-22T09:00:00.000+09:00',
          },
        } as never,
        'seller',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(records.get('orders/order-legacy-weather')).not.toHaveProperty('deliveryHold');
  });

  it.each([
    ['재배송비 없는 고객 책임', { customerResponsible: true, redeliveryFee: null }],
    ['고객 책임 아닌 재배송비', { customerResponsible: false, redeliveryFee: 3000 }],
  ])('회차 주문의 기상 외 보류에 %s 조합을 저장하지 않는다', async (_name, responsibility) => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-access': {
          id: 'order-access',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-access',
        'seller-1',
        {
          status: 'DELIVERY_HELD',
          deliveryHold: {
            reasonCode: 'ACCESS_UNAVAILABLE',
            reasonMessage: '공동현관 출입 불가',
            ...responsibility,
          },
        } as never,
        'seller',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(records.get('orders/order-access')).not.toHaveProperty('deliveryHold');
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({ heldOrderCount: 0 }),
    });
  });

  it('같은 배송 보류 요청이 중복 실행돼도 회차 보류 주문 수는 한 번만 증가한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const service = makeLifecycle(firestore);
    const request = {
      status: 'DELIVERY_HELD',
      deliveryHold: {
        reasonCode: 'ACCESS_UNAVAILABLE',
        reasonMessage: '공동현관 출입 불가',
        customerResponsible: false,
      },
    } as never;

    const results = await Promise.allSettled([
      service.updateStatus('store-round', 'order-1', 'seller-1', request, 'seller'),
      service.updateStatus('store-round', 'order-1', 'seller-1', request, 'seller'),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({ heldOrderCount: 1 }),
    });
  });

  it('조회 뒤 주문 상태가 바뀐 오래된 전환 요청은 최신 상태 비교로 거부한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const originalRunTransaction = firestore.runTransaction;
    firestore.runTransaction = jest.fn(async (callback) => {
      records.set('orders/order-1', {
        ...records.get('orders/order-1')!,
        status: 'DELIVERING',
      });
      return originalRunTransaction(callback);
    }) as never;
    const service = makeLifecycle(firestore);

    await expect(
      service.updateStatus(
        'store-round',
        'order-1',
        'seller-1',
        {
          status: 'DELIVERY_HELD',
          deliveryHold: {
            reasonCode: 'ACCESS_UNAVAILABLE',
            reasonMessage: '공동현관 출입 불가',
            customerResponsible: false,
          },
        } as never,
        'seller',
      ),
    ).rejects.toThrow('주문 상태가 변경되었습니다.');
    expect(records.get('saleRounds/round-1')).toMatchObject({
      counters: expect.objectContaining({ heldOrderCount: 0 }),
    });
  });

  it('환불 뒤 로컬 취소 실패는 환불을 반복하지 않는 재시도 상태를 보존한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          counters: {
            reservedDeliveryAddresses: 0,
            reservedItemQuantity: 0,
            orderedDeliveryAddresses: 1,
            orderedItemQuantity: 2,
            heldOrderCount: 0,
          },
        },
        'saleRoundItems/round-item-1': {
          ...seedRoundRecords()['saleRoundItems/round-item-1'],
          reservedQuantity: 0,
          orderedQuantity: 2,
        },
        'checkoutReservations/reservation-1': {
          id: 'reservation-1',
          roundId: 'round-1',
          storeId: 'store-round',
          userId: 'user-1',
          orderId: 'order-1',
          paymentId: 'order-1',
          status: 'CONSUMED',
          addressKey: 'test',
          deliveryAddressCount: 1,
          itemQuantityTotal: 2,
          items: [{ roundItemId: 'round-item-1', productId: 'product-1', quantity: 2, unitPrice: 50000 }],
          idempotencyKey: 'checkout:payment-attempt-1',
          expiresAt: '2099-07-20T00:00:00.000Z',
          consumedAt: '2026-07-15T00:00:00.000Z',
          releasedAt: null,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
          reservationId: 'reservation-1',
          orderItems: [{ roundItemId: 'round-item-1', quantity: 2 }],
        },
      }),
    );
    const service = makeLifecycle(firestore);
    const realCapacity = (service as unknown as Record<string, unknown>)[
      '__capacity'
    ] as Record<string, unknown>;
    const originalCombined = realCapacity[
      'releaseForOrderCancellationInTransaction'
    ] as (...args: unknown[]) => Promise<unknown>;
    (realCapacity['releaseForOrderCancellationInTransaction'] as jest.Mock) = jest
      .fn()
      .mockRejectedValueOnce(new Error('예약 반환 실패'))
      .mockImplementationOnce((...args: unknown[]) =>
        originalCombined.apply(realCapacity, args),
      );

    await expect(
      service.cancelOrder('store-round', 'order-1', 'user-1', '고객 요청'),
    ).rejects.toThrow('예약 반환 실패');
    expect(records.get('orders/order-1')).toMatchObject({
      status: 'ACCEPTED',
      cancellation: expect.objectContaining({ status: 'LOCAL_FAILED' }),
    });

    await expect(
      service.cancelOrder('store-round', 'order-1', 'user-1', '고객 요청'),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(payments.processRefundByOrderId).toHaveBeenCalledTimes(1);
    expect(records.get('orders/order-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: expect.objectContaining({ status: 'COMPLETED' }),
    });
  });

  it('주문자라도 배송 보류 상태를 만들 수 없다', async () => {
    const { firestore, writes } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'PREPARING',
          schemaVersion: 2,
          roundId: 'round-1',
          deliveryMethod: 'direct',
        },
      }),
    );
    const service = makeLifecycle(firestore);
    await expect(
      service.updateStatus(
        'store-round',
        'order-1',
        'user-1',
        {
          status: 'DELIVERY_HELD',
          deliveryHold: { reasonCode: 'OTHER', reasonMessage: '위장 요청' },
        } as never,
        'consumer',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes.filter((write) => write.path === 'orders/order-1')).toHaveLength(0);
  });

  it('고객 사유 첫 배송 실패만 재배송비 결제 1회를 만들고 같은 보류의 중복 청구를 막는다', async () => {
    const { OrderChargesService } = require('./order-charges.service');
    const { firestore, records, writes } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'DELIVERY_HELD',
          schemaVersion: 2,
          deliveryHold: {
            customerResponsible: true,
            redeliveryFee: 5000,
            heldAt: '2026-07-21T01:00:00.000Z',
          },
        },
      }),
    );
    const issueWriter = new OperationIssueWriterService(firestore as never);
    const service = new OrderChargesService(firestore, issueWriter);

    const first = await service.createRedeliveryFeeCharge({
      storeId: 'store-round',
      orderId: 'order-1',
      requesterId: 'user-1',
      idempotencyKey: 'redelivery:order-1:first',
    });
    const retried = await service.createRedeliveryFeeCharge({
      storeId: 'store-round',
      orderId: 'order-1',
      requesterId: 'user-1',
      idempotencyKey: 'redelivery:order-1:retry',
    });

    // 다시 받아 간 때는 같은 청구에 그 시각만 남긴다.
    const chargePaths = writes.map((write) => write.path).filter((p) => p.startsWith('orderCharges/'));
    expect(new Set(chargePaths).size).toBe(1);
    const chargeWrites = writes.filter(
      (write) => write.path.startsWith('orderCharges/') && write.op === 'set',
    );
    expect(chargeWrites).toHaveLength(1);
    expect(chargeWrites[0].data).toMatchObject({
      type: 'REDELIVERY_FEE',
      amount: 5000,
      attemptNumber: 1,
      customerResponsible: true,
      status: 'PENDING',
      portonePaymentId: expect.stringMatching(/^order-charge-/),
    });
    expect(first).toMatchObject({
      id: chargeWrites[0].data.id,
      portonePaymentParams: {
        paymentId: chargeWrites[0].data.portonePaymentId,
        amount: 5000,
        name: '고객 사유 재배송비',
      },
    });
    expect(retried).toEqual(first);
    expect(records.get('orders/order-1')).toMatchObject({
      redeliveryChargeId: chargeWrites[0].data.id,
      redeliveryChargeHoldAt: '2026-07-21T01:00:00.000Z',
    });
    await expect(
      service.createRedeliveryFeeCharge({
        storeId: 'store-round',
        orderId: 'order-1',
        requesterId: 'user-2',
        idempotencyKey: 'first',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('손상된 기상 보류 문서가 고객 책임과 재배송비를 가져도 청구를 만들지 않는다', async () => {
    const { OrderChargesService } = require('./order-charges.service');
    const { firestore, writes } = makeFirestore(
      seedRoundRecords({
        'orders/order-weather-charge': {
          id: 'order-weather-charge',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'DELIVERY_HELD',
          schemaVersion: 2,
          deliveryHold: {
            reasonCode: 'WEATHER',
            reasonMessage: '손상된 과거 문서',
            customerResponsible: true,
            redeliveryFee: 5000,
            heldAt: '2026-07-21T01:00:00.000Z',
            nextDeliveryAt: '2026-07-22T09:00:00.000+09:00',
          },
        },
      }),
    );
    const service = new OrderChargesService(firestore, new OperationIssueWriterService(firestore as never));

    await expect(
      service.createRedeliveryFeeCharge({
        storeId: 'store-round',
        orderId: 'order-weather-charge',
        requesterId: 'user-1',
        idempotencyKey: 'weather-charge',
      }),
    ).rejects.toThrow('고객 사유 배송 보류 주문만 재배송비를 만들 수 있습니다.');
    expect(writes.filter((write) => write.path.startsWith('orderCharges/'))).toHaveLength(0);
  });

  it('결제된 재배송비가 있는 주문 취소는 본 결제와 재배송비를 각각 한 번만 환불한다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'saleRounds/round-1': {
          ...seedRoundRecords()['saleRounds/round-1'],
          counters: {
            reservedDeliveryAddresses: 0,
            reservedItemQuantity: 0,
            orderedDeliveryAddresses: 1,
            orderedItemQuantity: 1,
            heldOrderCount: 0,
          },
        },
        'saleRoundItems/round-item-1': {
          ...seedRoundRecords()['saleRoundItems/round-item-1'],
          reservedQuantity: 0,
          orderedQuantity: 1,
        },
        'checkoutReservations/reservation-1': {
          id: 'reservation-1',
          roundId: 'round-1',
          storeId: 'store-round',
          userId: 'user-1',
          orderId: 'order-1',
          paymentId: 'order-1',
          status: 'CONSUMED',
          addressKey: 'test',
          deliveryAddressCount: 1,
          itemQuantityTotal: 1,
          items: [{ roundItemId: 'round-item-1', productId: 'product-1', quantity: 1, unitPrice: 50000 }],
          idempotencyKey: 'checkout:charge-cancel',
          expiresAt: '2099-07-20T00:00:00.000Z',
          consumedAt: '2026-07-15T00:00:00.000Z',
          releasedAt: null,
          createdAt: '2026-07-15T00:00:00.000Z',
          updatedAt: '2026-07-15T00:00:00.000Z',
        },
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
          reservationId: 'reservation-1',
          redeliveryChargeId: 'charge-1',
          orderItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
        },
        'orderCharges/charge-1': {
          id: 'charge-1',
          orderId: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          type: 'REDELIVERY_FEE',
          status: 'PAID',
          amount: 5000,
          portonePaymentId: 'order-charge-charge-1',
        },
      }),
    );
    const service = makeLifecycle(firestore);
    payments.refundOrderChargesByOrderId.mockImplementationOnce(async () => {
      records.set('orderCharges/charge-1', {
        ...records.get('orderCharges/charge-1'),
        status: 'REFUNDED',
      });
      return { unsettledCount: 0 };
    });

    await service.cancelOrder('store-round', 'order-1', 'user-1', '고객 요청');
    await service.cancelOrder('store-round', 'order-1', 'user-1', '고객 요청');

    expect(payments.processRefundByOrderId).toHaveBeenCalledTimes(1);
    expect(payments.refundOrderChargesByOrderId).toHaveBeenCalledTimes(1);
    expect(payments.refundOrderChargesByOrderId).toHaveBeenCalledWith('order-1', '고객 요청');
  });

  it('재배송비 환불 실패는 주문 취소를 완료하지 않고 재시도 상태를 남긴다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
          reservationId: 'reservation-1',
          redeliveryChargeId: 'charge-1',
          orderItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
        },
        'orderCharges/charge-1': { id: 'charge-1', orderId: 'order-1', status: 'PAID' },
      }),
    );
    payments.refundOrderChargesByOrderId.mockRejectedValueOnce(new Error('재배송비 환불 실패'));
    const service = makeLifecycle(firestore);

    await expect(
      service.cancelOrder('store-round', 'order-1', 'user-1', '고객 요청'),
    ).rejects.toThrow('재배송비 환불 실패');

    expect(records.get('orders/order-1')).toMatchObject({
      status: 'ACCEPTED',
      cancellation: expect.objectContaining({ status: 'REFUND_FAILED' }),
    });
  });

  it('재배송비가 다른 시도에서 환불 중이라 PAID로 남으면 주문 취소를 완료하지 않는다', async () => {
    const { firestore, records } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          schemaVersion: 2,
          roundId: 'round-1',
          reservationId: 'reservation-1',
          redeliveryChargeId: 'charge-1',
          orderItems: [{ roundItemId: 'round-item-1', quantity: 1 }],
        },
        'orderCharges/charge-1': { id: 'charge-1', orderId: 'order-1', status: 'PAID' },
      }),
    );
    payments.refundOrderChargesByOrderId.mockResolvedValueOnce({ unsettledCount: 1 });
    const service = makeLifecycle(firestore);

    await expect(
      service.cancelOrder('store-round', 'order-1', 'user-1', '고객 요청'),
    ).rejects.toThrow('재배송비 환불이 아직 끝나지 않아');

    expect(records.get('orders/order-1')).toMatchObject({
      status: 'ACCEPTED',
      cancellation: expect.objectContaining({ status: 'REFUND_FAILED' }),
    });
  });

  it('고객 사유 재배송 실패는 새 결제 없이 운영 예외 1건으로 전환한다', async () => {
    const { OrderChargesService } = require('./order-charges.service');
    const { firestore, records, writes } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'DELIVERY_HELD',
          schemaVersion: 2,
          deliveryHold: {
            customerResponsible: true,
            redeliveryFee: 5000,
            heldAt: '2026-07-21T01:00:00.000Z',
          },
        },
      }),
    );
    const issueWriter = new OperationIssueWriterService(firestore as never);
    const service = new OrderChargesService(firestore, issueWriter);
    await service.createRedeliveryFeeCharge({
      storeId: 'store-round',
      orderId: 'order-1',
      requesterId: 'user-1',
      idempotencyKey: 'first',
    });
    records.set('orders/order-1', {
      ...records.get('orders/order-1')!,
      deliveryHold: {
        customerResponsible: true,
        redeliveryFee: 5000,
        heldAt: '2026-07-22T01:00:00.000Z',
      },
    });

    const issue = await service.createRedeliveryFeeCharge({
      storeId: 'store-round',
      orderId: 'order-1',
      requesterId: 'user-1',
      idempotencyKey: 'second',
    });
    const retried = await service.createRedeliveryFeeCharge({
      storeId: 'store-round',
      orderId: 'order-1',
      requesterId: 'user-1',
      idempotencyKey: 'second-retry',
    });

    expect(writes.filter((write) => write.path.startsWith('orderCharges/'))).toHaveLength(1);
    expect(
      new Set(
        writes
          .filter((write) => write.path.startsWith('operationIssues/'))
          .map((write) => write.path),
      ).size,
    ).toBe(1);
    expect(issue).toMatchObject({ type: 'REDELIVERY_FAILED', status: 'OPEN' });
    expect(retried).toMatchObject({ id: issue.id });
    expect(records.get('orders/order-1')).toMatchObject({
      requiresOperationalReview: true,
      redeliveryFailureIssueId: issue.id,
    });
  });

  it.each([
    ['판매자 사유', false, 5000],
    ['시스템 사유', false, null],
  ])('%s 배송 실패에는 고객 재배송비를 만들지 않는다', async (_name, customerResponsible, redeliveryFee) => {
    const { OrderChargesService } = require('./order-charges.service');
    const { firestore, writes } = makeFirestore(
      seedRoundRecords({
        'orders/order-1': {
          id: 'order-1',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'DELIVERY_HELD',
          schemaVersion: 2,
          deliveryHold: { customerResponsible, redeliveryFee, heldAt: '2026-07-21T01:00:00.000Z' },
        },
      }),
    );
    const issueWriter = new OperationIssueWriterService(firestore as never);
    const service = new OrderChargesService(firestore, issueWriter);

    await expect(
      service.createRedeliveryFeeCharge({
        storeId: 'store-round',
        orderId: 'order-1',
        requesterId: 'user-1',
        idempotencyKey: 'first',
      }),
    ).rejects.toThrow('고객 사유 배송 보류 주문만 재배송비를 만들 수 있습니다.');
    expect(writes.filter((write) => write.path.startsWith('orderCharges/'))).toHaveLength(0);
  });

  it('legacy 주문에는 재배송비 결제 흐름을 적용하지 않는다', async () => {
    const { OrderChargesService } = require('./order-charges.service');
    const { firestore, writes } = makeFirestore(
      seedRoundRecords({
        'orders/order-legacy': {
          id: 'order-legacy',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'DELIVERY_HELD',
          deliveryHold: {
            customerResponsible: true,
            redeliveryFee: 5000,
            heldAt: '2026-07-21T01:00:00.000Z',
          },
        },
      }),
    );
    const issueWriter = new OperationIssueWriterService(firestore as never);
    const service = new OrderChargesService(firestore, issueWriter);

    await expect(
      service.createRedeliveryFeeCharge({
        storeId: 'store-round',
        orderId: 'order-legacy',
        requesterId: 'user-1',
        idempotencyKey: 'first',
      }),
    ).rejects.toThrow('고객 사유 배송 보류 주문만 재배송비를 만들 수 있습니다.');
    expect(writes.filter((write) => write.path.startsWith('orderCharges/'))).toHaveLength(0);
  });

  it('기존 lineAmount와 신규 주문 상품 금액을 subtotalAmount로 통일한다', async () => {
    const { firestore } = makeFirestore(
      seedRoundRecords({
        'orders/order-legacy': {
          id: 'order-legacy',
          storeId: 'store-round',
          userId: 'user-1',
          status: 'ACCEPTED',
          orderItems: [
            {
              productId: 'product-1',
              productName: '호접란',
              unitPrice: 50000,
              quantity: 2,
              lineAmount: 100000,
            },
          ],
        },
      }),
    );
    const result = await new OrdersQueryService(firestore as never).getOrder(
      'store-round',
      'order-legacy',
      { sub: 'seller-1', role: 'seller' },
    );
    expect(result.orderItems[0]).toMatchObject({ subtotalAmount: 100000 });
    expect(result.orderItems[0]).not.toHaveProperty('lineAmount');
  });
});
