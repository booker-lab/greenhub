import { INestApplication, type Type } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AdminService } from './../src/admin/admin.service';
import { AppModule } from './../src/app.module';
import { AppService } from './../src/app.service';
import { PATH_ID_NOT_FOUND_MESSAGE } from './../src/common/guards/path-id.guard';
import { RETRYABLE_FIRESTORE_MESSAGE } from './../src/common/filters/firestore-retryable-error.filter';
import { NotificationsService } from './../src/notifications/notifications.service';
import { OpsAlertService } from './../src/ops-alerts/ops-alert.service';
import { MorningDeliveryNoticeService } from './../src/ops-watch/morning-delivery-notice.service';
import { OpsWatchService } from './../src/ops-watch/ops-watch.service';
import { OrderNoticeDispatcher } from './../src/orders/order-notice-dispatcher';
import { OrdersLifecycleService } from './../src/orders/orders-lifecycle.service';
import { PostDeliveryRefundService } from './../src/orders/post-delivery-refund.service';
import { RoundOrderCreateService } from './../src/orders/round-order-create.service';
import { RoundOrderLifecycleService } from './../src/orders/round-order-lifecycle.service';
import { RoundWriteQueueService } from './../src/orders/round-write-queue.service';
import { PaymentFinalizationService } from './../src/payments/payment-finalization.service';
import { PaymentsService } from './../src/payments/payments.service';
import { SettlementsService } from './../src/settlements/settlements.service';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('프로세스 확인 경로는 저장소와 상관없이 200이다', () => {
    return request(app.getHttpServer()).get('/health/live').expect(200).expect({ status: 'ok' });
  });

  it('주문·결제·관리자·아침 발송이 같은 알림 디스패처를 쓰고, 정기 작업에 운영 알림이 연결된다', () => {
    const dispatcher = app.get(OrderNoticeDispatcher, { strict: false });
    const noticesOf = (type: Type<object>, field: string) =>
      app.get<object, Record<string, unknown>>(type, { strict: false })[field];
    for (const type of [
      PaymentFinalizationService,
      RoundOrderLifecycleService,
      PostDeliveryRefundService,
      AdminService,
    ]) {
      expect(noticesOf(type, 'notices')).toBe(dispatcher);
    }
    expect(noticesOf(OrdersLifecycleService, 'noticeDispatcher')).toBe(dispatcher);
    expect(noticesOf(MorningDeliveryNoticeService, 'dispatcher')).toBe(dispatcher);

    const alerts = app.get(OpsAlertService, { strict: false });
    for (const type of [PaymentsService, NotificationsService, SettlementsService, OpsWatchService]) {
      expect(noticesOf(type, '__jobFailureOpsAlerts')).toBe(alerts);
    }
  });

  it('주문 만들기·결제 확정·취소가 같은 회차 쓰기 줄을 쓴다', () => {
    const queue = app.get(RoundWriteQueueService, { strict: false });
    for (const type of [
      RoundOrderCreateService,
      PaymentFinalizationService,
      RoundOrderLifecycleService,
    ]) {
      expect(app.get<object, { queue?: unknown }>(type, { strict: false }).queue).toBe(queue);
    }
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer()).get('/').expect(200).expect('Hello World!');
  });

  it.each([
    '/products/a%2Fb',
    '/products/a%2Fb/reviews',
    '/products/a%2Fb/option-availability',
    '/stores/a%2Fb/public-profile',
    '/stores/store-1/sale-rounds/public/a%2Fb',
    '/varieties/a%2Fb',
    '/orders/a%2Fb',
  ])('문서 ID가 될 수 없는 경로는 404다: %s', async (path) => {
    const res = await request(app.getHttpServer()).get(path).expect(404);
    expect(res.body).toMatchObject({ message: PATH_ID_NOT_FOUND_MESSAGE });
  });
});

describe('일시적인 Firestore 실패 응답 (e2e)', () => {
  let app: INestApplication<App>;

  async function startWith(error: Error) {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AppService)
      .useValue({
        getHello: () => {
          throw error;
        },
      })
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
  }

  afterEach(async () => {
    await app?.close();
  });

  it('트랜잭션 경합(ABORTED)은 503과 다시 시도 안내로 응답한다', async () => {
    await startWith(
      Object.assign(new Error('10 ABORTED: Too much contention on these documents.'), {
        code: 10,
      }),
    );

    const res = await request(app.getHttpServer()).get('/').expect(503);
    expect(res.body).toEqual({
      statusCode: 503,
      error: 'Service Unavailable',
      message: RETRYABLE_FIRESTORE_MESSAGE,
      retryable: true,
    });
  });

  it('그 밖의 예상치 못한 오류는 기존처럼 500으로 응답한다', async () => {
    await startWith(new Error('unexpected'));

    const res = await request(app.getHttpServer()).get('/').expect(500);
    expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' });
  });
});
