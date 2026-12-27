import type { SaleRound } from '@greenhub/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { SaleRoundStateService } from './sale-round-state.service';
import {
  PUBLIC_PAST_ROUND_DEFAULT_LIMIT,
  PUBLIC_PAST_ROUND_MAX_LIMIT,
  PUBLIC_PAST_ROUND_READ_LIMIT,
  resolvePublicPastRoundLimit,
  SaleRoundsService,
  selectPreviousClosedRound,
  selectPublicFeedRounds,
  toUtcSchedule,
} from './sale-rounds.service';

type Data = Record<string, any>;

describe('SaleRoundsService', () => {
  const now = new Date('2026-07-14T00:30:00.000+09:00');

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(now);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  function makeRound(overrides: Partial<SaleRound> = {}): SaleRound {
    return {
      id: 'round-1',
      storeId: 'store-1',
      name: '7월 3주차 호접란',
      status: 'SCHEDULED',
      closeReason: null,
      cancellation: null,
      schedule: {
        orderOpenAt: '2026-07-13T00:00:00.000+09:00',
        orderCloseAt: '2026-07-20T00:00:00.000+09:00',
        auctionAt: '2026-07-20T09:00:00.000+09:00',
        deliveryStartAt: '2026-07-21T00:00:00.000+09:00',
        deliveryEndAt: '2026-07-21T09:00:00.000+09:00',
        timezone: 'Asia/Seoul',
      },
      deliveryRegion: {
        id: 'icheon',
        label: '경기도 이천시',
        province: '경기도',
        city: '이천시',
        enabled: true,
      },
      limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
      counters: {
        reservedDeliveryAddresses: 0,
        reservedItemQuantity: 0,
        orderedDeliveryAddresses: 0,
        orderedItemQuantity: 0,
        heldOrderCount: 0,
      },
      carrotLandingUrl: null,
      cancelledAt: null,
      completedAt: null,
      createdAt: '2026-07-10T00:00:00.000+09:00',
      updatedAt: '2026-07-10T00:00:00.000+09:00',
      ...overrides,
    };
  }

  /** 아직 주문을 받기 전인 회차. 시험 시각은 2026-07-14 00:30이다. */
  function beforeOpen(overrides: Partial<SaleRound> = {}) {
    const round = makeRound(overrides);
    return {
      ...round,
      schedule: { ...round.schedule, orderOpenAt: '2026-07-14T10:00:00.000+09:00' },
    };
  }

  function timestamp(iso: string) {
    return { _seconds: new Date(iso).getTime() / 1000, toDate: () => new Date(iso) };
  }

  function makeItem(overrides: Data = {}) {
    return {
      id: 'item-1',
      roundId: 'round-1',
      storeId: 'store-1',
      productId: 'product-1',
      productNameSnapshot: '공개 상품',
      productImageUrlSnapshot: null,
      roundPrice: 10000,
      saleLimitQuantity: 3,
      reservedQuantity: 0,
      orderedQuantity: 0,
      displayOrder: 0,
      status: 'ACTIVE',
      createdAt: '2026-07-10T00:00:00.000Z',
      updatedAt: '2026-07-10T00:00:00.000Z',
      ...overrides,
    };
  }

  function makeService(extra: Record<string, Data> = {}, round = makeRound()) {
    const records = new Map<string, Data>([
      ['stores/store-1', { id: 'store-1', ownerId: 'seller-1', salesMode: 'round_direct' }],
      ['saleRounds/round-1', round],
      ...Object.entries(extra),
    ]);
    const writes: Array<{ path: string; data: Data }> = [];
    const collectionCalls: Array<{ name: string; filters: Array<[string, string, unknown]> }> = [];
    const doc = (path: string) => ({
      get: jest.fn(async () => ({
        exists: records.has(path),
        data: () => records.get(path),
      })),
      update: jest.fn(async (data: Data) => {
        writes.push({ path, data });
        records.set(path, { ...(records.get(path) ?? {}), ...data });
      }),
      set: jest.fn(async (data: Data) => records.set(path, data)),
      delete: jest.fn(async () => records.delete(path)),
      path,
    });
    const collection = (name: string) => {
      const filters: Array<[string, string, unknown]> = [];
      const ordering: { field?: string; direction?: string; limit?: number } = {};
      collectionCalls.push({ name, filters });
      // 점(.)으로 이은 필드 경로(schedule.orderOpenAt)도 읽는다.
      const read = (data: Data, field: string) =>
        field.split('.').reduce<any>((value, key) => value?.[key], data);
      const query = {
        where(field: string, op: string, value: unknown) {
          filters.push([field, op, value]);
          return query;
        },
        orderBy(field: string, direction = 'asc') {
          ordering.field = field;
          ordering.direction = direction;
          return query;
        },
        limit(count: number) {
          ordering.limit = count;
          return query;
        },
        async get() {
          let docs = Array.from(records.entries())
            .filter(([path]) => path.startsWith(`${name}/`))
            .map(([path, data]) => ({ id: path.split('/')[1], data: () => data, ref: doc(path) }))
            .filter((snap) =>
              filters.every(([field, op, value]) => {
                const actual = read(snap.data(), field);
                if (op === 'in') return (value as unknown[]).includes(actual);
                if (op === '<') return typeof actual === 'string' && actual < (value as string);
                return actual === value;
              }),
            );
          if (ordering.field) {
            const field = ordering.field;
            docs = docs
              .filter((snap) => read(snap.data(), field) !== undefined)
              .sort((a, b) => {
                const left = String(read(a.data(), field));
                const right = String(read(b.data(), field));
                const order = left < right ? -1 : left > right ? 1 : 0;
                return ordering.direction === 'desc' ? -order : order;
              });
          }
          if (ordering.limit !== undefined) docs = docs.slice(0, ordering.limit);
          return { docs, empty: docs.length === 0, size: docs.length };
        },
      };
      return query;
    };
    const tx = {
      get: jest.fn((ref: { get: () => Promise<unknown> }) => ref.get()),
      update: jest.fn((ref: { update: (data: Data) => Promise<void> }, data: Data) =>
        ref.update(data),
      ),
      set: jest.fn((ref: { set: (data: Data) => Promise<void> }, data: Data) => ref.set(data)),
      delete: jest.fn((ref: { delete: () => Promise<void> }) => ref.delete()),
    };
    const firestore = {
      doc,
      collection,
      runTransaction: jest.fn((callback: (value: typeof tx) => Promise<unknown>) => callback(tx)),
      Timestamp: { now: jest.fn(() => now) },
    };
    const roundLifecycle = {
      cancelForRound: jest.fn(async ({ orderId }: { orderId: string }) => {
        const order = records.get(`orders/${orderId}`);
        records.set(`orders/${orderId}`, {
          ...order,
          status: 'CANCELLED',
          cancellation: { status: 'COMPLETED' },
        });
      }),
    };
    const roundState = new SaleRoundStateService(firestore as never, roundLifecycle as never);
    const service = new (SaleRoundsService as any)(firestore, roundState) as SaleRoundsService;
    return { service, roundLifecycle, records, writes, firestore, collectionCalls };
  }

  it('판매자 목록·상세 조회는 실제 소유 스토어에만 허용하고 관리자는 허용한다', async () => {
    const { service } = makeService();

    await expect(
      (service as any).listSellerRounds('store-1', 'seller-2', 'seller'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      (service as any).getRound('store-1', 'round-1', 'seller-2', 'seller'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      (service as any).listSellerRounds('store-1', 'admin-1', 'admin'),
    ).resolves.toMatchObject({ items: [{ id: 'round-1' }] });
  });

  it.each([
    ['legacy', { salesMode: 'legacy' }],
    ['missing', {}],
    ['null', { salesMode: null }],
    ['invalid', { salesMode: 'unsupported' }],
  ])('public detail은 %s salesMode를 refresh 전에 거부한다', async (_label, storeFields) => {
    const { service, firestore, collectionCalls } = makeService({
      'stores/store-1': { id: 'store-1', ownerId: 'seller-1', ...storeFields },
    });
    const refresh = jest.spyOn(service, 'refreshRoundStatus');

    await expect(service.getPublicRound('store-1', 'round-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(refresh).not.toHaveBeenCalled();
    expect(firestore.runTransaction).not.toHaveBeenCalled();
    expect(collectionCalls).toHaveLength(0);
  });

  it.each([
    ['legacy', { salesMode: 'legacy' }],
    ['missing', {}],
    ['null', { salesMode: null }],
    ['invalid', { salesMode: 'unsupported' }],
  ])('public list은 %s salesMode를 round query 전에 거부한다', async (_label, storeFields) => {
    const { service, firestore, collectionCalls } = makeService({
      'stores/store-1': { id: 'store-1', ownerId: 'seller-1', ...storeFields },
    });
    const refresh = jest.spyOn(service, 'refreshRoundStatus');

    await expect(service.listPublicRounds('store-1')).rejects.toBeInstanceOf(NotFoundException);

    expect(refresh).not.toHaveBeenCalled();
    expect(firestore.runTransaction).not.toHaveBeenCalled();
    expect(collectionCalls).toHaveLength(0);
  });

  it('public 목록·상세는 존재하지 않는 store를 round query와 refresh 전에 거부한다', async () => {
    const { service, firestore, collectionCalls } = makeService();
    const refresh = jest.spyOn(service, 'refreshRoundStatus');

    await expect(service.listPublicRounds('store-missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.getPublicRound('store-missing', 'round-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(refresh).not.toHaveBeenCalled();
    expect(firestore.runTransaction).not.toHaveBeenCalled();
    expect(collectionCalls).toHaveLength(0);
  });

  it.each(['SCHEDULED', 'OPEN', 'CLOSED', 'COMPLETED'])(
    'public detail은 %s 상태를 허용하고 matching item query를 수행한다',
    async (status) => {
      const { service, collectionCalls } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: status as SaleRound['status'] }),
      );

      await expect(service.getPublicRound('store-1', 'round-1')).resolves.toMatchObject({
        storeId: 'store-1',
        items: [{ id: 'item-1', storeId: 'store-1' }],
      });
      expect(collectionCalls.filter(({ name }) => name === 'saleRoundItems')).toHaveLength(1);
    },
  );

  it.each(['DRAFT', 'CANCELLED', 'UNKNOWN'])(
    'public detail은 %s 상태를 item query 전에 fail closed한다',
    async (status) => {
      const { service, firestore, collectionCalls } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: status as SaleRound['status'] }),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      await expect(service.getPublicRound('store-1', 'round-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );

      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(collectionCalls.filter(({ name }) => name === 'saleRoundItems')).toHaveLength(0);
    },
  );

  it('public detail은 parent round와 matching하는 store item만 반환한다', async () => {
    const { service } = makeService(
      {
        'saleRoundItems/item-1': makeItem(),
        'saleRoundItems/item-foreign': makeItem({ id: 'item-foreign', storeId: 'store-2' }),
      },
      makeRound({ status: 'OPEN' }),
    );

    await expect(service.getPublicRound('store-1', 'round-1')).resolves.toMatchObject({
      items: [{ id: 'item-1', storeId: 'store-1' }],
    });
  });

  it('public detail에서 HIDDEN item을 제외한다', async () => {
    const { service } = makeService(
      {
        'saleRoundItems/item-1': makeItem({ id: 'item-1', status: 'ACTIVE', displayOrder: 1 }),
        'saleRoundItems/item-hidden': makeItem({
          id: 'item-hidden',
          status: 'HIDDEN',
          displayOrder: 0,
        }),
      },
      makeRound({ status: 'OPEN' }),
    );

    const round = await service.getPublicRound('store-1', 'round-1');
    expect(round.items.map((item) => item.id)).toEqual(['item-1']);
    expect(round.items.some((item) => item.status === 'HIDDEN')).toBe(false);
  });

  it.each(['ACTIVE', 'SOLD_OUT', 'CLOSED'])(
    'public detail에서 %s item을 유지한다 (품절 표시 회귀 방지)',
    async (status) => {
      const { service } = makeService(
        { 'saleRoundItems/item-1': makeItem({ status }) },
        makeRound({ status: 'OPEN' }),
      );

      await expect(service.getPublicRound('store-1', 'round-1')).resolves.toMatchObject({
        items: [{ id: 'item-1', status }],
      });
    },
  );

  it('public detail에서 item displayOrder를 보존한다', async () => {
    const { service } = makeService(
      {
        'saleRoundItems/item-b': makeItem({ id: 'item-b', displayOrder: 1 }),
        'saleRoundItems/item-a': makeItem({ id: 'item-a', displayOrder: 0 }),
        'saleRoundItems/item-hidden': makeItem({
          id: 'item-hidden',
          displayOrder: 2,
          status: 'HIDDEN',
        }),
      },
      makeRound({ status: 'OPEN' }),
    );

    const round = await service.getPublicRound('store-1', 'round-1');
    expect(round.items.map((item) => item.id)).toEqual(['item-a', 'item-b']);
  });

  it('seller 상세 조회에서는 HIDDEN item을 유지한다', async () => {
    const { service } = makeService(
      {
        'saleRoundItems/item-1': makeItem({ id: 'item-1', status: 'ACTIVE' }),
        'saleRoundItems/item-hidden': makeItem({ id: 'item-hidden', status: 'HIDDEN' }),
      },
      makeRound({ status: 'OPEN' }),
    );

    const round = await (service as any).getRound('store-1', 'round-1', 'seller-1', 'seller');
    expect(round.items.map((item: { id: string }) => item.id).sort()).toEqual(
      ['item-1', 'item-hidden'].sort(),
    );
  });

  it('public detail은 requested store와 parent round store가 다르면 refresh 전에 거부한다', async () => {
    const { service, firestore, collectionCalls } = makeService(
      { 'saleRoundItems/item-1': makeItem() },
      makeRound({ status: 'OPEN', storeId: 'store-2' }),
    );
    const refresh = jest.spyOn(service, 'refreshRoundStatus');

    await expect(service.getPublicRound('store-1', 'round-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(refresh).not.toHaveBeenCalled();
    expect(firestore.runTransaction).not.toHaveBeenCalled();
    expect(collectionCalls.filter(({ name }) => name === 'saleRoundItems')).toHaveLength(0);
  });

  it('public detail은 존재하지 않는 parent round를 refresh 전에 거부한다', async () => {
    const { service, records, firestore, collectionCalls } = makeService();
    records.delete('saleRounds/round-1');
    const refresh = jest.spyOn(service, 'refreshRoundStatus');

    await expect(service.getPublicRound('store-1', 'round-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    expect(refresh).not.toHaveBeenCalled();
    expect(firestore.runTransaction).not.toHaveBeenCalled();
    expect(collectionCalls).toHaveLength(0);
  });

  it('회차 일정은 시차 표기와 상관없이 UTC ISO(Z)로 저장한다(공개 읽기가 문자열로 정렬·비교)', async () => {
    expect(
      toUtcSchedule({
        orderOpenAt: '2026-07-13T09:00:00+09:00',
        orderCloseAt: '2026-07-20T00:00:00.000Z',
        timezone: 'Asia/Seoul',
      }),
    ).toEqual({
      orderOpenAt: '2026-07-13T00:00:00.000Z',
      orderCloseAt: '2026-07-20T00:00:00.000Z',
      timezone: 'Asia/Seoul',
    });

    const { service, records } = makeService({}, makeRound({ status: 'DRAFT' }));
    await (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
      schedule: {
        orderOpenAt: '2026-07-13T09:00:00+09:00',
        orderCloseAt: '2026-07-20T09:00:00+09:00',
        auctionAt: '2026-07-20T18:00:00+09:00',
        deliveryStartAt: '2026-07-21T09:00:00+09:00',
        deliveryEndAt: '2026-07-21T18:00:00+09:00',
        timezone: 'Asia/Seoul',
      },
    });
    expect(records.get('saleRounds/round-1')?.['schedule']).toMatchObject({
      orderOpenAt: '2026-07-13T00:00:00.000Z',
      orderCloseAt: '2026-07-20T00:00:00.000Z',
      timezone: 'Asia/Seoul',
    });
  });

  it('seller update는 foreign-store item을 보존하고 matching item만 교체한다', async () => {
    const { service, records } = makeService(
      {
        'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
        'saleRoundItems/item-1': makeItem(),
        'saleRoundItems/item-foreign': makeItem({ id: 'item-foreign', storeId: 'store-2' }),
      },
      beforeOpen(),
    );

    await (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
      items: [{ productId: 'product-1', roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0 }],
    });

    expect(records.has('saleRoundItems/item-1')).toBe(false);
    expect(records.has('saleRoundItems/item-foreign')).toBe(true);
  });

  it('회차 상품 사용량이 transaction 안에서 확인되면 상품과 한도 변경을 함께 거부한다', async () => {
    const { service, records } = makeService(
      {
        'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
        'saleRoundItems/item-1': makeItem({ reservedQuantity: 1 }),
      },
      beforeOpen(),
    );

    await expect(
      (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
        limits: { maxDeliveryAddresses: 10, maxItemQuantity: 10 },
        items: [
          { productId: 'product-1', roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0 },
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(records.get('saleRoundItems/item-1')).toMatchObject({ reservedQuantity: 1 });
    expect(records.get('saleRounds/round-1')).toMatchObject({
      limits: { maxDeliveryAddresses: 15, maxItemQuantity: 30 },
    });
  });

  it('회차 수정은 transaction 진입 시점의 최신 상태가 편집 가능하지 않으면 거부한다', async () => {
    const { service, records, firestore } = makeService();
    const originalRunTransaction = firestore.runTransaction;
    firestore.runTransaction = jest.fn(async (callback) => {
      records.set('saleRounds/round-1', {
        ...records.get('saleRounds/round-1'),
        status: 'OPEN',
      });
      return originalRunTransaction(callback);
    });

    await expect(
      (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
        name: '최신 상태에서 수정 시도',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(records.get('saleRounds/round-1')).toMatchObject({
      status: 'OPEN',
      name: '7월 3주차 호접란',
    });
  });

  it.each([
    ['주문을 받는 중', '2026-07-14T00:30:00.000+09:00'],
    ['주문이 끝난 뒤', '2026-07-20T00:00:00.000+09:00'],
  ])('저장된 상태가 판매 예정이어도 %s이면 상품을 바꾸는 저장을 거절한다', async (_label, at) => {
    jest.setSystemTime(new Date(at));
    const { service, records } = makeService({
      'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
      'saleRoundItems/item-1': makeItem(),
    });
    await expect(
      (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
        items: [
          { productId: 'product-1', roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0 },
        ],
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: '작성 중 또는 판매 예정인 미사용 회차만 수정할 수 있습니다.',
    });
    expect(records.get('saleRoundItems/item-1')).toMatchObject({ roundPrice: 10000 });
  });

  it('작성 중인 회차는 적어 둔 주문 시작 시각이 지났어도 상품을 바꿀 수 있다', async () => {
    const { service } = makeService(
      {
        'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
        'saleRoundItems/item-1': makeItem(),
      },
      makeRound({ status: 'DRAFT' }),
    );
    await expect(
      (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
        items: [
          { productId: 'product-1', roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0 },
        ],
      }),
    ).resolves.toMatchObject({ items: [{ roundPrice: 12000 }] });
  });

  it('회차 수정은 읽은 뒤 다른 곳에서 바뀐 회차를 덮어쓰지 않고 409로 알린다', async () => {
    const { service, records } = makeService(
      {},
      makeRound({
        status: 'DRAFT',
        updatedAt: timestamp('2026-07-10T00:00:00.000Z') as never,
      }),
    );
    const update = (dto: Data) =>
      (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', dto);

    await expect(
      update({ name: '옛 화면의 이름', expectedUpdatedAt: '2026-07-09T23:59:59.000Z' }),
    ).rejects.toMatchObject({
      status: 409,
      message: '다른 곳에서 바뀌었어요. 새로 불러온 뒤 다시 저장해 주세요.',
    });
    expect(records.get('saleRounds/round-1')).toMatchObject({ name: '7월 3주차 호접란' });

    // 상세 응답의 updatedAt을 그대로 돌려보내면 저장되고, 비교용 값은 회차에 남기지 않는다.
    const read = await (service as any).getRound('store-1', 'round-1', 'seller-1', 'seller');
    const saved = await update({ name: '새 이름', expectedUpdatedAt: read.updatedAt });
    expect(saved).toMatchObject({ name: '새 이름' });
    expect(records.get('saleRounds/round-1')).not.toHaveProperty('expectedUpdatedAt');
  });

  it('회차 수정은 읽은 때의 updatedAt을 보내지 않는 요청도 지금처럼 받는다', async () => {
    const { service, records } = makeService();
    await (service as any).updateRound('store-1', 'round-1', 'seller-1', 'seller', {
      name: '새 이름',
    });
    expect(records.get('saleRounds/round-1')).toMatchObject({ name: '새 이름' });
  });

  it('seller copy는 source round의 foreign-store item을 제외한다', async () => {
    const { service } = makeService(
      {
        'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
        'saleRoundItems/item-1': makeItem(),
        'saleRoundItems/item-foreign': makeItem({ id: 'item-foreign', storeId: 'store-2' }),
      },
      makeRound({ status: 'OPEN' }),
    );

    const copied = await (service as any).copyRound('store-1', 'seller-1', 'seller', {
      name: '복사 회차',
      sourceRoundId: 'round-1',
      schedule: makeRound().schedule,
    });

    expect(copied.items).toHaveLength(1);
    expect(copied.items[0]).toMatchObject({ storeId: 'store-1', productId: 'product-1' });
  });

  it('회차 생성은 transaction 진입 전에 끝난 상품 삭제를 놓치지 않고 거부한다', async () => {
    const { service, records, firestore } = makeService({
      'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
    });
    const originalRunTransaction = firestore.runTransaction;
    firestore.runTransaction = jest.fn(async (callback) => {
      // 상품 삭제 transaction이 회차 생성 transaction보다 먼저 커밋된 상황
      records.delete('products/product-1');
      return originalRunTransaction(callback);
    });

    await expect(
      (service as any).createRound('store-1', 'seller-1', 'seller', {
        name: '삭제 경합 회차',
        schedule: makeRound().schedule,
        deliveryRegion: makeRound().deliveryRegion,
        limits: makeRound().limits,
        items: [
          { productId: 'product-1', roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0 },
        ],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const created = Array.from(records.keys()).filter(
      (path) =>
        path.startsWith('saleRoundItems/') ||
        (path.startsWith('saleRounds/') && path !== 'saleRounds/round-1'),
    );
    expect(created).toEqual([]);
  });

  it('회차 생성은 다른 가게 상품을 transaction 안에서 거부하고 정상 상품은 저장한다', async () => {
    const { service, records } = makeService({
      'products/product-1': { storeId: 'store-1', name: '공개 상품', images: ['a.jpg'] },
      'products/product-foreign': { storeId: 'store-2', name: '남의 상품', images: [] },
    });
    const input = (productId: string) => ({
      name: '새 회차',
      schedule: makeRound().schedule,
      deliveryRegion: makeRound().deliveryRegion,
      limits: makeRound().limits,
      items: [{ productId, roundPrice: 12000, saleLimitQuantity: 2, displayOrder: 0 }],
    });

    await expect(
      (service as any).createRound('store-1', 'seller-1', 'seller', input('product-foreign')),
    ).rejects.toBeInstanceOf(NotFoundException);

    const created = await (service as any).createRound(
      'store-1',
      'seller-1',
      'seller',
      input('product-1'),
    );
    expect(created.items).toHaveLength(1);
    expect(created.items[0]).toMatchObject({
      productId: 'product-1',
      productNameSnapshot: '공개 상품',
      productImageUrlSnapshot: 'a.jpg',
    });
    expect(records.get(`saleRounds/${created.id}`)).toMatchObject({ status: 'DRAFT' });
    expect(records.get(`saleRoundItems/${created.items[0].id}`)).toMatchObject({
      roundId: created.id,
      productId: 'product-1',
    });
  });

  describe('이번 회차 한마디(roundNote)', () => {
    const noteInput = (roundNote?: string) => ({
      name: '한마디 회차',
      schedule: makeRound().schedule,
      deliveryRegion: makeRound().deliveryRegion,
      limits: makeRound().limits,
      items: [
        {
          productId: 'product-1',
          roundPrice: 12000,
          saleLimitQuantity: 2,
          displayOrder: 0,
          roundNote,
        },
      ],
    });
    const product = { 'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] } };

    it('앞뒤 공백을 걷어 저장하고 응답에도 담는다', async () => {
      const { service, records } = makeService(product);

      const created = await (service as any).createRound(
        'store-1',
        'seller-1',
        'seller',
        noteInput('  설 앞이라 진분홍을 넉넉히 준비했어요.  '),
      );

      expect(created.items[0].roundNote).toBe('설 앞이라 진분홍을 넉넉히 준비했어요.');
      expect(records.get(`saleRoundItems/${created.items[0].id}`)!.roundNote).toBe(
        '설 앞이라 진분홍을 넉넉히 준비했어요.',
      );
    });

    it.each([
      ['보내지 않은', undefined],
      ['빈', ''],
      ['공백만 있는', '   '],
    ])(
      '%s 한마디는 키를 만들지 않는다(Firestore undefined 거부 포함)',
      async (_label, roundNote) => {
        const { service, records } = makeService(product);

        const created = await (service as any).createRound(
          'store-1',
          'seller-1',
          'seller',
          noteInput(roundNote),
        );

        const stored = records.get(`saleRoundItems/${created.items[0].id}`)!;
        expect(Object.prototype.hasOwnProperty.call(stored, 'roundNote')).toBe(false);
      },
    );

    it('회차 복사는 지난 회차 한마디를 옮기지 않는다', async () => {
      const { service } = makeService(
        {
          ...product,
          'saleRoundItems/item-1': makeItem({ roundNote: '지난 회차 한마디' }),
        },
        makeRound({ status: 'OPEN' }),
      );

      const copied = await (service as any).copyRound('store-1', 'seller-1', 'seller', {
        name: '복사 회차',
        sourceRoundId: 'round-1',
        schedule: makeRound().schedule,
      });

      expect(copied.items).toHaveLength(1);
      expect(copied.items[0].roundNote).toBeUndefined();
    });
  });

  describe('사진 없는 상품의 회차 항목 이미지 스냅샷', () => {
    const roundInput = (productIds: string[]) => ({
      name: '사진 없는 상품 회차',
      schedule: makeRound().schedule,
      deliveryRegion: makeRound().deliveryRegion,
      limits: makeRound().limits,
      items: productIds.map((productId, index) => ({
        productId,
        roundPrice: 12000,
        saleLimitQuantity: 2,
        displayOrder: index,
      })),
    });
    const noImageProducts = {
      'products/product-empty': { storeId: 'store-1', name: '빈 배열 상품', images: [] },
      'products/product-missing': { storeId: 'store-1', name: '이미지 필드 없는 상품' },
      'products/product-blank': { storeId: 'store-1', name: '빈 문자열 상품', images: [''] },
      'products/product-non-string': { storeId: 'store-1', name: '비문자열 상품', images: [42] },
    };
    const noImageIds = Object.keys(noImageProducts).map((path) => path.split('/')[1]);

    // Firestore는 undefined 필드를 거부하므로 저장되는 항목 문서에 undefined가 없어야 한다.
    function expectNoUndefinedFields(doc: Data) {
      for (const [key, value] of Object.entries(doc)) {
        expect([key, value]).not.toEqual([key, undefined]);
      }
    }

    it('회차 생성은 images가 비었거나 없는 상품의 스냅샷을 null로 저장한다', async () => {
      const { service, records } = makeService(noImageProducts);

      const created = await (service as any).createRound(
        'store-1',
        'seller-1',
        'seller',
        roundInput(noImageIds),
      );

      expect(created.items).toHaveLength(noImageIds.length);
      for (const item of created.items) {
        expect(item.productImageUrlSnapshot).toBeNull();
        const stored = records.get(`saleRoundItems/${item.id}`)!;
        expect(stored.productImageUrlSnapshot).toBeNull();
        expectNoUndefinedFields(stored);
      }
    });

    it('회차 수정은 images가 빈 배열인 상품으로 항목을 바꿔도 스냅샷을 null로 저장한다', async () => {
      const { service, records } = makeService(
        {
          ...noImageProducts,
          'saleRoundItems/item-1': makeItem(),
        },
        beforeOpen(),
      );

      const updated = await (service as any).updateRound(
        'store-1',
        'round-1',
        'seller-1',
        'seller',
        { items: roundInput(['product-empty', 'product-missing']).items },
      );

      expect(updated.items).toHaveLength(2);
      for (const item of updated.items) {
        expect(item.productImageUrlSnapshot).toBeNull();
        const stored = records.get(`saleRoundItems/${item.id}`)!;
        expect(stored.productImageUrlSnapshot).toBeNull();
        expectNoUndefinedFields(stored);
      }
    });

    it('회차 복사는 사진 없는 상품의 스냅샷을 null로 저장한다', async () => {
      const { service, records } = makeService(
        {
          'products/product-1': { storeId: 'store-1', name: '공개 상품', images: [] },
          'saleRoundItems/item-1': makeItem(),
        },
        makeRound({ status: 'OPEN' }),
      );

      const copied = await (service as any).copyRound('store-1', 'seller-1', 'seller', {
        name: '복사 회차',
        sourceRoundId: 'round-1',
        schedule: makeRound().schedule,
      });

      expect(copied.items).toHaveLength(1);
      expect(copied.items[0].productImageUrlSnapshot).toBeNull();
      expectNoUndefinedFields(records.get(`saleRoundItems/${copied.items[0].id}`)!);
    });
  });

  it('주문 시작·마감·한도 도달 상태를 순서대로 자동 전환한다', async () => {
    const opened = makeService();
    await expect(opened.service.refreshRoundStatus('store-1', 'round-1')).resolves.toMatchObject({
      status: 'OPEN',
    });

    const closed = makeService(
      {},
      makeRound({
        status: 'OPEN',
        schedule: { ...makeRound().schedule, orderCloseAt: '2026-07-14T00:00:00.000+09:00' },
      }),
    );
    await expect(closed.service.refreshRoundStatus('store-1', 'round-1')).resolves.toMatchObject({
      status: 'CLOSED',
    });

    const full = makeService(
      {},
      makeRound({
        status: 'OPEN',
        counters: {
          ...makeRound().counters,
          reservedDeliveryAddresses: 2,
          orderedDeliveryAddresses: 13,
        },
      }),
    );
    await expect(full.service.refreshRoundStatus('store-1', 'round-1')).resolves.toMatchObject({
      status: 'CLOSED',
    });
  });

  it('다른 판매자의 회차 쓰기를 거부하고 관리자는 허용한다', async () => {
    const { service, writes } = makeService();
    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'seller-2', 'seller', { status: 'OPEN' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(writes).toHaveLength(0);

    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'admin-1', 'admin', { status: 'OPEN' }),
    ).resolves.toMatchObject({ status: 'OPEN' });
  });

  it('회차 상태 역전과 순서 건너뛰기를 거부한다', async () => {
    const { service, writes } = makeService({}, makeRound({ status: 'OPEN' }));
    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'SCHEDULED',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(writes).toHaveLength(0);
  });

  it('상태 변경 transaction의 현재 상태가 목표 전이와 다르면 거부한다', async () => {
    const { service, records, firestore, writes } = makeService({}, makeRound({ status: 'OPEN' }));
    const originalRunTransaction = firestore.runTransaction;
    firestore.runTransaction = jest.fn(async (callback) => {
      records.set('saleRounds/round-1', {
        ...records.get('saleRounds/round-1'),
        status: 'SCHEDULED',
        closeReason: null,
      });
      return originalRunTransaction(callback);
    });

    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'CLOSED',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(writes.filter((write) => write.path === 'saleRounds/round-1')).toHaveLength(0);
  });

  it('주문 시작 전 수동 OPEN을 거부하고 시작 시각 이후에는 허용한다', async () => {
    const beforeOpen = makeService(
      {},
      makeRound({
        schedule: {
          ...makeRound().schedule,
          orderOpenAt: '2026-07-15T00:31:00.000+09:00',
        },
      }),
    );
    await expect(
      (beforeOpen.service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'OPEN',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const atOpen = makeService(
      {},
      makeRound({
        schedule: {
          ...makeRound().schedule,
          orderOpenAt: '2026-07-14T00:30:00.000+09:00',
        },
      }),
    );
    await expect(
      (atOpen.service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'OPEN',
      }),
    ).resolves.toMatchObject({ status: 'OPEN' });
  });

  it('용량 자동 마감은 원인을 기록하고 예약 반환 뒤 마감 전이면 다시 연다', async () => {
    const { service, records } = makeService(
      {},
      makeRound({
        status: 'OPEN',
        counters: { ...makeRound().counters, reservedDeliveryAddresses: 15 },
      }),
    );

    await expect(service.refreshRoundStatus('store-1', 'round-1')).resolves.toMatchObject({
      status: 'CLOSED',
      closeReason: 'CAPACITY',
    });
    records.set('saleRounds/round-1', {
      ...records.get('saleRounds/round-1'),
      counters: { ...makeRound().counters, reservedDeliveryAddresses: 14 },
    });
    await expect(service.refreshRoundStatus('store-1', 'round-1')).resolves.toMatchObject({
      status: 'OPEN',
      closeReason: null,
    });
  });

  it('일정·수동 마감 회차는 용량이 회복돼도 다시 열지 않는다', async () => {
    for (const closeReason of ['SCHEDULE_ENDED', 'MANUAL']) {
      const { service } = makeService(
        {},
        makeRound({
          status: 'CLOSED',
          closeReason: closeReason as SaleRound['closeReason'],
        }),
      );
      await expect(service.refreshRoundStatus('store-1', 'round-1')).resolves.toMatchObject({
        status: 'CLOSED',
        closeReason,
      });
    }
  });

  it('배송 보류 또는 미완료 주문이 남아 있으면 완료를 차단한다', async () => {
    const held = makeService(
      {},
      makeRound({
        status: 'CLOSED',
        counters: { ...makeRound().counters, heldOrderCount: 1 },
      }),
    );
    await expect(
      (held.service as any).completeRound('store-1', 'round-1', 'seller-1', 'seller'),
    ).rejects.toBeInstanceOf(ConflictException);

    const pending = makeService(
      { 'orders/order-1': { id: 'order-1', roundId: 'round-1', status: 'PREPARING' } },
      makeRound({ status: 'CLOSED' }),
    );
    await expect(
      (pending.service as any).completeRound('store-1', 'round-1', 'seller-1', 'seller'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('회차 취소는 모든 활성 주문 정리가 끝난 뒤에만 확정한다', async () => {
    const { service, roundLifecycle, records } = makeService(
      {
        'orders/order-1': { id: 'order-1', roundId: 'round-1', status: 'ACCEPTED' },
        'orders/order-2': { id: 'order-2', roundId: 'round-1', status: 'PENDING' },
      },
      makeRound({ status: 'OPEN' }),
    );
    await (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
      status: 'CANCELLED',
    });
    await (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
      status: 'CANCELLED',
    });

    expect(roundLifecycle.cancelForRound).toHaveBeenCalledTimes(2);
    expect(records.get('orders/order-1')).toMatchObject({ status: 'CANCELLED' });
    expect(records.get('orders/order-2')).toMatchObject({ status: 'CANCELLED' });
    expect(records.get('saleRounds/round-1')).toMatchObject({
      status: 'CANCELLED',
      cancellation: expect.objectContaining({ status: 'COMPLETED' }),
    });
  });

  it('배송 중인 주문이 있으면 환불을 시작하기 전에 회차 취소를 거절한다', async () => {
    const { service, roundLifecycle, records } = makeService(
      {
        'orders/order-1': { id: 'order-1', roundId: 'round-1', status: 'ACCEPTED' },
        'orders/order-2': { id: 'order-2', roundId: 'round-1', status: 'DELIVERING' },
      },
      makeRound({ status: 'CLOSED' }),
    );
    const before = records.get('saleRounds/round-1');

    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'CANCELLED',
      }),
    ).rejects.toThrow('배송 중인 주문 1건이 있어 회차를 취소할 수 없습니다.');
    // 어떤 주문도 환불·취소하지 않고, 회차에 취소 진행 기록도 남기지 않는다.
    expect(roundLifecycle.cancelForRound).not.toHaveBeenCalled();
    expect(records.get('orders/order-1')).toMatchObject({ status: 'ACCEPTED' });
    expect(records.get('saleRounds/round-1')).toEqual(before);
  });

  it('회차 취소 정리 실패는 실패 주문을 기록하고 재시도 가능한 상태를 보존한다', async () => {
    const { service, roundLifecycle, records } = makeService(
      {
        'orders/order-1': { id: 'order-1', roundId: 'round-1', status: 'ACCEPTED' },
      },
      makeRound({ status: 'OPEN' }),
    );
    roundLifecycle.cancelForRound
      .mockRejectedValueOnce(new Error('예약 반환 실패'))
      .mockImplementationOnce(async ({ orderId }: { orderId: string }) => {
        records.set(`orders/${orderId}`, {
          ...records.get(`orders/${orderId}`),
          status: 'CANCELLED',
          cancellation: { status: 'COMPLETED' },
        });
      });
    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'CANCELLED',
      }),
    ).rejects.toThrow('예약 반환 실패');
    expect(records.get('saleRounds/round-1')).toMatchObject({
      status: 'OPEN',
      cancellation: expect.objectContaining({
        status: 'LOCAL_FAILED',
        failedOrderId: 'order-1',
      }),
    });

    await expect(
      (service as any).updateStatus('store-1', 'round-1', 'seller-1', 'seller', {
        status: 'CANCELLED',
      }),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(roundLifecycle.cancelForRound).toHaveBeenCalledTimes(2);
  });

  it('활성 취소 lease는 두 번째 owner를 막고 만료 뒤에는 takeover를 허용한다', async () => {
    const { service, records } = makeService({}, makeRound({ status: 'OPEN' }));
    const state = (service as any).roundState as SaleRoundStateService;
    const firstClaim = { ownerId: 'worker-a', leaseId: 'lease-a' };
    const secondClaim = { ownerId: 'worker-b', leaseId: 'lease-b' };
    const input = {
      storeId: 'store-1',
      roundId: 'round-1',
      expectedStatus: 'OPEN',
      reason: '취소 복구',
    };

    await (state as any).claimCancellation(input, firstClaim);
    await expect((state as any).claimCancellation(input, secondClaim)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(records.get('saleRounds/round-1')?.['cancellation']).toMatchObject({
      status: 'CANCELLING',
      ownerId: 'worker-a',
      leaseId: 'lease-a',
    });

    records.set('saleRounds/round-1', {
      ...records.get('saleRounds/round-1'),
      cancellation: {
        ...records.get('saleRounds/round-1')?.['cancellation'],
        leaseExpiresAt: '2026-07-14T00:29:00.000+09:00',
      },
    });
    await expect((state as any).claimCancellation(input, secondClaim)).resolves.toMatchObject({
      done: false,
      claim: expect.objectContaining(secondClaim),
    });
    expect(records.get('saleRounds/round-1')?.['cancellation']).toMatchObject({
      ownerId: 'worker-b',
      leaseId: 'lease-b',
    });
  });

  it('소유권을 잃은 worker의 실패 기록은 새 owner의 lease를 덮어쓰지 않는다', async () => {
    const { service, records } = makeService({}, makeRound({ status: 'OPEN' }));
    const state = (service as any).roundState as SaleRoundStateService;
    const firstClaim = { ownerId: 'worker-a', leaseId: 'lease-a' };
    const secondClaim = { ownerId: 'worker-b', leaseId: 'lease-b' };
    const input = {
      storeId: 'store-1',
      roundId: 'round-1',
      expectedStatus: 'OPEN',
      reason: '취소 복구',
    };

    await (state as any).claimCancellation(input, firstClaim);
    records.set('saleRounds/round-1', {
      ...records.get('saleRounds/round-1'),
      cancellation: {
        ...records.get('saleRounds/round-1')?.['cancellation'],
        leaseExpiresAt: '2026-07-14T00:29:00.000+09:00',
      },
    });
    await (state as any).claimCancellation(input, secondClaim);

    await expect(
      (state as any).recordCancellationFailure(
        'store-1',
        'round-1',
        '오래된 worker 실패',
        'order-1',
        firstClaim,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(records.get('saleRounds/round-1')?.['cancellation']).toMatchObject({
      status: 'CANCELLING',
      ownerId: 'worker-b',
      leaseId: 'lease-b',
    });
  });

  it('worker가 중단된 CANCELLING 회차는 lease 만료 뒤 재시도로 CANCELLED에 수렴한다', async () => {
    const { service, records, roundLifecycle } = makeService({}, makeRound({ status: 'OPEN' }));
    const state = (service as any).roundState as SaleRoundStateService;
    await (state as any).claimCancellation(
      {
        storeId: 'store-1',
        roundId: 'round-1',
        expectedStatus: 'OPEN',
        reason: '중단 복구',
      },
      { ownerId: 'crashed-worker', leaseId: 'crashed-lease' },
    );
    records.set('saleRounds/round-1', {
      ...records.get('saleRounds/round-1'),
      cancellation: {
        ...records.get('saleRounds/round-1')?.['cancellation'],
        leaseExpiresAt: '2026-07-14T00:29:00.000+09:00',
      },
    });

    await expect(
      state.cancel({
        storeId: 'store-1',
        roundId: 'round-1',
        reason: '중단 복구',
      }),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    expect(roundLifecycle.cancelForRound).not.toHaveBeenCalled();
    expect(records.get('saleRounds/round-1')?.['cancellation']).toMatchObject({
      status: 'COMPLETED',
      ownerId: null,
      leaseId: null,
    });
  });

  it('Firestore Timestamp를 ISO8601로 정규화한 뒤 최신순으로 정렬한다', async () => {
    const { service } = makeService({
      'saleRounds/round-1': { ...makeRound(), createdAt: timestamp('2026-07-10T00:00:00.000Z') },
      'saleRounds/round-2': {
        ...makeRound({ id: 'round-2' }),
        createdAt: timestamp('2026-07-12T00:00:00.000Z'),
      },
    });

    await expect(
      (service as any).listSellerRounds('store-1', 'seller-1', 'seller'),
    ).resolves.toMatchObject({
      items: [
        { id: 'round-2', createdAt: '2026-07-12T00:00:00.000Z' },
        { id: 'round-1', createdAt: '2026-07-10T00:00:00.000Z' },
      ],
    });
  });

  describe('public read purity exact live rebind (51A)', () => {
    it('1. public list: ZERO state write', async () => {
      const { service, firestore, writes, records } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: 'SCHEDULED' }),
      );
      const before = JSON.stringify(records.get('saleRounds/round-1'));

      const result = await service.listPublicRounds('store-1');

      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({ id: 'round-1', status: 'OPEN' });
      expect(writes).toHaveLength(0);
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(JSON.stringify(records.get('saleRounds/round-1'))).toBe(before);
      expect(records.get('saleRounds/round-1')).toMatchObject({ status: 'SCHEDULED' });
    });

    it('2. public detail: ZERO state write', async () => {
      const closing = makeRound({
        status: 'OPEN',
        schedule: { ...makeRound().schedule, orderCloseAt: '2026-07-14T00:00:00.000+09:00' },
      });
      const { service, firestore, writes, records } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        closing,
      );
      const before = JSON.stringify(records.get('saleRounds/round-1'));

      const round = await service.getPublicRound('store-1', 'round-1');

      expect(round).toMatchObject({
        id: 'round-1',
        status: 'CLOSED',
        closeReason: 'SCHEDULE_ENDED',
      });
      expect(writes).toHaveLength(0);
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(JSON.stringify(records.get('saleRounds/round-1'))).toBe(before);
      expect(records.get('saleRounds/round-1')).toMatchObject({ status: 'OPEN' });
    });

    it('3. public list: ZERO refreshRoundStatus invocation', async () => {
      const { service, firestore } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: 'OPEN' }),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      await service.listPublicRounds('store-1');

      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
    });

    it('4. public detail: ZERO refreshRoundStatus invocation', async () => {
      const { service, firestore } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: 'OPEN' }),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      await service.getPublicRound('store-1', 'round-1');

      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
    });

    it('5. scheduled/open boundary: pure effective status correct', async () => {
      const stored = makeRound({ status: 'SCHEDULED' });
      const listHarness = makeService({ 'saleRoundItems/item-1': makeItem() }, stored);
      const listed = await listHarness.service.listPublicRounds('store-1');
      expect(listed.items[0]).toMatchObject({ id: 'round-1', status: 'OPEN' });
      expect(listHarness.writes).toHaveLength(0);
      expect(listHarness.records.get('saleRounds/round-1')).toMatchObject({ status: 'SCHEDULED' });
      // Public projection (54A): explicit allowlist only — internal
      // cancellation/counters/timestamps are never exposed.
      expect(listed.items[0]).not.toHaveProperty('cancellation');
      expect(listed.items[0]).not.toHaveProperty('counters');
      expect(listed.items[0]).not.toHaveProperty('createdAt');
      expect(listed.items[0]).not.toHaveProperty('updatedAt');
      expect(listed.items[0]).not.toHaveProperty('cancelledAt');
      expect(listed.items[0]).not.toHaveProperty('completedAt');
      expect(Object.keys(listed.items[0]).sort()).toEqual(
        [
          'carrotLandingUrl',
          'closeReason',
          'deliveryRegion',
          'id',
          'limits',
          'name',
          'schedule',
          'status',
          'storeId',
        ].sort(),
      );

      const detailHarness = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: 'SCHEDULED' }),
      );
      const detailed = await detailHarness.service.getPublicRound('store-1', 'round-1');
      expect(detailed).toMatchObject({ id: 'round-1', status: 'OPEN' });
      expect(detailHarness.writes).toHaveLength(0);
      expect(detailHarness.records.get('saleRounds/round-1')).toMatchObject({
        status: 'SCHEDULED',
      });
    });

    it('6. open/closed boundary: pure effective status correct', async () => {
      const closing = makeRound({
        status: 'OPEN',
        schedule: { ...makeRound().schedule, orderCloseAt: '2026-07-14T00:00:00.000+09:00' },
      });
      const listHarness = makeService({ 'saleRoundItems/item-1': makeItem() }, { ...closing });
      const listed = await listHarness.service.listPublicRounds('store-1');
      expect(listed.items[0]).toMatchObject({ status: 'CLOSED', closeReason: 'SCHEDULE_ENDED' });
      expect(listHarness.writes).toHaveLength(0);
      expect(listHarness.records.get('saleRounds/round-1')).toMatchObject({ status: 'OPEN' });

      const detailHarness = makeService({ 'saleRoundItems/item-1': makeItem() }, { ...closing });
      const detailed = await detailHarness.service.getPublicRound('store-1', 'round-1');
      expect(detailed).toMatchObject({ status: 'CLOSED', closeReason: 'SCHEDULE_ENDED' });
      expect(detailHarness.writes).toHaveLength(0);
      expect(detailHarness.records.get('saleRounds/round-1')).toMatchObject({ status: 'OPEN' });
    });

    it('7. completed: persisted terminal semantics preserved', async () => {
      const stored = makeRound({ status: 'COMPLETED' });
      const { service, firestore, writes, records } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        stored,
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      const listed = await service.listPublicRounds('store-1');
      expect(listed.items[0]).toMatchObject({ status: 'COMPLETED' });

      const detailed = await service.getPublicRound('store-1', 'round-1');
      expect(detailed).toMatchObject({ status: 'COMPLETED' });

      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
      expect(records.get('saleRounds/round-1')).toMatchObject({ status: 'COMPLETED' });
    });

    it('8. hidden items: public response exclusion preserved', async () => {
      const { service, firestore, writes } = makeService(
        {
          'saleRoundItems/item-1': makeItem({ id: 'item-1', status: 'ACTIVE', displayOrder: 1 }),
          'saleRoundItems/item-hidden': makeItem({
            id: 'item-hidden',
            status: 'HIDDEN',
            displayOrder: 0,
          }),
        },
        makeRound({ status: 'OPEN' }),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      const round = await service.getPublicRound('store-1', 'round-1');

      expect(round.items.map((item) => item.id)).toEqual(['item-1']);
      expect(round.items.some((item) => item.status === 'HIDDEN')).toBe(false);
      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
    });

    it('9. seller authenticated read/mutation path: existing persistence behavior regression 없음', async () => {
      const { service, firestore, records } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: 'SCHEDULED' }),
      );

      const round = await (service as any).getRound('store-1', 'round-1', 'seller-1', 'seller');

      // Seller path still uses refresh/persist semantics (transition persisted).
      expect(round).toMatchObject({ status: 'OPEN' });
      expect(firestore.runTransaction).toHaveBeenCalled();
      expect(records.get('saleRounds/round-1')).toMatchObject({ status: 'OPEN' });
      // Seller read keeps internal fields and hidden-item contract untouched.
      expect(round).toHaveProperty('cancellation');
      expect(round).toHaveProperty('counters');
    });
  });

  describe('public response projection minimization (54A)', () => {
    const PUBLIC_ROUND_KEYS = [
      'carrotLandingUrl',
      'closeReason',
      'deliveryRegion',
      'id',
      'limits',
      'name',
      'schedule',
      'status',
      'storeId',
    ].sort();
    const PUBLIC_ITEM_KEYS = [
      'displayOrder',
      'id',
      'productId',
      'productImageUrlSnapshot',
      'productNameSnapshot',
      'roundId',
      'roundPrice',
      'saleLimitQuantity',
      'status',
      'storeId',
    ].sort();

    function makeLeasedCancellation() {
      return {
        status: 'CANCELLING',
        reason: '판매 회차 취소',
        failedOrderId: 'order-1',
        ownerId: 'worker-a',
        leaseId: 'lease-a',
        leaseExpiresAt: '2026-07-14T01:00:00.000+09:00',
        updatedAt: '2026-07-14T00:30:00.000+09:00',
        completedAt: null,
      };
    }

    it('1. public list excludes internal round metadata and keeps exact allowlist', async () => {
      const { service, firestore, writes } = makeService(
        { 'saleRoundItems/item-1': makeItem({ reservedQuantity: 2, orderedQuantity: 1 }) },
        makeRound({
          status: 'OPEN',
          cancellation: makeLeasedCancellation() as never,
          counters: {
            reservedDeliveryAddresses: 3,
            reservedItemQuantity: 5,
            orderedDeliveryAddresses: 7,
            orderedItemQuantity: 9,
            heldOrderCount: 1,
          },
        }),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      const result = await service.listPublicRounds('store-1');

      expect(result.items).toHaveLength(1);
      const summary = result.items[0] as unknown as Record<string, unknown>;
      expect(Object.keys(summary).sort()).toEqual(PUBLIC_ROUND_KEYS);
      expect(summary).toMatchObject({
        id: 'round-1',
        storeId: 'store-1',
        status: 'OPEN',
        schedule: expect.objectContaining({ timezone: 'Asia/Seoul' }),
      });
      expect(summary).not.toHaveProperty('cancellation');
      expect(summary).not.toHaveProperty('counters');
      expect(summary).not.toHaveProperty('items');
      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
    });

    it('2. public detail excludes cancellation lease metadata with effective status', async () => {
      const { service, firestore, writes } = makeService(
        { 'saleRoundItems/item-1': makeItem() },
        makeRound({ status: 'OPEN', cancellation: makeLeasedCancellation() as never }),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      const round = await service.getPublicRound('store-1', 'round-1');

      expect(round).toMatchObject({ id: 'round-1', storeId: 'store-1', status: 'OPEN' });
      expect(Object.keys(round).sort()).toEqual([...PUBLIC_ROUND_KEYS, 'items'].sort());
      expect(round).not.toHaveProperty('cancellation');
      expect(round).not.toHaveProperty('counters');
      expect(round).not.toHaveProperty('createdAt');
      expect(round).not.toHaveProperty('updatedAt');
      expect(refresh).not.toHaveBeenCalled();
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
    });

    it('3. public detail items exclude internal quantity metadata and keep exact allowlist', async () => {
      const { service, firestore, writes } = makeService(
        {
          'saleRoundItems/item-1': makeItem({
            id: 'item-1',
            status: 'SOLD_OUT',
            displayOrder: 0,
            reservedQuantity: 4,
            orderedQuantity: 6,
          }),
        },
        makeRound({ status: 'OPEN' }),
      );

      const round = await service.getPublicRound('store-1', 'round-1');

      expect(round.items).toHaveLength(1);
      const item = round.items[0] as unknown as Record<string, unknown>;
      expect(Object.keys(item).sort()).toEqual(PUBLIC_ITEM_KEYS);
      // SOLD_OUT display contract preserved through the projection.
      expect(item).toMatchObject({
        id: 'item-1',
        roundId: 'round-1',
        storeId: 'store-1',
        productId: 'product-1',
        status: 'SOLD_OUT',
        displayOrder: 0,
      });
      expect(item).not.toHaveProperty('reservedQuantity');
      expect(item).not.toHaveProperty('orderedQuantity');
      expect(item).not.toHaveProperty('createdAt');
      expect(item).not.toHaveProperty('updatedAt');
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
    });

    it('4. seller management read keeps full internal shape (projection regression guard)', async () => {
      const { service } = makeService(
        {
          'saleRoundItems/item-1': makeItem({
            id: 'item-1',
            status: 'HIDDEN',
            reservedQuantity: 2,
            orderedQuantity: 3,
          }),
        },
        makeRound({ status: 'OPEN', cancellation: makeLeasedCancellation() as never }),
      );

      const listed = await (service as any).listSellerRounds('store-1', 'seller-1', 'seller');
      expect(listed.items[0]).toHaveProperty('cancellation');
      expect(listed.items[0]).toHaveProperty('counters');
      expect(listed.items[0]).toHaveProperty('createdAt');

      const round = await (service as any).getRound('store-1', 'round-1', 'seller-1', 'seller');
      expect(round).toHaveProperty('cancellation');
      expect(round).toHaveProperty('counters');
      expect(round.cancellation).toMatchObject({ ownerId: 'worker-a', leaseId: 'lease-a' });
      // Seller keeps HIDDEN items with internal quantity metadata.
      expect(round.items.map((item: { id: string }) => item.id)).toEqual(['item-1']);
      expect(round.items[0]).toMatchObject({ reservedQuantity: 2, orderedQuantity: 3 });
      expect(round.items[0]).toHaveProperty('createdAt');
    });

    it('5. effective SOLD_OUT keeps the exact item allowlist (no raw counts)', async () => {
      const { service } = makeService(
        {
          'saleRoundItems/item-1': makeItem({
            saleLimitQuantity: 10,
            reservedQuantity: 3,
            orderedQuantity: 7,
          }),
        },
        makeRound({ status: 'OPEN' }),
      );

      const round = await service.getPublicRound('store-1', 'round-1');

      const item = round.items[0] as unknown as Record<string, unknown>;
      expect(item.status).toBe('SOLD_OUT');
      expect(Object.keys(item).sort()).toEqual(PUBLIC_ITEM_KEYS);
    });
  });

  describe('public sold-out display (결제 대기 예약도 품절에 포함)', () => {
    async function publicItemStatus(item: Data) {
      const { service, firestore, writes, records } = makeService(
        { 'saleRoundItems/item-1': makeItem(item) },
        makeRound({ status: 'OPEN' }),
      );
      const stored = JSON.stringify(records.get('saleRoundItems/item-1'));
      const round = await service.getPublicRound('store-1', 'round-1');
      expect(writes).toHaveLength(0);
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(JSON.stringify(records.get('saleRoundItems/item-1'))).toBe(stored);
      return round.items[0]?.status;
    }

    it.each([
      ['주문만으로 한도 도달', { reservedQuantity: 0, orderedQuantity: 10 }],
      ['15분 결제 대기 예약만으로 한도 도달', { reservedQuantity: 10, orderedQuantity: 0 }],
      ['예약과 주문 합으로 한도 도달', { reservedQuantity: 4, orderedQuantity: 6 }],
      ['한도 초과(경합 잔재)', { reservedQuantity: 6, orderedQuantity: 6 }],
    ])(
      'ACTIVE 상품은 %s이면 공개 조회에서 SOLD_OUT이고 저장값은 그대로다',
      async (_label, counts) => {
        await expect(publicItemStatus({ saleLimitQuantity: 10, ...counts })).resolves.toBe(
          'SOLD_OUT',
        );
      },
    );

    it('한도까지 1개라도 남으면 ACTIVE를 유지한다', async () => {
      await expect(
        publicItemStatus({ saleLimitQuantity: 10, reservedQuantity: 4, orderedQuantity: 5 }),
      ).resolves.toBe('ACTIVE');
    });

    it('결제 대기 예약이 풀리면 다음 공개 조회에서 다시 ACTIVE다', async () => {
      const { service, records } = makeService(
        {
          'saleRoundItems/item-1': makeItem({
            saleLimitQuantity: 10,
            reservedQuantity: 2,
            orderedQuantity: 8,
          }),
        },
        makeRound({ status: 'OPEN' }),
      );
      await expect(service.getPublicRound('store-1', 'round-1')).resolves.toMatchObject({
        items: [{ id: 'item-1', status: 'SOLD_OUT' }],
      });

      records.set('saleRoundItems/item-1', {
        ...records.get('saleRoundItems/item-1'),
        reservedQuantity: 0,
      });

      await expect(service.getPublicRound('store-1', 'round-1')).resolves.toMatchObject({
        items: [{ id: 'item-1', status: 'ACTIVE' }],
      });
    });

    it.each(['SOLD_OUT', 'CLOSED'])(
      '저장값 %s 상품은 수량과 관계없이 그대로 보인다',
      async (status) => {
        await expect(
          publicItemStatus({
            status,
            saleLimitQuantity: 10,
            reservedQuantity: 0,
            orderedQuantity: 0,
          }),
        ).resolves.toBe(status);
      },
    );

    it('한도에 닿은 HIDDEN 상품은 계속 공개 응답에서 빠진다', async () => {
      const { service } = makeService(
        {
          'saleRoundItems/item-hidden': makeItem({
            id: 'item-hidden',
            status: 'HIDDEN',
            saleLimitQuantity: 1,
            orderedQuantity: 1,
          }),
        },
        makeRound({ status: 'OPEN' }),
      );

      await expect(service.getPublicRound('store-1', 'round-1')).resolves.toMatchObject({
        items: [],
      });
    });

    it.each([
      ['수량 문자열', { reservedQuantity: '1' }],
      ['수량 NaN', { orderedQuantity: Number.NaN }],
      ['한도 누락', { saleLimitQuantity: undefined }],
    ])('수량 상태가 손상되면(%s) 구매 가능으로 보이지 않는다', async (_label, broken) => {
      await expect(publicItemStatus({ saleLimitQuantity: 10, ...broken })).resolves.toBe(
        'SOLD_OUT',
      );
    });

    it('판매자 회차 상세는 저장된 상품 상태와 내부 수량을 그대로 돌려준다', async () => {
      const { service } = makeService(
        {
          'saleRoundItems/item-1': makeItem({
            saleLimitQuantity: 10,
            reservedQuantity: 4,
            orderedQuantity: 6,
          }),
        },
        makeRound({ status: 'OPEN' }),
      );

      const round = await (service as any).getRound('store-1', 'round-1', 'seller-1', 'seller');
      expect(round.items[0]).toMatchObject({
        status: 'ACTIVE',
        reservedQuantity: 4,
        orderedQuantity: 6,
      });
    });
  });

  describe('seller round list effective status (read-only)', () => {
    it('주문 시작이 지난 판매 예정 회차는 판매 중으로, 마감이 지난 판매 중 회차는 일정 마감으로 보이고 저장하지 않는다', async () => {
      const opened = makeRound({ id: 'round-1', status: 'SCHEDULED' });
      const ended = makeRound({
        id: 'round-2',
        status: 'OPEN',
        schedule: { ...makeRound().schedule, orderCloseAt: '2026-07-14T00:00:00.000+09:00' },
      });
      const upcoming = makeRound({
        id: 'round-3',
        status: 'SCHEDULED',
        schedule: { ...makeRound().schedule, orderOpenAt: '2026-07-15T00:00:00.000+09:00' },
      });
      const { service, firestore, writes, records } = makeService(
        {
          'saleRounds/round-2': ended as unknown as Data,
          'saleRounds/round-3': upcoming as unknown as Data,
        },
        opened,
      );
      const before = ['round-1', 'round-2', 'round-3'].map((id) =>
        JSON.stringify(records.get(`saleRounds/${id}`)),
      );
      const refresh = jest.spyOn(service, 'refreshRoundStatus');

      const listed = await (service as any).listSellerRounds('store-1', 'seller-1', 'seller');
      const byId = Object.fromEntries(
        listed.items.map((round: SaleRound) => [round.id, round]),
      ) as Record<string, SaleRound>;

      expect(byId['round-1']).toMatchObject({ status: 'OPEN', closeReason: null });
      expect(byId['round-2']).toMatchObject({ status: 'CLOSED', closeReason: 'SCHEDULE_ENDED' });
      expect(byId['round-3']).toMatchObject({ status: 'SCHEDULED', closeReason: null });
      expect(writes).toHaveLength(0);
      expect(firestore.runTransaction).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      expect(
        ['round-1', 'round-2', 'round-3'].map((id) =>
          JSON.stringify(records.get(`saleRounds/${id}`)),
        ),
      ).toEqual(before);
    });

    it('한도가 찬 판매 중 회차는 한도 마감으로 보인다', async () => {
      const { service, writes } = makeService(
        {},
        makeRound({
          status: 'OPEN',
          counters: { ...makeRound().counters, reservedItemQuantity: 10, orderedItemQuantity: 20 },
        }),
      );

      await expect(
        (service as any).listSellerRounds('store-1', 'seller-1', 'seller'),
      ).resolves.toMatchObject({ items: [{ status: 'CLOSED', closeReason: 'CAPACITY' }] });
      expect(writes).toHaveLength(0);
    });

    it.each(['DRAFT', 'COMPLETED', 'CANCELLED'])(
      '%s 회차는 일정이 지나도 저장 상태 그대로 보인다',
      async (status) => {
        const { service } = makeService(
          {},
          makeRound({
            status: status as SaleRound['status'],
            schedule: { ...makeRound().schedule, orderCloseAt: '2026-07-14T00:00:00.000+09:00' },
          }),
        );

        await expect(
          (service as any).listSellerRounds('store-1', 'seller-1', 'seller'),
        ).resolves.toMatchObject({ items: [{ status }] });
      },
    );

    it('취소 처리 중인 회차는 일정이 지나도 저장 상태를 유지한다', async () => {
      const { service } = makeService(
        {},
        makeRound({
          status: 'OPEN',
          cancellation: {
            status: 'LOCAL_FAILED',
            reason: '판매 회차 취소',
            failedOrderId: 'order-1',
            updatedAt: '2026-07-14T00:00:00.000+09:00',
            completedAt: null,
          },
          schedule: { ...makeRound().schedule, orderCloseAt: '2026-07-14T00:00:00.000+09:00' },
        }),
      );

      await expect(
        (service as any).listSellerRounds('store-1', 'seller-1', 'seller'),
      ).resolves.toMatchObject({
        items: [{ status: 'OPEN', cancellation: { status: 'LOCAL_FAILED' } }],
      });
    });
  });

  describe('지난 회차 대비 가격(card-discount): previousRoundPrice', () => {
    // 지금 회차(round-1)는 7/13 주문 시작. 그보다 이른 마감 회차 가운데 가장 늦은 것이 직전 회차다.
    function pastRound(
      id: string,
      orderOpenAt: string,
      orderCloseAt: string,
      overrides: Partial<SaleRound> = {},
    ): Data {
      return makeRound({
        id,
        status: 'CLOSED',
        closeReason: 'SCHEDULE_ENDED',
        schedule: { ...makeRound().schedule, orderOpenAt, orderCloseAt },
        ...overrides,
      });
    }

    function currentItems(): Record<string, Data> {
      return {
        'saleRoundItems/item-1': makeItem({
          id: 'item-1',
          productId: 'product-1',
          roundPrice: 10000,
          displayOrder: 0,
        }),
        'saleRoundItems/item-2': makeItem({
          id: 'item-2',
          productId: 'product-2',
          roundPrice: 20000,
          displayOrder: 1,
        }),
      };
    }

    function prevItem(
      id: string,
      roundId: string,
      productId: string,
      roundPrice: number,
      extra: Data = {},
    ) {
      return makeItem({ id, roundId, productId, roundPrice, ...extra });
    }

    function itemsByProduct(round: { items: Array<{ productId: string }> }): Record<string, Data> {
      return Object.fromEntries(round.items.map((item) => [item.productId, item]));
    }

    const PREV_OPEN = '2026-07-06T00:00:00.000+09:00';
    const PREV_CLOSE = '2026-07-12T00:00:00.000+09:00';

    it('직전 CLOSED 회차의 같은 상품 판매가를 붙이고, 더 오래된·취소·다른 가게·미래 회차는 쓰지 않는다', async () => {
      const { service, collectionCalls, writes } = makeService({
        ...currentItems(),
        'saleRounds/round-prev': pastRound('round-prev', PREV_OPEN, PREV_CLOSE),
        'saleRounds/round-older': pastRound(
          'round-older',
          '2026-06-29T00:00:00.000+09:00',
          '2026-07-05T00:00:00.000+09:00',
          { status: 'COMPLETED' },
        ),
        'saleRounds/round-cancelled': pastRound(
          'round-cancelled',
          '2026-07-09T00:00:00.000+09:00',
          '2026-07-10T00:00:00.000+09:00',
          { status: 'CANCELLED' },
        ),
        'saleRounds/round-other-store': pastRound(
          'round-other-store',
          '2026-07-10T00:00:00.000+09:00',
          '2026-07-11T00:00:00.000+09:00',
          { storeId: 'store-2' },
        ),
        'saleRounds/round-next': makeRound({
          id: 'round-next',
          status: 'SCHEDULED',
          schedule: {
            ...makeRound().schedule,
            orderOpenAt: '2026-07-20T00:00:00.000+09:00',
            orderCloseAt: '2026-07-27T00:00:00.000+09:00',
          },
        }) as unknown as Data,
        'saleRoundItems/prev-1': prevItem('prev-1', 'round-prev', 'product-1', 13000),
        'saleRoundItems/older-2': prevItem('older-2', 'round-older', 'product-2', 25000),
        'saleRoundItems/cancelled-1': prevItem(
          'cancelled-1',
          'round-cancelled',
          'product-1',
          99000,
        ),
        'saleRoundItems/other-1': prevItem('other-1', 'round-other-store', 'product-1', 88000, {
          storeId: 'store-2',
        }),
        'saleRoundItems/next-1': prevItem('next-1', 'round-next', 'product-1', 50000),
      });

      const byProduct = itemsByProduct(await service.getPublicRound('store-1', 'round-1'));

      expect(byProduct['product-1']['previousRoundPrice']).toBe(13000);
      // 직전 회차에 없는 상품은 더 오래된 회차 값으로 채우지 않는다.
      expect(byProduct['product-2']).not.toHaveProperty('previousRoundPrice');
      // 회차 목록 1회 + 지금 회차 상품 1회 + 직전 회차 상품 1회. 저장은 하지 않는다.
      // 회차 목록은 주문 가능 회차 1회 + 지금 회차보다 주문 시작이 이른 지난 회차 1회(상한)만 읽는다.
      expect(
        collectionCalls.filter(({ name }) => name === 'saleRounds').map(({ filters }) => filters),
      ).toEqual(
        expect.arrayContaining([
          [
            ['storeId', '==', 'store-1'],
            ['status', 'in', ['SCHEDULED', 'OPEN']],
          ],
          [
            ['storeId', '==', 'store-1'],
            ['status', 'in', ['CLOSED', 'COMPLETED']],
            ['schedule.orderOpenAt', '<', '2026-07-13T00:00:00.000+09:00'],
          ],
        ]),
      );
      expect(collectionCalls.filter(({ name }) => name === 'saleRounds')).toHaveLength(2);
      expect(collectionCalls.filter(({ name }) => name === 'saleRoundItems')).toHaveLength(2);
      expect(writes).toHaveLength(0);
    });

    it('직전 CLOSED 회차에 그 상품이 없거나 숨김이면 필드를 넣지 않는다', async () => {
      const { service } = makeService({
        ...currentItems(),
        'saleRounds/round-prev': pastRound('round-prev', PREV_OPEN, PREV_CLOSE),
        'saleRoundItems/prev-other': prevItem('prev-other', 'round-prev', 'product-9', 9000),
        'saleRoundItems/prev-hidden': prevItem('prev-hidden', 'round-prev', 'product-1', 13000, {
          status: 'HIDDEN',
        }),
      });

      const round = await service.getPublicRound('store-1', 'round-1');

      for (const item of round.items) expect(item).not.toHaveProperty('previousRoundPrice');
    });

    it('직전 마감 회차가 없으면 필드를 넣지 않고 직전 회차 상품도 읽지 않는다', async () => {
      const { service, collectionCalls } = makeService(currentItems());

      const round = await service.getPublicRound('store-1', 'round-1');

      for (const item of round.items) expect(item).not.toHaveProperty('previousRoundPrice');
      expect(collectionCalls.filter(({ name }) => name === 'saleRoundItems')).toHaveLength(1);
    });

    it('직전 회차 가격이 같거나 높아도 실제 판매가를 그대로 싣는다(표시 여부는 소비자 화면이 정한다)', async () => {
      const { service } = makeService({
        ...currentItems(),
        'saleRounds/round-prev': pastRound('round-prev', PREV_OPEN, PREV_CLOSE),
        'saleRoundItems/prev-1': prevItem('prev-1', 'round-prev', 'product-1', 10000),
        'saleRoundItems/prev-2': prevItem('prev-2', 'round-prev', 'product-2', 18000),
      });

      const byProduct = itemsByProduct(await service.getPublicRound('store-1', 'round-1'));

      expect(byProduct['product-1']['previousRoundPrice']).toBe(10000);
      expect(byProduct['product-2']['previousRoundPrice']).toBe(18000);
    });

    it('저장 상태가 OPEN이어도 주문 마감이 지난 회차는 실효 상태 CLOSED로 보고 직전 회차로 고른다', async () => {
      const { service, writes } = makeService({
        ...currentItems(),
        'saleRounds/round-prev': pastRound('round-prev', PREV_OPEN, PREV_CLOSE),
        'saleRounds/round-late-open': pastRound(
          'round-late-open',
          '2026-07-08T00:00:00.000+09:00',
          '2026-07-12T12:00:00.000+09:00',
          { status: 'OPEN', closeReason: null },
        ),
        'saleRoundItems/prev-1': prevItem('prev-1', 'round-prev', 'product-1', 13000),
        'saleRoundItems/late-1': prevItem('late-1', 'round-late-open', 'product-1', 11000),
      });

      const byProduct = itemsByProduct(await service.getPublicRound('store-1', 'round-1'));

      expect(byProduct['product-1']['previousRoundPrice']).toBe(11000);
      expect(writes).toHaveLength(0);
    });

    it('주문 시작이 같은 마감 회차는 마감이 늦은 것을 고르고, 자기 자신은 고르지 않는다', () => {
      const current = makeRound();
      const a = pastRound('round-a', PREV_OPEN, '2026-07-10T00:00:00.000+09:00');
      const b = pastRound('round-b', PREV_OPEN, '2026-07-11T00:00:00.000+09:00');
      expect(selectPreviousClosedRound(current, [a, b] as SaleRound[])?.id).toBe('round-b');
      expect(selectPreviousClosedRound(current, [b, a] as SaleRound[])?.id).toBe('round-b');
      expect(selectPreviousClosedRound(current, [{ ...current, status: 'CLOSED' }])).toBeNull();
    });
  });

  describe('공개 회차 묶음 응답(?include=items): 회차 N+1 제거', () => {
    function closedRound(id: string, orderOpenAt: string, status: SaleRound['status'] = 'CLOSED') {
      return makeRound({
        id,
        status,
        closeReason: status === 'CLOSED' ? 'SCHEDULE_ENDED' : null,
        schedule: {
          ...makeRound().schedule,
          orderOpenAt,
          orderCloseAt: orderOpenAt.replace('T00:00', 'T12:00'),
        },
      }) as unknown as Data;
    }

    // round-1(판매 중, 7/13 시작) + 판매 예정 1개 + 마감·완료 4개(7/06 > 6/29 > 6/22 > 6/15)
    function feedRecords(): Record<string, Data> {
      return {
        'saleRounds/round-next': makeRound({
          id: 'round-next',
          status: 'SCHEDULED',
          schedule: {
            ...makeRound().schedule,
            orderOpenAt: '2026-07-20T00:00:00.000+09:00',
            orderCloseAt: '2026-07-27T00:00:00.000+09:00',
          },
        }),
        'saleRounds/past-1': closedRound('past-1', '2026-07-06T00:00:00.000+09:00'),
        'saleRounds/past-2': closedRound('past-2', '2026-06-29T00:00:00.000+09:00', 'COMPLETED'),
        'saleRounds/past-3': closedRound('past-3', '2026-06-22T00:00:00.000+09:00'),
        'saleRounds/past-4': closedRound('past-4', '2026-06-15T00:00:00.000+09:00'),
        'saleRounds/round-draft': makeRound({ id: 'round-draft', status: 'DRAFT' }),
        'saleRoundItems/item-1': makeItem({
          id: 'item-1',
          productId: 'product-1',
          roundPrice: 10000,
        }),
        'saleRoundItems/item-hidden': makeItem({ id: 'item-hidden', status: 'HIDDEN' }),
        'saleRoundItems/past-1-a': makeItem({
          id: 'past-1-a',
          roundId: 'past-1',
          productId: 'product-1',
          roundPrice: 12000,
        }),
        'saleRoundItems/past-2-a': makeItem({
          id: 'past-2-a',
          roundId: 'past-2',
          productId: 'product-1',
          roundPrice: 11000,
        }),
        'saleRoundItems/past-3-a': makeItem({ id: 'past-3-a', roundId: 'past-3' }),
        'saleRoundItems/past-4-a': makeItem({ id: 'past-4-a', roundId: 'past-4' }),
      };
    }

    function itemReadRoundIds(
      collectionCalls: Array<{ name: string; filters: Array<[string, string, unknown]> }>,
    ) {
      return collectionCalls
        .filter((call) => call.name === 'saleRoundItems')
        .map((call) => call.filters.find(([field]) => field === 'roundId')?.[2]);
    }

    it('판매 예정·판매 중 회차는 모두, 마감·완료 회차는 최신 past개만 최신순으로 상품과 함께 준다', async () => {
      const { service } = makeService(feedRecords(), makeRound({ status: 'OPEN' }));

      const feed = await service.listPublicRoundsWithItems('store-1', 2);

      expect(feed.items.map((round) => round.id)).toEqual([
        'round-next',
        'round-1',
        'past-1',
        'past-2',
      ]);
      const current = feed.items.find((round) => round.id === 'round-1');
      expect(current?.items.map((item) => item.id)).toEqual(['item-1']);
    });

    it('회차별 내용은 공개 상세 응답과 같다(숨김 제외·지난 회차 대비 가격)', async () => {
      const { service } = makeService(feedRecords(), makeRound({ status: 'OPEN' }));

      const feed = await service.listPublicRoundsWithItems('store-1', 2);

      for (const round of feed.items) {
        await expect(service.getPublicRound('store-1', round.id)).resolves.toEqual(round);
      }
      const current = feed.items.find((round) => round.id === 'round-1');
      expect(current?.items[0]).toMatchObject({
        productId: 'product-1',
        previousRoundPrice: 12000,
      });
    });

    it('직전 마감 회차가 past 범위 밖이어도 가격 근거로 쓰고, 회차마다 상품은 한 번만 읽는다', async () => {
      const { service, collectionCalls } = makeService(
        feedRecords(),
        makeRound({ status: 'OPEN' }),
      );

      const feed = await service.listPublicRoundsWithItems('store-1', 0);

      expect(feed.items.map((round) => round.id)).toEqual(['round-next', 'round-1']);
      expect(feed.items[1]?.items[0]).toMatchObject({ previousRoundPrice: 12000 });
      const reads = itemReadRoundIds(collectionCalls);
      expect([...reads].sort()).toEqual(['past-1', 'round-1', 'round-next']);
      // 회차 목록은 한 번(주문 가능 회차 + 지난 회차 상한 읽기)만 읽고 직전 회차 판정에도 같이 쓴다.
      expect(collectionCalls.filter((call) => call.name === 'saleRounds')).toHaveLength(2);
    });

    it('묶음 안의 회차가 서로의 직전 회차여도 상품을 다시 읽지 않는다', async () => {
      const { service, collectionCalls } = makeService(
        feedRecords(),
        makeRound({ status: 'OPEN' }),
      );

      await service.listPublicRoundsWithItems('store-1', 4);

      const reads = itemReadRoundIds(collectionCalls);
      expect(reads).toHaveLength(new Set(reads).size);
      expect(reads).toHaveLength(6);
    });

    it('수요 신호를 켠 가게는 회차마다 수요 정보를 싣는다', async () => {
      const { service } = makeService(
        {
          ...feedRecords(),
          'stores/store-1': {
            id: 'store-1',
            ownerId: 'seller-1',
            salesMode: 'round_direct',
            showDemandSignals: true,
          },
        },
        makeRound({ status: 'OPEN' }),
      );

      const feed = await service.listPublicRoundsWithItems('store-1', 1);
      const current = feed.items.find((round) => round.id === 'round-1');

      expect(current?.demand).toEqual({ buyerCount: 0 });
      expect(current?.items[0]?.demand).toEqual({ remainingQuantity: 3 });
    });

    it('회차 판매가 아닌 가게는 회차를 읽기 전에 거부한다', async () => {
      const { service, collectionCalls } = makeService({
        'stores/store-1': { id: 'store-1', ownerId: 'seller-1', salesMode: 'legacy' },
      });

      await expect(service.listPublicRoundsWithItems('store-1', 2)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(collectionCalls).toHaveLength(0);
    });

    it('past 값은 생략하면 기본값, 0~상한 정수만 받는다', () => {
      expect(resolvePublicPastRoundLimit(undefined)).toBe(PUBLIC_PAST_ROUND_DEFAULT_LIMIT);
      expect(resolvePublicPastRoundLimit('0')).toBe(0);
      expect(resolvePublicPastRoundLimit('3')).toBe(3);
      expect(resolvePublicPastRoundLimit(String(PUBLIC_PAST_ROUND_MAX_LIMIT))).toBe(
        PUBLIC_PAST_ROUND_MAX_LIMIT,
      );
      for (const bad of [String(PUBLIC_PAST_ROUND_MAX_LIMIT + 1), '-1', '1.5', 'a', '', ['1']]) {
        expect(() => resolvePublicPastRoundLimit(bad)).toThrow(BadRequestException);
      }
    });

    it('지난 회차는 주문 시작이 늦은 순으로 PUBLIC_PAST_ROUND_READ_LIMIT개까지만 읽고, 묶음 응답은 그대로다', async () => {
      // 지난 회차 40개(매주 1개). 상한 밖 오래된 회차는 읽지 않는다.
      const many: Record<string, Data> = {};
      for (let week = 1; week <= 40; week += 1) {
        const open = new Date(Date.UTC(2026, 6, 13) - week * 7 * 86_400_000).toISOString();
        many[`saleRounds/old-${String(week).padStart(2, '0')}`] = closedRound(
          `old-${String(week).padStart(2, '0')}`,
          open,
        );
      }
      const { service, collectionCalls } = makeService(many, makeRound({ status: 'OPEN' }));

      const summaries = await service.listPublicRounds('store-1');
      const summaryIds = summaries.items.map((round) => round.id);
      expect(summaryIds).toContain('round-1');
      expect(summaryIds.filter((id) => id.startsWith('old-'))).toHaveLength(
        PUBLIC_PAST_ROUND_READ_LIMIT,
      );
      // 가장 최근 30주만 읽고, 그보다 오래된 회차는 읽지 않았다.
      expect(summaryIds).toContain('old-01');
      expect(summaryIds).toContain(`old-${PUBLIC_PAST_ROUND_READ_LIMIT}`);
      expect(summaryIds).not.toContain(`old-${PUBLIC_PAST_ROUND_READ_LIMIT + 1}`);

      const feed = await service.listPublicRoundsWithItems('store-1', PUBLIC_PAST_ROUND_MAX_LIMIT);
      expect(feed.items.filter((round) => round.id.startsWith('old-')).map((r) => r.id)).toEqual(
        Array.from(
          { length: PUBLIC_PAST_ROUND_MAX_LIMIT },
          (_, i) => `old-${String(i + 1).padStart(2, '0')}`,
        ),
      );
      const pastReads = collectionCalls.filter(
        ({ name, filters }) =>
          name === 'saleRounds' &&
          filters.some(
            ([field, , value]) => field === 'status' && JSON.stringify(value).includes('CLOSED'),
          ),
      );
      expect(pastReads.length).toBeGreaterThan(0);
    });

    it('오래된 지난 회차 상세도 직전 회차를 상한 밖에서 찾는다(주문 시작 이전 범위로 읽음)', async () => {
      const many: Record<string, Data> = {};
      for (let week = 1; week <= 40; week += 1) {
        const id = `old-${String(week).padStart(2, '0')}`;
        many[`saleRounds/${id}`] = closedRound(
          id,
          new Date(Date.UTC(2026, 6, 13) - week * 7 * 86_400_000).toISOString(),
        );
      }
      // 35주 전 회차의 직전은 36주 전 회차(상한 30 밖)다.
      many['saleRoundItems/old-36-a'] = makeItem({
        id: 'old-36-a',
        roundId: 'old-36',
        productId: 'product-1',
        roundPrice: 9000,
      });
      many['saleRoundItems/old-35-a'] = makeItem({
        id: 'old-35-a',
        roundId: 'old-35',
        productId: 'product-1',
        roundPrice: 10000,
      });
      const { service } = makeService(many);

      const detail = await service.getPublicRound('store-1', 'old-35');

      expect(detail.items[0]).toMatchObject({ productId: 'product-1', previousRoundPrice: 9000 });
    });

    it('selectPublicFeedRounds는 같은 시작 시각이면 id 순으로 고정한다', () => {
      const a = closedRound('b-round', '2026-07-06T00:00:00.000+09:00') as unknown as SaleRound;
      const b = closedRound('a-round', '2026-07-06T00:00:00.000+09:00') as unknown as SaleRound;
      expect(selectPublicFeedRounds([a, b], 1).map((round) => round.id)).toEqual(['a-round']);
    });
  });
});
