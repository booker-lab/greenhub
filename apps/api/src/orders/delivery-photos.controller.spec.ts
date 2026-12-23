import 'reflect-metadata';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ForbiddenException, type INestApplication, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { DeliveryPhotoUploaderGuard } from './delivery-photo-upload.guard';
import { DeliveryPhotosController } from './delivery-photos.controller';
import { DeliveryPhotosService } from './delivery-photos.service';

const UPLOAD_PATH = '/stores/store-1/orders/order-1/delivery-photos';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
const IDEMPOTENCY_KEY = 'upload-key-0001';

describe('회차 직배송 사진 컨트롤러 계약', () => {
  it('인증 없는 업로드와 조회를 막는 JWT 가드를 컨트롤러 전체에 적용한다', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, DeliveryPhotosController) as unknown[];

    expect(guards).toContain(JwtAuthGuard);
  });

  it('업로드에만 Driver 역할·담당 기사 가드를 걸고, 조회는 서비스의 주문별 권한 판정에 맡긴다', () => {
    const upload = DeliveryPhotosController.prototype.upload;
    const readUrl = DeliveryPhotosController.prototype.createReadUrl;

    expect(Reflect.getMetadata(GUARDS_METADATA, upload)).toEqual([
      RolesGuard,
      DeliveryPhotoUploaderGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, upload)).toEqual(['driver']);
    expect(Reflect.getMetadata(GUARDS_METADATA, readUrl)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, readUrl)).toBeUndefined();
  });
});

describe('회차 직배송 사진 업로드 HTTP 경계', () => {
  let app: INestApplication;
  const deliveryPhotos = {
    assertCanUpload: jest.fn(),
    uploadAndComplete: jest.fn(),
    createReadUrl: jest.fn(),
  };
  const openUploads: Array<() => void> = [];

  beforeEach(async () => {
    deliveryPhotos.assertCanUpload.mockResolvedValue(undefined);
    deliveryPhotos.uploadAndComplete.mockResolvedValue({
      orderId: 'order-1',
      photoId: 'photo-1',
      status: 'DELIVERED',
    });
    const module = await Test.createTestingModule({
      controllers: [DeliveryPhotosController],
      providers: [
        { provide: DeliveryPhotosService, useValue: deliveryPhotos },
        RolesGuard,
        DeliveryPhotoUploaderGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    app.use(
      (
        req: { headers: Record<string, string | undefined>; user?: unknown },
        _res: unknown,
        next: () => void,
      ) => {
        const role = req.headers['x-test-role'];
        if (role) req.user = { sub: `${role}-1`, role };
        next();
      },
    );
    await app.listen(0, '127.0.0.1');
  });

  afterEach(async () => {
    for (const abort of openUploads.splice(0)) abort();
    await app.close();
    jest.clearAllMocks();
  });

  function upload(role: string) {
    return request(app.getHttpServer()).post(UPLOAD_PATH).set('x-test-role', role);
  }

  /**
   * 사진 파트를 4MB로 알리고 앞 64KB만 보낸 채 연결을 열어 둔다.
   * multer가 본문을 읽기 시작했다면 나머지를 기다리느라 응답하지 못한다.
   */
  function startPartialUpload(role: string) {
    const boundary = 'delivery-photo-boundary';
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="a.jpg"\r\n` +
        'Content-Type: image/jpeg\r\n\r\n',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const { port } = app.getHttpServer().address() as AddressInfo;
    const req = httpRequest({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: UPLOAD_PATH,
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'content-length': String(head.length + 4 * 1024 * 1024 + tail.length),
        'x-test-role': role,
      },
    });
    req.on('error', () => undefined);
    let timer: NodeJS.Timeout | undefined;
    const response = new Promise<{ status: number; body: Record<string, unknown> }>(
      (resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('본문을 다 보내기 전에는 응답이 오지 않았습니다.')),
          1500,
        );
        req.on('response', (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            clearTimeout(timer);
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : {} });
          });
        });
      },
    );
    response.catch(() => undefined);
    req.write(head);
    req.write(Buffer.alloc(64 * 1024, 0xff));
    openUploads.push(() => {
      clearTimeout(timer);
      req.destroy();
    });
    return response;
  }

  const earlyRejections: Array<[string, Error, number]> = [
    [
      '담당 기사가 아닌 주문',
      new ForbiddenException('담당 기사만 배송 사진을 처리할 수 있습니다.'),
      403,
    ],
    ['없는 주문', new NotFoundException('주문을 찾을 수 없습니다.'), 404],
  ];

  it.each(earlyRejections)(
    '%s에는 multipart 본문을 받기 전에 같은 오류로 거절한다(#907 후속)',
    async (_case, error, status) => {
      deliveryPhotos.assertCanUpload.mockRejectedValue(error);

      const early = await startPartialUpload('driver');

      expect(early.status).toBe(status);
      expect(early.body).toMatchObject({ statusCode: status, message: error.message });
      expect(deliveryPhotos.assertCanUpload).toHaveBeenCalledWith({
        storeId: 'store-1',
        orderId: 'order-1',
        requesterId: 'driver-1',
      });
      expect(deliveryPhotos.uploadAndComplete).not.toHaveBeenCalled();
    },
  );

  it('Driver의 사진 1장과 멱등 키 업로드는 서비스로 전달된다', async () => {
    const response = await upload('driver')
      .field('idempotencyKey', IDEMPOTENCY_KEY)
      .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' });

    expect(response.status).toBe(200);
    expect(deliveryPhotos.uploadAndComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-1',
        orderId: 'order-1',
        requesterId: 'driver-1',
        requesterRole: 'driver',
        idempotencyKey: IDEMPOTENCY_KEY,
        contentType: 'image/jpeg',
      }),
    );
    // 본문을 받기 전 담당 기사 확인이 먼저, 업로드 처리는 그 뒤다.
    expect(deliveryPhotos.assertCanUpload.mock.invocationCallOrder[0]).toBeLessThan(
      deliveryPhotos.uploadAndComplete.mock.invocationCallOrder[0],
    );
  });

  it('촬영 때 본 보류 표시(expectedHoldAt)를 함께 보내면 서비스로 전달하고, 보내지 않으면 싣지 않는다', async () => {
    const withHold = await upload('driver')
      .field('idempotencyKey', IDEMPOTENCY_KEY)
      .field('expectedHoldAt', 'none')
      .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' });
    expect(withHold.status).toBe(200);
    expect(deliveryPhotos.uploadAndComplete).toHaveBeenLastCalledWith(
      expect.objectContaining({ idempotencyKey: IDEMPOTENCY_KEY, expectedHoldAt: 'none' }),
    );

    const legacy = await upload('driver')
      .field('idempotencyKey', IDEMPOTENCY_KEY)
      .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' });
    expect(legacy.status).toBe(200);
    expect(deliveryPhotos.uploadAndComplete.mock.lastCall?.[0]).not.toHaveProperty(
      'expectedHoldAt',
    );
  });

  it.each([
    'consumer',
    'seller',
    'admin',
  ])('%s 역할 업로드는 multipart 파싱 전에 403으로 거절된다', async (role) => {
    const response = await upload(role)
      .field('idempotencyKey', IDEMPOTENCY_KEY)
      .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' });

    expect(response.status).toBe(403);
    expect(deliveryPhotos.uploadAndComplete).not.toHaveBeenCalled();
  });

  it.each([
    [
      '추가 텍스트 필드',
      (req: request.Test) =>
        req
          .field('idempotencyKey', IDEMPOTENCY_KEY)
          .field('extra', 'x')
          .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' }),
    ],
    [
      '보류 표시와 함께 보낸 추가 텍스트 필드',
      (req: request.Test) =>
        req
          .field('idempotencyKey', IDEMPOTENCY_KEY)
          .field('expectedHoldAt', 'none')
          .field('extra', 'x')
          .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' }),
    ],
    [
      '두 번 보낸 멱등 키',
      (req: request.Test) =>
        req
          .field('idempotencyKey', IDEMPOTENCY_KEY)
          .field('idempotencyKey', IDEMPOTENCY_KEY)
          .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' }),
    ],
    [
      '멱등 키 없음',
      (req: request.Test) =>
        req
          .field('expectedHoldAt', 'none')
          .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' }),
    ],
    [
      '중첩 필드명',
      (req: request.Test) =>
        req
          .field('idempotencyKey[a]', IDEMPOTENCY_KEY)
          .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' }),
    ],
    [
      '너무 긴 필드 값',
      (req: request.Test) =>
        req
          .field('idempotencyKey', 'k'.repeat(1024))
          .attach('photo', JPEG, { filename: 'delivery.jpg', contentType: 'image/jpeg' }),
    ],
    [
      '두 번째 파일',
      (req: request.Test) =>
        req
          .field('idempotencyKey', IDEMPOTENCY_KEY)
          .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
          .attach('photo', JPEG, { filename: 'b.jpg', contentType: 'image/jpeg' }),
    ],
  ])('Driver 업로드라도 %s가 있으면 400이고 서비스에 도달하지 않는다', async (_label, build) => {
    const response = await build(upload('driver'));

    expect(response.status).toBe(400);
    expect(deliveryPhotos.uploadAndComplete).not.toHaveBeenCalled();
  });

  it('사진 크기 한도를 넘으면 413이고 서비스에 도달하지 않는다', async () => {
    const response = await upload('driver')
      .field('idempotencyKey', IDEMPOTENCY_KEY)
      .attach('photo', Buffer.alloc(5 * 1024 * 1024 + 1, 0xff), {
        filename: 'delivery.jpg',
        contentType: 'image/jpeg',
      });

    expect(response.status).toBe(413);
    expect(deliveryPhotos.uploadAndComplete).not.toHaveBeenCalled();
  });
});
