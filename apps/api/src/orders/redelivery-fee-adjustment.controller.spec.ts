// 재배송비 고치기·받지 않기·다시 요청의 권한과 본문 검사를 HTTP 경계에서 확인한다(실제 JWT·역할 가드·검증 파이프).
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { createInMemoryFirestore } from '../../test/helpers/in-memory-firestore';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { sanitizedValidationPipeOptions } from '../common/validation/sanitized-validation';
import { FirestoreService } from '../firestore/firestore.service';
import { RedeliveryFeeAdjustmentController } from './redelivery-fee-adjustment.controller';
import { RedeliveryFeeAdjustmentService } from './redelivery-fee-adjustment.service';

const JWT_SECRET = 'redelivery-fee-test-secret';
const HELD_AT = '2027-01-26T00:00:00.000Z';
const ACTORS = {
  admin: { sub: 'admin-1', role: 'admin', storeId: null },
  seller: { sub: 'seller-1', role: 'seller', storeId: 'store-1' },
  otherSeller: { sub: 'seller-2', role: 'seller', storeId: 'store-2' },
  consumer: { sub: 'consumer-1', role: 'consumer', storeId: null },
  driver: { sub: 'driver-1', role: 'driver', storeId: null },
} as const;
type Actor = keyof typeof ACTORS;

const BASE = '/stores/store-1/orders/order-1/redelivery-fee';
const COMMANDS = [
  ['patch', BASE, { heldAt: HELD_AT, amount: 3000 }, 'changeAmount'],
  ['post', `${BASE}/waive`, { heldAt: HELD_AT }, 'waive'],
  ['post', `${BASE}/request`, { heldAt: HELD_AT }, 'requestPayment'],
] as const;

describe('재배송비 바꾸기 API', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  const fees = {
    changeAmount: jest.fn().mockResolvedValue({ ok: true }),
    waive: jest.fn().mockResolvedValue({ ok: true }),
    requestPayment: jest.fn().mockResolvedValue({ ok: true }),
  };

  beforeAll(async () => {
    const { firestore } = createInMemoryFirestore({
      ...Object.fromEntries(
        Object.values(ACTORS).map((actor) => [
          `users/${actor.sub}`,
          { role: actor.role, storeId: actor.storeId, driverApproved: actor.role === 'driver' },
        ]),
      ),
      'stores/store-1': { ownerId: 'seller-1' },
      'stores/store-2': { ownerId: 'seller-2' },
    });
    const module = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: JWT_SECRET })],
      controllers: [RedeliveryFeeAdjustmentController],
      providers: [
        { provide: RedeliveryFeeAdjustmentService, useValue: fees },
        { provide: FirestoreService, useValue: firestore },
        { provide: ConfigService, useValue: new ConfigService({ JWT_SECRET }) },
        JwtAuthGuard,
        RolesGuard,
        JwtStrategy,
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe(sanitizedValidationPipeOptions()));
    jwt = app.get(JwtService);
    await app.init();
  });

  afterAll(() => app.close());
  beforeEach(() => jest.clearAllMocks());

  function send(method: 'patch' | 'post', path: string, body: object, actor?: Actor) {
    const test = request(app.getHttpServer())[method](path).send(body);
    return actor ? test.set('Authorization', `Bearer ${jwt.sign({ ...ACTORS[actor] })}`) : test;
  }

  describe.each(COMMANDS)('%s %s', (method, path, body, handler) => {
    it.each(['seller', 'admin'] as const)('%s는 할 수 있다', async (actor) => {
      await send(method, path, body, actor).expect(200);
      expect(fees[handler]).toHaveBeenCalledWith({
        storeId: 'store-1',
        orderId: 'order-1',
        actorId: ACTORS[actor].sub,
        ...body,
      });
    });

    it.each([
      ['otherSeller', 403],
      ['consumer', 403],
      ['driver', 403],
      [undefined, 401],
    ] as const)('%s는 할 수 없다(%i)', async (actor, status) => {
      await send(method, path, body, actor).expect(status);
      expect(fees[handler]).not.toHaveBeenCalled();
    });

    it('보던 보류를 적지 않으면 거절한다', async () => {
      await send(method, path, { ...body, heldAt: undefined }, 'seller').expect(400);
      expect(fees[handler]).not.toHaveBeenCalled();
    });
  });

  it.each([0, -1, 10_001, 1500.5, '3000', null])('금액 %p은 쉬운 안내로 거절한다', async (amount) => {
    const response = await send('patch', BASE, { heldAt: HELD_AT, amount }, 'seller').expect(400);
    expect(new Set(response.body.message)).toEqual(
      new Set(['재배송비는 1원부터 10,000원까지 정할 수 있어요.']),
    );
    expect(fees.changeAmount).not.toHaveBeenCalled();
  });
});
