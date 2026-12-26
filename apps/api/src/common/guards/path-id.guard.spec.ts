import { Controller, Get, type INestApplication, Module, Param, UseGuards } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Firestore } from 'firebase-admin/firestore';
import request from 'supertest';
import { CalendarDatePipe } from '../../products/validators/calendar-date';
import { FirestoreRetryableErrorFilter } from '../filters/firestore-retryable-error.filter';
import { isDocumentIdParam, PATH_ID_NOT_FOUND_MESSAGE, PathIdGuard } from './path-id.guard';

// 문서 경로를 만들기만 하고 네트워크로 나가지 않는다.
const firestore = new Firestore({ projectId: 'demo-path-id' });
const routeGuard = {
  canActivate: jest.fn((context: { switchToHttp(): any }) => {
    firestore.doc(`products/${context.switchToHttp().getRequest().params.productId}`);
    return true;
  }),
};

@Controller()
class SampleController {
  @Get('products/:productId')
  product(@Param('productId') productId: string) {
    return { path: firestore.doc(`products/${productId}`).path };
  }

  @Get('guarded/:productId')
  @UseGuards(routeGuard)
  guarded() {
    return { ok: true };
  }

  @Get('reviews/:reviewId')
  review(@Param('reviewId') reviewId: string) {
    return { path: firestore.doc(`reviews/${reviewId}`).path };
  }

  @Get('daily-caps/:date')
  dailyCap(@Param('date', new CalendarDatePipe()) date: string) {
    return { date };
  }

  @Get('health')
  health() {
    return { ok: true };
  }
}

@Module({
  controllers: [SampleController],
  providers: [{ provide: APP_GUARD, useClass: PathIdGuard }],
})
class SampleModule {}

describe('경로 ID 형식 확인', () => {
  let app: INestApplication;
  const alert = { enabled: true, send: jest.fn().mockResolvedValue(undefined) };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [SampleModule] }).compile();
    app = module.createNestApplication({ logger: false });
    const filter = new FirestoreRetryableErrorFilter(alert as never);
    (filter as unknown as { applicationRef: unknown }).applicationRef = app.getHttpAdapter();
    app.useGlobalFilters(filter);
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());
  afterAll(() => app.close());

  it.each([
    ['경로 구분자', '/products/a%2Fb'],
    ['경로 구분자 여러 개', '/products/a%2Fb%2Fc'],
    ['점 하나', '/products/%2E%2E%2Fa'],
    ['공백', '/products/%20'],
    ['한글', `/products/${encodeURIComponent('난초')}`],
    ['Firestore 예약 이름', '/products/__id__'],
    ['128자 초과', `/products/${'a'.repeat(129)}`],
    ['컨트롤러 가드가 먼저 ID를 읽는 경로', '/guarded/a%2Fb'],
    ['후기 ID의 경로 구분자', '/reviews/a%2Fb'],
  ])('%s: 404로 답하고 운영 알림을 보내지 않는다', async (_name, url) => {
    const response = await request(app.getHttpServer()).get(url).expect(404);

    expect(response.body).toMatchObject({ statusCode: 404, message: PATH_ID_NOT_FOUND_MESSAGE });
    expect(routeGuard.canActivate).not.toHaveBeenCalled();
    expect(alert.send).not.toHaveBeenCalled();
  });

  it('해석할 수 없는 퍼센트 표기는 400이고 운영 알림을 보내지 않는다', async () => {
    await request(app.getHttpServer()).get('/products/%E0%A4%A').expect(400);
    expect(alert.send).not.toHaveBeenCalled();
  });

  it('올바른 ID와 ID가 없는 경로는 그대로 처리한다', async () => {
    await request(app.getHttpServer())
      .get('/products/product-1')
      .expect(200, { path: 'products/product-1' });
    await request(app.getHttpServer()).get('/guarded/product-1').expect(200, { ok: true });
    await request(app.getHttpServer()).get('/health').expect(200, { ok: true });
  });

  it('날짜 칸은 날짜 검사가 그대로 400으로 답한다', async () => {
    await request(app.getHttpServer()).get('/daily-caps/2027-01-26').expect(200);
    await request(app.getHttpServer()).get('/daily-caps/2027%2F01%2F26').expect(400);
  });

  it.each([
    ['Firestore 자동 ID', 'productId', 'Zk3v9QpLx0aBcDeFgHiJ'],
    ['UUID', 'storeId', '80189070-2c3d-45f2-bc11-68a870b13951'],
    ['회차 주문 해시', 'orderId', 'a'.repeat(64)],
    ['운영 기록 해시', 'issueId', '0123456789abcdef0123456789abcdef'],
    ['품종 시드', 'id', 'phala-golden-butterfly'],
    ['시험 데이터 시드', 'productId', 'e2e-normal-product-001'],
    ['초대 토큰', 'token', '0123456789ABCDEF'],
    ['재배송비 결제', 'paymentId', 'order-charge-0123456789abcdef'],
    ['정해진 시각 작업', 'jobName', 'retention-purge'],
    ['주문 ID와 상품 ID를 이은 후기', 'reviewId', `${'a'.repeat(128)}_${'b'.repeat(128)}`],
  ])('실제로 쓰는 ID(%s)는 막지 않는다', (_name, param, value) => {
    expect(isDocumentIdParam(param, value)).toBe(true);
  });
});
