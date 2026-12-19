import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryPhotosService } from './delivery-photos.service';

type Data = Record<string, any>;

function makeService(initialOrder: Data) {
  let order = { ...initialOrder };
  const storedPaths = new Set<string>();
  const update = jest.fn((_: unknown, changes: Data) => {
    order = { ...order, ...changes };
  });
  const transaction = {
    get: jest.fn(async () => ({
      exists: true,
      data: () => ({ ...order }),
    })),
    update,
  };
  const firestore = {
    doc: jest.fn((path: string) => ({
      path,
      get: jest.fn(async () => ({
        exists: true,
        data: () => ({ ...order }),
      })),
    })),
    runTransaction: jest.fn(async (callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction),
    ),
    Timestamp: {
      now: jest.fn(() => ({
        toDate: () => new Date('2026-07-18T03:00:00.000Z'),
      })),
    },
  };
  const storage = {
    uploadDeliveryPhoto: jest.fn(async (input: Data) => {
      const path = `deliveryPhotos/${input.orderId}/${input.photoId}.jpg`;
      const created = !storedPaths.has(path);
      storedPaths.add(path);
      return {
        orderId: input.orderId,
        photoId: input.photoId,
        path,
        created,
      };
    }),
    reconcileDeliveryPhoto: jest.fn(),
    createDeliveryPhotoReadUrl: jest.fn(async () => ({
      url: 'https://signed.example.invalid/photo',
      expiresAt: '2026-07-18T03:15:00.000Z',
    })),
    deleteObject: jest.fn().mockImplementation(async (path: string) => {
      storedPaths.delete(path);
    }),
  };
  const retention = {
    saveRecord: jest.fn().mockResolvedValue({ id: '기록' }),
  };
  const lifecycle = {
    updateStatus: jest.fn(async () => {
      order = { ...order, status: 'DELIVERED' };
      return {
        orderId: initialOrder.id,
        status: 'DELIVERED',
      };
    }),
    reconcileDeliveryCompletion: jest.fn(async () => ({
      orderId: initialOrder.id,
      status: 'DELIVERED',
    })),
  };
  const driverScope = {
    assertDriverAuthority: jest.fn(async (requesterId: string) => ({
      requesterId,
      role: 'driver' as const,
      driverApproved: true as const,
    })),
    assertDriverAuthorityInTransaction: jest.fn(
      async (_transaction: unknown, requesterId: string) => ({
        requesterId,
        role: 'driver' as const,
        driverApproved: true as const,
      }),
    ),
    assertPilotBase: jest.fn().mockResolvedValue(undefined),
    assertPilotBaseInTransaction: jest.fn().mockResolvedValue(undefined),
    assertMutationEligibility: jest.fn().mockResolvedValue('round_direct'),
    assertMutationEligibilityInTransaction: jest.fn().mockResolvedValue('round_direct'),
  };
  const issueWriter = {
    createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-safe' }),
  };
  const service = new DeliveryPhotosService(
    firestore as never,
    storage as never,
    retention as never,
    lifecycle as never,
    driverScope as never,
    issueWriter as never,
  );

  return {
    firestore,
    getOrder: () => order,
    patchOrder: (changes: Data) => {
      order = { ...order, ...changes };
    },
    lifecycle,
    driverScope,
    issueWriter,
    retention,
    service,
    storage,
    transaction,
  };
}

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);

function uploadInput(overrides: Data = {}) {
  return {
    storeId: 'store-safe',
    orderId: 'order-safe',
    requesterId: 'driver-safe',
    requesterRole: 'driver' as const,
    idempotencyKey: 'request-safe',
    content: jpeg,
    contentType: 'image/jpeg',
    ...overrides,
  };
}

describe('회차 직배송 사진 API 서비스 계약', () => {
  it('업로드 성공 뒤 사진 ID와 보관 기록을 연결한 다음 배송 완료를 요청한다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      userId: 'consumer-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });

    const result = await context.service.uploadAndComplete(uploadInput());

    expect(context.storage.uploadDeliveryPhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-safe',
        requesterId: 'driver-safe',
        requesterRole: 'driver',
        content: jpeg,
        contentType: 'image/jpeg',
      }),
    );
    expect(context.driverScope.assertMutationEligibility).toHaveBeenCalledWith(
      expect.objectContaining({
        requesterId: 'driver-safe',
        storeId: 'store-safe',
        expectedStatus: 'DELIVERING',
        nextStatus: 'DELIVERED',
      }),
    );
    expect(context.driverScope.assertMutationEligibilityInTransaction).toHaveBeenCalledWith(
      context.transaction,
      expect.objectContaining({
        requesterId: 'driver-safe',
        storeId: 'store-safe',
        expectedStatus: 'DELIVERING',
        nextStatus: 'DELIVERED',
      }),
    );
    const photoId = context.storage.uploadDeliveryPhoto.mock.calls[0][0].photoId;
    expect(context.getOrder().deliveryPhotoIds).toEqual([photoId]);
    expect(context.retention.saveRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        id: `order-safe:${photoId}`,
        purpose: 'DELIVERY_PHOTO',
        storagePath: `deliveryPhotos/order-safe/${photoId}.jpg`,
        metadata: { orderId: 'order-safe', photoId, storeId: 'store-safe' },
        transaction: context.transaction,
      }),
    );
    expect(context.lifecycle.updateStatus).toHaveBeenCalledWith(
      'store-safe',
      'order-safe',
      'driver-safe',
      { status: 'DELIVERED' },
      'driver',
    );
    expect(result).toEqual({ orderId: 'order-safe', photoId, status: 'DELIVERED' });
  });

  it('주문 연결이 실패하면 업로드 객체를 정리하고 완료 상태를 호출하지 않는다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    context.firestore.runTransaction.mockRejectedValueOnce(new Error('주문 연결 실패'));

    await expect(context.service.uploadAndComplete(uploadInput())).rejects.toThrow(
      '주문 연결 실패',
    );

    const photoId = context.storage.uploadDeliveryPhoto.mock.calls[0][0].photoId;
    expect(context.storage.deleteObject).toHaveBeenCalledWith(
      `deliveryPhotos/order-safe/${photoId}.jpg`,
    );
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
    expect(context.issueWriter.createOrMergeIssue).not.toHaveBeenCalled();
  });

  it('연결 거절 뒤 Storage 삭제가 실패하면 결정적 재조정 기록을 남기고 원래 거절을 보존한다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    context.driverScope.assertMutationEligibilityInTransaction.mockRejectedValueOnce(
      new ConflictException('최신 상태 충돌'),
    );
    context.storage.deleteObject.mockRejectedValueOnce(new Error('Storage 삭제 실패'));

    await expect(context.service.uploadAndComplete(uploadInput())).rejects.toThrow(
      '최신 상태 충돌',
    );

    const photoId = context.storage.uploadDeliveryPhoto.mock.calls[0][0].photoId;
    expect(context.issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'DELIVERY_PHOTO_RECONCILIATION_REQUIRED',
        storeId: 'store-safe',
        orderId: 'order-safe',
        photoId,
        storagePath: `deliveryPhotos/order-safe/${photoId}.jpg`,
        logicalRequestId: 'request-safe',
        contentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        failureStage: 'attach_compensation_delete',
        failureClass: 'STORAGE_DELETE_FAILED',
        attemptCount: 1,
        reconciliationState: 'CLEANUP_PENDING',
        latestSnapshot: expect.objectContaining({
          photoId,
          storagePath: `deliveryPhotos/order-safe/${photoId}.jpg`,
          reconciliationState: 'CLEANUP_PENDING',
        }),
      }),
    );
    expect(context.driverScope.assertMutationEligibilityInTransaction).toHaveBeenCalled();
    expect(JSON.stringify(context.issueWriter.createOrMergeIssue.mock.calls[0][0])).not.toMatch(
      /authorization|bearer|secret|credential/i,
    );
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
  });

  it('다른 동시 요청이 먼저 만든 객체는 이 요청의 연결 실패로 삭제하지 않는다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    context.storage.uploadDeliveryPhoto.mockImplementationOnce(async (input: Data) => ({
      orderId: input.orderId,
      photoId: input.photoId,
      path: `deliveryPhotos/${input.orderId}/${input.photoId}.jpg`,
      created: false,
    }));
    context.firestore.runTransaction.mockRejectedValueOnce(new Error('동시 연결 충돌'));

    await expect(context.service.uploadAndComplete(uploadInput())).rejects.toThrow(
      '동시 연결 충돌',
    );

    expect(context.storage.deleteObject).not.toHaveBeenCalled();
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
    expect(context.issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        failureClass: 'ATTACH_REJECTED_OBJECT_OWNERSHIP_UNCERTAIN',
        reconciliationState: 'CLEANUP_PENDING',
      }),
    );
  });

  it('Storage 결과가 불확실하면 저장 재시도 없이 읽기 재조정 결과를 사용한다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const photoId = createHash('sha256')
      .update('order-safe:request-safe')
      .digest('hex')
      .slice(0, 32);
    context.storage.uploadDeliveryPhoto.mockRejectedValueOnce(new Error('저장 결과 불확실'));
    context.storage.reconcileDeliveryPhoto.mockResolvedValueOnce({
      state: 'CLEANUP_PENDING',
      orderId: 'order-safe',
      photoId: photoId ?? '계산대기',
      path: `deliveryPhotos/order-safe/${photoId ?? '계산대기'}.jpg`,
      objectExists: true,
      attached: false,
    });

    const result = await context.service.uploadAndComplete(uploadInput());

    expect(context.storage.uploadDeliveryPhoto).toHaveBeenCalledTimes(1);
    expect(context.storage.reconcileDeliveryPhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store-safe',
        orderId: 'order-safe',
        contentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      }),
    );
    expect(context.storage.deleteObject).not.toHaveBeenCalled();
    expect(result.status).toBe('DELIVERED');
    expect(context.issueWriter.createOrMergeIssue).not.toHaveBeenCalled();
  });

  it('EXIF를 제거한 바이트를 저장하고 재조정 해시도 같은 바이트 기준으로 계산한다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    const exif = Buffer.from('Exif\0\0GPS-37.5664N', 'latin1');
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, 0x00, exif.length + 2]), exif]);
    const withExif = Buffer.concat([jpeg.subarray(0, 6), app1, jpeg.subarray(6)]);
    context.storage.uploadDeliveryPhoto.mockRejectedValueOnce(new Error('저장 결과 불확실'));
    context.storage.reconcileDeliveryPhoto.mockResolvedValueOnce({ state: 'CLEAN' });

    await expect(
      context.service.uploadAndComplete(uploadInput({ content: withExif })),
    ).rejects.toThrow('저장 결과 불확실');

    const stored = context.storage.uploadDeliveryPhoto.mock.calls[0][0].content as Buffer;
    expect(stored).toEqual(jpeg);
    expect(stored.includes(exif)).toBe(false);
    expect(context.storage.reconcileDeliveryPhoto).toHaveBeenCalledWith(
      expect.objectContaining({
        contentSha256: createHash('sha256').update(jpeg).digest('hex'),
      }),
    );
  });

  it('구조를 해석할 수 없는 JPEG는 저장 전에 거부한다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });

    await expect(
      context.service.uploadAndComplete(
        uploadInput({ content: Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 0xff, 0xd9]) }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(context.storage.uploadDeliveryPhoto).not.toHaveBeenCalled();
  });

  it('Storage 결과와 객체 소유권을 읽어 확정할 수 없으면 기록 후 성공을 반환하지 않는다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    context.storage.uploadDeliveryPhoto.mockRejectedValueOnce(new Error('저장 응답 유실'));
    context.storage.reconcileDeliveryPhoto.mockResolvedValueOnce({
      state: 'OUTCOME_UNKNOWN',
      orderId: 'order-safe',
      photoId: 'photo-unknown',
      path: 'deliveryPhotos/order-safe/photo-unknown.jpg',
      objectExists: null,
      attached: null,
    });

    await expect(context.service.uploadAndComplete(uploadInput())).rejects.toThrow(
      '저장 응답 유실',
    );

    expect(context.storage.uploadDeliveryPhoto).toHaveBeenCalledTimes(1);
    expect(context.storage.deleteObject).not.toHaveBeenCalled();
    expect(context.issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        failureStage: 'storage_write',
        failureClass: 'STORAGE_WRITE_OUTCOME_UNKNOWN',
        attemptCount: 1,
        reconciliationState: 'OUTCOME_UNKNOWN',
      }),
    );
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
  });

  it('사진 연결 뒤 완료 전환이 실패하면 사진을 유지하고 성공 상태를 추정하지 않는다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });
    context.lifecycle.updateStatus.mockRejectedValueOnce(new ConflictException('상태 변경'));

    await expect(context.service.uploadAndComplete(uploadInput())).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(context.getOrder().status).toBe('DELIVERING');
    expect(context.getOrder().deliveryPhotoIds).toHaveLength(1);
    expect(context.storage.deleteObject).not.toHaveBeenCalled();
  });

  it('같은 요청 재시도는 같은 사진 ID를 유지하고 중복 연결하지 않는다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      userId: 'consumer-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: [],
    });

    const first = await context.service.uploadAndComplete(uploadInput());
    const second = await context.service.uploadAndComplete(uploadInput());

    expect(second.photoId).toBe(first.photoId);
    expect(context.getOrder().deliveryPhotoIds).toEqual([first.photoId]);
    expect(context.lifecycle.updateStatus).toHaveBeenCalledTimes(1);
    expect(context.lifecycle.reconcileDeliveryCompletion).toHaveBeenCalledWith(
      'store-safe',
      'order-safe',
    );
  });

  it('다른 사진이 이미 연결된 주문에는 중복 사진을 연결하지 않는다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
      deliveryPhotoIds: ['photo-existing'],
    });

    await expect(context.service.uploadAndComplete(uploadInput())).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
  });

  it('담당 기사 외 업로드와 회차 직배송이 아닌 주문을 닫힌 방식으로 거부한다', async () => {
    const otherDriver = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
    });
    otherDriver.driverScope.assertMutationEligibility.mockRejectedValueOnce(
      new ForbiddenException(),
    );

    await expect(
      otherDriver.service.uploadAndComplete(uploadInput({ requesterId: 'other-driver' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(otherDriver.storage.uploadDeliveryPhoto).not.toHaveBeenCalled();

    const legacy = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      driverId: 'driver-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERING',
    });
    legacy.driverScope.assertMutationEligibility.mockRejectedValueOnce(new BadRequestException());
    await expect(legacy.service.uploadAndComplete(uploadInput())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(legacy.storage.uploadDeliveryPhoto).not.toHaveBeenCalled();
  });

  it('권한 검사를 통과한 연결 사진에 대해서만 15분 서명 URL을 반환한다', async () => {
    const context = makeService({
      id: 'order-safe',
      storeId: 'store-safe',
      userId: 'consumer-safe',
      driverId: 'driver-safe',
      schemaVersion: 2,
      roundId: 'round-safe',
      deliveryMethod: 'direct',
      status: 'DELIVERED',
      deliveryPhotoIds: ['photo-safe'],
    });

    const result = await context.service.createReadUrl({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'consumer-safe',
      requesterRole: 'consumer',
    });

    expect(context.storage.createDeliveryPhotoReadUrl).toHaveBeenCalledWith({
      storeId: 'store-safe',
      orderId: 'order-safe',
      photoId: 'photo-safe',
      requesterId: 'consumer-safe',
      requesterRole: 'consumer',
    });
    expect(result).toEqual({
      orderId: 'order-safe',
      photoId: 'photo-safe',
      url: 'https://signed.example.invalid/photo',
      expiresAt: '2026-07-18T03:15:00.000Z',
    });
  });
});

describe('촬영 뒤 새 보류가 생긴 재배송의 예전 사진(expectedHoldAt)', () => {
  const HELD_BEFORE = '2026-07-17T01:00:00.000Z';
  const HELD_AFTER = '2026-07-18T02:00:00.000Z';
  const ROUND_ORDER = {
    id: 'order-safe',
    storeId: 'store-safe',
    userId: 'consumer-safe',
    driverId: 'driver-safe',
    schemaVersion: 2,
    roundId: 'round-safe',
    deliveryMethod: 'direct',
    status: 'DELIVERING',
    deliveryPhotoIds: [],
  };

  async function expectStaleHold(promise: Promise<unknown>) {
    const error = await promise.then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual(
      expect.objectContaining({ statusCode: 409, code: 'DELIVERY_PHOTO_STALE_HOLD' }),
    );
  }

  it('보류 없이 찍은 사진(none)은 그 뒤 보류·재개된 주문을 Storage 저장 전에 409로 거절하고 완료하지 않는다', async () => {
    const context = makeService({
      ...ROUND_ORDER,
      deliveryHold: { heldAt: HELD_AFTER, resolvedAt: '2026-07-18T02:30:00.000Z' },
    });

    await expectStaleHold(
      context.service.uploadAndComplete(uploadInput({ expectedHoldAt: 'none' })),
    );

    expect(context.storage.uploadDeliveryPhoto).not.toHaveBeenCalled();
    expect(context.transaction.update).not.toHaveBeenCalled();
    expect(context.retention.saveRecord).not.toHaveBeenCalled();
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
    expect(context.getOrder().deliveryPhotoIds).toEqual([]);
  });

  it('이전 보류를 보고 찍은 사진도 그 뒤 새 보류가 있었으면 거절한다', async () => {
    const context = makeService({
      ...ROUND_ORDER,
      deliveryHold: { heldAt: HELD_AFTER, resolvedAt: '2026-07-18T02:30:00.000Z' },
    });

    await expectStaleHold(
      context.service.uploadAndComplete(uploadInput({ expectedHoldAt: HELD_BEFORE })),
    );
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
  });

  it('저장 뒤 연결 전에 새 보류가 생기면 트랜잭션이 거절하고 이번 요청이 만든 객체를 지운다', async () => {
    const context = makeService(ROUND_ORDER);
    const upload = context.storage.uploadDeliveryPhoto.getMockImplementation();
    if (!upload) throw new Error('uploadDeliveryPhoto 기본 mock이 없다');
    context.storage.uploadDeliveryPhoto.mockImplementationOnce(async (input: Data) => {
      const result = await upload(input);
      // 저장과 연결 사이에 보류 → 재개가 끝났다.
      context.patchOrder({ deliveryHold: { heldAt: HELD_AFTER, resolvedAt: HELD_AFTER } });
      return result;
    });

    await expectStaleHold(
      context.service.uploadAndComplete(uploadInput({ expectedHoldAt: 'none' })),
    );

    const path = context.storage.uploadDeliveryPhoto.mock.calls[0][0];
    expect(context.storage.deleteObject).toHaveBeenCalledWith(
      `deliveryPhotos/order-safe/${path.photoId}.jpg`,
    );
    expect(context.transaction.update).not.toHaveBeenCalled();
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
    expect(context.getOrder().deliveryPhotoIds).toEqual([]);
  });

  it('사진은 연결됐지만 완료 전이만 빠진 채 보류·재개된 주문도 예전 사진으로 완료하지 않는다', async () => {
    const context = makeService(ROUND_ORDER);
    const photoId = createHash('sha256').update('order-safe:request-safe').digest('hex').slice(0, 32);
    context.patchOrder({
      deliveryPhotoIds: [photoId],
      deliveryHold: { heldAt: HELD_AFTER, resolvedAt: HELD_AFTER },
    });

    await expectStaleHold(
      context.service.uploadAndComplete(uploadInput({ expectedHoldAt: 'none' })),
    );
    expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
  });

  it('촬영 때 본 보류 표시와 같으면(보류 없음·같은 보류) 그대로 완료한다', async () => {
    const none = makeService(ROUND_ORDER);
    await expect(
      none.service.uploadAndComplete(uploadInput({ expectedHoldAt: 'none' })),
    ).resolves.toEqual(expect.objectContaining({ status: 'DELIVERED' }));
    expect(none.lifecycle.updateStatus).toHaveBeenCalledTimes(1);

    const same = makeService({
      ...ROUND_ORDER,
      deliveryHold: { heldAt: HELD_BEFORE, resolvedAt: HELD_AFTER },
    });
    await expect(
      same.service.uploadAndComplete(uploadInput({ expectedHoldAt: HELD_BEFORE })),
    ).resolves.toEqual(expect.objectContaining({ status: 'DELIVERED' }));
    expect(same.lifecycle.updateStatus).toHaveBeenCalledTimes(1);
  });

  it.each(['DELIVERED', 'REVIEWED'])(
    '같은 사진으로 이미 %s인 주문의 재전송은 보류 표시가 달라도 ACK한다',
    async (status) => {
      const photoId = createHash('sha256')
        .update('order-safe:request-safe')
        .digest('hex')
        .slice(0, 32);
      const context = makeService({
        ...ROUND_ORDER,
        status,
        deliveryPhotoIds: [photoId],
        deliveryHold: { heldAt: HELD_AFTER, resolvedAt: HELD_AFTER },
      });

      await expect(
        context.service.uploadAndComplete(uploadInput({ expectedHoldAt: 'none' })),
      ).resolves.toEqual({ orderId: 'order-safe', photoId, status: 'DELIVERED' });
      expect(context.lifecycle.updateStatus).not.toHaveBeenCalled();
    },
  );

  it('보류 표시를 보내지 않은 이전 앱 요청은 확인하지 않는다', async () => {
    const context = makeService({
      ...ROUND_ORDER,
      deliveryHold: { heldAt: HELD_AFTER, resolvedAt: HELD_AFTER },
    });

    await expect(context.service.uploadAndComplete(uploadInput())).resolves.toEqual(
      expect.objectContaining({ status: 'DELIVERED' }),
    );
  });

  it.each(['', 'yesterday', '2026-07-18', 'x'.repeat(41)])(
    '형식이 맞지 않는 보류 표시(%s)는 400이고 저장하지 않는다',
    async (expectedHoldAt) => {
      const context = makeService(ROUND_ORDER);
      await expect(
        context.service.uploadAndComplete(uploadInput({ expectedHoldAt })),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(context.storage.uploadDeliveryPhoto).not.toHaveBeenCalled();
    },
  );
});

describe('본문을 받기 전 담당 기사 확인(assertCanUpload, #907 후속)', () => {
  const assignedOrder = {
    id: 'order-safe',
    storeId: 'store-safe',
    driverId: 'driver-safe',
    schemaVersion: 2,
    roundId: 'round-safe',
    deliveryMethod: 'direct',
    status: 'DELIVERING',
  };
  const target = { storeId: 'store-safe', orderId: 'order-safe', requesterId: 'driver-safe' };

  it('담당 기사의 요청은 통과하고 Storage·주문을 바꾸지 않는다', async () => {
    const fixture = makeService(assignedOrder);

    await expect(fixture.service.assertCanUpload(target)).resolves.toBeUndefined();
    expect(fixture.storage.uploadDeliveryPhoto).not.toHaveBeenCalled();
    expect(fixture.transaction.update).not.toHaveBeenCalled();
  });

  it('담당 기사가 아니거나 배정이 없는 주문은 서비스와 같은 403으로 거절한다', async () => {
    await expect(
      makeService(assignedOrder).service.assertCanUpload({
        ...target,
        requesterId: 'other-driver',
      }),
    ).rejects.toMatchObject({
      constructor: ForbiddenException,
      response: expect.objectContaining({ message: '담당 기사만 배송 사진을 처리할 수 있습니다.' }),
    });
    await expect(
      makeService({ ...assignedOrder, driverId: null }).service.assertCanUpload(target),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('다른 매장 주문과 없는 주문은 404, 형식이 틀린 ID는 400으로 거절한다', async () => {
    await expect(
      makeService(assignedOrder).service.assertCanUpload({ ...target, storeId: 'store-other' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const missing = makeService(assignedOrder);
    missing.firestore.doc.mockImplementationOnce((path: string) => ({
      path,
      get: jest.fn(async () => ({ exists: false, data: () => ({}) })),
    }));
    await expect(missing.service.assertCanUpload(target)).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      makeService(assignedOrder).service.assertCanUpload({ ...target, orderId: '../order' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
