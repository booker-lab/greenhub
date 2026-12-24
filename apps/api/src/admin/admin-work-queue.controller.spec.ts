import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { TimestampInterceptor } from '../common/interceptors/timestamp.interceptor';
import { createQueryFirestore, timestamp } from '../common/testing/query-firestore';
import { sanitizedValidationPipeOptions } from '../common/validation/sanitized-validation';
import { FirestoreService } from '../firestore/firestore.service';
import { OperationsService } from '../operations/operations.service';
import { AdminOrderSearchService } from './admin-order-search.service';
import { AdminWorkQueueController } from './admin-work-queue.controller';
import { AdminWorkQueueService } from './admin-work-queue.service';

const JWT_SECRET = 'admin-work-queue-test-secret';

// 실제 컨트롤러·가드·JWT 전략·서비스를 HTTP로 구동한다. 저장소에는 쓰기 메서드가 없다.
describe('어드민 처리할 일·주문 검색 HTTP 경계', () => {
  let app: INestApplication<App>;
  let memory: ReturnType<typeof createQueryFirestore>;
  let jwt: JwtService;

  beforeEach(async () => {
    memory = createQueryFirestore({
      'users/admin-1': { id: 'admin-1', role: 'admin' },
      'users/seller-1': { id: 'seller-1', role: 'seller', storeId: 'store-1' },
      'users/driver-1': { id: 'driver-1', role: 'driver', driverApproved: true },
      'users/consumer-1': { id: 'consumer-1', role: 'consumer' },
      'stores/store-1': { name: '디어 오키드', ownerId: 'seller-1' },
      'orders/order-1': {
        storeId: 'store-1',
        orderNumber: '20261224-000001',
        status: 'DELIVERY_HELD',
        totalAmount: 30_000,
        buyerName: '김난초',
        buyerPhone: '010-1234-5678',
        deliveryPhone: '010-1234-5678',
        deliveryAddress: { address: '비밀시 비밀로 1' },
        deliveryHold: { heldAt: '2026-12-24T00:00:00.000Z', reasonMessage: '비밀 사유' },
        createdAt: timestamp('2026-12-23T00:00:00.000Z'),
      },
    });
    const module = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({ secret: JWT_SECRET }),
      ],
      controllers: [AdminWorkQueueController],
      providers: [
        AdminWorkQueueService,
        AdminOrderSearchService,
        JwtAuthGuard,
        RolesGuard,
        JwtStrategy,
        { provide: FirestoreService, useValue: memory.firestore },
        {
          provide: OperationsService,
          useValue: new OperationsService(memory.firestore as never, {} as never, {} as never),
        },
        {
          provide: ConfigService,
          useValue: { get: () => JWT_SECRET, getOrThrow: () => JWT_SECRET },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe(sanitizedValidationPipeOptions()));
    app.useGlobalInterceptors(new TimestampInterceptor());
    await app.init();
    jwt = module.get(JwtService);
  });

  afterEach(async () => {
    await app?.close();
  });

  const token = (role: string) =>
    `Bearer ${jwt.sign({ sub: `${role}-1`, role, storeId: null, type: 'access' })}`;
  const queue = () => request(app.getHttpServer()).get('/admin/work-queue');
  const search = (body: object = { query: '5678' }) =>
    request(app.getHttpServer()).post('/admin/orders/search').send(body);

  it('로그인하지 않으면 401이고 업무 문서를 읽지 않는다', async () => {
    await queue().expect(401);
    await search().expect(401);
    expect(memory.queries).toEqual([]);
  });

  it.each(['consumer', 'seller', 'driver'])(
    '%s는 403이고 업무 문서를 읽지 않는다',
    async (role) => {
      await queue().set('Authorization', token(role)).expect(403);
      await search().set('Authorization', token(role)).expect(403);
      expect(memory.queries).toEqual([]);
    },
  );

  it('관리자는 두 조회를 200으로 받고 전화·주소·사유는 받지 않는다', async () => {
    const work = await queue().set('Authorization', token('admin')).expect(200);
    expect(work.body.heldOrders).toMatchObject({
      status: 'ok',
      count: 1,
      items: [{ orderId: 'order-1', storeName: '디어 오키드' }],
    });
    expect(work.text).not.toMatch(/010-|비밀|김난초/);

    const found = await search().set('Authorization', token('admin')).expect(200);
    expect(found.body).toMatchObject({
      orders: [{ id: 'order-1', buyerName: '김난초', createdAt: '2026-12-23T00:00:00.000Z' }],
      searchedCount: 1,
      truncated: false,
    });
    expect(found.text).not.toMatch(/010-|5678|비밀/);
  });

  it.each([
    ['검색어 없음', {}],
    ['공백만', { query: '   ' }],
    ['한 글자', { query: ' 김 ' }],
    ['너무 긴 검색어', { query: '가'.repeat(51) }],
    ['문자열이 아님', { query: 5678 }],
    ['모르는 칸', { query: '5678', phone: '010-1234-5678' }],
  ])('잘못된 본문은 400이고 적은 값을 되돌려 주지 않는다: %s', async (_name, body) => {
    const response = await search(body).set('Authorization', token('admin')).expect(400);
    expect(response.text).not.toMatch(/5678|가가/);
    expect(memory.queries).toEqual([]);
  });

  it('주소의 검색어는 받지 않는다(GET 없음)', async () => {
    await request(app.getHttpServer())
      .get('/admin/orders/search?query=5678')
      .set('Authorization', token('admin'))
      .expect(404);
  });
});
