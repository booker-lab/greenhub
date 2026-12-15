import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { StorageService } from './storage.service';

type OrderData = Record<string, unknown>;

function contentSha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function makeService(order: OrderData | null = null) {
  let storedMetadata: Record<string, unknown> | null = null;
  const save = jest.fn(async (_content: Buffer, options: { metadata: Record<string, unknown> }) => {
    if (storedMetadata) {
      const error = new Error('생성 조건 불일치') as Error & { code: number };
      error.code = 412;
      throw error;
    }
    storedMetadata = options.metadata;
  });
  const getMetadata = jest.fn(async () => {
    if (!storedMetadata) {
      const error = new Error('객체 없음') as Error & { code: number };
      error.code = 404;
      throw error;
    }
    return [storedMetadata];
  });
  const getSignedUrl = jest.fn().mockResolvedValue(['https://signed.example.invalid/redacted']);
  const deleteFile = jest.fn().mockResolvedValue(undefined);
  const file = jest.fn(() => ({
    save,
    getMetadata,
    getSignedUrl,
    delete: deleteFile,
  }));
  const bucket = { file };
  const app = {
    storage: () => ({
      bucket: () => bucket,
    }),
  };
  const firestore = {
    doc: jest.fn(() => ({
      get: jest.fn().mockResolvedValue({
        exists: order !== null,
        data: () => order ?? undefined,
      }),
    })),
  };
  const service = new StorageService(app as never, firestore as never);

  return {
    deleteFile,
    file,
    firestore,
    getMetadata,
    getSignedUrl,
    getStoredMetadata: () => storedMetadata,
    save,
    service,
  };
}

describe('배송 사진 Storage 계약', () => {
  it('담당 기사가 배송 사진을 서버에서 비공개 경로로 업로드한다', async () => {
    const { file, save, service } = makeService({
      storeId: 'store-safe',
      userId: 'consumer-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const content = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);

    const result = await service.uploadDeliveryPhoto({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver',
      content,
      contentType: 'image/jpeg',
    });

    expect(file).toHaveBeenCalledWith('deliveryPhotos/order-safe/photo-safe.jpg');
    expect(save).toHaveBeenCalledWith(content, {
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: {
        contentType: 'image/jpeg',
        cacheControl: 'private, max-age=0, no-store',
        metadata: {
          contentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        },
      },
      validation: 'crc32c',
    });
    expect(result).toEqual({
      orderId: 'order-safe',
      photoId: 'photo-safe',
      path: 'deliveryPhotos/order-safe/photo-safe.jpg',
      created: true,
    });
  });

  it('위치 정보가 담긴 EXIF 세그먼트를 제거한 바이트와 그 해시로 저장한다', async () => {
    const { save, service } = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const exif = Buffer.from('Exif\0\0GPSLatitude=37.5664', 'latin1');
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, exif.length + 2]), exif]);
    const clean = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const content = Buffer.concat([clean.subarray(0, 6), app1, clean.subarray(6)]);

    await service.uploadDeliveryPhoto({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver',
      content,
      contentType: 'image/jpeg',
    });

    const [saved, options] = save.mock.calls[0];
    expect(saved).toEqual(clean);
    expect(options.metadata).toEqual(
      expect.objectContaining({ metadata: { contentSha256: contentSha256(clean) } }),
    );
  });

  it('같은 사진 ID와 같은 JPEG 재시도는 기존 객체를 바꾸지 않고 멱등 성공한다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const content = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x01, 0xff, 0xd9]);
    const input = {
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver' as const,
      content,
      contentType: 'image/jpeg' as const,
    };

    const first = await context.service.uploadDeliveryPhoto(input);
    const metadataAfterFirst = context.getStoredMetadata();
    const retried = await context.service.uploadDeliveryPhoto(input);

    expect(first.created).toBe(true);
    expect(retried.created).toBe(false);
    expect(context.getStoredMetadata()).toBe(metadataAfterFirst);
    expect(context.getMetadata).toHaveBeenCalledTimes(1);
  });

  it('같은 사진 ID와 다른 JPEG 재시도는 원본을 유지하고 충돌한다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const base = {
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver' as const,
      contentType: 'image/jpeg' as const,
    };

    await context.service.uploadDeliveryPhoto({
      ...base,
      content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x01, 0xff, 0xd9]),
    });
    const metadataAfterFirst = context.getStoredMetadata();

    await expect(
      context.service.uploadDeliveryPhoto({
        ...base,
        content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x02, 0xff, 0xd9]),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(context.getStoredMetadata()).toBe(metadataAfterFirst);
  });

  it('배송 사진 크기 제한을 초과하면 주문 조회와 객체 저장 전에 거부한다', async () => {
    const { firestore, save, service } = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
    });

    await expect(
      service.uploadDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'driver-safe',
        requesterRole: 'driver',
        content: Buffer.alloc(5 * 1024 * 1024 + 1),
        contentType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(firestore.doc).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('JPEG 시그니처가 없으면 image/jpeg 선언이어도 저장하지 않는다', async () => {
    const { save, service } = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
    });

    await expect(
      service.uploadDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'driver-safe',
        requesterRole: 'driver',
        content: Buffer.from('실제 형식은 JPEG가 아님'),
        contentType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });

  it('JPEG 시작 시그니처만 위장하고 종료 시그니처가 없으면 저장하지 않는다', async () => {
    const { save, service } = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
    });

    await expect(
      service.uploadDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'driver-safe',
        requesterRole: 'driver',
        content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x00, 0x00]),
        contentType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
  });

  it('주문 권한이 없는 요청은 업로드와 서명 URL 발급 전에 거부한다', async () => {
    const { file, service } = makeService({
      storeId: 'store-safe',
      userId: 'consumer-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: ['photo-safe'],
    });

    await expect(
      service.uploadDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'other-driver',
        requesterRole: 'driver',
        content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]),
        contentType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.createDeliveryPhotoReadUrl({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'other-consumer',
        requesterRole: 'consumer',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(file).not.toHaveBeenCalled();
  });

  it('권한 있는 주문자에게 15분짜리 읽기 전용 서명 URL을 발급한다', async () => {
    const { getSignedUrl, service } = makeService({
      storeId: 'store-safe',
      userId: 'consumer-safe',
      driverId: 'driver-safe',
      deliveryPhotoIds: ['photo-safe'],
    });
    const now = new Date('2026-07-17T03:00:00.000Z');

    const result = await service.createDeliveryPhotoReadUrl({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'consumer-safe',
      requesterRole: 'consumer',
      now,
    });

    expect(getSignedUrl).toHaveBeenCalledWith({
      action: 'read',
      expires: new Date('2026-07-17T03:15:00.000Z'),
      version: 'v4',
    });
    expect(result).toEqual({
      url: 'https://signed.example.invalid/redacted',
      expiresAt: '2026-07-17T03:15:00.000Z',
    });
  });

  it('보관 서비스가 사용할 삭제 어댑터는 전달받은 비공개 경로의 객체만 삭제한다', async () => {
    const { deleteFile, file, service } = makeService();

    await service.deleteObject('deliveryPhotos/order-safe/photo-safe.jpg');

    expect(file).toHaveBeenCalledWith('deliveryPhotos/order-safe/photo-safe.jpg');
    expect(deleteFile).toHaveBeenCalledWith({ ignoreNotFound: true });
  });

  it('주문이 없거나 다른 스토어 주문이면 객체 접근 전에 숨긴다', async () => {
    const missing = makeService(null);
    const otherStore = makeService({ storeId: 'other-store', userId: 'consumer-safe' });

    await expect(
      missing.service.createDeliveryPhotoReadUrl({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'consumer-safe',
        requesterRole: 'consumer',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      otherStore.service.createDeliveryPhotoReadUrl({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'consumer-safe',
        requesterRole: 'consumer',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(missing.file).not.toHaveBeenCalled();
    expect(otherStore.file).not.toHaveBeenCalled();
  });

  it('회차 직배송·담당 기사·배송 중 상태가 아니면 업로드하지 않는다', async () => {
    const cases = [
      {
        storeId: 'store-safe',
        driverId: 'driver-safe',
        deliveryMethod: 'direct',
        status: 'DELIVERING',
      },
      {
        storeId: 'store-safe',
        driverId: 'driver-safe',
        schemaVersion: 2,
        roundId: 'round-safe',
        deliveryMethod: 'hub',
        status: 'DELIVERING',
      },
      {
        storeId: 'store-safe',
        driverId: 'driver-safe',
        schemaVersion: 2,
        roundId: 'round-safe',
        deliveryMethod: 'direct',
        status: 'PREPARING',
      },
    ];

    for (const order of cases) {
      const { save, service } = makeService(order);
      await expect(
        service.uploadDeliveryPhoto({
          storeId: 'store-safe',
          orderId: 'order-safe',
          photoId: 'photo-safe',
          requesterId: 'driver-safe',
          requesterRole: 'driver',
          content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]),
          contentType: 'image/jpeg',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(save).not.toHaveBeenCalled();
    }
  });

  it('완료(DELIVERED·REVIEWED) 주문은 이미 연결된 같은 사진 ID 재전송만 받고 다른 사진 ID는 막는다', async () => {
    const content = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
    const input = {
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver' as const,
      content,
      contentType: 'image/jpeg' as const,
    };
    for (const status of ['DELIVERED', 'REVIEWED']) {
      const order = {
        storeId: 'store-safe',
        driverId: 'driver-safe',
        schemaVersion: 2,
        roundId: 'round-safe',
        deliveryMethod: 'direct',
        status,
        deliveryPhotoIds: ['photo-safe'],
      };
      const attached = makeService(order);
      await expect(attached.service.uploadDeliveryPhoto(input)).resolves.toMatchObject({
        photoId: 'photo-safe',
      });

      const other = makeService(order);
      await expect(
        other.service.uploadDeliveryPhoto({ ...input, photoId: 'photo-other' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(other.save).not.toHaveBeenCalled();

      const unattached = makeService({ ...order, deliveryPhotoIds: [] });
      await expect(unattached.service.uploadDeliveryPhoto(input)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(unattached.save).not.toHaveBeenCalled();
    }
  });

  it('주문에 연결되지 않은 사진 ID는 권한이 있어도 서명 URL을 발급하지 않는다', async () => {
    const { file, service } = makeService({
      storeId: 'store-safe',
      userId: 'consumer-safe',
      deliveryPhotoIds: ['photo-other'],
    });

    await expect(
      service.createDeliveryPhotoReadUrl({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        requesterId: 'consumer-safe',
        requesterRole: 'consumer',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(file).not.toHaveBeenCalled();
  });

  it('Storage 객체가 없고 주문에도 연결되지 않았으면 재조정 결과를 CLEAN으로 판정한다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      deliveryPhotoIds: [],
      status: 'DELIVERING',
    });

    await expect(
      context.service.reconcileDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        contentSha256: contentSha256(Buffer.from('photo-safe')),
      }),
    ).resolves.toMatchObject({
      state: 'CLEAN',
      objectExists: false,
      attached: false,
      orderStatus: 'DELIVERING',
    });
  });

  it('객체 읽기가 불확실하면 주문 상태를 함께 보존하고 OUTCOME_UNKNOWN으로 남긴다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      deliveryPhotoIds: [],
      status: 'DELIVERING',
    });
    const error = new Error('Storage 메타데이터 응답 유실') as Error & { code: number };
    error.code = 503;
    context.getMetadata.mockRejectedValueOnce(error);

    await expect(
      context.service.reconcileDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        contentSha256: contentSha256(Buffer.from('photo-safe')),
      }),
    ).resolves.toMatchObject({
      state: 'OUTCOME_UNKNOWN',
      objectExists: null,
      attached: false,
      orderStatus: 'DELIVERING',
    });
  });

  it('동일 콘텐츠의 미연결 객체는 무조건 삭제하지 않고 CLEANUP_PENDING으로 보존한다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const content = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x01, 0xff, 0xd9]);
    await context.service.uploadDeliveryPhoto({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver',
      content,
      contentType: 'image/jpeg',
    });

    await expect(
      context.service.reconcileDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        contentSha256: contentSha256(content),
      }),
    ).resolves.toMatchObject({
      state: 'CLEANUP_PENDING',
      objectExists: true,
      attached: false,
      observedContentSha256: contentSha256(content),
    });
    expect(context.deleteFile).not.toHaveBeenCalled();
  });

  it('동일 콘텐츠 객체와 사진 연결이 모두 있으면 ATTACHED로 판정한다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: ['photo-safe'],
    });
    const content = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x02, 0xff, 0xd9]);
    await context.service.uploadDeliveryPhoto({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver',
      content,
      contentType: 'image/jpeg',
    });

    await expect(
      context.service.reconcileDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        contentSha256: contentSha256(content),
      }),
    ).resolves.toMatchObject({
      state: 'ATTACHED',
      objectExists: true,
      attached: true,
    });
  });

  it('동일 경로의 다른 콘텐츠는 CONFLICT로 보존하고 삭제하지 않는다', async () => {
    const context = makeService({
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const stored = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x03, 0xff, 0xd9]);
    const requested = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x03, 0x04, 0xff, 0xd9]);
    await context.service.uploadDeliveryPhoto({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'driver-safe',
      requesterRole: 'driver',
      content: stored,
      contentType: 'image/jpeg',
    });

    await expect(
      context.service.reconcileDeliveryPhoto({
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId: 'photo-safe',
        contentSha256: contentSha256(requested),
      }),
    ).resolves.toMatchObject({
      state: 'CONFLICT',
      objectExists: true,
      attached: false,
      observedContentSha256: contentSha256(stored),
    });
    expect(context.deleteFile).not.toHaveBeenCalled();
  });
});

describe('후기 사진 Storage 계약', () => {
  const PATH = 'reviewPhotos/order-1_product-1/0b6c7a3e-4b1f-4c43-9d43-1d5f2b0c9a11.jpg';

  it('비공개 JPEG로 새로 만들고, 같은 경로를 덮어쓰지 않는다', async () => {
    const { file, save, service } = makeService();
    await service.saveReviewPhoto(PATH, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    expect(file).toHaveBeenCalledWith(PATH);
    expect(save).toHaveBeenCalledWith(
      expect.any(Buffer),
      expect.objectContaining({
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: expect.objectContaining({
          contentType: 'image/jpeg',
          cacheControl: 'private, max-age=0, no-store',
        }),
      }),
    );
  });

  it('읽기는 한 시간짜리 서명 URL만 만든다', async () => {
    const { getSignedUrl, service } = makeService();
    const now = new Date('2026-10-18T00:00:00.000Z');
    await service.createReviewPhotoReadUrl(PATH, now);
    expect(getSignedUrl).toHaveBeenCalledWith({
      version: 'v4',
      action: 'read',
      expires: new Date('2026-10-18T01:00:00.000Z'),
    });
  });

  it.each([
    'deliveryPhotos/order-1/photo.jpg',
    'reviewPhotos/../users/photo.jpg',
    'reviewPhotos/order-1_product-1/photo.png',
    'reviewPhotos/order-1_product-1/nested/photo.jpg',
  ])('후기 사진 경로가 아니면(%s) 저장·읽기·삭제를 거부한다', async (path) => {
    const { save, getSignedUrl, deleteFile, service } = makeService();
    await expect(service.saveReviewPhoto(path, Buffer.from([0xff]))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.createReviewPhotoReadUrl(path)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.deleteReviewPhoto(path)).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    expect(getSignedUrl).not.toHaveBeenCalled();
    expect(deleteFile).not.toHaveBeenCalled();
  });
});

describe('거점(legacy) 배송 사진 서명 URL', () => {
  it('거점 사진 경로는 15분짜리 서명 URL만 만든다', async () => {
    const { file, getSignedUrl, service } = makeService();
    const now = new Date('2026-12-06T00:00:00.000Z');
    await expect(
      service.createLegacyDeliveryPhotoReadUrl('deliveryPhotos/order-1_1760000000000.jpg', now),
    ).resolves.toBe('https://signed.example.invalid/redacted');
    expect(file).toHaveBeenCalledWith('deliveryPhotos/order-1_1760000000000.jpg');
    expect(getSignedUrl).toHaveBeenCalledWith({
      version: 'v4',
      action: 'read',
      expires: new Date('2026-12-06T00:15:00.000Z'),
    });
  });

  it.each([
    'deliveryPhotos/order-1/photo-1.jpg',
    'deliveryPhotos/../reviewPhotos/x_1.jpg',
    'deliveryPhotos/order-1_1760000000000.png',
    'reviewPhotos/order-1_1760000000000.jpg',
  ])('거점 사진 경로가 아니면(%s) 서명 URL을 만들지 않는다', async (path) => {
    const { getSignedUrl, service } = makeService();
    await expect(service.createLegacyDeliveryPhotoReadUrl(path)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(getSignedUrl).not.toHaveBeenCalled();
  });
});
