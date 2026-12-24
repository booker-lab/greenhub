import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createMvpSalesRoundFixture } from './helpers/mvp-sales-round-fixture';

type Fixture = Awaited<ReturnType<typeof createMvpSalesRoundFixture>>;

// 실제 HTTP 요청부터 텔레그램에 넘기는 문구까지 본다. 텔레그램 호출과 PortOne만 가짜다.
describe('고객 취소·배송 보류 운영 알림', () => {
  const ROUND = 'saleRounds/round-1';
  const PRIVATE = {
    buyerName: '홍길동',
    buyerPhone: '010-1234-5678',
    deliveryPhone: '010-1234-5678',
    address: '경기도 이천시 중리천로 1',
    addressDetail: '101동 1001호',
    requestNote: '문 앞에 두세요',
  };
  const HOLD_MESSAGE = '홍길동 님 010-1234-5678 부재';

  let fixture: Fixture;
  let app: INestApplication;
  let sequence = 0;

  beforeAll(async () => {
    fixture = await createMvpSalesRoundFixture();
    app = fixture.app;
  });
  beforeEach(() => fixture.reset());
  afterAll(async () => app.close());

  function seedOrder(order: Record<string, unknown> = {}, payment: string | null = 'PAID') {
    sequence += 1;
    const orderId = `order-${sequence}`;
    const hour = 3_600_000;
    fixture.records.set(ROUND, {
      id: 'round-1',
      storeId: 'store-1',
      status: 'OPEN',
      schedule: {
        orderOpenAt: new Date(Date.now() - hour).toISOString(),
        orderCloseAt: new Date(Date.now() + hour).toISOString(),
      },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 1,
        orderedItemQuantity: 3,
        heldOrderCount: 0,
      },
    });
    fixture.records.set(`orders/${orderId}`, {
      id: orderId,
      orderNumber: '20261224-000007',
      schemaVersion: 2,
      saleType: 'normal',
      deliveryMethod: 'direct',
      storeId: 'store-1',
      roundId: 'round-1',
      userId: 'consumer-1',
      status: 'ACCEPTED',
      totalAmount: 57_000,
      orderItems: [
        {
          productName: '호접란',
          quantity: 2,
          selectedOptions: [{ name: '메시지 카드', value: '사랑하는 엄마에게' }],
        },
        { productName: '동양란 춘란', quantity: 1 },
      ],
      ...PRIVATE,
      ...order,
    });
    if (payment) {
      fixture.records.set(`payments/${orderId}`, {
        id: `payment-${orderId}`,
        orderId,
        storeId: 'store-1',
        userId: 'consumer-1',
        status: payment,
        amount: 57_000,
        portonePaymentId: `portone-${orderId}`,
        refundClaim: null,
        refundedAt: null,
      });
    }
    return orderId;
  }

  function patch(path: string, userId: string, role: string, body: object = {}) {
    return request(app.getHttpServer())
      .patch(`/stores/store-1/${path}`)
      .set('x-test-user', userId)
      .set('x-test-role', role)
      .send(body);
  }
  const cancelAsConsumer = (orderId: string) =>
    patch(`orders/${orderId}/cancel`, 'consumer-1', 'consumer', {
      reason: '010-1234-5678로 연락 주세요',
    });
  const hold = (orderId: string, userId: string, role: string) =>
    patch(`orders/${orderId}/delivery-hold`, userId, role, {
      deliveryHold: {
        reasonCode: 'ACCESS_UNAVAILABLE',
        reasonMessage: HOLD_MESSAGE,
        customerResponsible: false,
        nextContactAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });

  // 알림은 응답을 기다리게 하지 않으므로 남은 작업이 끝날 때까지 돌린 뒤 본다.
  async function telegramTexts(): Promise<string[]> {
    for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
    return fixture.telegram.mock.calls.map(([, init]) => JSON.parse(init.body).text as string);
  }

  function expectNoPrivateData(text: string) {
    for (const value of [
      ...Object.values(PRIVATE),
      HOLD_MESSAGE,
      '연락 주세요',
      '메시지 카드',
      '사랑하는 엄마에게',
      'consumer-1',
      'payment-order',
    ]) {
      expect(text).not.toContain(value);
    }
  }

  it('고객이 취소해 환불까지 끝나면 한 번 알리고 다시 눌러도 또 보내지 않는다', async () => {
    const orderId = seedOrder();

    await cancelAsConsumer(orderId).expect(200);
    await cancelAsConsumer(orderId).expect(200);

    const texts = await telegramTexts();
    expect(texts).toEqual([
      [
        '🟢 그린러브 · 고객 취소',
        '주문번호: 20261224-000007',
        '· 호접란 × 2',
        '· 동양란 춘란 × 1',
        '환불 금액: 57,000원',
        `주문 보기: https://seller.example.test/orders/${orderId}`,
      ].join('\n'),
    ]);
    expectNoPrivateData(texts[0]);
  });

  it('취소 버튼을 겹쳐 눌러도 한 번만 알린다', async () => {
    const orderId = seedOrder();

    await Promise.all([cancelAsConsumer(orderId), cancelAsConsumer(orderId)]);
    // 겹친 요청이 진행 중 응답을 받았더라도 마지막 재시도까지 끝난 상태에서 센다.
    await cancelAsConsumer(orderId).expect(200);

    expect(fixture.read(`orders/${orderId}`)?.status).toBe('CANCELLED');
    await expect(telegramTexts()).resolves.toHaveLength(1);
  });

  it('환불이 실패하면 고객 취소로 알리지 않고, 다시 취소해 끝나면 한 번 알린다', async () => {
    const orderId = seedOrder();
    fixture.portone.refund.mockRejectedValueOnce(new Error('PortOne 환불 실패'));

    const failed = await cancelAsConsumer(orderId);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    const cancelled = (texts: string[]) => texts.filter((text) => text.includes('고객 취소'));
    expect(cancelled(await telegramTexts())).toHaveLength(0);

    fixture.records.set(`payments/${orderId}`, {
      ...fixture.read(`payments/${orderId}`),
      refundClaim: null,
    });
    await cancelAsConsumer(orderId).expect(200);
    expect(cancelled(await telegramTexts())).toHaveLength(1);
  });

  it('결제하지 않은 주문의 취소는 알리지 않는다', async () => {
    const orderId = seedOrder({ status: 'PENDING' }, null);

    await cancelAsConsumer(orderId).expect(200);

    expect(fixture.read(`orders/${orderId}`)?.status).toBe('CANCELLED');
    await expect(telegramTexts()).resolves.toEqual([]);
  });

  it('판매자 취소·회차 취소·관리자 환불은 알리지 않는다', async () => {
    const bySeller = seedOrder();
    await patch(`orders/${bySeller}/status`, 'seller-1', 'seller', {
      status: 'CANCELLED',
      reason: '재고 부족',
    }).expect(200);

    const byRound = seedOrder();
    await fixture.roundLifecycle.cancelForRound({
      storeId: 'store-1',
      orderId: byRound,
      expectedStatus: 'ACCEPTED',
      reason: '회차 취소',
      customerNotice: 'ROUND_CANCELLED',
    });

    const byAdmin = seedOrder();
    await fixture.admin.forceRefund(byAdmin, { reason: '관리자 환불' }, 'admin-1');

    for (const orderId of [bySeller, byRound, byAdmin]) {
      expect(fixture.read(`orders/${orderId}`)?.status).toBe('CANCELLED');
      expect(fixture.read(`payments/${orderId}`)?.status).toBe('CANCELLED');
    }
    await expect(telegramTexts()).resolves.toEqual([]);
  });

  it('기사가 보류하면 사유 유형만 담아 알리고, 같은 요청을 다시 보내도 또 알리지 않는다', async () => {
    const orderId = seedOrder({ status: 'DELIVERING', driverId: 'driver-1' });

    const statuses = await Promise.all([
      hold(orderId, 'driver-1', 'driver').then((response) => response.status),
      hold(orderId, 'driver-1', 'driver').then((response) => response.status),
    ]);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    await hold(orderId, 'driver-1', 'driver').expect(403);

    const texts = await telegramTexts();
    expect(texts).toEqual([
      [
        '🟡 그린러브 · 배송 보류',
        '주문번호: 20261224-000007',
        '사유: 출입 불가',
        '· 호접란 × 2',
        '· 동양란 춘란 × 1',
        `주문 보기: https://seller.example.test/orders/${orderId}`,
      ].join('\n'),
    ]);
    expectNoPrivateData(texts[0]);
  });

  it('배송을 다시 시작한 뒤 또 보류하면 새로 알린다', async () => {
    const orderId = seedOrder({ status: 'DELIVERING', driverId: 'driver-1' });

    await hold(orderId, 'driver-1', 'driver').expect(200);
    await patch(`orders/${orderId}/status`, 'driver-1', 'driver', { status: 'DELIVERING' }).expect(
      200,
    );
    await hold(orderId, 'driver-1', 'driver').expect(200);

    await expect(telegramTexts()).resolves.toHaveLength(2);
  });

  it('판매자가 직접 한 보류는 알리지 않는다', async () => {
    const orderId = seedOrder({ status: 'PREPARING' });

    await hold(orderId, 'seller-1', 'seller').expect(200);

    expect(fixture.read(`orders/${orderId}`)?.status).toBe('DELIVERY_HELD');
    await expect(telegramTexts()).resolves.toEqual([]);
  });

  it('텔레그램이 실패하거나 응답하지 않아도 취소와 보류는 끝난다', async () => {
    fixture.telegram.mockRejectedValueOnce(new Error('network'));
    const cancelled = seedOrder();
    await cancelAsConsumer(cancelled).expect(200);
    expect(fixture.read(`orders/${cancelled}`)).toMatchObject({
      status: 'CANCELLED',
      cancellation: { status: 'COMPLETED' },
    });
    await telegramTexts();

    let release: (response: Response) => void = () => undefined;
    fixture.telegram.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    );
    const held = seedOrder({ status: 'DELIVERING', driverId: 'driver-1' });
    await hold(held, 'driver-1', 'driver').expect(200);
    expect(fixture.read(`orders/${held}`)?.status).toBe('DELIVERY_HELD');
    release(new Response('{}'));
  });
});
