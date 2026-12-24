import { Logger } from '@nestjs/common';

type Data = Record<string, unknown>;

type RetentionPurpose = 'DELIVERY_PHOTO' | 'MARKETING_CONSENT' | 'LEGAL_ORDER' | 'LEGAL_DISPUTE';

interface RetentionServiceContract {
  saveRecord(input: {
    id: string;
    purpose: RetentionPurpose;
    basisAt: Date;
    storagePath?: string;
    metadata?: Data;
  }): Promise<Data>;
  purgeExpiredRecords(input: { now: Date }): Promise<Data>;
  purgeExpiredNotifications(input: { now: Date }): Promise<number>;
  purgeExpiredProductRequests(input: { now: Date }): Promise<number>;
  runScheduledPurge(): Promise<Data>;
}

type RetentionServiceConstructor = new (
  firestore: Data,
  storage: Data,
  issueWriter: Data,
) => RetentionServiceContract;

function loadRetentionService(): RetentionServiceConstructor | null {
  try {
    return (
      (
        require('./retention.service') as {
          RetentionService?: RetentionServiceConstructor;
        }
      ).RetentionService ?? null
    );
  } catch {
    return null;
  }
}

function timestamp(iso: string) {
  const date = new Date(iso);
  return {
    toDate: () => date,
    toMillis: () => date.getTime(),
  };
}

function makeService(initial: Record<string, Data> = {}) {
  const RetentionService = loadRetentionService();
  if (!RetentionService) {
    throw new Error('Task 3.10의 RetentionService 구현이 아직 없습니다.');
  }

  const records = new Map<string, Data>(Object.entries(initial));
  const writes: Array<{ path: string; data: Data }> = [];
  const deletes: string[] = [];
  const commits: string[][] = [];
  const queries: Array<{ collection: string; field: string; op: string; value: unknown }> = [];

  const doc = (path: string) => ({
    path,
    get: async () => ({ exists: records.has(path), data: () => records.get(path) }),
    set: jest.fn(async (data: Data) => {
      writes.push({ path, data });
      records.set(path, data);
    }),
  });
  // 정기 파기 회차 lease용 최소 트랜잭션. 같은 프로세스 안에서 차례로 실행한다.
  let transactionQueue: Promise<unknown> = Promise.resolve();
  const runTransaction = jest.fn(<T>(callback: (transaction: Data) => Promise<T>): Promise<T> => {
    const transaction = {
      get: async (ref: { path: string }) => ({
        exists: records.has(ref.path),
        data: () => records.get(ref.path),
      }),
      set: (ref: { path: string }, data: Data, options?: { merge?: boolean }) => {
        const current = records.get(ref.path);
        records.set(ref.path, options?.merge && current ? { ...current, ...data } : { ...data });
      },
    };
    const run = transactionQueue.then(() => callback(transaction));
    transactionQueue = run.catch(() => undefined);
    return run;
  });
  const collection = (name: string) => {
    const filters: Array<[string, string, unknown]> = [];
    let limitCount = Number.POSITIVE_INFINITY;
    const query = {
      where(field: string, op: string, value: unknown) {
        filters.push([field, op, value]);
        queries.push({ collection: name, field, op, value });
        return query;
      },
      orderBy() {
        return query;
      },
      limit(count: number) {
        limitCount = count;
        return query;
      },
      async get() {
        const docs = Array.from(records.entries())
          .filter(([path]) => path.startsWith(`${name}/`))
          .map(([path, data]) => ({
            id: path.split('/')[1],
            data: () => data,
            ref: { path },
          }))
          .filter((snapshot) =>
            filters.every(([field, op, value]) => {
              const actual = snapshot.data()[field] as { toMillis?: () => number } | undefined;
              const expected = value as { toMillis?: () => number };
              if (op === '<=') {
                return (
                  (actual?.toMillis?.() ?? Number.POSITIVE_INFINITY) <=
                  (expected?.toMillis?.() ?? Number.NEGATIVE_INFINITY)
                );
              }
              return actual === value;
            }),
          )
          .slice(0, limitCount);
        return { docs, empty: docs.length === 0, size: docs.length };
      },
    };
    return query;
  };
  const batches: Data[] = [];
  const createBatch = () => {
    const pendingDeletes: string[] = [];
    const batch = {
      delete: jest.fn((ref: { path: string }) => {
        pendingDeletes.push(ref.path);
        deletes.push(ref.path);
        return batch;
      }),
      commit: jest.fn(async () => {
        commits.push([...pendingDeletes]);
        for (const path of pendingDeletes) records.delete(path);
      }),
    };
    batches.push(batch);
    return batch;
  };
  const firestore = {
    doc,
    collection,
    runTransaction,
    batch: jest.fn(createBatch),
    Timestamp: {
      now: jest.fn(() => timestamp('2026-07-17T01:00:00.000Z')),
      fromDate: jest.fn((date: Date) => timestamp(date.toISOString())),
    },
  };
  const storage = {
    deleteObject: jest.fn().mockResolvedValue(undefined),
  };
  const issueWriter = {
    createOrMergeIssue: jest.fn().mockResolvedValue({ id: 'issue-safe' }),
  };
  const service = new RetentionService(firestore, storage, issueWriter);

  return {
    batches,
    commits,
    deletes,
    firestore,
    issueWriter,
    queries,
    records,
    service,
    storage,
    writes,
  };
}

describe('보관 기간과 파기 계약', () => {
  const now = new Date('2026-07-17T01:00:00.000Z');

  it('배송 사진은 배송 완료 기준 90일 뒤 파기 예정으로 분리 저장한다', async () => {
    const { service, writes } = makeService();

    await service.saveRecord({
      id: 'photo-record-1',
      purpose: 'DELIVERY_PHOTO',
      basisAt: new Date('2026-04-18T01:00:00.000Z'),
      storagePath: 'deliveryPhotos/order-safe/photo-safe.jpg',
      metadata: { orderId: 'order-safe', photoId: 'photo-safe' },
    });

    expect(writes).toEqual([
      expect.objectContaining({
        path: 'deliveryPhotoRecords/photo-record-1',
        data: expect.objectContaining({
          purpose: 'DELIVERY_PHOTO',
          expiresAt: expect.objectContaining({
            toMillis: expect.any(Function),
          }),
        }),
      }),
    ]);
    expect((writes[0].data['expiresAt'] as { toDate: () => Date }).toDate().toISOString()).toBe(
      '2026-07-17T01:00:00.000Z',
    );
  });

  it('마케팅 동의 기록은 철회 기준 3년 뒤 파기 예정으로 별도 저장한다', async () => {
    const { service, writes } = makeService();

    await service.saveRecord({
      id: 'consent-record-1',
      purpose: 'MARKETING_CONSENT',
      basisAt: new Date('2023-07-17T01:00:00.000Z'),
      metadata: { policyVersion: 'marketing-v1', channels: ['sms'] },
    });

    expect(writes[0].path).toBe('marketingConsentLogs/consent-record-1');
    expect((writes[0].data['expiresAt'] as { toDate: () => Date }).toDate().toISOString()).toBe(
      '2026-07-17T01:00:00.000Z',
    );
  });

  it('목적별 허용 metadata만 저장하고 개인정보·비밀값 필드는 거부한다', async () => {
    const { service, writes } = makeService();

    await expect(
      service.saveRecord({
        id: 'consent-unsafe',
        purpose: 'MARKETING_CONSENT',
        basisAt: now,
        metadata: {
          orderId: 'order-safe',
          policyVersion: 'marketing-v1',
          channels: ['sms'],
          phone: '010-0000-0000',
          authorization: 'Bearer secret',
        },
      }),
    ).rejects.toThrow('허용되지 않은 보관 metadata');
    expect(writes).toHaveLength(0);
  });

  it('허용 metadata도 목적이 다르면 저장하지 않는다', async () => {
    const { service, writes } = makeService();

    await expect(
      service.saveRecord({
        id: 'legal-order-wrong-field',
        purpose: 'LEGAL_ORDER',
        basisAt: now,
        metadata: {
          orderId: 'order-safe',
          channels: ['sms'],
        },
      }),
    ).rejects.toThrow('허용되지 않은 보관 metadata');
    expect(writes).toHaveLength(0);
  });

  it('계약·결제·공급 기록은 발생 기준 5년 뒤 파기 예정으로 별도 저장한다', async () => {
    const { service, writes } = makeService();

    await service.saveRecord({
      id: 'legal-order-record-1',
      purpose: 'LEGAL_ORDER',
      basisAt: new Date('2021-07-17T01:00:00.000Z'),
      metadata: { orderId: 'order-safe', recordTypes: ['CONTRACT', 'PAYMENT', 'SUPPLY'] },
    });

    expect(writes[0].path).toBe('legalOrderRecords/legal-order-record-1');
    expect((writes[0].data['expiresAt'] as { toDate: () => Date }).toDate().toISOString()).toBe(
      '2026-07-17T01:00:00.000Z',
    );
  });

  it('환불·분쟁·고객응대 기록은 발생 기준 3년 뒤 파기 예정으로 별도 저장한다', async () => {
    const { service, writes } = makeService();

    await service.saveRecord({
      id: 'legal-dispute-record-1',
      purpose: 'LEGAL_DISPUTE',
      basisAt: new Date('2023-07-17T01:00:00.000Z'),
      metadata: { orderId: 'order-safe', recordTypes: ['REFUND', 'DISPUTE', 'SUPPORT'] },
    });

    expect(writes[0].path).toBe('legalDisputeRecords/legal-dispute-record-1');
    expect((writes[0].data['expiresAt'] as { toDate: () => Date }).toDate().toISOString()).toBe(
      '2026-07-17T01:00:00.000Z',
    );
  });

  it('분쟁 진행 또는 법적 보존 사유가 있으면 일반 만료일이 지나도 파기하지 않는다', async () => {
    const { deletes, service, storage } = makeService({
      'deliveryPhotoRecords/photo-held': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        disputeStatus: 'OPEN',
        storagePath: 'deliveryPhotos/order-safe/photo-held.jpg',
      },
      'legalOrderRecords/order-held': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        legalHold: true,
      },
    });

    await service.purgeExpiredRecords({ now });

    expect(deletes).not.toEqual(
      expect.arrayContaining(['deliveryPhotoRecords/photo-held', 'legalOrderRecords/order-held']),
    );
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it('아직 만료되지 않은 기록은 파기하지 않고 목적별 쿼리를 하나로 합치지 않는다', async () => {
    const { deletes, queries, service } = makeService({
      'deliveryPhotoRecords/photo-future': {
        expiresAt: timestamp('2026-07-18T01:00:00.000Z'),
        disputeStatus: 'NONE',
      },
      'marketingConsentLogs/consent-future': {
        expiresAt: timestamp('2026-07-18T01:00:00.000Z'),
      },
      'legalOrderRecords/order-future': {
        expiresAt: timestamp('2026-07-18T01:00:00.000Z'),
      },
      'legalDisputeRecords/dispute-future': {
        expiresAt: timestamp('2026-07-18T01:00:00.000Z'),
        disputeStatus: 'RESOLVED',
      },
    });

    await service.purgeExpiredRecords({ now });

    expect(deletes).toHaveLength(0);
    expect(queries.map(({ collection }) => collection)).toEqual(
      expect.arrayContaining([
        'deliveryPhotoRecords',
        'marketingConsentLogs',
        'legalOrderRecords',
        'legalDisputeRecords',
      ]),
    );
    expect(new Set(queries.map(({ collection }) => collection))).toHaveProperty('size', 4);
  });

  it('만료 기록과 연결 사진을 모의 삭제하고 같은 작업 재실행은 부작용을 반복하지 않는다', async () => {
    const { batches, deletes, service, storage } = makeService({
      'deliveryPhotoRecords/photo-expired': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        disputeStatus: 'RESOLVED',
        storagePath: 'deliveryPhotos/order-safe/photo-expired.jpg',
      },
      'marketingConsentLogs/consent-expired': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
      },
      'legalOrderRecords/order-expired': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        legalHold: false,
      },
      'legalDisputeRecords/dispute-expired': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        disputeStatus: 'RESOLVED',
        legalHold: false,
      },
    });

    await service.purgeExpiredRecords({ now });
    await service.purgeExpiredRecords({ now });

    expect(new Set(deletes)).toEqual(
      new Set([
        'deliveryPhotoRecords/photo-expired',
        'marketingConsentLogs/consent-expired',
        'legalOrderRecords/order-expired',
        'legalDisputeRecords/dispute-expired',
      ]),
    );
    expect(storage.deleteObject).toHaveBeenCalledTimes(1);
    expect(storage.deleteObject).toHaveBeenCalledWith(
      'deliveryPhotos/order-safe/photo-expired.jpg',
    );
    expect(batches).toHaveLength(1);
    expect(batches[0].commit).toHaveBeenCalledTimes(1);
  });

  it('만료 기록이 500건을 초과하면 Firestore 제한 이하의 여러 배치로 파기한다', async () => {
    const initial = Object.fromEntries(
      Array.from({ length: 1001 }, (_, index) => [
        `legalOrderRecords/order-${index}`,
        {
          expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
          legalHold: false,
        },
      ]),
    );
    const { commits, records, service } = makeService(initial);

    await expect(service.purgeExpiredRecords({ now })).resolves.toMatchObject({
      deletedCount: 1001,
    });

    expect(commits.length).toBeGreaterThan(2);
    expect(commits.every((paths) => paths.length <= 450)).toBe(true);
    expect(records.size).toBe(0);
  });

  it('정기 파기는 현재 시각 기준 만료 항목만 처리하고 재실행할 수 있다', async () => {
    jest.useFakeTimers().setSystemTime(now);
    const { records, service } = makeService({
      'legalOrderRecords/order-expired': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
      },
      'legalOrderRecords/order-future': {
        expiresAt: timestamp('2026-07-18T01:00:00.000Z'),
      },
    });

    try {
      await service.runScheduledPurge();
      await service.runScheduledPurge();

      expect(records.has('legalOrderRecords/order-expired')).toBe(false);
      expect(records.has('legalOrderRecords/order-future')).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('정기 파기는 회차 lease를 잡은 실행 하나만 돌고 같은 날 다시 돌지 않는다', async () => {
    jest.useFakeTimers({ now, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    const { commits, records, service } = makeService({
      'legalOrderRecords/order-expired': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
      },
    });

    try {
      const results = await Promise.all([service.runScheduledPurge(), service.runScheduledPurge()]);

      expect(results.filter((result) => result['skipped'] === true)).toEqual([
        { skipped: true, reason: 'HELD' },
      ]);
      expect(results.find((result) => result['skipped'] !== true)).toMatchObject({
        deletedCount: 1,
      });
      expect(commits).toHaveLength(1);
      expect(records.get('jobLeases/retention-scheduled-purge')).toMatchObject({
        holderId: null,
        lastCompletedSlot: '2026-07-17',
      });

      await expect(service.runScheduledPurge()).resolves.toEqual({
        skipped: true,
        reason: 'ALREADY_DONE',
      });
      expect(commits).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('정기 파기가 실패하면 기존처럼 오류를 올리고 회차를 완료로 남기지 않는다', async () => {
    jest.useFakeTimers({ now, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    const { records, service } = makeService();
    const purge = jest
      .spyOn(service, 'purgeExpiredRecords')
      .mockRejectedValueOnce(new Error('purge failed'));

    try {
      await expect(service.runScheduledPurge()).rejects.toThrow('purge failed');
      const lease = records.get('jobLeases/retention-scheduled-purge');
      expect(lease).toMatchObject({ holderId: null, expiresAt: null });
      expect(lease?.['lastCompletedSlot']).toBeUndefined();

      await expect(service.runScheduledPurge()).resolves.toMatchObject({ deletedCount: 0 });
      expect(purge).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('회차 lease 저장소를 읽지 못하면 throw하지 않고 파기를 건너뛴다', async () => {
    const { firestore, service } = makeService();
    firestore.runTransaction.mockRejectedValueOnce(new Error('UNAVAILABLE'));
    const purge = jest.spyOn(service, 'purgeExpiredRecords');

    await expect(service.runScheduledPurge()).resolves.toEqual({
      skipped: true,
      reason: 'UNAVAILABLE',
    });
    expect(purge).not.toHaveBeenCalled();
  });

  it('Storage 삭제 최종 실패는 안전한 운영 예외로 남기고 보관 문서는 유지한다', async () => {
    const { issueWriter, records, service, storage } = makeService({
      'deliveryPhotoRecords/photo-failed': {
        expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        storagePath: 'deliveryPhotos/order-safe/photo-safe.jpg',
        storeId: 'store-safe',
        orderId: 'order-safe',
      },
    });
    storage.deleteObject.mockRejectedValue(new Error('authorization=Bearer secret'));

    await expect(service.purgeExpiredRecords({ now })).resolves.toMatchObject({
      deletedCount: 0,
      failedCount: 1,
    });

    expect(storage.deleteObject).toHaveBeenCalledTimes(3);
    expect(records.has('deliveryPhotoRecords/photo-failed')).toBe(true);
    expect(issueWriter.createOrMergeIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'RETENTION_DELETE_FAILED',
        storeId: 'store-safe',
        orderId: 'order-safe',
        idempotencyKey:
          'retention-delete-failed:deliveryPhotoRecords:deliveryPhotos/order-safe/photo-safe.jpg',
      }),
    );
    expect(JSON.stringify(issueWriter.createOrMergeIssue.mock.calls[0][0])).not.toMatch(
      /authorization|bearer|secret/i,
    );
  });

  describe('알림 발송 기록 90일 보관', () => {
    it('생성 90일이 지난 알림 기록만 지우고, 발송 중복 방지 기록은 남긴다', async () => {
      jest.useFakeTimers().setSystemTime(now);
      const { records, service } = makeService({
        'notifications/old': { createdAt: timestamp('2026-04-17T00:59:59.000Z'), phone: '01000000000' },
        'notifications/boundary': { createdAt: timestamp('2026-04-18T01:00:00.000Z') },
        'notifications/recent': { createdAt: timestamp('2026-07-01T00:00:00.000Z') },
        'notificationDeliveries/old': { createdAt: timestamp('2026-01-01T00:00:00.000Z') },
      });

      try {
        await expect(service.runScheduledPurge()).resolves.toMatchObject({
          notificationsDeletedCount: 2,
        });
        expect(records.has('notifications/old')).toBe(false);
        expect(records.has('notifications/boundary')).toBe(false);
        expect(records.has('notifications/recent')).toBe(true);
        expect(records.has('notificationDeliveries/old')).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    });

    it('450건씩 나눠 지운다', async () => {
      const initial: Record<string, Data> = {};
      for (let index = 0; index < 451; index += 1) {
        initial[`notifications/n${index}`] = { createdAt: timestamp('2026-01-01T00:00:00.000Z') };
      }
      const { commits, records, service } = makeService(initial);

      await expect(
        service.purgeExpiredNotifications({ now: new Date('2026-07-17T01:00:00.000Z') }),
      ).resolves.toBe(451);
      expect(commits.map((paths) => paths.length)).toEqual([450, 1]);
      expect(Array.from(records.keys()).some((path) => path.startsWith('notifications/'))).toBe(
        false,
      );
    });
  });

  describe('찾는 상품 제안 180일 보관', () => {
    it('정기 파기가 생성 180일이 지난 상품 제안만 지우고 건수를 남긴다', async () => {
      jest.useFakeTimers().setSystemTime(now);
      const { records, service } = makeService({
        'productRequests/old': { storeId: 's1', text: '호접란', createdAt: timestamp('2026-01-18T00:59:59.000Z') },
        'productRequests/boundary': { storeId: 's1', text: '덴파레', createdAt: timestamp('2026-01-18T01:00:00.000Z') },
        'productRequests/recent': { storeId: 's1', text: '동양란', createdAt: timestamp('2026-01-18T01:00:01.000Z') },
        'notifications/recent': { createdAt: timestamp('2026-07-01T00:00:00.000Z') },
      });

      try {
        await expect(service.runScheduledPurge()).resolves.toMatchObject({
          productRequestsDeletedCount: 2,
          notificationsDeletedCount: 0,
        });
        expect(records.has('productRequests/old')).toBe(false);
        expect(records.has('productRequests/boundary')).toBe(false);
        expect(records.has('productRequests/recent')).toBe(true);
        expect(records.has('notifications/recent')).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    });

    it('450건씩 나눠 지운다', async () => {
      const initial: Record<string, Data> = {};
      for (let index = 0; index < 451; index += 1) {
        initial[`productRequests/r${index}`] = { createdAt: timestamp('2025-12-01T00:00:00.000Z') };
      }
      const { commits, records, service } = makeService(initial);

      await expect(
        service.purgeExpiredProductRequests({ now: new Date('2026-07-17T01:00:00.000Z') }),
      ).resolves.toBe(451);
      expect(commits.map((paths) => paths.length)).toEqual([450, 1]);
      expect(Array.from(records.keys()).some((path) => path.startsWith('productRequests/'))).toBe(
        false,
      );
    });
  });

  describe('Storage 객체 삭제 결과 구분', () => {
    let errorLog: jest.SpyInstance;

    beforeEach(() => {
      errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
      errorLog.mockRestore();
    });

    it('삭제된 객체는 보관 문서도 파기하고 실패로 세지 않는다', async () => {
      const { issueWriter, records, service, storage } = makeService({
        'deliveryPhotoRecords/photo-deleted': {
          expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
          storagePath: 'deliveryPhotos/order-safe/photo-deleted.jpg',
        },
      });

      await expect(service.purgeExpiredRecords({ now })).resolves.toMatchObject({
        deletedCount: 1,
        failedCount: 0,
        storageNotFoundCount: 0,
      });

      expect(storage.deleteObject).toHaveBeenCalledTimes(1);
      expect(records.has('deliveryPhotoRecords/photo-deleted')).toBe(false);
      expect(issueWriter.createOrMergeIssue).not.toHaveBeenCalled();
      expect(errorLog).not.toHaveBeenCalled();
    });

    it('이미 없는 객체(404)는 재시도 없이 삭제된 것으로 보고 따로 센다', async () => {
      const { issueWriter, records, service, storage } = makeService({
        'deliveryPhotoRecords/photo-missing': {
          expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
          storagePath: 'deliveryPhotos/order-safe/photo-missing.jpg',
        },
      });
      storage.deleteObject.mockRejectedValue(
        Object.assign(new Error('No such object: deliveryPhotos/order-safe/photo-missing.jpg'), {
          code: 404,
        }),
      );

      await expect(service.purgeExpiredRecords({ now })).resolves.toMatchObject({
        deletedCount: 1,
        failedCount: 0,
        storageNotFoundCount: 1,
      });

      expect(storage.deleteObject).toHaveBeenCalledTimes(1);
      expect(records.has('deliveryPhotoRecords/photo-missing')).toBe(false);
      expect(issueWriter.createOrMergeIssue).not.toHaveBeenCalled();
      expect(errorLog).not.toHaveBeenCalled();
    });

    it('삭제 실패는 오류 종류·코드를 남기고 나머지 기록 파기는 계속한다', async () => {
      class ApiError extends Error {
        code = 503;
      }
      const failedPath = 'deliveryPhotos/order-private/photo-failed.jpg';
      const { issueWriter, records, service, storage } = makeService({
        'deliveryPhotoRecords/photo-failed': {
          expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
          storagePath: failedPath,
          storeId: 'store-safe',
          orderId: 'order-private',
        },
        'deliveryPhotoRecords/photo-ok': {
          expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
          storagePath: 'deliveryPhotos/order-safe/photo-ok.jpg',
        },
        'legalOrderRecords/order-expired': {
          expiresAt: timestamp('2026-07-16T01:00:00.000Z'),
        },
      });
      storage.deleteObject.mockImplementation(async (path: string) => {
        if (path === failedPath) {
          throw new ApiError(`authorization=Bearer secret ${failedPath}`);
        }
      });

      await expect(service.purgeExpiredRecords({ now })).resolves.toMatchObject({
        deletedCount: 2,
        failedCount: 1,
        storageNotFoundCount: 0,
      });

      expect(storage.deleteObject.mock.calls.filter(([path]) => path === failedPath)).toHaveLength(
        3,
      );
      expect(records.has('deliveryPhotoRecords/photo-failed')).toBe(true);
      expect(records.has('deliveryPhotoRecords/photo-ok')).toBe(false);
      expect(records.has('legalOrderRecords/order-expired')).toBe(false);

      expect(issueWriter.createOrMergeIssue).toHaveBeenCalledTimes(1);
      const issue = issueWriter.createOrMergeIssue.mock.calls[0][0] as Data;
      expect(issue).toMatchObject({
        type: 'RETENTION_DELETE_FAILED',
        storeId: 'store-safe',
        latestSnapshot: {
          collection: 'deliveryPhotoRecords',
          failureStage: 'storage_delete',
          attempts: 3,
          errorName: 'ApiError',
          errorCode: '503',
        },
      });
      expect(JSON.stringify(issue['latestSnapshot'])).not.toMatch(
        /authorization|bearer|secret|order-private/i,
      );

      expect(errorLog).toHaveBeenCalledTimes(1);
      const logLine = String(errorLog.mock.calls[0][0]);
      expect(logLine).toContain('collection=deliveryPhotoRecords');
      expect(logLine).toContain('errorName=ApiError');
      expect(logLine).toContain('errorCode=503');
      expect(logLine).not.toMatch(/authorization|bearer|secret|order-private|deliveryPhotos\//i);
    });
  });

  it('저장 fixture와 파기 결과에 개인정보 본문이나 비밀값을 포함하지 않는다', async () => {
    const { service, writes } = makeService();

    const result = await service.saveRecord({
      id: 'consent-safe',
      purpose: 'MARKETING_CONSENT',
      basisAt: now,
      metadata: { policyVersion: 'marketing-v1', channels: ['alimtalk', 'sms'] },
    });

    expect(JSON.stringify({ result, writes })).not.toMatch(
      /authorization|bearer|token|secret|phone|address|messageBody|messageText/i,
    );
  });
});
